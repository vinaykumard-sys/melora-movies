'use strict'
const crypto = require('crypto')
const fs = require('fs')
const https = require('https')
const os = require('os')
const path = require('path')
const { execFile, spawn } = require('child_process')

const FEED_URL = 'https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/update.json'
const ALLOWED_PREFIX = 'https://github.com/vinaykumard-sys/melora-movies/'
const USER_AGENT = 'MeloraMovies-Desktop-Updater/1.0'

function cleanVersion(v) {
  return String(v || '0.0.0').trim().replace(/^v/i, '').split('-')[0] || '0.0.0'
}

function compareVersions(a, b) {
  const pa = cleanVersion(a).split('.').map(n => parseInt(n, 10) || 0)
  const pb = cleanVersion(b).split('.').map(n => parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0
    const vb = pb[i] || 0
    if (va !== vb) return va > vb ? 1 : -1
  }
  return 0
}

function detectAssetKey(platform = process.platform, arch = process.arch, env = process.env) {
  if (platform === 'win32') {
    return env.PORTABLE_EXECUTABLE_FILE ? 'windows-portable' : 'windows-setup'
  }
  if (platform === 'linux') return 'linux'
  if (platform === 'darwin') {
    return arch === 'arm64' ? 'macos-arm64' : 'macos-x64'
  }
  return ''
}

function resolveMacAppBundle(execPath = process.execPath) {
  const match = String(execPath || '').match(/^(.+?\.app)\/Contents\/MacOS\//)
  if (!match) return ''
  const bundle = match[1]
  if (bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) return ''
  return bundle
}

function isAllowedUpdateHost(hostname) {
  const h = String(hostname || '').toLowerCase()
  return h === 'github.com' || h === 'objects.githubusercontent.com' || h === 'release-assets.githubusercontent.com'
}

function requestWithRedirects(rawUrl, hops = 0) {
  return new Promise((resolve, reject) => {
    if (hops > 6) return reject(new Error('Too many redirects'))
    let parsed
    try { parsed = new URL(rawUrl) } catch { return reject(new Error('Invalid update URL')) }
    if (parsed.protocol !== 'https:') return reject(new Error('Refusing non-HTTPS update URL'))
    if (!isAllowedUpdateHost(parsed.hostname)) return reject(new Error('Refusing untrusted update host'))
    const req = https.get(parsed, { headers: { 'User-Agent': USER_AGENT } }, res => {
      const code = res.statusCode || 0
      if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
        res.resume()
        const nextUrl = new URL(res.headers.location, parsed).toString()
        resolve(requestWithRedirects(nextUrl, hops + 1))
        return
      }
      if (code < 200 || code >= 300) {
        res.resume()
        return reject(new Error('HTTP ' + code))
      }
      resolve(res)
    })
    req.setTimeout(20000, () => req.destroy(new Error('Update request timed out')))
    req.on('error', reject)
  })
}

async function fetchJson(url) {
  const res = await requestWithRedirects(url)
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    res.on('data', c => {
      bytes += c.length
      if (bytes > 256 * 1024) {
        res.destroy()
        reject(new Error('Update manifest too large'))
        return
      }
      chunks.push(c)
    })
    res.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (e) { reject(e) }
    })
    res.on('error', reject)
  })
}

async function downloadAndVerify(url, destFile, expectedSha256, onProgress) {
  const res = await requestWithRedirects(url)
  const total = parseInt(res.headers['content-length'] || '0', 10) || 0
  const hash = crypto.createHash('sha256')
  fs.mkdirSync(path.dirname(destFile), { recursive: true })
  const out = fs.createWriteStream(destFile)
  let received = 0
  let lastPct = -1

  await new Promise((resolve, reject) => {
    res.on('data', chunk => {
      hash.update(chunk)
      received += chunk.length
      if (total > 0) {
        const pct = Math.min(99, Math.floor((received * 100) / total))
        if (pct !== lastPct && (pct - lastPct >= 2 || pct === 99)) {
          lastPct = pct
          onProgress(pct)
        }
      }
    })
    res.on('error', err => { out.destroy(); reject(err) })
    out.on('error', err => { res.destroy(); reject(err) })
    out.on('finish', resolve)
    res.pipe(out)
  })

  const actual = hash.digest('hex').toLowerCase()
  if (actual !== expectedSha256.toLowerCase()) {
    try { fs.unlinkSync(destFile) } catch {}
    throw new Error('Update integrity check failed (SHA-256 mismatch)')
  }
}

