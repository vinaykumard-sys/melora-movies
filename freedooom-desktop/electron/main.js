'use strict'
// Freedooom desktop shell. The v9 library page runs in the main window, the v9 engine (Java) does all resolving,
// ranking, sniffing and range fetching, and mpv plays. This file only routes events between the three.
const { app, BrowserWindow, Menu, ipcMain, nativeTheme, net, protocol, screen, shell, dialog } = require('electron')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const { Activity } = require('./activity')
const { Engine } = require('./engine')
const { Player } = require('./player')
const { Web } = require('./web')
const { Updater } = require('./updater')

const isWin = process.platform === 'win32'
const isMac = process.platform === 'darwin'
const devRoot = path.join(__dirname, '..')
const packaged = app.isPackaged
const resources = packaged ? process.resourcesPath : null
const uiDir = packaged ? path.join(resources, 'ui') : path.join(devRoot, 'ui')
const mpvDir = packaged ? path.join(resources, 'mpv') : path.join(devRoot, 'mpv')
const iconPath = packaged ? path.join(resources, 'icon.png') : path.join(devRoot, 'build-res', 'icon.png')

app.setName('Melora Movies')
if (isWin) app.setAppUserModelId('com.melora.movies.desktop')
if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'fdapp', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
])
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
const disabledFeatures = ['HardwareMediaKeyHandling', 'MediaSessionService']
if (process.platform === 'linux' && process.env.WAYLAND_DISPLAY) disabledFeatures.push('Vulkan')
app.commandLine.appendSwitch('disable-features', disabledFeatures.join(','))

// ------------------------------------------------------------------------------------------- logs and prefs

const userData = app.getPath('userData')
const logDir = path.join(userData, 'logs')
fs.mkdirSync(logDir, { recursive: true })
const logFile = path.join(logDir, 'melora.log')
try { if (fs.statSync(logFile).size > 4 * 1024 * 1024) fs.renameSync(logFile, logFile + '.1') } catch {}
const logStream = fs.createWriteStream(logFile, { flags: 'a' })
// Records plays, failures and crashes for diagnostics. MELORA_NO_ACTIVITY=1 (or LAGOON_NO_ACTIVITY=1) turns it off for test runs.
const activity = (process.env.MELORA_NO_ACTIVITY || process.env.LAGOON_NO_ACTIVITY) ? null : new Activity({
  dir: path.join(userData, 'activity'), version: app.getVersion(), post: (url, init) => net.fetch(url, init),
  platform: isWin ? 'windows' : isMac ? 'macos' : 'linux'
})
process.on('uncaughtExceptionMonitor', err => activity?.event('crash', String(err), { stack: err?.stack, where: 'shell' }))
app.on('child-process-gone', (_e, d) => {
  if (d.reason !== 'clean-exit' && d.reason !== 'killed') activity?.event('error', `${d.type} process ${d.reason}`, { exitCode: d.exitCode })
})

function log(line) {
  const text = `${new Date().toISOString()} ${line}`
  logStream.write(text + '\n')
  activity?.line(line)
  if (!packaged || process.env.FREEDOOOM_DEBUG) console.log(text)
}

const prefsFile = path.join(userData, 'desktop.json')
let prefsData = {}
try { prefsData = JSON.parse(fs.readFileSync(prefsFile, 'utf8')) } catch {}
let prefsTimer = null
let prefsWriting = false
let prefsDirty = false
const prefs = {
  get(key, fallback) { return key in prefsData ? prefsData[key] : fallback },
  set(key, value) {
    const prev = prefsData[key]
    if (prev === value) return
    if (prev && value && typeof prev === 'object' && typeof value === 'object' && JSON.stringify(prev) === JSON.stringify(value)) return
    prefsData[key] = value
    clearTimeout(prefsTimer)
    prefsTimer = setTimeout(flushPrefs, 400)
  }
}
async function flushPrefs() {
  if (prefsWriting) { prefsDirty = true; return }
  prefsWriting = true
  try {
    do {
      prefsDirty = false
      const payload = JSON.stringify(prefsData, null, 1)
      await fs.promises.writeFile(prefsFile + '.tmp', payload)
      await fs.promises.rename(prefsFile + '.tmp', prefsFile)
    } while (prefsDirty)
  } catch {} finally { prefsWriting = false }
}

