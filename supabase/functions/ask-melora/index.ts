// MELORA MOVIES — Secure Ask MELORA AI Edge Function (Deno / Supabase)
// Verifies Supabase JWT, enforces per-user/IP rate limits, validates inputs/outputs, and never leaks keys.

const MAX_BODY_BYTES = 32 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGIN') || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8',
    'Vary': 'Origin',
  };
  if (ALLOWED_ORIGINS.length > 0 && origin && ALLOWED_ORIGINS.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeadersFor(req) });
}

function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return req.headers.get('x-real-ip') || req.headers.get('cf-connecting-ip') || 'unknown';
}

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
  const cur = rateBuckets.get(key);
  if (!cur || cur.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (cur.count >= RATE_LIMIT_MAX) return false;
  cur.count += 1;
  return true;
}

async function verifySupabaseUser(req: Request): Promise<string | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || req.headers.get('apikey') || '';
  if (!supabaseUrl) return null;

  const authHeader = req.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  try {
    const res = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${match[1].trim()}`,
        ...(anonKey ? { apikey: anonKey } : {}),
      },
    });
    if (!res.ok) return null;
    const user = await res.json();
    return typeof user?.id === 'string' && user.id ? user.id : null;
  } catch {
    return null;
  }
}

interface AskMeloraRequest {
  query: string;
  history?: Array<{ role: string; text: string }>;
  catalogSummary?: Array<{ id: string; name: string; lang?: string; type?: string; year?: number; genre?: string[] }>;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeadersFor(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, { ok: false, error: 'Method not allowed' }, 405);
  }

  const origin = req.headers.get('origin') || '';
  if (ALLOWED_ORIGINS.length > 0 && origin && !ALLOWED_ORIGINS.includes(origin)) {
    return jsonResponse(req, { ok: false, error: 'Origin not allowed' }, 403);
  }

  if (!Deno.env.get('SUPABASE_URL')) {
    return jsonResponse(req, { ok: false, error: 'Auth service not configured' }, 503);
  }

  const userId = await verifySupabaseUser(req);
  if (!userId) {
    return jsonResponse(req, { ok: false, error: 'Unauthorized' }, 401);
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(`u:${userId}`) || !checkRateLimit(`ip:${ip}`)) {
    return jsonResponse(req, { ok: false, error: 'Rate limit exceeded' }, 429);
  }

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return jsonResponse(req, { ok: false, error: 'Invalid request body' }, 400);
  }
  if (rawBody.length > MAX_BODY_BYTES) {
    return jsonResponse(req, { ok: false, error: 'Request body too large' }, 413);
  }

  let body: AskMeloraRequest;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return jsonResponse(req, { ok: false, error: 'Invalid JSON body' }, 400);
  }

  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query || query.length > 500) {
    return jsonResponse(req, { ok: false, error: 'query must be a non-empty string (<= 500 chars)' }, 400);
  }

  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) {
    return jsonResponse(req, {
      ok: true,
      fallback: true,
      reason: 'gemini_not_configured',
    });
  }

  const safeHistory = Array.isArray(body.history)
    ? body.history.slice(-6).map((h) => ({
        role: h?.role === 'model' ? 'model' : 'user',
        text: String(h?.text || '').slice(0, 300),
      }))
    : [];

  const safeCatalog = Array.isArray(body.catalogSummary)
    ? body.catalogSummary.slice(0, 40).map((c) => ({
        id: String(c?.id || '').slice(0, 64),
        name: String(c?.name || '').slice(0, 120),
        lang: c?.lang ? String(c.lang).slice(0, 32) : undefined,
        type: c?.type === 'series' ? 'series' : (c?.type === 'movie' ? 'movie' : undefined),
        year: typeof c?.year === 'number' && Number.isFinite(c.year) ? c.year : undefined,
        genre: Array.isArray(c?.genre) ? c.genre.slice(0, 4).map((g) => String(g).slice(0, 32)) : undefined,
      }))
    : [];

  const allowedCatalogIds = new Set(safeCatalog.map((c) => c.id).filter(Boolean));

  const systemPrompt = [
    'You are Ask MELORA, a cinema discovery assistant.',
    'Convert the user request and conversation history into structured filter JSON.',
    'Return ONLY JSON with shape:',
    '{"reply": string, "filters": {"languages": string[], "includeGenres": string[], "excludeGenres": string[], "maxRuntimeMin": number|null, "yearMin": number|null, "yearMax": number|null, "type": "movie"|"series"|null, "similarTo": string|null, "keywords": string[]}, "recommendedIds": string[]}',
    'Only cite IDs present in catalogSummary when populating recommendedIds.',
  ].join(' ');

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: JSON.stringify({
                  history: safeHistory,
                  query,
                  catalogSummary: safeCatalog,
                }),
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!upstream.ok) {
      return jsonResponse(req, {
        ok: true,
        fallback: true,
        reason: 'upstream_unavailable',
      });
    }

    const data = await upstream.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawText !== 'string') {
      return jsonResponse(req, { ok: true, fallback: true, reason: 'empty_model_response' });
    }

    const parsed = JSON.parse(rawText);
    const rawIds = Array.isArray(parsed?.recommendedIds) ? parsed.recommendedIds.map(String) : [];
    const verifiedIds = rawIds.filter((id: string) => allowedCatalogIds.has(id));

    return jsonResponse(req, {
      ok: true,
      fallback: false,
      reply: typeof parsed?.reply === 'string' ? parsed.reply.slice(0, 1000) : '',
      filters: parsed?.filters && typeof parsed.filters === 'object' && !Array.isArray(parsed.filters) ? parsed.filters : {},
      recommendedIds: verifiedIds,
    });
  } catch {
    return jsonResponse(req, {
      ok: true,
      fallback: true,
      reason: 'upstream_error',
    });
  }
});
