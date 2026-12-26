// Neon Function "ingest": takes activity batches from the apps, and serves reports to whoever holds the read key.
import { createHash, timingSafeEqual } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

const MAX = 1 << 20
const RATE_WINDOW_MS = 60_000
const INGEST_RATE_MAX = 60
const rateBuckets = new Map()
const reply = (status, body) => Response.json(body, { status })

function getClientIp(req) {
  const xff = req.headers.get('x-forwarded-for')
  if (xff) return xff.split(',')[0].trim()
  return req.headers.get('x-real-ip') || req.headers.get('cf-connecting-ip') || 'unknown'
}

function allowIngest(ip) {
  const now = Date.now()
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.resetAt <= now) rateBuckets.delete(k)
    }
  }
  const cur = rateBuckets.get(ip)
  if (!cur || cur.resetAt <= now) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return true
  }
  if (cur.count >= INGEST_RATE_MAX) return false
  cur.count += 1
  return true
}

// Postgres over HTTP (what @neondatabase/serverless does), so this file needs no dependencies.
async function call(sql, params) {
  const db = process.env.DATABASE_URL
  const res = await fetch('https://' + new URL(db).hostname.replace(/^[^.]+/, 'api') + '/sql', {
    method: 'POST',
    headers: { 'Neon-Connection-String': db, 'content-type': 'application/json' },
    body: JSON.stringify({ query: sql, params })
  })
  const out = await res.json()
  if (!res.ok) throw Object.assign(new Error(out.message), { code: out.code })
  return out.rows[0].r
}

async function ingest(req) {
  if (!allowIngest(getClientIp(req))) return reply(429, { error: 'rate limit' })
  let body = Buffer.from(await req.arrayBuffer())
  if (body.length > MAX) return reply(413, { error: 'too large' })
  let batch
  try {
    if (body[0] === 0x1f) body = gunzipSync(body, { maxOutputLength: 4 * MAX })
    batch = JSON.parse(body)
  } catch { return reply(400, { error: 'bad body' }) }
  if (!Array.isArray(batch?.events) || batch.events.length > 500) return reply(400, { error: 'bad events' })
  try {
    // \u0000 is valid JSON but Postgres refuses it.
    const stored = Number(await call('select ingest($1::jsonb) as r', [JSON.stringify(batch).replaceAll('\\u0000', '')]))
    return stored < 0 ? reply(429, { error: 'limit' }) : reply(200, { stored })
  } catch (e) {
    console.error(e)
    // Class 22/23 = the batch itself is wrong; tell the app to drop it instead of retrying for ever.
    return /^2[23]/.test(e.code || '') ? reply(400, { error: 'rejected' }) : reply(503, { error: 'try later' })
  }
}

function verifyReadKey(req) {
  const expectedHex = process.env.READ_KEY_SHA256 || ''
  if (!/^[0-9a-fA-F]{64}$/.test(expectedHex)) {
    return { ok: false, status: 503, error: 'read key not configured' }
  }
  const auth = req.headers.get('authorization') || ''
  if (!auth.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'read key needed' }
  }
  const given = createHash('sha256').update(auth.slice(7)).digest()
  if (!timingSafeEqual(given, Buffer.from(expectedHex, 'hex'))) {
    return { ok: false, status: 401, error: 'read key needed' }
  }
  return { ok: true }
}

async function report(req, url) {
  const authCheck = verifyReadKey(req)
  if (!authCheck.ok) return reply(authCheck.status, { error: authCheck.error })
  const q = url.searchParams
  const name = q.get('name') || 'plays'
  if (req.method === 'GET' && name === 'name') {
    return reply(405, { error: 'GET is read-only; use POST for label updates' })
  }
  return reply(200, await call('select report($1, $2, $3::int) as r', [name, q.get('arg') || '', q.get('n') || '30']))
}

const handler = {
  async fetch(req) {
    const url = new URL(req.url)
    try {
      if (req.method === 'POST' && url.pathname === '/v1/events') return await ingest(req)
      if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/v1/report') return await report(req, url)
      return reply(404, { error: 'not found' })
    } catch (e) {
      console.error(e)
      return reply(500, { error: 'server error' })
    }
  }
}
export default handler
