'use strict'
// Owns the mpv process (one persistent instance, its window shown only while playing) and its JSON IPC.
// mpv state is streamed to the engine as "ticks"; the engine answers with mpv commands and on-screen-control state,
// which the Lua controls script (mpv/freedooom.lua) draws.
const { spawn } = require('child_process')
const fs = require('fs')
const net = require('net')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('events')

const OBSERVED = [
  'time-pos', 'duration', 'pause', 'paused-for-cache', 'seeking', 'eof-reached', 'seekable', 'track-list',
  'video-params', 'hwdec-current', 'video-codec', 'frame-drop-count', 'decoder-frame-drop-count', 'fullscreen',
  'vo-configured', 'idle-active'
]
const URGENT = new Set(['pause', 'paused-for-cache', 'seeking', 'eof-reached', 'track-list', 'seekable'])

function windowGeometry({ width, height, x, y }) {
  // A display to the left of the primary has negative desktop coordinates.
  return width + 'x' + height + (x >= 0 && y >= 0 ? '+' + x + '+' + y : '')
}

class Player extends EventEmitter {
  constructor({ mpvPath, scriptPath, fontsDir, prefs, log }) {
    super()
    this.mpvPath = mpvPath
    this.scriptPath = scriptPath
    this.fontsDir = fontsDir
    this.prefs = prefs
    this.log = log
    this.proc = null
    this.sock = null
    this.reqId = 0
    this.pending = new Map()
    this.props = {}
    this.starting = null
    this.session = 0
    this.entryId = -1
    this.loaded = false
    this.rendered = false
    this.windowShown = false
    this.tickTimer = null
    this.connecting = null
    if (process.platform === 'win32') {
      this.ipcPath = `\\\\.\\pipe\\freedooom-mpv-${process.pid}`
    } else {
      const sockBase = path.join(os.tmpdir(), 'melora-mpv-')
      const dir = fs.mkdtempSync(Buffer.byteLength(sockBase) < 76 ? sockBase : '/tmp/melora-mpv-')
      try { fs.chmodSync(dir, 0o700) } catch {}
      this.ipcDir = dir
      this.ipcPath = path.join(dir, 'mpv.sock')
    }
  }

  get active() { return this.session !== 0 }

  ensure(geometry) {
    if (this.sock && !this.sock.destroyed) return Promise.resolve()
    if (this.connecting) return this.connecting
    this.connecting = this._spawn(geometry).finally(() => { this.connecting = null })
    return this.connecting
  }