function mpvBinary() {
  if (process.env.FREEDOOOM_MPV) return process.env.FREEDOOOM_MPV
  if (packaged) {
    if (isWin) return path.join(mpvDir, 'Melora Player.exe')
    if (isMac) return path.join(mpvDir, 'mpv.app', 'Contents', 'MacOS', 'mpv')
    return path.join(mpvDir, 'mpv')
  }
  if (isWin) return path.join(devRoot, 'vendor', 'mpv-win', 'mpv.exe')
  if (isMac) {
    const vendored = path.join(devRoot, 'vendor', 'mpv-mac', 'mpv.app', 'Contents', 'MacOS', 'mpv')
    if (fs.existsSync(vendored)) return vendored
  }
  return 'mpv'
}

// ------------------------------------------------------------------------------------------------- state

let library = null
let engine = null
let player = null
let web = null
let updater = null
let libraryWanted = true      // engine's view: library page visible?
let hideTimer = null
let quitting = false
let resolverState = null      // last resolver event while shown, re-routed when surfaces change

function libraryBounds() {
  if (library && !library.isDestroyed()) {
    const b = library.getNormalBounds ? library.getNormalBounds() : library.getBounds()
    return { x: b.x, y: b.y, width: b.width, height: b.height }
  }
  const area = screen.getPrimaryDisplay().workArea
  return { x: area.x + 40, y: area.y + 40, width: Math.min(1440, area.width - 80), height: Math.min(880, area.height - 80) }
}

function sendLibrary(ev) {
  if (library && !library.isDestroyed()) library.webContents.send('fd-event', ev)
}

function playerShowing() {
  return !!(player && player.active && player.windowShown)
}

function libraryShowing() {
  return !!(library && !library.isDestroyed() && library.isVisible() && !library.isMinimized())
}

function showLibrary() {
  clearTimeout(hideTimer)
  if (!library || library.isDestroyed()) return
  if (!library.isVisible()) library.show()
  if (library.isMinimized()) library.restore()
  library.focus()
  library.webContents.focus()
}

function hideLibraryWhenCovered(waitFor) {
  clearTimeout(hideTimer)
  const hide = () => {
    if (libraryWanted || !library || library.isDestroyed()) return
    // Keep the library up while a dialog or the resolver is still on it.
    if (resolverState && !playerShowing()) return
    if (isMac && library.isFullScreen()) return
    library.hide()
  }
  if (waitFor === 'now') hide()
  else hideTimer = setTimeout(hide, 2600)
}

// ----------------------------------------------------------------------------------------- engine events

