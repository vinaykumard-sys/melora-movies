// Smooth, universal TV remote navigation for provider-owned players and settings.
// Moves focus cleanly between the site's own controls without replacing the video or menus.
(() => {
  if (window.freedooomRemote) return

  const BASE_CONTROLS = [
    'button', 'a[href]', '[role="button"]', '[role="option"]', '[role^="menuitem"]',
    '[role="switch"]', '[role="radio"]', '[role="tab"]', '[role="slider"]',
    'input[type="checkbox"]', 'input[type="radio"]', 'input[type="range"]', 'select',
    '[tabindex="0"]',
    'media-play-button', 'media-seek-backward-button', 'media-seek-forward-button',
    'media-mute-button', 'media-fullscreen-button', 'media-captions-button',
    'media-pip-button', 'media-playback-rate-button', 'media-rendition-menu-button',
    'media-audio-track-menu-button', 'media-airplay-button', 'media-cast-button',
    '.art-control-setting', '.art-setting-item', '.art-control',
    '.jw-icon-settings', '.jw-option', '.jw-settings-submenu-button',
    '.vjs-menu-item', '.vjs-control', '.plyr__control',
    '.shaka-overflow-button', '.shaka-settings-menu button'
  ].join(',')

  const MENU_EXTRA_CONTROLS = BASE_CONTROLS + ',[data-value],[data-quality],[data-track],[data-lang],[data-server],[data-source],[data-speed],li[onclick],div[onclick],.cursor-pointer'

  const MENUS = [
    'dialog[open]', '[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[role="listbox"]',
    '[aria-modal="true"]', '[data-popup]', '[data-radix-popper-content-wrapper]', '[data-floating-ui-portal]',
    '[data-state="open"][role]', '[data-open][role]',
    '.player .panel', '.player .menu', '.lb-menu', '.art-setting-panel.art-current',
    '.plyr__menu__container', '.vjs-menu-content', '.jw-settings-content',
    '.shaka-settings-menu', '.shaka-overflow-menu', '.vp-panel-body',
    '.settings-panel', '.quality-menu', '.audio-menu', '.subtitle-menu',
    '[class*="settings-panel"]', '[class*="quality-menu"]', '[class*="audio-menu"]',
    '[class*="subtitle-menu"]', '[class*="server-menu"]', '[class*="dropdown-menu"]',
    '[class*="popover"]', '.unified-server-menu'
  ].join(',')

  const PLAYER_ROOTS = '.video-js,.plyr,.art-video-player,.jwplayer,.shaka-video-container,media-controller,.player,[data-player]'

  const PATTERNS = {
    Subtitles: /^(?:(?:open|select|closed|toggle|show|hide) )?(?:subtitles?|captions?|cc|subtitle settings?)\b/i,
    Audio: /^(?:(?:select|change) )?(?:audio(?: tracks?)?|dub(?:bing)?|languages?|soundtrack|voice)\b/i,
    Quality: /^(?:(?:video|hq|change|select) )?(?:quality|resolution|bitrate)\b/i,
    Servers: /^(?:(?:select|change|switch) )?(?:servers?|sources?|providers?|mirrors?|players?)\b/i,
    Music: /^(?:music|ambient|soundtrack|ost)\b/i,
    Settings: /^(?:(?:playback|player|video|open|show|hide) )?(?:settings?|preferences?|options?)\b/i
  }

  const ONBOARDING_RE = /^(?:continue(?:\s+to\s+\S+)?|got it|accept|agree|i understand|dismiss|enter|proceed)$/i
  const PLAY_CTA_RE = /^(?:(?:movie|film)\s+)?(?:watch now|play movie|watch movie|start watching|play now|play)$/i
  const BACK_HOME_RE = /back to (?:home|movies|browse|catalog|library)|^(?:go home|home|exit player)$/i
  const CLOSE_RE = /^close(?: overlay| menu| settings| dialog| modal| panel| music)?$/i
  const SUBMENU_BACK_RE = /^(?:go\s+)?(?:back|previous|return)(?:\s+to\s+(?:settings|menu))?$/i
  const UTILITY_OPTION_RE = /^(?:customize|appearance|caption style|subtitle style|subtitle settings|upload(?: subtitles?)?|reset)$/i
  const TRANSPORT_RE = /^(?:seek|timeline|progress|play|pause|play\/pause|play or pause|back 10(?: seconds|s)?|forward 10(?: seconds|s)?|full ?screen|exit full ?screen)$/i
  const SKIP_TOOLBAR_RE = /back to (?:home|movies|browse|catalog|library)|^(?:go back|back|seek|timeline|progress|instagram|twitter|facebook|tiktok|discord|reddit|imdb|share|official website|comments?|watch together|download|cast(?: to (?:a )?device)?|picture[- ]in[- ]picture|pip)$/i

  // --- Passive HLS / MP4 / Subtitle / JSON API sniffer (catches proxy URLs & multi-audio manifests without a JS bridge) ---
  const MEDIA_NOISE_RE = /(?:doubleclick|googlesyndication|adsystem|analytics|telemetry|thumb|thumbnail|sprite|storyboard|preview|trailer|teaser|poster|banner|logo|preroll|vast|vmap|(?:^|[/\\_-])(?:audio|sub|subs|subtitle|subtitles|caption|captions)(?:[_\-.][^/]*)?\.m3u8(?:[?#].*)?$|\.(?:ts|m4s|jpg|jpeg|png|webp|gif|svg|woff2?|css|js)(?:[?#].*)?$)/i
  const MEDIA_URL_RE = /(?:\.(?:m3u8|mpd|mp4|mkv|webm)(?:[?#].*)?$|[?&](?:type|format|mime)=(?:m3u8|hls|mp4|dash)\b)/i
  const SUB_URL_RE = /(?:\.(?:vtt|srt)(?:[?#].*)?$|[?&](?:format|type)=(?:vtt|srt)\b)/i
  const JSON_SKIP_RE = /(?:themoviedb\.org\/3\/|\/(?:images|videos|credits|recommendations|similar|reviews|keywords|title-art)\b)/i
  const capturedMedia = []
  const seenMedia = new Set()

  function resolveUrl(raw, base) {
    if (!raw || typeof raw !== 'string') return ''
    try { return new URL(raw, base || location.href).href } catch { return '' }
  }

  function isHttpsUrl(u) {
    return typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(u) && u.length <= 4096
  }

  function isDescendantWindow(win) {
    if (!win || win === window) return win === window
    try {
      let cur = win
      for (let i = 0; i < 10 && cur; i++) {
        if (cur === window) return true
        if (cur.parent === cur) break
        cur = cur.parent
      }
    } catch {}
    return false
  }

  function recordMedia(url, kind, hls, playlist, extra) {
    if (kind === 'meta') {
      const origLang = extra && extra.origLang
      if (!origLang || seenMedia.has('meta:' + origLang)) return
      seenMedia.add('meta:' + origLang)
      const item = { kind: 'meta', origLang }
      if (window === window.top) capturedMedia.push(item)
      else try { window.top.postMessage({ freedooomMedia: item }, '*') } catch {}
      return
    }
    if (!isHttpsUrl(url)) return
    if (seenMedia.has(url)) return
    if (kind === 'sub') {
      if (/(?:thumb|thumbnail|sprite|storyboard|preview|chapters?|bif)/i.test(url)) return
    } else if (MEDIA_NOISE_RE.test(url)) {
      return
    }
    seenMedia.add(url)
    const item = { url, kind, hls: !!hls, referer: location.href }
    if (playlist && typeof playlist === 'string' && playlist.includes('#EXTM3U')) {
      item.playlist = playlist.slice(0, 32768)
    }
    if (extra) {
      if (extra.langHint) item.langHint = String(extra.langHint).slice(0, 48)
      if (extra.heightHint > 0) item.heightHint = extra.heightHint | 0
      if (extra.subLang) item.subLang = String(extra.subLang).slice(0, 16)
      if (extra.subLabel) item.subLabel = String(extra.subLabel).slice(0, 64)
    }
    if (window === window.top) {
      capturedMedia.push(item)
    } else {
      try { window.top.postMessage({ freedooomMedia: item }, '*') } catch {}
    }
  }

  if (window === window.top) {
    addEventListener('message', e => {
      if (!e || typeof e.origin !== 'string' || !e.origin.startsWith('https://')) return
      if (!isDescendantWindow(e.source)) return
      const item = e.data && e.data.freedooomMedia
      if (!item || typeof item !== 'object') return
      if (item.kind === 'meta') {
        if (typeof item.origLang !== 'string' || item.origLang.length < 2 || item.origLang.length > 20) return
        const key = 'meta:' + item.origLang
        if (!seenMedia.has(key)) {
          seenMedia.add(key)
          capturedMedia.push({ kind: 'meta', origLang: item.origLang })
        }
        return
      }
      if ((item.kind !== 'stream' && item.kind !== 'sub') || !isHttpsUrl(item.url)) return
      if (seenMedia.has(item.url)) return
      seenMedia.add(item.url)
      const clean = { url: item.url, kind: item.kind, hls: !!item.hls, referer: isHttpsUrl(item.referer) ? item.referer : location.href }
      if (typeof item.playlist === 'string' && item.playlist.includes('#EXTM3U')) clean.playlist = item.playlist.slice(0, 32768)
      if (item.langHint) clean.langHint = String(item.langHint).slice(0, 48)
      if (item.heightHint > 0) clean.heightHint = item.heightHint | 0
      if (item.subLang) clean.subLang = String(item.subLang).slice(0, 16)
      if (item.subLabel) clean.subLabel = String(item.subLabel).slice(0, 64)
      capturedMedia.push(clean)
    })
  }

  function parseHeightHint(val) {
    if (typeof val === 'number' && val >= 240 && val <= 4320) return val
    if (typeof val === 'string') {
      const m = val.match(/\b(2160|1440|1080|720|540|480|360)p?\b/i)
      if (m) return parseInt(m[1], 10)
      if (/\b(?:4k|uhd)\b/i.test(val)) return 2160
    }
    return 0
  }

  function extractJsonMedia(finalUrl, text) {
    if (!text || text.length > 262144 || JSON_SKIP_RE.test(finalUrl)) return
    const trimmed = text.trimStart()
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return
    let data
    try { data = JSON.parse(trimmed) } catch { return }
    if (!data || typeof data !== 'object') return
    const root = (data.meta && typeof data.meta === 'object') ? data.meta : data
    const looksLikeMediaMeta = !!(root.imdb_id || root.moviedb_id || root.tmdb_id || root.title || root.name || data.meta)
    const origLang = root.original_language || data.original_language || (looksLikeMediaMeta ? root.lang : '')
    if (typeof origLang === 'string' && origLang.length >= 2 && origLang.length <= 20) {
      recordMedia('', 'meta', false, '', { origLang })
    }
    for (const key of ['bigbangUrl', 'bigbangFallback', 'evionUrl', 'vexonUrl', 'selfhostUrl']) {
      const u = resolveUrl(root[key], finalUrl)
      if (u) recordMedia(u, 'stream', /\.m3u8(?:[?#]|$)/i.test(u) || /\/hls\//i.test(u))
    }
    if (data.found === true && typeof data.url === 'string') {
      const u = resolveUrl(data.url, finalUrl)
      if (u && (MEDIA_URL_RE.test(u) || /\/hls\//i.test(u))) {
        recordMedia(u, 'stream', /\.m3u8(?:[?#]|$)/i.test(u))
      }
    }
    for (const subKey of ['bigbangSubtitles', 'subtitles']) {
      const list = root[subKey] || data[subKey]
      if (Array.isArray(list)) {
        for (const s of list) {
          if (!s || typeof s !== 'object') continue
          const u = resolveUrl(s.url || s.file, finalUrl)
          if (u) recordMedia(u, 'sub', false, '', { subLang: s.lang || s.language || '', subLabel: s.label || s.name || '' })
        }
      }
    }
    for (const arrKey of ['orionStreams', 'streams', 'sources']) {
      const list = root[arrKey] || data[arrKey]
      if (!Array.isArray(list) || !list.length) continue
      const multi = list.length > 1
      for (const s of list) {
        if (!s || typeof s !== 'object') continue
        const raw = s.proxyUrl || s.url || s.file || ''
        const u = resolveUrl(raw, finalUrl)
        if (!u) continue
        const typeStr = String(s.type || '').toLowerCase()
        const isHls = typeStr === 'hls' || /\.m3u8(?:[?#]|$)/i.test(u) || /\/proxy\?u=|\/api\/c\?/i.test(u)
        const hHint = parseHeightHint(s.maxRes || s.height || s.quality || data.maxRes || data.quality)
        const explicitLang = s.lang || s.language || ''
        const rawName = String(s.name || s.label || '').trim()
        // Only trust item.name as a language hint when multi-dub list (e.g. Orion) or non-generic label
        let langHint = explicitLang
        if (!langHint && rawName) {
          const clean = rawName.replace(/^orion\s*[·\-:]\s*/i, '').trim()
          if (multi || (clean && !/^(?:default|original|auto|english|hd|sd|4k|main|server\s*\d*)$/i.test(clean))) {
            langHint = clean
          }
        }
        recordMedia(u, 'stream', isHls, '', { langHint, heightHint: hHint })
      }
    }
  }

  function classifyResponse(url, ct, body) {
    if (!url || !/^https?:\/\//i.test(url)) return
    const type = (ct || '').toLowerCase()
    const head = (body || '').trimStart()
    if (type.includes('text/vtt') || type.includes('subrip') || SUB_URL_RE.test(url)) {
      recordMedia(url, 'sub', false)
      return
    }
    if (type.includes('mpegurl') || head.startsWith('#EXTM3U')) {
      recordMedia(url, 'stream', true, head.startsWith('#EXTM3U') ? body : '')
      return
    }
    if (type.includes('json') && body) {
      extractJsonMedia(url, body)
      return
    }
    if (type.includes('dash+xml') || type.includes('video/mp4') || type.includes('video/webm') || MEDIA_URL_RE.test(url)) {
      recordMedia(url, 'stream', /\.m3u8(?:[?#]|$)/i.test(url))
    }
  }

  try {
    const origFetch = window.fetch
    if (typeof origFetch === 'function') {
      window.fetch = function (...args) {
        const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || ''
        return origFetch.apply(this, args).then(res => {
          try {
            const finalUrl = res.url || reqUrl
            const ct = res.headers && res.headers.get ? (res.headers.get('content-type') || '') : ''
            const ctl = ct.toLowerCase()
            if (ctl.includes('mpegurl') || /\.m3u8(?:[?#]|$)/i.test(finalUrl)) {
              const clone = res.clone()
              clone.text().then(txt => classifyResponse(finalUrl, ct, txt)).catch(() => classifyResponse(finalUrl, ct, ''))
            } else if (ctl.includes('json') && !JSON_SKIP_RE.test(finalUrl)) {
              const clone = res.clone()
              clone.text().then(txt => extractJsonMedia(finalUrl, txt)).catch(() => {})
            } else if (ctl.includes('text/vtt') || ctl.includes('subrip') || ctl.includes('dash+xml') ||
                ctl.includes('video/') || MEDIA_URL_RE.test(finalUrl) || SUB_URL_RE.test(finalUrl)) {
              classifyResponse(finalUrl, ct, '')
            } else if (!MEDIA_NOISE_RE.test(finalUrl) && (ctl.includes('text/plain') || ctl.includes('octet-stream') || ctl === '')) {
              const clone = res.clone()
              clone.text().then(txt => {
                if (txt && txt.trimStart().startsWith('#EXTM3U')) classifyResponse(finalUrl, ct, txt)
              }).catch(() => {})
            }
          } catch {}
          return res
        })
      }
    }
    const origOpen = XMLHttpRequest.prototype.open
    const origSend = XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__fdUrl = typeof url === 'string' ? url : String(url || '')
      return origOpen.call(this, method, url, ...rest)
    }
    XMLHttpRequest.prototype.send = function (...args) {
      this.addEventListener('load', () => {
        try {
          const finalUrl = this.responseURL || this.__fdUrl || ''
          const ct = this.getResponseHeader('content-type') || ''
          let body = ''
          if ((!this.responseType || this.responseType === 'text') && typeof this.responseText === 'string') {
            body = this.responseText.slice(0, ct.toLowerCase().includes('json') ? 262144 : 32768)
          }
          classifyResponse(finalUrl, ct, body)
        } catch {}
      })
      return origSend.apply(this, args)
    }
  } catch {}

  // --- Fast Shadow-DOM aware queries ---
  function queryAll(root, selector) {
    const out = []
    const seen = new Set()
    function scan(node) {
      if (!node || !node.querySelectorAll) return
      const found = node.querySelectorAll(selector)
      for (let i = 0; i < found.length; i++) {
        const el = found[i]
        if (!seen.has(el)) { seen.add(el); out.push(el) }
      }
      const all = node.querySelectorAll('*')
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) scan(all[i].shadowRoot)
      }
    }
    scan(root)
    return out
  }

  function deepActive() {
    let el = document.activeElement
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement
    return el
  }

  function containsDeep(root, node) {
    if (!root || !node) return false
    if (root.contains && root.contains(node)) return true
    let cur = node
    while (cur) {
      if (cur === root) return true
      cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null
    }
    return false
  }

  function isOwnUi(el) {
    return !!(el && (el.dataset?.freedooomUi || el.closest?.('[data-freedooom-ui]')))
  }

  function visible(b, allowOffscreen = false) {
    if (!b || isOwnUi(b)) return false
    if (b.matches?.(':disabled,[aria-disabled="true"]') || b.disabled) return false
    if (b.closest?.('[hidden],[inert],[aria-hidden="true"],[data-state="closed"],.shaka-hidden')) return false
    const r = b.getBoundingClientRect()
    if (r.width < 6 || r.height < 6) return false
    if (!allowOffscreen && (r.right <= 2 || r.left >= innerWidth - 2 || r.bottom <= 2 || r.top >= innerHeight - 2)) {
      return false
    }
    if (b.checkVisibility) {
      if (!b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
    } else {
      for (let node = b; node && node.nodeType === 1; node = node.parentElement) {
        const st = getComputedStyle(node)
        if (st.visibility === 'hidden' || st.display === 'none' || parseFloat(st.opacity) < 0.05) return false
      }
    }
    const st = getComputedStyle(b)
    if (st.pointerEvents === 'none') return false
    // Exclude horizontally slid-away carousel submenu panes (e.g. Base UI / Plyr overflow-x: hidden)
    if (allowOffscreen) {
      for (let anc = b.parentElement; anc && anc !== document.body && anc !== document.documentElement; anc = anc.parentElement) {
        const ast = getComputedStyle(anc)
        if (ast.overflowX === 'hidden' || ast.overflowX === 'clip') {
          const ar = anc.getBoundingClientRect()
          if (ar.width > 0 && (r.right <= ar.left + 2 || r.left >= ar.right - 2)) return false
        }
      }
    }
    return true
  }

  function buttons(root, inMenu = false) {
    const raw = queryAll(root, inMenu ? MENU_EXTRA_CONTROLS : BASE_CONTROLS)
      .filter(b => {
        if (!visible(b, inMenu)) return false
        if (b.tagName === 'MEDIA-CONTROLLER' || b.querySelector?.('video,iframe')) return false
        return true
      })
    if (raw.length < 2) return raw
    // Deduplicate nested interactive wrappers so D-pad never gets stuck on parent + child.
    const set = new Set(raw)
    return raw.filter(el => {
      if (el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'INPUT' || el.tagName === 'SELECT') return true
      for (const other of raw) {
        if (other !== el && el.contains(other)) return false
      }
      return set.has(el)
    })
  }

  function inferIconLabel(b) {
    const tag = (b.tagName || '').toLowerCase()
    if (tag === 'media-play-button') return 'Play / Pause'
    if (tag === 'media-seek-backward-button') return 'Back 10s'
    if (tag === 'media-seek-forward-button') return 'Forward 10s'
    if (tag === 'media-mute-button') return 'Mute'
    if (tag === 'media-fullscreen-button') return 'Fullscreen'
    if (tag === 'media-captions-button') return 'Subtitles'
    if (tag === 'media-playback-rate-button') return 'Speed'
    if (tag === 'media-rendition-menu-button') return 'Quality'
    if (tag === 'media-audio-track-menu-button') return 'Audio'
    const path = b.querySelector?.('svg path')?.getAttribute('d') || ''
    if (path.startsWith('M48.4,24.2c0-1') || path.startsWith('M9.671 4.136')) return 'Settings'
    if (path.startsWith('M25.5,6H5.5A2.')) return 'Subtitles'
    if (path.startsWith('M9 18V5l12-2v13')) return 'Music'
    if (path.startsWith('M73 39c-14.8')) return 'Play / Pause'
    if (path.startsWith('M13.6667 12.3333L9')) return 'Back 10s'
    if (path.startsWith('M11.3333 12.3333L16')) return 'Forward 10s'
    if (path.startsWith('M32 32C14.3 32')) return 'Fullscreen'
    const cls = typeof b.className === 'string' ? b.className : ''
    if (/\b(?:gear|setting)\b/i.test(cls)) return 'Settings'
    if (/\b(?:cc|sub|caption)\b/i.test(cls)) return 'Subtitles'
    if (/\b(?:fs|fullscreen)\b/i.test(cls)) return 'Fullscreen'
    if (/\b(?:mute|vol)\b/i.test(cls)) return 'Mute'
    if (/\b(?:play|pause)\b/i.test(cls)) return 'Play / Pause'
    if (/\b(?:back10|rewind)\b/i.test(cls)) return 'Back 10s'
    if (/\b(?:fwd10|forward)\b/i.test(cls)) return 'Forward 10s'
    return ''
  }

  function label(b) {
    if (!b) return ''
    const raw = (
      b.getAttribute?.('aria-label') ||
      b.title ||
      b.getAttribute?.('data-tooltip') ||
      b.getAttribute?.('data-label') ||
      b.innerText?.trim() ||
      b.getAttribute?.('data-plyr') ||
      inferIconLabel(b) ||
      ''
    ).trim().replace(/\s+/g, ' ')
    return raw
  }

  const isPStream = () => location.hostname === 'catflix.mov' ||
    !!document.getElementById('video-element') ||
    !!document.querySelector('a.tabbable, button.tabbable')

  const video = () => queryAll(document, 'video')
    .filter(v => visible(v, true))
    .sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight))[0]

  const playerRoot = v => v?.closest?.(PLAYER_ROOTS) || document

  const matches = (b, kind) => !!PATTERNS[kind]?.test(label(b))
  const track = b => ['Quality', 'Audio', 'Subtitles', 'Servers'].some(kind => matches(b, kind))
  const combined = b => /audio\s*(?:&|and)\s*(?:subtitles|captions)/i.test(label(b))

  // --- GPU-composited Focus Ring, Icon Label Pill, and Transient HUD ---
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  let ringEl, tagEl, hudEl, hudTimer, ringRaf, pressTimer

  function ensureUi() {
    const host = document.body || document.documentElement
    if (!host) return false
    if (!ringEl || !ringEl.isConnected) {
      ringEl = document.createElement('div')
      ringEl.dataset.freedooomUi = '1'
      ringEl.style.cssText = [
        'position:fixed', 'top:0', 'left:0', 'pointer-events:none', 'z-index:2147483646',
        'box-sizing:border-box', 'border:2.5px solid #ffffff', 'border-radius:10px',
        'box-shadow:0 0 0 2px rgba(0,0,0,0.85),0 6px 18px rgba(0,0,0,0.55)',
        'opacity:0',
        reducedMotion()
          ? 'transition:none'
          : 'transition:transform 120ms cubic-bezier(0.2,0,0,1),width 120ms cubic-bezier(0.2,0,0,1),height 120ms cubic-bezier(0.2,0,0,1),border-radius 120ms cubic-bezier(0.2,0,0,1),opacity 100ms cubic-bezier(0.2,0,0,1)'
      ].join(';')
      host.appendChild(ringEl)
    }
    if (!tagEl || !tagEl.isConnected) {
      tagEl = document.createElement('div')
      tagEl.dataset.freedooomUi = '1'
      tagEl.style.cssText = [
        'position:fixed', 'top:0', 'left:0', 'pointer-events:none', 'z-index:2147483647',
        'padding:5px 12px', 'border-radius:999px', 'background:rgba(18,18,18,0.94)',
        'color:#ffffff', 'border:1px solid rgba(255,255,255,0.16)', 'box-shadow:0 8px 24px rgba(0,0,0,0.55)',
        'font:600 13px/1.25 "Inter",system-ui,-apple-system,sans-serif', 'letter-spacing:-0.01em',
        'white-space:nowrap', 'max-width:260px', 'overflow:hidden', 'text-overflow:ellipsis',
        'opacity:0',
        reducedMotion() ? 'transition:none' : 'transition:transform 120ms cubic-bezier(0.2,0,0,1),opacity 100ms cubic-bezier(0.2,0,0,1)'
      ].join(';')
      host.appendChild(tagEl)
    }
    if (!hudEl || !hudEl.isConnected) {
      hudEl = document.createElement('div')
      hudEl.dataset.freedooomUi = '1'
      hudEl.style.cssText = [
        'position:fixed', 'top:24px', 'left:50%', 'transform:translate3d(-50%,-8px,0)',
        'pointer-events:none', 'z-index:2147483647', 'padding:9px 20px', 'border-radius:999px',
        'background:rgba(18,18,18,0.94)', 'color:#ffffff',
        'border:1px solid rgba(255,255,255,0.16)', 'box-shadow:0 10px 30px rgba(0,0,0,0.55)',
        'font:600 14.5px/1.25 "Inter",system-ui,-apple-system,sans-serif', 'letter-spacing:-0.01em', 'font-variant-numeric:tabular-nums',
        'white-space:nowrap', 'opacity:0',
        reducedMotion() ? 'transition:none' : 'transition:transform 140ms cubic-bezier(0.2,0,0,1),opacity 140ms cubic-bezier(0.2,0,0,1)'
      ].join(';')
      host.appendChild(hudEl)
    }
    return true
  }

  function showHud(text, duration = 1200) {
    if (!text || !ensureUi()) return
    hudEl.textContent = text
    hudEl.style.opacity = '1'
    hudEl.style.transform = 'translate3d(-50%,0,0)'
    clearTimeout(hudTimer)
    hudTimer = setTimeout(() => {
      if (!hudEl) return
      hudEl.style.opacity = '0'
      hudEl.style.transform = 'translate3d(-50%,-8px,0)'
    }, duration)
  }

  function hideRing() {
    if (ringRaf) { cancelAnimationFrame(ringRaf); ringRaf = 0 }
    if (ringEl) ringEl.style.opacity = '0'
    if (tagEl) tagEl.style.opacity = '0'
  }

  function positionRing(b, showTag) {
    if (!b || !b.isConnected || !visible(b, true)) { hideRing(); return }
    if (!ensureUi()) return
    const r = b.getBoundingClientRect()
    if (r.width < 4 || r.height < 4) { hideRing(); return }
    const pad = 3
    const x = Math.max(2, r.left - pad)
    const y = Math.max(2, r.top - pad)
    const w = Math.min(innerWidth - 4, r.width + pad * 2)
    const h = Math.min(innerHeight - 4, r.height + pad * 2)
    const st = getComputedStyle(b)
    const br = parseFloat(st.borderRadius) || 8
    ringEl.style.width = Math.round(w) + 'px'
    ringEl.style.height = Math.round(h) + 'px'
    ringEl.style.borderRadius = Math.min(Math.round(br + 3), Math.round(Math.min(w, h) / 2)) + 'px'
    ringEl.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0)`
    ringEl.style.opacity = '1'

    const hasVisibleText = !!(b.innerText && b.innerText.trim().length > 1)
    const lbl = label(b)
    if (showTag && lbl && !hasVisibleText) {
      tagEl.textContent = lbl.slice(0, 36)
      const tagW = Math.min(260, lbl.length * 8 + 24)
      const tx = Math.max(8, Math.min(innerWidth - tagW - 8, x + w / 2 - tagW / 2))
      const ty = y > 40 ? y - 32 : Math.min(innerHeight - 34, y + h + 8)
      tagEl.style.transform = `translate3d(${Math.round(tx)}px,${Math.round(ty)}px,0)`
      tagEl.style.opacity = '1'
    } else {
      tagEl.style.opacity = '0'
    }
  }

  function pulseRing() {
    if (!ringEl || ringEl.style.opacity !== '1' || reducedMotion()) return
    clearTimeout(pressTimer)
    ringEl.style.boxShadow = '0 0 0 3px #ffffff,0 0 0 5px rgba(229,9,20,0.85)'
    pressTimer = setTimeout(() => {
      if (ringEl) ringEl.style.boxShadow = '0 0 0 2px rgba(0,0,0,0.85),0 6px 18px rgba(0,0,0,0.55)'
    }, 115)
  }

  function startRingTrack() {
    if (ringRaf) cancelAnimationFrame(ringRaf)
    let lastSig = ''
    let frames = 0
    function step() {
      if (!selected || !selected.isConnected) { hideRing(); return }
      const r = selected.getBoundingClientRect()
      const sig = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`
      if (sig !== lastSig) {
        lastSig = sig
        positionRing(selected, !!toolbar || pageMode)
      }
      if (++frames < 24) ringRaf = requestAnimationFrame(step)
      else ringRaf = 0
    }
    ringRaf = requestAnimationFrame(step)
  }

  // --- Menu & Sheet Discovery ---
  let dynamicMenu = null

  function sheet() {
    const pstream = isPStream()
    const close = buttons(document, true).find(b => CLOSE_RE.test(label(b)))
    for (let node = close?.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      if (node.querySelector('video,iframe')) break
      const items = buttons(node, true)
      if (items.some(b => BACK_HOME_RE.test(label(b)))) break
      if (items.some(b => b !== close && label(b) && (pstream || track(b)))) return node
    }
    return null
  }

  function menu() {
    if (dynamicMenu && dynamicMenu.isConnected && visible(dynamicMenu, true) &&
        !dynamicMenu.querySelector('video,iframe') && buttons(dynamicMenu, true).length) {
      return dynamicMenu
    }
    dynamicMenu = null
    if (findOnboardingButton()) return null
    const panel = queryAll(document, MENUS).reverse().find(b =>
      visible(b, true) && !b.querySelector('video,iframe') && buttons(b, true).length
    )
    if (!video()) return panel || null
    return isPStream() ? (sheet() || panel || null) : (panel || sheet() || null)
  }

  function findOnboardingButton() {
    return buttons(document).find(b => ONBOARDING_RE.test(label(b))) || null
  }

  function findPlayCta() {
    return buttons(document).find(b => PLAY_CTA_RE.test(label(b))) || null
  }

  function detectDynamicMenu(beforeSet) {
    const after = buttons(document, true).filter(b => !beforeSet.has(b) && !TRANSPORT_RE.test(label(b)))
    if (!after.length) return null
    let lca = after[0].parentElement
    while (lca && lca !== document.body && lca !== document.documentElement) {
      if (after.every(b => containsDeep(lca, b))) break
      lca = lca.parentElement
    }
    if (!lca || lca === document.body || lca === document.documentElement) return null
    if (lca.querySelector('video,iframe')) return null
    const items = buttons(lca, true)
    // Never mistake the main playback transport bar (Seek / Play / Fullscreen) for a settings popup
    if (items.some(b => TRANSPORT_RE.test(label(b)))) return null
    if (items.length >= 1) {
      dynamicMenu = lca
      return lca
    }
    return null
  }

  // --- Event-driven Watcher (MutationObserver + rAF, zero 90ms polling lag) ---
  let cancelWatch = null

  function stopWatch() {
    if (cancelWatch) { cancelWatch(); cancelWatch = null }
  }

  function watchFor(check, timeoutMs = 1700) {
    stopWatch()
    let done = false
    let rafId = 0
    let fallbackId = 0
    let timeoutId = 0
    let obs = null

    function finish() {
      if (done) return
      done = true
      if (rafId) cancelAnimationFrame(rafId)
      if (fallbackId) clearInterval(fallbackId)
      if (timeoutId) clearTimeout(timeoutId)
      if (obs) obs.disconnect()
      if (cancelWatch === finish) cancelWatch = null
    }

    function run() {
      rafId = 0
      if (done) return
      try {
        if (check()) finish()
      } catch {}
    }

    function schedule() {
      if (done || rafId) return
      rafId = requestAnimationFrame(run)
    }

    cancelWatch = finish
    // Try immediately first, then observe mutations + rAF
    if (check()) { finish(); return }
    if (typeof MutationObserver !== 'undefined' && document.documentElement) {
      obs = new MutationObserver(schedule)
      obs.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'style', 'class', 'aria-hidden', 'data-state', 'data-open', 'open', 'disabled', 'aria-disabled']
      })
    }
    // Lightweight fallback only for pure CSS transition opacity reveals
    fallbackId = setInterval(schedule, 120)
    timeoutId = setTimeout(finish, timeoutMs)
  }

  // --- State & Focus Management ---
  let selected = null
  let opener = null
  let toolbar = null
  let pageMode = false
  let submenuDepth = 0
  let seekStreak = 0
  let lastSeekAt = 0
  let lastSeekDir = 0
  let toolbarIdleTimer = null
  let keepAwakeTimer = null
  let wakeJitter = 2

  function startKeepAwake() {
    if (keepAwakeTimer) return
    keepAwakeTimer = setInterval(() => {
      const m = menu()
      if (!m && !toolbar && !selected) {
        stopKeepAwake()
        return
      }
      const v = video()
      if (v) wakePlayerDom(v, selected)
    }, 650)
  }

  function stopKeepAwake() {
    if (keepAwakeTimer) {
      clearInterval(keepAwakeTimer)
      keepAwakeTimer = null
    }
  }

  function bumpToolbarIdle() {
    if (toolbarIdleTimer) clearTimeout(toolbarIdleTimer)
    toolbarIdleTimer = null
    if (!toolbar || menu()) return
    startKeepAwake()
    toolbarIdleTimer = setTimeout(() => {
      if (toolbar && !menu()) clearFocus()
    }, 25000)
  }

  function uiOpen() {
    if (menu() || !!cancelWatch || (toolbar && selected && visible(selected, true))) return true
    const f = child()
    if (f && children.get(f.contentWindow)?.open) return true
    return false
  }

  function focus(b, showTag = false) {
    if (!b) return false
    const added = !b.hasAttribute('tabindex') && b.tabIndex < 0
    if (added) b.tabIndex = -1
    try { b.focus({ preventScroll: true }) } catch { b.focus() }
    if (deepActive() !== b) {
      if (added) b.removeAttribute('tabindex')
      return false
    }
    if (b !== selected) {
      selected = b
      const oldOutline = b.style.outline
      const oldOffset = b.style.outlineOffset
      // Keep a subtle inline outline for compatibility & accessibility while the GPU ring provides the primary TV highlight.
      b.style.outline = '2px solid rgba(255,255,255,0.95)'
      b.style.outlineOffset = '-2px'
      b.addEventListener('blur', () => {
        b.style.outline = oldOutline
        b.style.outlineOffset = oldOffset
        if (added) b.removeAttribute('tabindex')
        if (selected === b) {
          selected = null
          hideRing()
          if (window !== parent) {
            setTimeout(() => { if (!selected && !menu()) announce(false) }, 80)
          }
        }
      }, { once: true })
    }
    try {
      b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    } catch {
      b.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    positionRing(b, showTag || !!toolbar || pageMode)
    startRingTrack()
    if (video()) wakePlayerDom(video(), b)
    startKeepAwake()
    announce(true)
    return true
  }

  function clearFocus() {
    stopWatch()
    stopKeepAwake()
    if (toolbarIdleTimer) { clearTimeout(toolbarIdleTimer); toolbarIdleTimer = null }
    toolbar = null
    pageMode = false
    dynamicMenu = null
    submenuDepth = 0
    if (selected) {
      const prev = selected
      selected = null
      try { prev.blur() } catch {}
    }
    hideRing()
    announce(false)
  }

  function activate(el) {
    if (!el) return
    pulseRing()
    el.click()
  }

  function first(list, skipMusic = true) {
    const pstream = isPStream()
    const primary = list.find(b => {
      const lbl = label(b)
      return lbl && !CLOSE_RE.test(lbl) && !SUBMENU_BACK_RE.test(lbl) && !BACK_HOME_RE.test(lbl) &&
        !UTILITY_OPTION_RE.test(lbl) && !(skipMusic && pstream && lbl === 'Music')
    })
    if (primary) return primary
    return list.find(b => {
      const lbl = label(b)
      return !CLOSE_RE.test(lbl) && !SUBMENU_BACK_RE.test(lbl) && !BACK_HOME_RE.test(lbl) &&
        !(skipMusic && pstream && lbl === 'Music')
    }) || list[0]
  }

  function adjustSlider(el, sign) {
    const min = parseFloat(el.min ?? el.getAttribute('aria-valuemin') ?? '0')
    const max = parseFloat(el.max ?? el.getAttribute('aria-valuemax') ?? '100')
    const cur = parseFloat(el.value ?? el.getAttribute('aria-valuenow') ?? '0')
    const rawStep = parseFloat(el.step)
    const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : Math.max(0.05, (max - min) / 20)
    const next = Math.max(min, Math.min(max, cur + sign * step))
    if (el.tagName === 'INPUT') {
      const proto = HTMLInputElement.prototype
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
      if (setter) setter.call(el, String(next))
      else el.value = String(next)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    } else {
      el.setAttribute('aria-valuenow', String(next))
      el.dispatchEvent(new KeyboardEvent('keydown', { key: sign > 0 ? 'ArrowRight' : 'ArrowLeft', bubbles: true }))
    }
    const pct = max > min ? Math.round(((next - min) / (max - min)) * 100) : Math.round(next)
    showHud(`${label(el) || 'Level'} ${pct}%`, 900)
    positionRing(el, true)
  }

  function move(list, key, allowCrossFrameUp = false) {
    const from = deepActive()
    if (!list.includes(from)) return focus(first(list, !toolbar && !pageMode))

    const vertical = key === 'ArrowUp' || key === 'ArrowDown'
    const sign = (key === 'ArrowDown' || key === 'ArrowRight') ? 1 : -1

    // Range slider support: Left/Right adjusts value, Up/Down leaves slider
    if (!vertical && (from.matches?.('input[type="range"],[role="slider"]'))) {
      adjustSlider(from, sign)
      return true
    }

    const a = from.getBoundingClientRect()
    const ax = a.left + a.width / 2
    const ay = a.top + a.height / 2
    let best = null
    let bestCost = Infinity

    // Detect if list is a true multi-column grid (has items both horizontally and vertically offset)
    let hasHorizontal = false
    let hasVertical = false
    for (let i = 0; i < list.length; i++) {
      const r = list[i].getBoundingClientRect()
      if (r.left > a.right + 8 || r.right < a.left - 8) hasHorizontal = true
      if (r.top > a.bottom + 4 || r.bottom < a.top - 4) hasVertical = true
      if (hasHorizontal && hasVertical) break
    }
    const trueGrid = hasHorizontal && hasVertical

    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      if (b === from) continue
      const r = b.getBoundingClientRect()
      const dx = (r.left + r.width / 2) - ax
      const dy = (r.top + r.height / 2) - ay
      const along = sign * (vertical ? dy : dx)
      const across = Math.abs(vertical ? dx : dy)
      if (along < 4) continue

      const aligned = vertical
        ? (r.left < a.right && r.right > a.left)
        : (r.top < a.bottom && r.bottom > a.top)
      // Strongly prefer aligned row/column neighbors, while still reaching staggered buttons (e.g. Music / Skip Intro).
      const penalty = aligned ? 0 : (vertical ? 180 : 260)
      const cost = along + across * (vertical ? 1.8 : 2.2) + penalty
      if (cost < bestCost) {
        bestCost = cost
        best = b
      }
    }

    if (best) return focus(best)

    // Cross-frame escape upward from Controls Bar into top-frame site controls (e.g. 7Movies Servers & Mode)
    if (allowCrossFrameUp && key === 'ArrowUp' && window !== parent) {
      clearFocus()
      parent.postMessage({ freedooomEdge: 'up' }, '*')
      return true
    }

    // Only fall back to linear order when not at the edge of a multi-column vertical grid
    if (!trueGrid || !vertical) {
      const idx = list.indexOf(from)
      const fallback = list[idx + sign]
      if (fallback) return focus(fallback)
    }
    return true
  }

  // --- Trigger Discovery & Menu Following ---
  function triggerIn(root, v, kind) {
    const list = buttons(root)
    const labeled = root.querySelector(kind === 'Quality' || kind === 'Settings' ? '#lbQuality' : '#lbSubs')
    if (labeled?.offsetWidth && !labeled.disabled) return labeled

    const gear = list.find(b =>
      matches(b, 'Settings') ||
      b.matches('.art-control-setting,.jw-icon-settings,.shaka-overflow-menu-button')
    ) || list.find(b => b.querySelector?.('path[d^="M9.671 4.136"],path[d^="M48.4,24.2c0-1"]'))

    if (kind === 'Settings') return gear

    const direct = list.find(b =>
      matches(b, kind) && !combined(b) &&
      !b.matches('[aria-pressed],.plyr__control[data-plyr="captions"]')
    )
    if (direct) return direct

    if (kind === 'Subtitles' && v.id === 'video-element') {
      const cc = list.find(b => b.querySelector?.('path[d^="M25.5,6H5.5A2."]'))
      if (cc) return cc
    }
    return (kind !== 'Quality' && list.find(combined)) || gear || null
  }

  function trigger(v, kind) {
    const root = playerRoot(v)
    return triggerIn(root, v, kind) || (root !== document ? triggerIn(document, v, kind) : null)
  }

  function findColumns(panel) {
    return queryAll(panel, '.lb-col,.vp-panel-body .custom-vertical-scroll,[class*="col"]')
  }

  function follow(kind, previous, beforeSet) {
    watchFor(() => {
      const panel = menu() || (beforeSet ? detectDynamicMenu(beforeSet) : null)
      if (!panel) return false
      const list = buttons(panel, true)
      if (!list.length || (previous && list.includes(previous))) return false
      const pstream = isPStream()
      if (pstream && (list.some(b => BACK_HOME_RE.test(label(b))) ||
          list.every(b => /^(?:music|close.*|)$/i.test(label(b))))) return false
      // Wait if only header Close/Back controls have rendered while options are still sliding in
      if (list.every(b => !label(b) || CLOSE_RE.test(label(b)) || SUBMENU_BACK_RE.test(label(b)))) return false

      // Catflix / P-Stream subtitles sheet: land directly on Off
      const off = pstream && list.some(b => label(b) === 'Subtitles') && list.find(b => label(b) === 'Off')
      if (off) { focus(off); return true }

      // Multi-section settings sheet: auto-drill into the requested shortcut (Audio / Subtitles / Quality / Servers)
      const entry = kind && list.find(b => matches(b, kind) && !combined(b))
      if (entry && !entry.matches('[aria-pressed],[role="switch"],[type="checkbox"]') &&
          list.some(b => b !== entry && track(b) && !matches(b, kind))) {
        focus(entry)
        const nextBefore = new Set(buttons(document, true))
        activate(entry)
        follow(null, entry, nextBefore)
        return true
      }

      // Columnar sheet (e.g. 7Movies / 7Shows Audio | Subtitles)
      let colTarget = null
      if (kind) {
        const col = findColumns(panel).find(c => {
          const colLabel = label(c.matches('.lb-col') ? c : c.parentElement)
          return PATTERNS[kind]?.test(colLabel) && buttons(c, true).length > 0
        })
        if (col) colTarget = first(buttons(col, true))
      }

      // If shortcut was Audio/Quality and that option is disabled or absent, inform user subtly
      if (kind && !entry && !colTarget && (kind === 'Audio' || kind === 'Quality')) {
        const disabledMatch = queryAll(panel, 'button,[role="button"],[role^="menuitem"]').find(b =>
          (b.disabled || b.getAttribute('aria-disabled') === 'true') && matches(b, kind)
        )
        if (disabledMatch) showHud(`${kind} · Only default available`, 1400)
      }

      const choice = first(list)
      const idx = list.indexOf(choice)
      const nextChoice = list[idx + 1]
      const heading = pstream && nextChoice && !list.some(b => matches(b, 'Audio')) &&
        /^(?:quality|subtitles)$/i.test(label(choice)) &&
        !nextChoice.matches('input[type="range"]') && !track(nextChoice)
      const target = colTarget || entry || (heading && nextChoice) || choice
      toolbar = null
      focus(target)
      // Some popover libraries (e.g. Base UI) auto-focus their Close button on the next frame; reclaim focus cleanly.
      const reclaim = () => {
        if (!target?.isConnected || !visible(target, true)) return
        const cur = deepActive()
        if (cur !== target && (!cur || cur === document.body || CLOSE_RE.test(label(cur)) || SUBMENU_BACK_RE.test(label(cur)))) {
          focus(target)
        }
      }
      setTimeout(reclaim, 90)
      setTimeout(reclaim, 240)
      return true
    }, 1700)
  }

  function wakePlayerDom(v) {
    if (!v) return
    wakeJitter = -wakeJitter
    // Keep synthetic hover in the empty upper-left video area so timeline scrub tooltips (e.g. 1:22:07) never stick.
    const vr = v.getBoundingClientRect()
    const cx = Math.max(8, Math.min(innerWidth - 8, vr.left + vr.width * 0.14 + wakeJitter))
    const cy = Math.max(8, Math.min(innerHeight - 8, vr.top + vr.height * 0.22))
    const root = playerRoot(v)
    const targets = [v]
    if (root && root !== document && root !== v) targets.push(root)
    else if (document.body) targets.push(document.body)
    for (const target of targets) {
      if (!target) continue
      try {
        target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: cx, clientY: cy }))
        if (typeof PointerEvent === 'function') {
          target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cx, clientY: cy, pointerType: 'mouse' }))
        }
      } catch {}
    }
  }

  function collectPlayerControls(v) {
    const root = playerRoot(v)
    let list = buttons(root)
    if (root !== document && list.length < 2) list = buttons(document)
    const filtered = list.filter(b => {
      const lbl = label(b)
      if (BACK_HOME_RE.test(lbl) || SKIP_TOOLBAR_RE.test(lbl)) return false
      if (b.tagName === 'A' && (b.getAttribute('href') === '/' || !lbl)) return false
      return true
    })
    return filtered.length ? filtered : list.filter(b => !BACK_HOME_RE.test(label(b)) && b.getAttribute('href') !== '/')
  }

  function openControlsBar(v, dir = 'ArrowDown') {
    submenuDepth = 0
    dynamicMenu = null
    wakePlayerDom(v)

    function tryFocusBar() {
      const list = collectPlayerControls(v)
      if (!list.length) return false
      toolbar = list
      pageMode = false
      const sortedByY = list.slice().sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
      const gear = trigger(v, 'Settings')
      let preferred
      if (dir === 'ArrowUp') {
        preferred = sortedByY[0]
      } else {
        preferred =
          list.find(b => matches(b, 'Settings') || matches(b, 'Quality') || matches(b, 'Subtitles') || matches(b, 'Music') || matches(b, 'Servers')) ||
          (gear && list.includes(gear) ? gear : null) ||
          sortedByY[sortedByY.length - 1] ||
          first(list, false)
      }
      focus(preferred, true)
      bumpToolbarIdle()
      return true
    }

    if (tryFocusBar()) return true
    watchFor(() => v.isConnected && tryFocusBar(), 1500)
    return v.id === 'video-element' ? 'wake' : 'hover'
  }

  function open(v, kind) {
    submenuDepth = 0
    dynamicMenu = null
    toolbar = null
    pageMode = false
    wakePlayerDom(v)
    const startedAt = Date.now()

    function attempt(allowGenericFallback) {
      const button = trigger(v, kind)
      if (button) {
        opener = button
        const beforeSet = new Set(buttons(document, true))
        activate(button)
        follow(kind === 'Settings' ? null : kind, null, beforeSet)
        return true
      }
      const all = collectPlayerControls(v)
      const row = all.filter(track)
      if (row.length) {
        stopWatch()
        toolbar = row
        focus(first(row, false), true)
        return true
      }
      if (allowGenericFallback && all.length) {
        stopWatch()
        toolbar = all
        focus(first(all, false), true)
        showHud('Site controls', 1100)
        return true
      }
      return false
    }

    if (attempt(false)) return true
    watchFor(() => v.isConnected && attempt(Date.now() - startedAt > 450), 1500)
    return (isPStream() && v.id === 'video-element') ? 'wake' : 'hover'
  }

  // --- Direct Playback & Smooth Seeking ---
  function formatClock(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00'
    const s = Math.floor(sec)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const r = s % 60
    const pad = n => String(n).padStart(2, '0')
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`
  }

  function controlPlayback(v, action, repeat) {
    if (!v) return false
    if (action === 'PlayPause' || action === 'Play' || action === 'Pause') {
      if (repeat) return true
      const wantPlay = action === 'Play' || (action === 'PlayPause' && (v.paused || v.ended))
      if (wantPlay) {
        const p = v.play?.()
        if (p && p.catch) p.catch(err => {
          if ((err && err.name === 'AbortError') || !v.paused) return
          const btn = buttons(playerRoot(v)).find(b => /^(?:play|play\/pause|play or pause)$/i.test(label(b)))
          if (btn) activate(btn)
        })
        showHud('Playing', 900)
      } else {
        v.pause?.()
        showHud('Paused', 1000)
      }
      return true
    }
    if (action === 'Rewind' || action === 'Forward') {
      const sign = action === 'Forward' ? 1 : -1
      const now = Date.now()
      seekStreak = (now - lastSeekAt < 650 && sign === lastSeekDir) ? seekStreak + 1 : 0
      lastSeekAt = now
      lastSeekDir = sign
      const step = seekStreak > 14 ? 60 : seekStreak > 6 ? 30 : seekStreak > 2 ? 20 : 10
      if (Number.isFinite(v.duration) && v.duration > 0) {
        const target = Math.max(0, Math.min(v.duration - 0.5, (v.currentTime || 0) + sign * step))
        v.currentTime = target
        showHud(`${sign > 0 ? '+' : '-'}${step}s  ·  ${formatClock(target)} / ${formatClock(v.duration)}`, 1100)
        return true
      }
      const btn = buttons(playerRoot(v)).find(b =>
        sign > 0 ? /forward|skip ahead|seek forward/i.test(label(b)) : /back 10|rewind|seek back/i.test(label(b))
      )
      if (btn) { activate(btn); showHud(sign > 0 ? '+10s' : '-10s', 900); return true }
      return false
    }
    return false
  }

  // --- Cross-Frame Coordination ---
  const children = new WeakMap()
  const COMMANDS = [
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter',
    'Audio', 'Subtitles', 'Quality', 'Controls',
    'PlayPause', 'Play', 'Pause', 'Rewind', 'Forward', 'Close'
  ]

  function announce(openState) {
    if (window === parent) return
    parent.postMessage({ freedooomPlayer: true, open: !!openState, hasVideo: !!video() }, '*')
  }

  function child() {
    return Array.from(document.querySelectorAll('iframe'))
      .filter(f => visible(f, true) && children.has(f.contentWindow) && f.clientWidth >= 200 && f.clientHeight >= 110)
      .sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight))[0]
  }

  function topFrameControls() {
    return buttons(document).filter(b => {
      const lbl = label(b)
      return lbl && !SKIP_TOOLBAR_RE.test(lbl) && !BACK_HOME_RE.test(lbl) &&
        (matches(b, 'Servers') || matches(b, 'Settings') || matches(b, 'Quality') ||
         matches(b, 'Audio') || matches(b, 'Subtitles') || matches(b, 'Music') ||
         PLAY_CTA_RE.test(lbl) || /server|source|mode|player|episode|next/i.test(lbl))
    })
  }

  addEventListener('message', e => {
    if (!e.data) return
    if (e.source === parent && window !== parent && COMMANDS.includes(e.data.freedooomMenu)) {
      const handled = window.freedooomRemote(e.data.freedooomMenu, !!e.data.repeat)
      if (!handled || e.data.freedooomMenu === 'Close') announce(false)
    } else if (e.data.freedooomPlayer === true && e.source &&
        Array.from(document.querySelectorAll('iframe')).some(f => f.contentWindow === e.source)) {
      children.set(e.source, { open: e.data.open === true, hasVideo: e.data.hasVideo !== false })
      announce(e.data.open === true)
    } else if (e.data.freedooomEdge === 'up' && e.source &&
        Array.from(document.querySelectorAll('iframe')).some(f => f.contentWindow === e.source)) {
      // Child Controls Bar hit its top edge -> hand focus seamlessly to top-frame controls (e.g. Servers & Mode)
      const topCtrls = topFrameControls()
      if (topCtrls.length) {
        toolbar = topCtrls
        pageMode = false
        focus(topCtrls[0], true)
        showHud(label(topCtrls[0]) || 'Site bar', 1000)
      }
    }
  })

  if (window !== parent) {
    const ready = () => { if (video()) announce(!!selected && visible(selected, true)) }
    for (const ev of ['DOMContentLoaded', 'load', 'loadstart', 'loadedmetadata', 'playing', 'resize']) {
      addEventListener(ev, ready, true)
    }
    ready()
  }

  // --- Main Remote Command Entry Point ---
  window.freedooomRemote = (key, repeat = false) => {
    const panel = menu()
    const v = video()
    const active = deepActive()
    const frame = !panel && !(toolbar && toolbar.includes(active)) && COMMANDS.includes(key) && child()

    // Forward into primary embedded video iframe when top frame doesn't hold an open menu/bar
    if (frame && (!v || (frame.clientWidth * frame.clientHeight) > (v.clientWidth * v.clientHeight))) {
      const childState = children.get(frame.contentWindow)
      if (key === 'Close' && !childState?.open) return false
      if (key === 'Close') children.set(frame.contentWindow, { ...childState, open: false })
      else if (document.activeElement !== frame) frame.focus({ preventScroll: true })
      if (!repeat || childState?.open || key === 'ArrowLeft' || key === 'ArrowRight' || key === 'Rewind' || key === 'Forward') {
        frame.contentWindow.postMessage({ freedooomMenu: key, repeat }, '*')
      }
      return true
    }

    // --- Close / Back ---
    if (key === 'Close') {
      stopWatch()
      if (!panel && (toolbar?.includes(selected) || (pageMode && selected))) {
        clearFocus()
        return true
      }
      if (!panel || (!opener && !dynamicMenu && (!selected || !containsDeep(panel, selected)))) return false

      // If user drilled into a nested submenu via OK, step back one level when a submenu Back button exists
      if (submenuDepth > 0) {
        const backBtn = buttons(panel, true).find(b => SUBMENU_BACK_RE.test(label(b)) && !BACK_HOME_RE.test(label(b)))
        if (backBtn) {
          submenuDepth = Math.max(0, submenuDepth - 1)
          const beforeSet = new Set(buttons(document, true))
          activate(backBtn)
          follow(null, backBtn, beforeSet)
          return true
        }
      }

      const close = buttons(panel, true).find(b => CLOSE_RE.test(label(b)))
      if (close) activate(close)
      else if (opener?.isConnected) activate(opener)
      else {
        // Fallback: Escape key to dismiss Radix / Base UI / native dialogs cleanly
        panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, composed: true }))
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, composed: true }))
      }
      opener = toolbar = dynamicMenu = null
      pageMode = false
      submenuDepth = 0
      hideRing()
      announce(false)
      return true
    }

    // Never hijack text typing inside a visible focused text input for Left/Right/Enter
    const typing = active && visible(active, true) && !findOnboardingButton() &&
      (active.isContentEditable || active.matches?.('textarea,input:not([type="checkbox"],[type="radio"],[type="range"])'))
    if (typing && (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'Enter')) {
      return false
    }

    // Dedicated playback keys work anytime a video is present
    if (v && (key === 'PlayPause' || key === 'Play' || key === 'Pause' || key === 'Rewind' || key === 'Forward')) {
      return controlPlayback(v, key, repeat)
    }

    // Direct track/controls shortcuts
    if (v && ['Audio', 'Subtitles', 'Quality'].includes(key)) {
      if (panel) {
        // Already in a menu: jump directly to matching option if present
        const list = buttons(panel, true)
        const hit = list.find(b => matches(b, key) && !combined(b))
        if (hit) { focus(hit); activate(hit); follow(null, hit, new Set(buttons(document, true))); return true }
      }
      return open(v, key)
    }

    if (key === 'Controls') {
      if (repeat) return true
      if (toolbar && selected && visible(selected, true)) {
        clearFocus()
        return true
      }
      if (panel) {
        window.freedooomRemote('Close')
      }
      if (v) return openControlsBar(v)
      // On a non-video page (e.g. top frame or directory site), focus site controls
      const list = buttons(document)
      if (list.length) {
        pageMode = true
        focus(findPlayCta() || first(list, false), true)
        return true
      }
      return false
    }

    const arrow = key.startsWith('Arrow')
    const ok = key === 'Enter'
    if (!arrow && !ok) return false

    // --- Active Menu or Controls Bar Navigation ---
    if (panel || (toolbar && toolbar.includes(active))) {
      // If on top-frame toolbar above an embedded player and user presses ArrowDown, enter iframe Controls Bar!
      if (!panel && toolbar && key === 'ArrowDown') {
        const f = child()
        if (f) {
          clearFocus()
          f.focus({ preventScroll: true })
          f.contentWindow.postMessage({ freedooomMenu: 'Controls', repeat: false }, '*')
          return true
        }
      }

      const list = panel ? buttons(panel, true) : (v ? collectPlayerControls(v) : toolbar.filter(b => visible(b, true)))
      if (!panel && list.length) toolbar = list
      if (!list.length) {
        toolbar = null
        return false
      }
      stopWatch()
      if (arrow) {
        move(list, key, !panel && !!toolbar)
        if (!panel) bumpToolbarIdle()
      } else if (list.includes(active)) {
        if (!repeat) {
          const beforeSet = new Set(buttons(document, true))
          if (!panel) {
            opener = active
            submenuDepth = 0
          } else {
            submenuDepth++
          }
          activate(active)
          follow(null, active, beforeSet)
          if (!panel) bumpToolbarIdle()
        }
      } else {
        focus(first(list, !toolbar))
        if (!panel) bumpToolbarIdle()
      }
      return true
    }

    // --- Onboarding overlay (e.g. "Continue to Catflix") takes priority over video ---
    const onboard = findOnboardingButton()
    if (onboard) {
      if (ok && !repeat) {
        focus(onboard)
        activate(onboard)
        return true
      }
      if (arrow) {
        focus(onboard)
        return true
      }
    }

    // --- Clean Video Playback: Down/Up wakes the TV highlighter on the player's own buttons ---
    if (v) {
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        if (repeat) return true
        return openControlsBar(v, key)
      }
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        return controlPlayback(v, key === 'ArrowRight' ? 'Forward' : 'Rewind', repeat)
      }
      if (ok) {
        if (repeat) return true
        return controlPlayback(v, 'PlayPause', false)
      }
      return false
    }

    // --- Pre-Playback Landing Page or Manual Provider Site Navigation ---
    const pageList = buttons(document)
    if (!pageList.length) return false
    if (arrow) {
      pageMode = true
      if (!pageList.includes(active)) {
        const cta = findPlayCta() || first(pageList, false)
        return focus(cta, true)
      }
      return move(pageList, key)
    }
    if (ok && !repeat) {
      if (pageList.includes(active)) {
        activate(active)
        return true
      }
      const cta = findPlayCta()
      if (cta) {
        pageMode = true
        focus(cta, true)
        activate(cta)
        return true
      }
    }
    return false
  }

  window.freedooomUiOpen = uiOpen

  window.freedooomDrainMedia = () => {
    try {
      for (const el of queryAll(document, 'video,source')) {
        const src = el.currentSrc || el.src || el.getAttribute?.('src') || ''
        if (src && /^https?:\/\//i.test(src) && !src.startsWith('blob:')) {
          classifyResponse(src, el.getAttribute?.('type') || '', '')
        }
      }
      for (const tr of queryAll(document, 'track[src]')) {
        const src = tr.src || tr.getAttribute?.('src') || ''
        if (src && /^https?:\/\//i.test(src)) recordMedia(src, 'sub', false)
      }
    } catch {}
    if (!capturedMedia.length) return '[]'
    const batch = capturedMedia.splice(0, capturedMedia.length)
    return JSON.stringify(batch)
  }

  window.freedooomAutoStart = () => {
    const onboard = findOnboardingButton()
    if (onboard) {
      activate(onboard)
      return 'onboard'
    }
    const v = video()
    if (v) {
      if (v.paused) {
        try { v.muted = true; v.play().catch(() => {}) } catch {}
      }
      return 'video'
    }
    const cta = findPlayCta()
    if (cta) {
      activate(cta)
      return 'cta'
    }
    return 'idle'
  }

  window.freedooomDispatch = (key, repeat = false) => {
    const res = window.freedooomRemote(key, repeat)
    const tag = (res === 'wake' || res === 'hover') ? res : (res ? '1' : '0')
    return tag + ':' + (uiOpen() ? '1' : '0')
  }

  addEventListener('keydown', e => {
    if (e.altKey || e.metaKey || e.ctrlKey || !window.freedooomRemote(e.key, e.repeat)) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }, true)
})()