  _spawn(geometry) {
    if (process.platform !== 'win32') { try { fs.unlinkSync(this.ipcPath) } catch {} }
    const fullscreen = this.prefs.get('fullscreen', true)
    const args = [
      '--no-config', '--idle=yes', '--force-window=no', '--keep-open=yes', '--keep-open-pause=yes',
      '--osc=no', '--ytdl=no', '--input-default-bindings=no', '--input-builtin-bindings=no',
      '--load-stats-overlay=no', '--load-console=no', '--load-auto-profiles=no', '--load-select=no',
      '--load-positioning=no', '--load-commands=no', '--load-context-menu=no',
      '--input-ipc-server=' + this.ipcPath, '--script=' + this.scriptPath,
      '--hr-seek=yes', '--hwdec=auto-safe', '--vo=gpu-next,gpu', '--profile=fast',
      '--cache=yes', '--demuxer-max-bytes=400MiB', '--demuxer-max-back-bytes=96MiB', '--demuxer-readahead-secs=60',
      '--cache-pause-wait=1.2', '--network-timeout=12',
      '--demuxer-lavf-o-add=extension_picky=0', '--demuxer-lavf-o-add=allowed_segment_extensions=ALL',
      '--hls-bitrate=max', '--sub-auto=no', '--audio-display=no', '--audio-file-auto=no',
      '--osd-fonts-dir=' + this.fontsDir, '--osd-font=Inter', '--sub-font=Inter', '--sub-font-size=44',
      '--sub-border-size=2.4', '--sub-shadow-offset=1', '--osd-bar=no', '--osd-level=0',
      '--cursor-autohide=1600', '--title=Melora Movies', '--force-media-title=Melora Movies', '--title-bar=yes',
      '--window-dragging=no', '--background-color=#000000', '--keepaspect-window=no', '--snap-window=no',
      '--screenshot-format=png', '--volume-max=150', '--msg-level=all=warn'
    ]
    // Avoid Vulkan swapchain loss on Wayland compositors with color management.
    if (process.platform === 'linux' && process.env.WAYLAND_DISPLAY) args.push('--gpu-api=opengl')
    if (fullscreen) args.push('--fullscreen=yes')
    if (geometry) args.push('--geometry=' + windowGeometry(geometry))
    this.log(`mpv: ${this.mpvPath}`)
    const proc = this.proc = spawn(this.mpvPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false })
    const onLine = buf => {
      for (const line of buf.toString('utf8').split(/\r?\n/)) if (line.trim()) this.log('mpv: ' + line.trim())
    }
    proc.stdout.on('data', onLine)
    proc.stderr.on('data', onLine)
    proc.once('error', err => {
      this.log('mpv failed to start: ' + err.message)
      if (this.proc === proc) this.proc = null
    })
    proc.on('exit', (code, signal) => {
      this.log(`mpv exited code=${code} signal=${signal}`)
      if (this.proc === proc) {
        this.proc = null
        this.windowShown = false
        try { this.sock?.destroy() } catch {}
        this.sock = null
        const s = this.session
        this._resetSession()
        if (s) this.emit('closed', s)
      }
    })
    return new Promise((resolve, reject) => {
      let tries = 0
      const attempt = () => {
        if (this.proc !== proc) return reject(new Error('mpv exited before IPC was ready'))
        const sock = net.connect(this.ipcPath)
        sock.once('connect', () => {
          sock.removeListener('error', retry)
          this.sock = sock
          this._attach(sock)
          resolve()
        })
        const retry = () => {
          sock.destroy()
          if (++tries > 100) return reject(new Error('mpv IPC did not come up'))
          setTimeout(attempt, 60)
        }
        sock.once('error', retry)
      }
      setTimeout(attempt, 80)
    })
  }

  _attach(sock) {
    let buf = ''
    sock.setEncoding('utf8')
    sock.on('data', chunk => {
      buf += chunk
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        if (!line) continue
        let msg
        try { msg = JSON.parse(line) } catch { continue }
        this._onMessage(msg)
      }
    })
    sock.on('close', () => { if (this.sock === sock) this.sock = null })
    sock.on('error', () => {})
    OBSERVED.forEach((name, i) => this._send(['observe_property', i + 1, name]))
  }

  _send(command) {
    if (!this.sock || this.sock.destroyed) return Promise.resolve({ error: 'no ipc' })
    const id = ++this.reqId
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) resolve({ error: 'timeout' })
      }, 5000)
      this.pending.set(id, { resolve, timer })
      this.sock.write(JSON.stringify({ command, request_id: id }) + '\n')
    })
  }

  command(args) {
    return this._send(args)
  }

  _onMessage(msg) {
    if (msg.request_id && this.pending.has(msg.request_id)) {
      const entry = this.pending.get(msg.request_id)
      this.pending.delete(msg.request_id)
      clearTimeout(entry.timer)
      entry.resolve(msg)
      return
    }
    switch (msg.event) {
      case 'property-change':
        this.props[msg.name] = msg.data
        if (msg.name === 'fullscreen' && typeof msg.data === 'boolean' && this.windowShown) this.prefs.set('fullscreen', msg.data)
        if (msg.name === 'vo-configured' && msg.data === true && this.active) {
          this.windowShown = true
          this.emit('window-shown')
        }
        if (this.active && URGENT.has(msg.name)) this._tick(msg.name === 'track-list')
        break
      case 'file-loaded':
        if (!this.active) break
        this.loaded = true
        this._addSubs()
        this._tick(true)
        break
      case 'playback-restart':
        if (this.active && this.loaded && !this.rendered) {
          this.rendered = true
          this._tick(false)
        }
        break
      case 'end-file':
        if (this.active && msg.reason === 'error' && (msg.playlist_entry_id === this.entryId || this.entryId < 0)) {
          this.emit('error', this.session, msg.file_error || 'error')
        }
        break
      case 'client-message':
        this.emit('script', this.session, msg.args || [])
        break
      default:
        break
    }
  }

  _resetSession() {
    this.starting = null
    this.session = 0
    this.entryId = -1
    this.loaded = false
    this.rendered = false
    this.subs = []
    clearInterval(this.tickTimer)
    this.tickTimer = null
  }

  async play(ev, geometry) {
    // The engine can send controls, a language notice or a cancellation while mpv is starting.
    this._resetSession()
    const pending = this.starting = { session: ev.session }
    await this.ensure(geometry)
    if (this.starting !== pending) return
    this.session = ev.session
    this.subs = ev.subs || []
    this.lastTracksJson = ''
    const s = ev.session
    // Pipeline all independent property updates in one socket burst instead of 12 sequential IPC round trips.
    const setup = []
    if (!this.windowShown && geometry && !this.props.fullscreen) {
      setup.push(this._send(['set_property', 'geometry', windowGeometry(geometry)]))
    }
    setup.push(
      this._send(['set_property', 'fullscreen', this.prefs.get('fullscreen', true)]),
      this._send(['set_property', 'force-window', 'yes']),
      this._send(['set_property', 'alang', (ev.alang || []).join(',')]),
      this._send(['set_property', 'sid', 'no']),
      this._send(['set_property', 'aid', 'auto']),
      this._send(['set_property', 'vid', 'auto']),
      this._send(['set_property', 'speed', 1]),
      this._send(['set_property', 'keepaspect', true]),
      this._send(['set_property', 'panscan', 0]),
      this._send(['set_property', 'force-media-title', ev.title || 'Melora Movies']),
      this._send(['script-message-to', 'freedooom', 'fd-session', String(s), ev.title || ''])
    )
    await Promise.all(setup)
    if (this.starting !== pending) return
    this.starting = null
    if (pending.state) this.osc(s, pending.state)
    if (pending.notice) this.notice(s, ...pending.notice)
    const opts = { start: String(Math.max(0, ev.start || 0)), pause: 'no' }
    const res = await this._send(['loadfile', ev.url, 'replace', -1, opts])
    if (this.session !== s) return
    if (res && res.data && typeof res.data.playlist_entry_id === 'number') this.entryId = res.data.playlist_entry_id
    if (res && res.error && res.error !== 'success') {
      this.log(`mpv loadfile error: ${res.error}`)
      this.emit('error', s, 'loadfile ' + res.error)
      return
    }
    this.tickTimer = setInterval(() => this._tick(false), 500)
  }

  async _addSubs() {
    const s = this.session
    const subs = this.subs || []
    if (!subs.length) return
    await Promise.all(subs.map(sub =>
      this.session === s
        ? this._send(['sub-add', sub.url, 'auto', sub.title || sub.lang || 'Subtitles', sub.lang || ''])
        : Promise.resolve()
    ))
  }

  _tick(withTracks) {
    if (!this.active || this.starting) return
    const p = this.props
    const vp = p['video-params'] || {}
    const tick = {
      cmd: 'player.tick', session: this.session, loaded: this.loaded, rendered: this.rendered,
      paused: !!p.pause, cache: !!p['paused-for-cache'], seeking: !!p.seeking, eof: !!p['eof-reached'],
      seekable: !!p.seekable, w: vp.w || 0, h: vp.h || 0,
      dropped: (p['frame-drop-count'] || 0) + (p['decoder-frame-drop-count'] || 0),
      hwdec: p['hwdec-current'] || '', vcodec: p['video-codec'] || ''
    }
    if (typeof p['time-pos'] === 'number') tick.pos = p['time-pos']
    if (typeof p.duration === 'number') tick.dur = p.duration
    const tracks = (p['track-list'] || []).map(t => ({
      id: t.id, type: t.type, lang: t.lang || '', title: t.title || '', codec: t.codec || '',
      w: t['demux-w'] || 0, h: t['demux-h'] || 0, ch: t['demux-channel-count'] || 0,
      selected: !!t.selected, external: !!t.external, image: !!t.image, albumart: !!t.albumart
    }))
    const tj = JSON.stringify(tracks)
    if (withTracks || tj !== this.lastTracksJson) {
      this.lastTracksJson = tj
      tick.tracks = tracks
    }
    this.emit('tick', tick)
  }

  osc(session, state) {
    if (this.starting?.session === session) { this.starting.state = state; return }
    if (session !== this.session) return
    this._send(['script-message-to', 'freedooom', 'fd-state', JSON.stringify(state)])
  }

  notice(session, text, ms) {
    if (this.starting?.session === session) { this.starting.notice = [text, ms]; return }
    if (session !== this.session && session !== 0) return
    this._send(['script-message-to', 'freedooom', 'fd-notice', text, String(ms || 6000)])
  }

  /** Loading card shown in the player window (e.g. "Refreshing stream…" between two sources). */
  loading(state) {
    if (!this.sock) return
    this._send(['script-message-to', 'freedooom', 'fd-loading', JSON.stringify(state || {})])
  }

  stopSession(session) {
    if (session !== this.session && session !== this.starting?.session) return
    this._resetSession()
    this._send(['stop'])
    this._send(['script-message-to', 'freedooom', 'fd-session', '0', ''])
  }

  /** Closes the player window (library comes back). */
  hide() {
    this._resetSession()
    this.windowShown = false
    if (!this.sock) return
    this._send(['stop'])
    this._send(['script-message-to', 'freedooom', 'fd-loading', '{}'])
    this._send(['set_property', 'force-window', 'no'])
  }

  quit() {
    try { this._send(['quit']) } catch {}
    setTimeout(() => {
      try { this.proc?.kill() } catch {}
      if (this.ipcDir) { try { fs.rmSync(this.ipcDir, { recursive: true, force: true }) } catch {} }
    }, 800)
  }
}

module.exports = { Player }