function onEngineEvent(ev) {
  switch (ev.event) {
    case 'activity':
      activity?.event(ev.kind, ev.message, ev.data)
      break
    case 'library':
      libraryWanted = !!ev.visible
      if (ev.visible) {
        player?.hide()
        showLibrary()
        sendLibrary({ event: 'library', visible: true })
      } else {
        sendLibrary({ event: 'library', visible: false })
        hideLibraryWhenCovered()
      }
      break
    case 'resolver':
      resolverState = ev.show ? { ...resolverState, ...ev } : null
      routeResolver()
      break
    case 'dialog':
      if (!ev.close) {
        // Dialogs live in the library window; bring it up over a hidden player or website.
        if (!libraryShowing()) showLibrary()
        library?.setAlwaysOnTop(!libraryWanted, 'floating')
      } else {
        library?.setAlwaysOnTop(false)
        if (!libraryWanted && (playerShowing() || web?.siteVisible)) hideLibraryWhenCovered('now')
      }
      sendLibrary(ev)
      break
    case 'toast':
      if (libraryShowing() && libraryWanted) sendLibrary(ev)
      else if (player?.active && player.windowShown) player.notice(player.session, ev.text, 3500)
      else if (!web?.toast(ev.text)) sendLibrary(ev)
      break
    case 'js':
      if (library && !library.isDestroyed()) library.webContents.executeJavaScript(ev.code, false).catch(err => log('js failed: ' + err.message))
      break
    case 'site':
      onSiteEvent(ev)
      break
    case 'probe':
      if (ev.action === 'open') web.openProbe(ev)
      else web.closeProbe(ev)
      break
    case 'play': {
      const geometry = libraryBounds()
      if (resolverState) player.loading({}) // the library overlay stays until the video window is up
      player.play(ev, geometry).catch(err => {
        log('play failed: ' + err.message)
        engine.cmd({ cmd: 'player.error', session: ev.session, reason: 'mpv: ' + err.message })
      })
      break
    }
    case 'mpv':
      if (player.session === ev.session) player.command(ev.args)
      break
    case 'osc':
      player.osc(ev.session, ev.state)
      break
    case 'notice':
      player.notice(ev.session, ev.text, ev.ms)
      break
    case 'stop':
      player.stopSession(ev.session)
      break
    default:
      log('unhandled engine event ' + ev.event)
  }
}

function routeResolver() {
  const ev = resolverState
  if (!ev) {
    sendLibrary({ event: 'resolver', show: false })
    player?.loading({})
    return
  }
  if (!libraryWanted && player?.windowShown) {
    sendLibrary({ event: 'resolver', show: false })
    player.loading({ title: ev.title || '', status: ev.status || '', detail: ev.detail || '', hint: ev.hint || '' })
    return
  }
  if (!libraryShowing()) showLibrary()
  sendLibrary(ev)
}

function onSiteEvent(ev) {
  if (ev.action === 'open') {
    web.openSite(ev, libraryBounds())
    const entry = web.site
    entry.win.once('show', () => { if (!libraryWanted) hideLibraryWhenCovered('now') })
    entry.win.on('closed', () => { if (!libraryWanted && !player?.active) showLibrary() })
    return
  }
  if (ev.action === 'show' && web.site) {
    web.siteAction(ev)
    if (!libraryWanted) hideLibraryWhenCovered('now')
    return
  }
  web.siteAction(ev)
}

// ----------------------------------------------------------------------------------------- player events

function wirePlayer() {
  player.on('tick', tick => engine.cmd(tick))
  player.on('error', (session, reason) => engine.cmd({ cmd: 'player.error', session, reason: String(reason) }))
  player.on('closed', session => {
    engine.cmd({ cmd: 'player.closed', session })
    showLibrary()
  })
  player.on('window-shown', () => {
    if (!libraryWanted) {
      if (resolverState) routeResolver()
      hideLibraryWhenCovered('now')
    }
  })
  player.on('script', (session, args) => {
    const [name, a, b] = args
    switch (name) {
      case 'fd-back':
        engine.cmd({ cmd: 'back' })
        break
      case 'fd-ok':
        engine.cmd({ cmd: 'ok' })
        break
      case 'fd-control':
        engine.cmd({ cmd: 'player.control', session: Number(a) || session, value: String(b || '') })
        break
      case 'fd-next-now':
        engine.cmd({ cmd: 'player.control', session, value: 'next-now' })
        break
      case 'fd-next-cancel':
        engine.cmd({ cmd: 'player.control', session, value: 'next-cancel' })
        break
      default:
        break
    }
  })
}

// ----------------------------------------------------------------------------------------- library window

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase()
  return ({
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.webp': 'image/webp'
  })[ext] || 'application/octet-stream'
}

function buildStaticFileIndex(rootDir) {
  const index = new Map()
  const walk = (dir, prefix) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const ent of entries) {
      const rel = prefix ? prefix + '/' + ent.name : ent.name
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) walk(full, rel)
      else if (ent.isFile()) index.set(rel, full)
    }
  }
  walk(rootDir, '')
  return index
}