class Updater {
  constructor({ currentVersion, log, onState, quitApp }) {
    this.currentVersion = cleanVersion(currentVersion)
    this.assetKey = detectAssetKey()
    this.log = log || (() => {})
    this.onState = onState || (() => {})
    this.quitApp = quitApp || (() => {})
    this.state = {
      currentVersion: this.currentVersion,
      state: 'idle',
      available: false,
      version: '',
      notes: '',
      progress: 0,
      error: ''
    }
    this.downloadUrl = ''
    this.expectedSha256 = ''
    this.lastCheckMs = 0
    this.busy = false
  }

  status() {
    return { ...this.state }
  }

  emit(patch) {
    this.state = { ...this.state, ...patch }
    try { this.onState(this.status()) } catch {}
  }

  async check(force = false) {
    const now = Date.now()
    if (!force && this.lastCheckMs > 0 && now - this.lastCheckMs < 15 * 60 * 1000) return this.status()
    if (this.busy) return this.status()
    if (!this.assetKey) return this.status()
    this.busy = true
    this.emit({ state: 'checking', error: '' })
    try {
      const manifest = await fetchJson(FEED_URL)
      const version = cleanVersion(manifest.version)
      const notes = String(manifest.notes || '')
      if (!version) throw new Error('Invalid update manifest')
      const asset = manifest.assets && manifest.assets[this.assetKey]
      if (!asset) {
        const isNewer = compareVersions(version, this.currentVersion) > 0
        this.lastCheckMs = Date.now()
        this.emit({
          available: false,
          version,
          notes,
          state: isNewer ? 'error' : 'up-to-date',
          error: isNewer && force ? 'No automatic update package for this platform yet.' : ''
        })
        return this.status()
      }
      const url = typeof asset.url === 'string' ? asset.url : ''
      const sha256 = typeof asset.sha256 === 'string' ? asset.sha256.trim().toLowerCase() : ''

      if (!url.startsWith(ALLOWED_PREFIX) || !/^[0-9a-f]{64}$/.test(sha256)) {
        throw new Error('Invalid update manifest')
      }
      const isNewer = compareVersions(version, this.currentVersion) > 0
      this.downloadUrl = url
      this.expectedSha256 = sha256
      this.lastCheckMs = Date.now()
      this.emit({
        available: isNewer,
        version,
        notes,
        state: isNewer ? 'available' : 'up-to-date',
        error: ''
      })
    } catch (err) {
      this.log('updater check failed: ' + err.message)
      this.emit({
        state: this.state.available ? 'available' : 'error',
        error: force ? 'Couldn’t check for updates right now.' : ''
      })
    } finally {
      this.busy = false
    }
    return this.status()
  }

