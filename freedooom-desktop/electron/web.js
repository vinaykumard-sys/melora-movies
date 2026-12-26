'use strict'
// Website windows: the visible website player / provider browser (Android: the "player" WebView) and the silent
// off-screen probe windows of the deep web search (Android: AutoStreamPicker's WebViews).
// Network requests and site.js media drains are forwarded to the engine, which runs the v9 StreamSniffer.
const { BrowserWindow, session } = require('electron')

// Ensures silent background probing without any audio bleed (same script as AutoStreamPicker.SILENT_PROBE_JS).
const SILENT_PROBE_JS =
  "(() => { try {" +
  "  const origPlay = HTMLMediaElement.prototype.play;" +
  "  HTMLMediaElement.prototype.play = function() { try { this.muted = true; this.volume = 0; } catch {} return origPlay.apply(this, arguments); };" +
  "  new MutationObserver(() => { try { document.querySelectorAll('video,audio').forEach(m => { m.muted = true; m.volume = 0; }); } catch {} }).observe(document.documentElement || document, { childList: true, subtree: true });" +
  "} catch {} })();"

const SKIP_TYPES = new Set(['mainFrame', 'subFrame', 'stylesheet', 'script', 'font', 'webSocket', 'cspReport', 'ping'])
const TOAST_JS = text => `(() => { try {
  const id = 'freedooom-toast'; document.getElementById(id)?.remove();
  const d = document.createElement('div'); d.id = id; d.textContent = ${JSON.stringify(text)};
  d.style.cssText = 'position:fixed;left:50%;top:28px;transform:translateX(-50%);z-index:2147483647;background:#161616eb;color:#fff;font:600 15px Inter,system-ui,sans-serif;padding:11px 22px;border-radius:99px;border:1px solid #ffffff26;pointer-events:none';
  (document.body || document.documentElement).appendChild(d); setTimeout(() => d.remove(), 3500);
} catch {} })()`