let activeOAuthServer = null
let activeOAuthTimer = null

function closeActiveOAuthServer() {
  if (activeOAuthTimer) { clearTimeout(activeOAuthTimer); activeOAuthTimer = null }
  if (activeOAuthServer) { try { activeOAuthServer.close() } catch {} activeOAuthServer = null }
}

function startGoogleOAuthFlow() {
  closeActiveOAuthServer()
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      if (req.method === 'GET' && reqUrl.pathname === '/auth/callback') {
        const html = `<!doctype html><html><head><meta charset="utf-8"><title>Melora Movies Sign-In</title></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#09090B;color:#E4E4E7;font-family:system-ui,-apple-system,sans-serif"><div style="max-width:420px;padding:28px;border-radius:16px;background:#141418;border:1px solid rgba(228,228,231,.16);text-align:center"><h2 style="margin:0 0 10px;color:#fff">Melora Movies</h2><p id="msg" style="margin:0;color:#A1A1AA">Completing Google sign-in…</p></div><script>(async()=>{const h=new URLSearchParams(location.hash.slice(1)),q=new URLSearchParams(location.search),msg=document.getElementById("msg");const err=h.get("error_description")||q.get("error_description")||h.get("error")||q.get("error");const payload=err?{error:err}:{access_token:h.get("access_token")||"",refresh_token:h.get("refresh_token")||"",expires_in:Number(h.get("expires_in")||0),token_type:h.get("token_type")||"bearer"};try{await fetch("/auth/complete",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});msg.textContent=err?("Sign-in failed: "+err):"Signed in! You can close this tab and return to Melora Movies."}catch{msg.textContent="Could not reach Melora Movies app."}})()</script></body></html>`
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(html)
        return
      }
      if (req.method === 'POST' && reqUrl.pathname === '/auth/complete') {
        const chunks = []
        let size = 0
        req.on('data', chunk => {
          size += chunk.length
          if (size > 32768) { req.destroy(); return }
          chunks.push(chunk)
        })
        req.on('end', () => {
          let session = null
          try { session = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {}
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          res.end('{"ok":true}')
          closeActiveOAuthServer()
          if (session && (session.access_token || session.error)) {
            sendLibrary({ type: 'auth-session', payload: session })
            showLibrary()
          }
        })
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeOAuthServer = server
    activeOAuthTimer = setTimeout(closeActiveOAuthServer, 5 * 60 * 1000)
    server.on('error', err => { closeActiveOAuthServer(); reject(err) })
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = addr && typeof addr === 'object' ? addr.port : 0
      if (!port) { closeActiveOAuthServer(); reject(new Error('No loopback port')); return }
      const redirectTo = 'http://127.0.0.1:' + port + '/auth/callback'
      const authUrl = 'https://shayisuhjkpuulmouxju.supabase.co/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(redirectTo)
      shell.openExternal(authUrl).then(() => resolve(), err => { closeActiveOAuthServer(); reject(err) })
    })
  })
}