  async install() {
    if (this.busy) return this.status()
    if (!this.state.available || !this.downloadUrl || !this.expectedSha256) {
      return this.check(true)
    }
    this.busy = true
    this.emit({ state: 'downloading', progress: 0, error: '' })
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'melora-movies-update-'))
    try {
      const rawName = path.basename(new URL(this.downloadUrl).pathname) || 'melora-update.bin'
      const fileName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'melora-update.bin'
      const destFile = path.join(workDir, fileName)
      const partFile = destFile + '.part'

      await downloadAndVerify(this.downloadUrl, partFile, this.expectedSha256, pct => {
        this.emit({ state: 'downloading', progress: pct })
      })
      this.emit({ state: 'verifying', progress: 100 })
      try { fs.unlinkSync(destFile) } catch {}
      fs.renameSync(partFile, destFile)
      this.emit({ state: 'installing', progress: 100 })

      if (this.assetKey === 'windows-setup') {
        this.applyWindowsSetup(destFile)
      } else if (this.assetKey === 'windows-portable') {
        this.applyWindowsPortable(destFile)
      } else if (this.assetKey === 'linux') {
        await this.applyLinuxTarball(destFile, workDir)
      } else if (this.assetKey === 'macos-arm64' || this.assetKey === 'macos-x64') {
        await this.applyMacDmg(destFile, workDir)
      }
    } catch (err) {
      this.log('updater install failed: ' + err.message)
      this.emit({ state: 'error', error: err.message || 'Update failed. Please try again.' })
    } finally {
      this.busy = false
    }
    return this.status()
  }

  applyWindowsSetup(installerPath) {
    this.log('Launching Windows setup update: ' + installerPath)
    const child = spawn(installerPath, [], { detached: true, stdio: 'ignore' })
    child.unref()
    setTimeout(() => this.quitApp(), 400)
  }

  applyWindowsPortable(newExePath) {
    const targetExe = process.env.PORTABLE_EXECUTABLE_FILE
    if (!targetExe || !path.isAbsolute(targetExe) || !/\.exe$/i.test(targetExe) || /["&|<>^%\r\n]/.test(targetExe)) {
      throw new Error('Invalid portable executable path')
    }
    const stagedExe = targetExe + '.new'
    fs.copyFileSync(newExePath, stagedExe)
    const swapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'melora-swap-'))
    const scriptPath = path.join(swapDir, 'melora-portable-swap.cmd')
    const script = [
      '@echo off',
      'setlocal',
      `set "TARGET=${targetExe}"`,
      `set "STAGED=${stagedExe}"`,
      ':wait',
      'timeout /t 1 /nobreak >nul',
      'move /y "%STAGED%" "%TARGET%" >nul 2>&1',
      'if errorlevel 1 goto wait',
      'start "" "%TARGET%"',
      'del "%~f0"'
    ].join('\r\n')
    fs.writeFileSync(scriptPath, script, 'utf8')
    this.log('Launching Windows portable swapper for: ' + targetExe)
    const child = spawn('cmd.exe', ['/c', scriptPath], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
    setTimeout(() => this.quitApp(), 400)
  }

  async applyLinuxTarball(tarballPath, workDir) {
    const extractDir = path.join(workDir, 'extract-' + Date.now())
    fs.mkdirSync(extractDir, { recursive: true })
    await new Promise((resolve, reject) => {
      execFile('tar', ['-xzf', tarballPath, '-C', extractDir], (err, _out, stderr) => {
        if (err) reject(new Error('Failed to extract update: ' + (stderr || err.message)))
        else resolve()
      })
    })
    const entries = fs.readdirSync(extractDir)
    let installScript = path.join(extractDir, 'install.sh')
    if (!fs.existsSync(installScript)) {
      for (const name of entries) {
        const candidate = path.join(extractDir, name, 'install.sh')
        if (fs.existsSync(candidate)) { installScript = candidate; break }
      }
    }
    if (!fs.existsSync(installScript)) throw new Error('Update package missing install.sh')
    await new Promise((resolve, reject) => {
      execFile('bash', [installScript], (err, _out, stderr) => {
        if (err) reject(new Error('Linux update install failed: ' + (stderr || err.message)))
        else resolve()
      })
    })
    const meloraLauncher = path.join(os.homedir(), '.local', 'bin', 'melora-movies')
    const legacyLauncher = path.join(os.homedir(), '.local', 'bin', 'freedooom')
    const launcher = fs.existsSync(meloraLauncher) ? meloraLauncher : legacyLauncher
    if (fs.existsSync(launcher)) {
      const child = spawn(launcher, [], { detached: true, stdio: 'ignore' })
      child.unref()
    }
    setTimeout(() => this.quitApp(), 400)
  }

  async applyMacDmg(dmgPath, workDir) {
    const appBundle = resolveMacAppBundle(process.execPath)
    let canReplace = false
    if (appBundle && fs.existsSync(appBundle)) {
      try {
        fs.accessSync(path.dirname(appBundle), fs.constants.W_OK)
        canReplace = true
      } catch {}
    }
    if (!canReplace) {
      this.log('Opening verified macOS DMG for manual install: ' + dmgPath)
      await new Promise((resolve, reject) => {
        execFile('open', [dmgPath], (err, _out, stderr) => {
          if (err) reject(new Error('Failed to open update DMG: ' + (stderr || err.message)))
          else resolve()
        })
      })
      this.emit({ state: 'available', progress: 0, error: '' })
      return
    }

    const mountDir = path.join(workDir, 'mnt-' + Date.now())
    fs.mkdirSync(mountDir, { recursive: true })
    await new Promise((resolve, reject) => {
      execFile('hdiutil', ['attach', '-nobrowse', '-noautoopen', '-readonly', '-mountpoint', mountDir, dmgPath], (err, _out, stderr) => {
        if (err) reject(new Error('Failed to mount update DMG: ' + (stderr || err.message)))
        else resolve()
      })
    })
    let srcApp = path.join(mountDir, 'Melora Movies.app')
    if (!fs.existsSync(srcApp)) {
      const found = fs.readdirSync(mountDir).find(name => name.endsWith('.app'))
      if (found) srcApp = path.join(mountDir, found)
    }
    if (!fs.existsSync(srcApp)) {
      execFile('hdiutil', ['detach', mountDir, '-force'], () => {})
      throw new Error('Update DMG missing Melora Movies.app')
    }

    const scriptPath = path.join(workDir, 'melora-mac-swap.sh')
    const script = [
      '#!/usr/bin/env bash',
      'set -eu',
      'APP_PID="$1"',
      'SRC_APP="$2"',
      'DST_APP="$3"',
      'MNT_DIR="$4"',
      'DMG_FILE="$5"',
      'cleanup() {',
      '  hdiutil detach "$MNT_DIR" -force >/dev/null 2>&1 || true',
      '  rmdir "$MNT_DIR" >/dev/null 2>&1 || true',
      '  rm -f "$0"',
      '}',
      'trap cleanup EXIT',
      'for _ in $(seq 1 60); do',
      '  kill -0 "$APP_PID" 2>/dev/null || break',
      '  sleep 0.25',
      'done',
      'STAGE="${DST_APP}.new"',
      'BACKUP="${DST_APP}.old"',
      'rm -rf "$STAGE" "$BACKUP"',
      'ditto "$SRC_APP" "$STAGE"',
      'xattr -dr com.apple.quarantine "$STAGE" >/dev/null 2>&1 || true',
      'mv "$DST_APP" "$BACKUP"',
      'if mv "$STAGE" "$DST_APP"; then',
      '  rm -rf "$BACKUP" "$DMG_FILE"',
      'else',
      '  mv "$BACKUP" "$DST_APP" || true',
      '  exit 1',
      'fi',
      'open -n "$DST_APP"'
    ].join('\n') + '\n'
    fs.writeFileSync(scriptPath, script, { mode: 0o700 })
    this.log('Launching macOS app bundle swapper for: ' + appBundle)
    const child = spawn('bash', [scriptPath, String(process.pid), srcApp, appBundle, mountDir, dmgPath], {
      detached: true,
      stdio: 'ignore'
    })
    child.unref()
    setTimeout(() => this.quitApp(), 400)
  }
}

module.exports = { Updater, FEED_URL, cleanVersion, compareVersions, detectAssetKey, resolveMacAppBundle }