class Web {
  constructor({ engine, preload, siteScriptPath, icon, log, uiDir }) {
    this.engine = engine
    this.preload = preload
    this.icon = icon
    this.log = log
    this.uiDir = uiDir
    this.siteScript = require('fs').readFileSync(siteScriptPath, 'utf8')
    this.windows = new Map()        // webContents.id -> { ctx, win, kind, id, host, directory }
    this.byCtx = new Map()          // ctx -> entry
    this.batches = new Map()        // ctx -> [items]
    this.ses = session.fromPartition('persist:freedooom-sites')
    this.ua = this.ses.getUserAgent().replace(/\s(Electron|freedooom|Freedooom|lagoon(?:\s*movies)?|melora(?:\s*movies)?)\/\S+/gi, '')
    this.ses.setUserAgent(this.ua)
    this.ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'fullscreen'))
    this.ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen')
    this.ses.on('will-download', event => event.preventDefault())
    this._hookNetwork()
    this.flushTimer = null
  }

  _ensureFlushTimer() {
    if (!this.flushTimer) this.flushTimer = setInterval(() => this._flush(), 400)
  }

  _maybeStopFlushTimer() {
    if (this.windows.size === 0 && this.flushTimer) {
      clearInterval(this.flushTimer)
      this.flushTimer = null
    }
  }

  scriptFor(webContentsId) {
    const entry = this.windows.get(webContentsId)
    if (!entry) return ''
    return entry.kind === 'probe' ? SILENT_PROBE_JS + '\n' + this.siteScript : this.siteScript
  }

  _hookNetwork() {
    this.ses.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
      cb({ requestHeaders: details.requestHeaders })
      const entry = this.windows.get(details.webContentsId)
      if (!entry || SKIP_TYPES.has(details.resourceType)) return
      const headers = {}
      let cookie = ''
      for (const [k, v] of Object.entries(details.requestHeaders || {})) {
        if (k.toLowerCase() === 'cookie') cookie = v
        else headers[k] = v
      }
      let list = this.batches.get(entry.ctx)
      if (!list) this.batches.set(entry.ctx, list = [])
      if (list.length < 400) list.push({ url: details.url, headers, cookie })
    })
    this.ses.webRequest.onCompleted({ urls: ['http://*/*', 'https://*/*'] }, details => {
      if (details.resourceType !== 'mainFrame' || details.statusCode < 400) return
      const entry = this.windows.get(details.webContentsId)
      if (entry) this.engine.cmd({ cmd: 'web.error', ctx: entry.ctx, status: details.statusCode })
    })
  }

  _flush() {
    for (const [ctx, items] of this.batches) {
      if (!items.length) continue
      this.batches.set(ctx, [])
      this.engine.cmd({ cmd: 'web.requests', ctx, ua: this.ua, items })
    }
  }

  _create({ ctx, kind, id, url, host, directory, title, bounds, offscreen, autoplay }) {
    const win = new BrowserWindow({
      width: bounds?.width || 1280, height: bounds?.height || 760, x: bounds?.x, y: bounds?.y,
      show: false, backgroundColor: '#000000', autoHideMenuBar: true, title: title || 'Melora Movies', icon: this.icon,
      webPreferences: {
        partition: 'persist:freedooom-sites', preload: this.preload, contextIsolation: true, sandbox: true,
        nodeIntegrationInSubFrames: true, backgroundThrottling: false, offscreen: !!offscreen,
        autoplayPolicy: autoplay ? 'no-user-gesture-required' : 'user-gesture-required', spellcheck: false
      }
    })
    if (process.platform !== 'darwin') win.setMenuBarVisibility(false)
    const wc = win.webContents
    const entry = { ctx, win, kind, id, host, directory, wcId: wc.id }
    this.windows.set(wc.id, entry)
    this.byCtx.set(ctx, entry)
    this._ensureFlushTimer()
    if (offscreen) {
      wc.setAudioMuted(true)
      wc.setFrameRate(2)
    }
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    const lock = (event, navUrl) => {
      try {
        const u = new URL(navUrl)
        const ok = u.protocol === 'https:' && u.hostname === host && !u.username && !u.password && (u.port === '' || u.port === '443')
        if (!ok) event.preventDefault()
      } catch { event.preventDefault() }
    }
    wc.on('will-navigate', (event, navUrl) => lock(event, (event && event.url) || navUrl))
    wc.on('will-redirect', (event, navUrl, _isInPlace, isMainFrame) => {
      if (event?.isMainFrame ?? isMainFrame ?? true) lock(event, (event && event.url) || navUrl)
    })
    wc.on('did-fail-load', (_e, code, desc, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3) return
      this.log(`${ctx} main-frame error ${code} ${desc}`)
      this.engine.cmd({ cmd: 'web.error', ctx, status: 0 })
    })
    wc.on('did-finish-load', () => this.engine.cmd({ cmd: 'web.loaded', ctx }))
    win.on('closed', () => {
      clearInterval(entry.poll)
      this.windows.delete(entry.wcId)
      this.byCtx.delete(ctx)
      this.batches.delete(ctx)
      this._maybeStopFlushTimer()
      if (kind === 'site' && !entry.closingByEngine) this.engine.cmd({ cmd: 'site.leave', id })
    })
    wc.loadURL(url).catch(() => {})
    return entry
  }

  _startPolling(entry, periodMs, firstDelayMs, autostart) {
    const tick = async () => {
      const wc = entry.win.isDestroyed() ? null : entry.win.webContents
      if (!wc || wc.isDestroyed()) return
      try {
        if (autostart) await wc.executeJavaScript('window.freedooomAutoStart && window.freedooomAutoStart()', false)
        const raw = await wc.executeJavaScript("window.freedooomDrainMedia ? window.freedooomDrainMedia() : '[]'", false)
        if (typeof raw === 'string' && raw.length >= 4) {
          const cookies = {}
          try {
            for (const item of JSON.parse(raw)) {
              if (item && item.url && /^https?:/i.test(item.url) && item.kind !== 'sub') {
                const list = await this.ses.cookies.get({ url: item.url })
                if (list.length) cookies[item.url] = list.map(c => `${c.name}=${c.value}`).join('; ')
              }
            }
          } catch {}
          this.engine.cmd({ cmd: 'web.drain', ctx: entry.ctx, raw, cookies })
        }
      } catch {}
    }
    setTimeout(() => {
      if (entry.win.isDestroyed()) return
      tick()
      entry.poll = setInterval(tick, periodMs)
    }, firstDelayMs)
  }

  openSite(ev, bounds) {
    this.closeSite()
    const ctx = 'site:' + ev.id
    const entry = this._create({
      ctx, kind: 'site', id: ev.id, url: ev.url, host: ev.host, directory: ev.directory, title: ev.title,
      bounds, offscreen: false, autoplay: !ev.directory
    })
    this.site = entry
    entry.win.once('ready-to-show', () => { if (!entry.hidden) { entry.win.show(); entry.win.focus() } })
    setTimeout(() => { if (!entry.win.isDestroyed() && !entry.hidden && !entry.win.isVisible()) entry.win.show() }, 1500)
    entry.win.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape' && !entry.win.isFullScreen()) {
        event.preventDefault()
        this.engine.cmd({ cmd: 'back' })
      }
    })
    entry.win.on('enter-html-full-screen', () => entry.win.setFullScreen(true))
    entry.win.on('leave-html-full-screen', () => entry.win.setFullScreen(false))
    this._startPolling(entry, 1100, 1500, false)
  }

  siteAction(ev) {
    const entry = this.site
    if (!entry || entry.id !== ev.id || entry.win.isDestroyed()) return
    if (ev.action === 'hide') {
      entry.hidden = true
      entry.win.webContents.setAudioMuted(true)
      entry.win.webContents.executeJavaScript("document.querySelectorAll('video,audio').forEach(m=>{try{m.pause()}catch{}})", false).catch(() => {})
      entry.win.hide()
    } else if (ev.action === 'show') {
      entry.hidden = false
      entry.win.webContents.setAudioMuted(false)
      entry.win.show()
      entry.win.focus()
    } else if (ev.action === 'close') {
      this.closeSite()
    } else if (ev.action === 'back') {
      const wc = entry.win.webContents
      wc.executeJavaScript(
        "window.freedooomDispatch?freedooomDispatch('Close',false):(window.freedooomRemote&&freedooomRemote('Close')?'1:0':'0:0')", false)
        .catch(() => '0:0')
        .then(raw => {
          const handled = String(raw || '').split(':')[0] === '1'
          if (handled) return
          if (ev.directory && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
          else this.engine.cmd({ cmd: 'site.leave', id: entry.id })
        })
    }
  }

  get siteVisible() {
    return !!(this.site && !this.site.win.isDestroyed() && !this.site.hidden)
  }

  toast(text) {
    if (!this.siteVisible) return false
    this.site.win.webContents.executeJavaScript(TOAST_JS(text), false).catch(() => {})
    return true
  }

  closeSite() {
    const entry = this.site
    this.site = null
    if (entry && !entry.win.isDestroyed()) {
      entry.closingByEngine = true
      entry.win.destroy()
    }
  }

  openProbe(ev) {
    const entry = this._create({
      ctx: 'probe:' + ev.id, kind: 'probe', id: ev.id, url: ev.url, host: ev.host,
      bounds: { width: 1280, height: 720 }, offscreen: true, autoplay: true
    })
    this._startPolling(entry, ev.poll || 650, 900, true)
  }

  closeProbe(ev) {
    const entry = this.byCtx.get('probe:' + ev.id)
    if (entry && !entry.win.isDestroyed()) {
      entry.closingByEngine = true
      entry.win.destroy()
    }
  }

  closeAll() {
    clearInterval(this.flushTimer)
    for (const entry of [...this.windows.values()]) {
      entry.closingByEngine = true
      if (!entry.win.isDestroyed()) entry.win.destroy()
    }
  }
}

module.exports = { Web }