function registerLibraryProtocol() {
  const staticIndex = buildStaticFileIndex(uiDir)
  protocol.handle('fdapp', async request => {
    const url = new URL(request.url)
    if (url.host !== 'library') return new Response(null, { status: 403 })
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
    if (!rel) rel = 'index.html'
    if (rel === 'activity/status' || rel === 'activity/set') {
      if (rel === 'activity/set') activity?.setEnabled(url.searchParams.get('on') === '1')
      return new Response(JSON.stringify(activity ? activity.status() : {}), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      })
    }
    if (rel === 'update/status') {
      return new Response(JSON.stringify(updater ? updater.status() : {}), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      })
    }
    if (rel === 'update/check') {
      const force = url.searchParams.get('force') === '1'
      if (updater) updater.check(force)
      return new Response(JSON.stringify(updater ? updater.status() : {}), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      })
    }
    if (rel === 'update/install') {
      if (updater) updater.install()
      return new Response(JSON.stringify(updater ? updater.status() : {}), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      })
    }
    if (rel === 'auth/google') {
      try {
        await startGoogleOAuthFlow()
        return new Response(JSON.stringify({ ok: true }), {
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        })
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: 'Could not start Google sign-in.' }), {
          status: 500, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        })
      }
    }
    const file = staticIndex.get(rel)
    if (file) {
      const body = await fs.promises.readFile(file)
      const immutable = rel.startsWith('art/') || rel.startsWith('fonts/') || rel.endsWith('.woff2')
      return new Response(body, {
        headers: {
          'content-type': mimeFor(file),
          'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
          'content-security-policy': "default-src 'self' fdapp:; script-src 'self' fdapp: 'unsafe-inline'; style-src 'self' fdapp: 'unsafe-inline'; img-src 'self' fdapp: https: data: blob:; media-src 'self' fdapp: https: blob:; font-src 'self' fdapp: data:; connect-src 'self' fdapp: http://127.0.0.1:* https:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
        }
      })
    }
    const res = await engine.lib(url.pathname.replace(/^\/+/, '') + url.search)
    return new Response(res.status === 204 ? null : res.body, {
      status: res.status || 200, headers: { 'content-type': res.type, 'cache-control': 'no-store' }
    })
  })
  // The library navigates to freedooom://… for every action (as on Android); swallow and forward them.
  protocol.handle('freedooom', request => {
    forwardNav(request.url)
    return new Response(null, { status: 204 })
  })
}

let lastNav = { url: '', at: 0 }
function forwardNav(url) {
  const now = Date.now()
  if (lastNav.url === url && now - lastNav.at < 300) return
  lastNav = { url, at: now }
  if (url.startsWith('freedooom://exit')) {
    // Desktop: Esc on Home never closes the app; it only leaves full screen.
    if (library?.isFullScreen()) library.setFullScreen(false)
    return
  }
  engine.cmd({ cmd: 'nav', url })
}

function createLibrary() {
  const saved = prefs.get('libraryBounds', null)
  const area = screen.getPrimaryDisplay().workArea
  const opts = {
    width: saved?.width || Math.min(1480, area.width - 60),
    height: saved?.height || Math.min(900, area.height - 60),
    x: saved?.x, y: saved?.y,
    minWidth: 900, minHeight: 560,
    show: false,
    backgroundColor: '#000000',
    title: 'Melora Movies',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload-library.js'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  }
  library = new BrowserWindow(opts)
  if (!isMac) library.setMenuBarVisibility(false)
  if (saved?.maximized) library.maximize()
  library.once('ready-to-show', () => { library.show(); library.focus() })

  const wc = library.webContents
  wc.on('will-navigate', (event, url) => {
    if (url.startsWith('freedooom:')) {
      event.preventDefault()
      forwardNav(url)
    } else if (url !== 'fdapp://library/index.html') {
      event.preventDefault()
      if (/^https:\/\//i.test(url)) shell.openExternal(url)
    }
  })
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  wc.on('render-process-gone', (_e, details) => {
    log('library renderer gone: ' + details.reason)
    if (!quitting) activity?.event('crash', 'Library page crashed: ' + details.reason, { exitCode: details.exitCode })
    if (!quitting) setTimeout(() => wc.reload(), 500)
  })
  wc.on('console-message', ({ level, message, lineNumber, sourceId }) => {
    if (level === 'error' || level === 'warning') log(`library console: ${message} (${sourceId}:${lineNumber})`)
  })
  const saveBounds = () => {
    if (library.isDestroyed() || library.isFullScreen()) return
    const b = library.getNormalBounds()
    prefs.set('libraryBounds', { ...b, maximized: library.isMaximized() })
  }
  library.on('resize', saveBounds)
  library.on('move', saveBounds)
  library.on('close', () => { quitting = true })
  library.on('closed', () => {
    library = null
    app.quit()
  })
  library.loadURL('fdapp://library/index.html')
}

ipcMain.on('fd-cmd', (_e, body) => {
  if (_e.sender !== library?.webContents || _e.senderFrame !== _e.sender.mainFrame) return
  if (['dialog', 'ok', 'back'].includes(body?.cmd)) engine.cmd(body)
})
ipcMain.on('fd-window', (e, action) => {
  if (e.sender !== library?.webContents || e.senderFrame !== e.sender.mainFrame) return
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win) return
  if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen())
  else if (action === 'leave-fullscreen' && win.isFullScreen()) win.setFullScreen(false)
  else if (action === 'minimize') win.minimize()
})
ipcMain.handle('fd-info', e => {
  if (e.sender !== library?.webContents || e.senderFrame !== e.sender.mainFrame) return null
  return { platform: process.platform, version: app.getVersion() }
})
ipcMain.on('fd-site-script', e => { e.returnValue = web ? web.scriptFor(e.sender.id) : '' })

