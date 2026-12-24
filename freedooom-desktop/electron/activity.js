'use strict'
// The testing log: what was played, every failure, and the app's own log lines, sent to the activity server so problems
// can be fixed. Same rules and format as ActivityLog.java in the Android apps; activity-server/ receives both.
//
// It lives in the shell, not the Java engine, so an engine crash is reported too. Events go to a file first, so nothing
// is lost offline or in a crash. Nothing is uploaded until the viewer has answered the one-time notice, and nothing is
// kept once they turn it off. Never logged: stream addresses (only the host is kept), cookies, names or home folders.
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const zlib = require('zlib')

const ENDPOINT = 'https://br-billowing-shadow-bivbmzpu-ingest.compute.c-5.ap-southeast-1.aws.neon.tech/v1/events'
const BATCH_EVENTS = 200
const BATCH_BYTES = 200000
const MAX_BATCHES = 60
const FLUSH_MS = 60000
const URGENT = new Set(['error', 'failed', 'wrong_audio', 'crash'])

function clean(text, max) {
  const home = os.homedir()
  let s = String(text)
  if (home.length > 3) s = s.split(home).join('~')
  s = s.replace(/\b(https?:\/\/)(?:[^\s/@"']*@)?([^\s/?#"']+)[^\s"']*/gi, '$1$2/…')
  return s.length > max ? s.slice(0, max) + '…' : s
}

class Activity {
  constructor({ dir, platform, version, endpoint = ENDPOINT, post = fetch }) {
    this.dir = dir
    this.endpoint = endpoint
    this.post = post
    this.version = version
    this.current = path.join(dir, 'current.jsonl')
    this.stateFile = path.join(dir, 'state.json')
    this.session = crypto.randomUUID()
    this.seq = 0
    this.plays = 0
    this.playId = null
    this.lastProgress = 0
    this.lines = []
    this.count = 0
    this.backoff = 0
    this.retryAt = 0
    this.uploading = null
    fs.mkdirSync(dir, { recursive: true })
    this.state = {}
    try { this.state = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) || {} } catch {}
    if (!this.state.id) {
      this.state.id = crypto.randomUUID()
      this.saveState()
    }
    this.device = { id: this.state.id, platform, model: os.cpus()[0]?.model || os.arch(), os: `${os.version()} ${os.release()}`, version }
    this.rotate() // whatever the last launch left behind
    this.writer = setInterval(() => this.write(), 1000)
    this.timer = setInterval(() => this.flush(), FLUSH_MS)
    this.first = setTimeout(() => this.flush(), 10000)
  }

  // ---- recording

  event(kind, message, data = {}, level = URGENT.has(kind) ? 'error' : 'info') {
    if (this.state.enabled === false) return
    if (kind === 'play') {
      this.playId = `${this.session.slice(0, 8)}-${++this.plays}`
      this.lastProgress = 0
    }
    if (kind === 'progress') { // at most one a minute unless playback stopped
      if (!data.stopped && this.lastProgress && Date.now() - this.lastProgress < 60000) return
      this.lastProgress = Date.now()
    }
    const d = {}
    for (const [k, v] of Object.entries(data)) {
      if (v !== null && v !== undefined) d[k] = typeof v === 'string' ? clean(v, 6000) : v
    }
    const e = { s: this.session, n: ++this.seq, t: Date.now(), v: this.version, k: kind, l: level, d }
    if (this.playId) e.p = this.playId
    if (message) e.m = clean(message, 2000)
    this.lines.push(JSON.stringify(e) + '\n')
    if (kind === 'crash') this.write()
    else if (URGENT.has(kind)) this.flush()
  }

  /** One line of the app's own log file. */
  line(text) {
    this.event('log', text, {}, /\b(fail|failed|error|exception|fatal|gone)\b/i.test(text) ? 'warn' : 'info')
  }

  // ---- viewer's choice

  status() {
    return { enabled: this.state.enabled !== false, asked: 'enabled' in this.state, code: this.state.id.slice(0, 6).toUpperCase() }
  }

  setEnabled(on) {
    this.state.enabled = on
    this.saveState()
    if (on) {
      this.flush()
      return
    }
    this.lines = []
    this.count = 0
    for (const f of [...this.batches(), this.current]) fs.rmSync(f, { force: true })
  }

  // ---- internals

  saveState() {
    try { fs.writeFileSync(this.stateFile, JSON.stringify(this.state)) } catch {}
  }

  /** Puts everything recorded so far on disk. Safe to call from crash and quit handlers. */
  write() {
    if (!this.lines.length) return
    const lines = this.lines
    this.lines = []
    try {
      fs.appendFileSync(this.current, lines.join(''))
      this.count += lines.length
      if (this.count >= BATCH_EVENTS || fs.statSync(this.current).size >= BATCH_BYTES) this.rotate()
    } catch {} // disk full or gone: logging must never get in the way of playback
  }

  rotate() {
    this.count = 0
    try {
      if (!fs.statSync(this.current).size) return
      fs.renameSync(this.current, path.join(this.dir, `batch-${Date.now()}-${String(this.seq).padStart(9, '0')}.jsonl`))
      for (const f of this.batches().slice(0, -MAX_BATCHES)) fs.rmSync(f, { force: true })
    } catch {}
  }

  batches() {
    try {
      return fs.readdirSync(this.dir).filter(n => n.startsWith('batch-')).sort().map(n => path.join(this.dir, n))
    } catch { return [] }
  }

  flush() {
    // A flush asked for during an upload runs after it, so the newest failure is never left waiting a minute.
    if (this.uploading) {
      this.again = true
      return this.uploading
    }
    this.uploading = this.upload().catch(() => {}).finally(() => {
      this.uploading = null
      if (this.again) {
        this.again = false
        this.flush()
      }
    })
    return this.uploading
  }

  async upload() {
    this.write()
    if (this.state.enabled !== true || Date.now() < this.retryAt) return
    this.rotate()
    for (const file of this.batches()) {
      if (this.state.enabled !== true) return
      let status = 0
      try { status = await this.send(file) } catch {}
      if (status === 0 || status === 404 || status === 429 || status >= 500) {
        this.backoff = Math.min(Math.max(FLUSH_MS, this.backoff * 2), 1800000)
        this.retryAt = Date.now() + this.backoff
        return
      }
      this.backoff = 0
      fs.rmSync(file, { force: true }) // stored, or refused for good
    }
  }

  async send(file) {
    const events = []
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      try { events.push(JSON.parse(line)) } catch {} // empty or torn by a crash
    }
    // One oversized write can pass the server's 500-event limit; send it in pieces.
    for (let i = 0; i < events.length; i += BATCH_EVENTS) {
      const body = zlib.gzipSync(JSON.stringify({ sent: Date.now(), device: this.device, events: events.slice(i, i + BATCH_EVENTS) }))
      const res = await this.post(this.endpoint, {
        method: 'POST', body, headers: { 'content-type': 'application/octet-stream' }, signal: AbortSignal.timeout(20000)
      })
      if (res.status !== 200) return res.status
    }
    return 200
  }

  close() {
    clearInterval(this.writer)
    clearInterval(this.timer)
    clearTimeout(this.first)
    this.write()
  }
}

module.exports = { Activity, clean }
