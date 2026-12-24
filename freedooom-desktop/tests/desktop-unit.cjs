'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { cleanVersion, compareVersions, detectAssetKey, resolveMacAppBundle } = require('../electron/updater')
const { normalizeMacArch } = require('../scripts/build-mac')
const { Player } = require('../electron/player')

// 1. Updater platform & arch asset detection
assert.equal(detectAssetKey('darwin', 'arm64', {}), 'macos-arm64')
assert.equal(detectAssetKey('darwin', 'x64', {}), 'macos-x64')
assert.equal(detectAssetKey('linux', 'x64', {}), 'linux')
assert.equal(detectAssetKey('win32', 'x64', {}), 'windows-setup')
assert.equal(detectAssetKey('win32', 'x64', { PORTABLE_EXECUTABLE_FILE: 'C:\\Melora-Portable.exe' }), 'windows-portable')
assert.equal(detectAssetKey('freebsd', 'x64', {}), '')

// 2. macOS .app bundle resolution (must reject read-only DMG volumes & Gatekeeper translocation)
assert.equal(
  resolveMacAppBundle('/Applications/Melora Movies.app/Contents/MacOS/Melora Movies'),
  '/Applications/Melora Movies.app'
)
assert.equal(
  resolveMacAppBundle('/Users/vinay/Applications/Melora Movies.app/Contents/MacOS/Melora Movies'),
  '/Users/vinay/Applications/Melora Movies.app'
)
assert.equal(
  resolveMacAppBundle('/Volumes/Melora Movies/Melora Movies.app/Contents/MacOS/Melora Movies'),
  ''
)
assert.equal(
  resolveMacAppBundle('/private/var/folders/ab/cdef/T/AppTranslocation/1234/d/Melora Movies.app/Contents/MacOS/Melora Movies'),
  ''
)
assert.equal(resolveMacAppBundle('/usr/bin/electron'), '')

// 3. Version cleaning and semver comparison
assert.equal(cleanVersion('v2.5.0-macos'), '2.5.0')
assert.equal(compareVersions('2.6.0', '2.5.0'), 1)
assert.equal(compareVersions('2.5.0', '2.5.0'), 0)
assert.equal(compareVersions('2.4.9', '2.5.0'), -1)

// 4. macOS arch normalization in build-mac.js
assert.equal(normalizeMacArch('arm64'), 'arm64')
assert.equal(normalizeMacArch('aarch64'), 'arm64')
assert.equal(normalizeMacArch('x64'), 'x64')
assert.equal(normalizeMacArch('x86_64'), 'x64')
assert.equal(normalizeMacArch('amd64'), 'x64')
assert.throws(() => normalizeMacArch('riscv64'), /Unsupported macOS arch/)

// 5. mpv Unix IPC socket path stays safely below macOS 104-byte sun_path limit
const prevTmp = process.env.TMPDIR
try {
  process.env.TMPDIR = '/var/folders/xx/' + 'a'.repeat(85) + '/T'
  const p = new Player({ mpvPath: 'mpv', scriptPath: 'freedooom.lua', fontsDir: '.', prefs: { get: () => true, set: () => {} }, log: () => {} })
  assert.ok(Buffer.byteLength(p.ipcPath) < 96, `ipcPath too long: ${p.ipcPath}`)
} finally {
  if (prevTmp === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = prevTmp
}

// 6. Packaging config & macOS .icns integrity
const desktopRoot = path.join(__dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(desktopRoot, 'package.json'), 'utf8'))
assert.equal(pkg.build.mac.icon, 'build-res/icon.icns')
assert.ok(pkg.build.mac.extraResources.some(r => r.from === 'vendor/mpv-mac/mpv.app' && r.to === 'mpv/mpv.app'))
assert.ok(pkg.build.mac.extraResources.some(r => r.from === 'build/jre-mac' && r.to === 'jre'))
assert.ok(pkg.build.win.extraResources.some(r => r.from === 'build/jre' && r.to === 'jre'))
const icns = fs.readFileSync(path.join(desktopRoot, 'build-res', 'icon.icns'))
assert.equal(icns.subarray(0, 4).toString('ascii'), 'icns')
assert.equal(icns.readUInt32BE(4), icns.length)

// 7. Activity log: consent first, nothing lost, no stream addresses, off means off
;(async () => {
  const os = require('node:os')
  const zlib = require('node:zlib')
  const { Activity, clean } = require('../electron/activity')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lagoon-activity-'))
  const sent = []
  let answer = 200
  const post = async (_url, { body }) => { sent.push(JSON.parse(zlib.gunzipSync(body))); return { status: answer } }
  const open = () => new Activity({ dir, platform: 'linux', version: '1', endpoint: 'http://x', post })
  const queued = () => fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).length

  assert.equal(clean('GET https://u:pw@cdn.example.com/a/b?sig=SECRET now', 99), 'GET https://cdn.example.com/… now')
  assert.equal(clean(path.join(os.homedir(), 'x'), 99), path.join('~', 'x'))

  let log = open()
  const { code, asked } = log.status()
  assert.equal(asked, false)
  log.event('play', null, { title: 'Dune', nothing: null })
  log.event('error', 'https://cdn.example.com/t/SECRET')
  log.event('progress', null, { position: 1 })
  log.event('progress', null, { position: 2 }) // throttled
  log.event('progress', null, { position: 3, stopped: true })
  await log.flush()
  assert.equal(sent.length, 0, 'uploaded before the viewer answered')
  log.event('crash', 'boom')
  assert.ok(fs.readFileSync(path.join(dir, 'current.jsonl'), 'utf8').includes('boom'))
  log.close()

  log = open() // next launch
  assert.equal(log.status().code, code)
  answer = 503
  log.setEnabled(true)
  await log.flush()
  assert.equal(queued(), 1, 'a refused batch must stay queued')
  sent.length = 0
  answer = 200
  log.retryAt = 0
  await log.flush()
  assert.equal(queued(), 0)
  assert.deepEqual(sent[0].events.map(e => e.k), ['play', 'error', 'progress', 'progress', 'crash'])
  assert.deepEqual(sent[0].events.map(e => e.n), [1, 2, 3, 4, 5])
  assert.ok(sent[0].events.every(e => e.p === sent[0].events[0].p && e.p))
  assert.ok(!JSON.stringify(sent).includes('SECRET'))

  for (let i = 0; i < 450; i++) log.line('line ' + i)
  sent.length = 0
  await log.flush()
  assert.equal(sent.reduce((n, b) => n + b.events.length, 0), 450)
  assert.ok(sent.every(b => b.events.length <= 200))

  sent.length = 0
  log.event('log', 'held')
  log.setEnabled(false)
  log.event('error', 'after off')
  await log.flush()
  log.close()
  assert.equal(sent.length + queued(), 0, 'kept or sent events after being turned off')
  log = open()
  assert.deepEqual([log.status().enabled, log.status().asked], [false, true])
  log.close()
  fs.rmSync(dir, { recursive: true })
  console.log('Desktop macOS, updater & activity log unit checks passed')
})().catch(err => { console.error(err); process.exit(1) })