// ------------------------------------------------------------------------------------------------- start

async function fatal(message) {
  if (quitting) return
  quitting = true
  log('fatal: ' + message)
  if (activity) {
    // The error box blocks everything, so give the report a moment to leave first.
    activity.event('crash', message, { where: 'startup or engine' })
    await Promise.race([activity.flush(), new Promise(resolve => setTimeout(resolve, 2500))])
  }
  dialog.showErrorBox('Melora Movies could not start', `${message}\n\nLog file: ${logFile}`)
  app.quit()
}

app.on('second-instance', () => showLibrary())
app.on('activate', () => {
  if (libraryWanted || (!playerShowing() && !web?.siteVisible)) showLibrary()
})
app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => {
  quitting = true
  try { player?.quit() } catch {}
  try { web?.closeAll() } catch {}
  try { engine?.stop() } catch {}
  activity?.write()
})
app.on('will-quit', () => activity?.close())

app.whenReady().then(() => {
  if (isMac) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { label: 'View', submenu: [{ role: 'togglefullscreen' }] },
      { role: 'windowMenu' }
    ]))
  } else {
    Menu.setApplicationMenu(null)
  }
  nativeTheme.themeSource = 'dark'
  log(`Melora Movies ${app.getVersion()} starting (${process.platform}, packaged=${packaged})`)
  activity?.event('app_start', null, {
    ramMb: Math.round(os.totalmem() / 1048576), freeMb: Math.round(os.freemem() / 1048576), abi: process.arch, dev: !packaged
  })
  const dataDir = path.join(userData, 'data')
  fs.mkdirSync(dataDir, { recursive: true })
  engine = new Engine({ resources, devRoot, dataDir, uiDir, log })
  engine.on('event', ev => {
    try { onEngineEvent(ev) } catch (err) { log('event error: ' + (err.stack || err)) }
  })
  engine.on('fatal', err => fatal('The playback engine stopped: ' + err.message))
  engine.start()

  player = new Player({
    mpvPath: mpvBinary(), scriptPath: path.join(mpvDir, 'freedooom.lua'), fontsDir: path.join(uiDir, 'fonts'), prefs, log
  })
  wirePlayer()
  web = new Web({
    engine, preload: path.join(__dirname, 'preload-site.js'), siteScriptPath: path.join(uiDir, 'site.js'),
    icon: iconPath, log, uiDir
  })
  updater = new Updater({
    currentVersion: app.getVersion(),
    log,
    onState: state => {
      if (library && !library.isDestroyed()) {
        library.webContents.executeJavaScript(`window.onUpdateState&&onUpdateState(${JSON.stringify(state)})`).catch(() => {})
      }
    },
    quitApp: () => { quitting = true; app.quit() }
  })
  registerLibraryProtocol()
  createLibrary()
  setTimeout(() => updater.check(false), 3500)
  // Warm mpv up in the background so the first Play starts instantly.
  setTimeout(() => player.ensure(libraryBounds()).catch(err => log('mpv warm-up failed: ' + err.message)), 1500)
})

