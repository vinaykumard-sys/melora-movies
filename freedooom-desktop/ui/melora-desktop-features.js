'use strict'
;(() => {
  const Core = window.MeloraCinemaCore
  if (!Core) return

  const STORAGE = {
    reducedMotion: 'meloraReducedMotion',
    renderQuality: 'meloraRenderQuality',
    hiddenRails: 'meloraHiddenRails',
    reducedItems: 'meloraReducedItems',
    subtitles: 'meloraSubtitlePrefs',
    journal: 'meloraFilmJournal',
    queue: 'meloraWatchQueue',
    household: 'meloraHouseholdStore'
  }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key)
      return raw ? JSON.parse(raw) : fallback
    } catch {
      return fallback
    }
  }

  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)) } catch {}
  }

  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function isReducedMotion() {
    const pref = localStorage.getItem(STORAGE.reducedMotion)
    if (pref === '1') return true
    if (pref === '0') return false
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }

  function getRenderQuality() {
    const stored = localStorage.getItem(STORAGE.renderQuality)
    if (stored && Core.RENDER_QUALITY_LEVELS[stored]) return stored
    return Core.detectDefaultRenderQuality({
      prefersReducedMotion: isReducedMotion(),
      deviceMemory: navigator.deviceMemory,
      hardwareConcurrency: navigator.hardwareConcurrency
    })
  }

  function applyMotionTokens() {
    const reduced = isReducedMotion()
    const quality = getRenderQuality()
    const root = document.documentElement
    root.classList.toggle('melora-reduced-motion', reduced)
    root.classList.remove('melora-quality-high', 'melora-quality-balanced', 'melora-quality-performance')
    root.classList.add('melora-quality-' + quality.toLowerCase())
    const tokens = Core.resolveMotionTokens(reduced)
    root.style.setProperty('--melora-dur-fast', tokens.fastMs + 'ms')
    root.style.setProperty('--melora-dur-base', tokens.normalMs + 'ms')
  }

  // ---- Household Profiles ----
  let householdStore = null
  function getHouseholdStore() {
    if (householdStore) return householdStore
    const saved = readJson(STORAGE.household, null)
    householdStore = Core.createHouseholdStore(saved || {})
    if (!householdStore.listProfiles().length) {
      householdStore.createProfile({ name: 'Adult', isChild: false })
      householdStore.createProfile({ name: 'Kids', isChild: true, maxAgeRating: 'PG' })
      persistHousehold()
    }
    return householdStore
  }

  function persistHousehold() {
    const st = getHouseholdStore()
    writeJson(STORAGE.household, {
      profiles: st.listProfiles(),
      activeProfileId: st.getActiveProfile()?.id || null
    })
  }

  // ---- Live Multi-Provider Unified Catalog Pool ----
  let livePoolCache = []
  let livePoolFetchedAt = 0
  let livePoolPromise = null

  async function ensureLiveCatalogPool() {
    const now = Date.now()
    if (livePoolCache.length && now - livePoolFetchedAt < 300000) return livePoolCache
    if (livePoolPromise) return livePoolPromise
    livePoolPromise = fetch('/catalog/pool')
      .then(r => (r.ok ? r.json() : []))
      .then(data => {
        if (Array.isArray(data)) {
          livePoolCache = data
          livePoolFetchedAt = Date.now()
        }
        return livePoolCache
      })
      .catch(() => livePoolCache)
      .finally(() => { livePoolPromise = null })
    return livePoolPromise
  }

  function getFilteredCatalog() {
    const api = window.MeloraDesktop
    if (!api) return []
    const basePool = api.getCatalogPool() || []
    const shows = api.getStarterShows?.() || []
    const anime = api.getStarterAnime?.() || []
    const recRails = (api.getRecFeed?.()?.rails || []).flatMap(r => Array.isArray(r?.items) ? r.items : [])
    const combined = [...basePool, ...shows, ...anime, ...recRails, ...livePoolCache]
    const unified = Core.deduplicateUnifiedCatalog(combined).map(Core.normalizeTitleForDisplay)
    const active = getHouseholdStore().getActiveProfile()
    const hiddenItems = new Set(readJson(STORAGE.reducedItems, []))
    const profileFiltered = active ? Core.filterCatalogForProfile(unified, active) : unified
    return profileFiltered.filter(m => !hiddenItems.has(api.canonicalId(m)))
  }

  // ---- Film Journal ----
  let journalInstance = null
  function getJournal() {
    if (!journalInstance) journalInstance = Core.createFilmJournal(readJson(STORAGE.journal, []))
    return journalInstance
  }
  function persistJournal() { writeJson(STORAGE.journal, getJournal().list()) }

  // ---- Saved Watch Queue ----
  function getQueue() { return readJson(STORAGE.queue, []) }
  function setQueue(q) { writeJson(STORAGE.queue, q) }
  function inQueue(m) {
    const id = window.MeloraDesktop?.canonicalId(m)
    return !!id && getQueue().some(x => window.MeloraDesktop.canonicalId(x) === id)
  }
  function toggleQueue(m) {
    const api = window.MeloraDesktop
    const clean = Core.normalizeTitleForDisplay(m)
    const id = api.canonicalId(clean)
    const q = getQueue()
    const idx = q.findIndex(x => api.canonicalId(x) === id)
    if (idx >= 0) q.splice(idx, 1)
    else q.push({ id: clean.id, imdb_id: clean.imdb_id, moviedb_id: clean.moviedb_id, type: clean.type, name: clean.name, releaseInfo: clean.releaseInfo, poster: clean.poster, background: clean.background, lang: clean.lang })
    setQueue(q)
    return idx < 0
  }

  // ---- 800ms Hover/Focus Cinema Preview ----
  let previewTimer = 0
  let previewNode = null
  let previewTarget = null

  function stopCinemaPreview() {
    clearTimeout(previewTimer)
    previewTimer = 0
    previewTarget = null
    if (previewNode) {
      const vid = previewNode.querySelector('video')
      if (vid) { try { vid.pause(); vid.removeAttribute('src'); vid.load() } catch {} }
      previewNode.remove()
      previewNode = null
    }
  }

  function showCinemaPreview(btn) {
    const api = window.MeloraDesktop
    if (!api || !btn?.isConnected || !btn.movie || document.hidden) return
    if (!api.getDetail().hidden || api.getOpenedSheet() || activeModal) return
    stopCinemaPreview()
    previewTarget = btn
    const m = Core.normalizeTitleForDisplay(btn.movie)
    const box = document.createElement('div')
    box.className = 'melora-cinema-preview'
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-label', m.name + ' preview')

    const media = document.createElement('div')
    media.className = 'mcp-media'
    const trailerUrl = typeof m.trailerUrl === 'string' && /^https?:\/\//i.test(m.trailerUrl) ? m.trailerUrl
      : (typeof m.trailer === 'string' && /^https?:\/\//i.test(m.trailer) ? m.trailer : '')
    if (trailerUrl) {
      const vid = document.createElement('video')
      vid.src = trailerUrl
      vid.muted = true
      vid.autoplay = true
      vid.playsInline = true
      vid.loop = true
      media.appendChild(vid)
    } else {
      const img = document.createElement('img')
      img.src = (m.background && m.background !== m.poster) ? m.background : (m.poster || '')
      img.alt = m.name || ''
      if (!isReducedMotion()) img.className = 'ken-burns'
      media.appendChild(img)
    }
    box.appendChild(media)

    const body = document.createElement('div')
    body.className = 'mcp-body'
    const title = document.createElement('div')
    title.className = 'mcp-title'
    title.textContent = m.name || ''
    const meta = document.createElement('div')
    meta.className = 'mcp-meta'
    meta.textContent = [m.releaseInfo, m.lang, m.imdbRating ? 'IMDb ' + m.imdbRating : ''].filter(Boolean).join(' · ')
    const desc = document.createElement('div')
    desc.className = 'mcp-desc'
    desc.textContent = m.description || 'Press Play to watch or open Details for full credits and options.'
    const actions = document.createElement('div')
    actions.className = 'mcp-actions'

    const playBtn = document.createElement('button')
    playBtn.className = 'primary'
    playBtn.textContent = 'Play'
    playBtn.onclick = () => { stopCinemaPreview(); api.openMovie(m, true) }

    const infoBtn = document.createElement('button')
    infoBtn.textContent = 'Details'
    infoBtn.onclick = () => { stopCinemaPreview(); api.openMovie(m, false) }

    const queueBtn = document.createElement('button')
    queueBtn.textContent = inQueue(m) ? 'In Queue' : '+ Queue'
    queueBtn.onclick = () => { queueBtn.textContent = toggleQueue(m) ? 'In Queue' : '+ Queue' }

    actions.append(playBtn, infoBtn, queueBtn)
    body.append(title, meta, desc, actions)
    box.appendChild(body)
    document.body.appendChild(box)
    previewNode = box

    const r = btn.getBoundingClientRect()
    const left = Math.min(Math.max(16, r.left + r.width / 2 - 180), window.innerWidth - 376)
    const top = r.top > 340 ? r.top - 328 : Math.min(r.bottom + 10, window.innerHeight - 340)
    box.style.left = Math.round(left) + 'px'
    box.style.top = Math.round(Math.max(16, top)) + 'px'
    box.addEventListener('mouseleave', () => stopCinemaPreview())
  }

  function scheduleCinemaPreview(btn) {
    if (!btn || !btn.movie || btn === previewTarget) return
    clearTimeout(previewTimer)
    previewTimer = setTimeout(() => showCinemaPreview(btn), 800)
  }

  // ---- Modals ----
  let activeModal = null
  function closeModal() {
    if (!activeModal) return false
    const node = activeModal
    activeModal = null
    node.remove()
    return true
  }

  function openModal(title, renderBody) {
    closeModal()
    stopCinemaPreview()
    const backdrop = document.createElement('div')
    backdrop.className = 'melora-modal-backdrop'
    backdrop.setAttribute('role', 'dialog')
    backdrop.setAttribute('aria-modal', 'true')
    backdrop.setAttribute('aria-label', title)
    const modal = document.createElement('div')
    modal.className = 'melora-modal'
    const head = document.createElement('div')
    head.className = 'melora-modal-head'
    const h2 = document.createElement('h2')
    h2.textContent = title
    const closeBtn = document.createElement('button')
    closeBtn.className = 'melora-close-btn'
    closeBtn.textContent = '×'
    closeBtn.setAttribute('aria-label', 'Close')
    closeBtn.onclick = closeModal
    head.append(h2, closeBtn)
    modal.appendChild(head)
    renderBody(modal)
    backdrop.appendChild(modal)
    backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) closeModal() })
    document.body.appendChild(backdrop)
    activeModal = backdrop
    closeBtn.focus({ preventScroll: true })
  }

  // ---- Non-auto-rotating Cinematic Stage Hero ----
  let heroStageIndex = 0
  function enhanceHero(hero, currentMovie) {
    const api = window.MeloraDesktop
    if (!api || !hero) return
    const candidates = getFilteredCatalog().filter(m => m && m.name).slice(0, 8)
    if (!candidates.length) return
    const foundIdx = candidates.findIndex(m => api.sameMovie(m, currentMovie))
    if (foundIdx >= 0) heroStageIndex = foundIdx

    const kindEl = hero.querySelector('.kind')
    if (kindEl && !hero.querySelector('.melora-stage-badge')) {
      const badge = document.createElement('div')
      badge.className = 'melora-stage-badge'
      badge.textContent = 'Cinematic Stage'
      hero.insertBefore(badge, kindEl)
    }

    const row = hero.querySelector('.row')
    if (row && !row.querySelector('.melora-hero-preview-btn')) {
      const prevBtn = api.button(row, 'Preview', () => showCinemaPreview({ movie: currentMovie, isConnected: true, getBoundingClientRect: () => hero.getBoundingClientRect() }), 'melora-hero-preview-btn')
      prevBtn.setAttribute('aria-label', 'Preview current stage title')
    }

    if (candidates.length > 1 && !hero.querySelector('.melora-stage-controls')) {
      const ctrls = document.createElement('div')
      ctrls.className = 'melora-stage-controls'
      ctrls.setAttribute('aria-label', 'Cinematic stage switcher')

      const go = delta => {
        heroStageIndex = (heroStageIndex + delta + candidates.length) % candidates.length
        const nextMovie = candidates[heroStageIndex]
        const nextHero = api.showHero(nextMovie)
        hero.replaceWith(nextHero.closest('.hero'))
        nextHero.focus({ preventScroll: true })
      }

      const prev = document.createElement('button')
      prev.className = 'melora-stage-btn'
      prev.textContent = '‹'
      prev.setAttribute('aria-label', 'Previous stage title')
      prev.onclick = () => go(-1)

      const dots = document.createElement('div')
      dots.className = 'melora-stage-dots'
      candidates.forEach((_, idx) => {
        const dot = document.createElement('span')
        dot.className = 'melora-stage-dot' + (idx === heroStageIndex ? ' active' : '')
        dots.appendChild(dot)
      })

      const next = document.createElement('button')
      next.className = 'melora-stage-btn'
      next.textContent = '›'
      next.setAttribute('aria-label', 'Next stage title')
      next.onclick = () => go(1)

      ctrls.addEventListener('keydown', e => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1) }
        else if (e.key === 'ArrowRight') { e.preventDefault(); go(1) }
      })

      ctrls.append(prev, dots, next)
      hero.appendChild(ctrls)
    }
  }

  // ---- Continue Watching Remove Button ----
  function enhanceContinueWatching(section) {
    const api = window.MeloraDesktop
    if (!api || !section) return
    const strip = section.querySelector('.strip')
    if (!strip) return
    for (const p of [...strip.querySelectorAll('.poster')]) {
      if (p.parentElement?.classList.contains('melora-cw-wrap')) continue
      const wrap = document.createElement('div')
      wrap.className = 'melora-cw-wrap'
      p.replaceWith(wrap)
      wrap.appendChild(p)
      const rm = document.createElement('button')
      rm.className = 'melora-cw-remove'
      rm.textContent = '×'
      rm.title = 'Remove from Continue Watching'
      rm.setAttribute('aria-label', 'Remove ' + (p.movie?.name || 'title') + ' from Continue Watching')
      rm.onclick = e => {
        e.stopPropagation()
        const key = p.movie?._progressKey || api.progressKey(p.movie, p.movie?._resumeSeason || 0, p.movie?._resumeEpisode || 0)
        api.deleteProgress(key)
      }
      wrap.appendChild(rm)
    }
  }

  // ---- 3D Perspective Poster Carousel ----
  function build3DCarouselSection(items) {
    const api = window.MeloraDesktop
    const list = items.slice(0, 12)
    if (!list.length) return null
    let centerIdx = Math.min(2, Math.floor(list.length / 2))

    const sec = document.createElement('section')
    sec.className = 'melora-3d-section'
    const head = document.createElement('div')
    head.className = 'melora-3d-head'
    const h2 = document.createElement('h2')
    h2.textContent = 'Featured Cinema Carousel'
    const ctrls = document.createElement('div')
    ctrls.className = 'row'
    const prevB = api.button(ctrls, '‹', () => shift(-1))
    prevB.className = 'melora-stage-btn'
    prevB.setAttribute('aria-label', 'Previous 3D poster')
    const nextB = api.button(ctrls, '›', () => shift(1))
    nextB.className = 'melora-stage-btn'
    nextB.setAttribute('aria-label', 'Next 3D poster')
    head.append(h2, ctrls)

    const stage = document.createElement('div')
    stage.className = 'melora-3d-carousel'
    stage.setAttribute('role', 'region')
    stage.setAttribute('aria-label', '3D Featured Carousel')

    function render() {
      stage.replaceChildren()
      const start = Math.max(0, centerIdx - 2)
      const end = Math.min(list.length, start + 5)
      for (let i = start; i < end; i++) {
        const m = list[i]
        const diff = i - centerIdx
        const card = document.createElement('button')
        card.className = 'melora-3d-card ' + (diff === 0 ? 'is-center' : diff === -1 ? 'is-left' : diff === 1 ? 'is-right' : 'is-far')
        card.setAttribute('aria-label', m.name)
        const img = document.createElement('img')
        img.src = m.poster || m.background || ''
        img.alt = m.name || ''
        const cap = document.createElement('div')
        cap.className = 'm3d-cap'
        cap.textContent = m.name || ''
        card.append(img, cap)
        card.onclick = () => {
          if (i !== centerIdx) { centerIdx = i; render() }
          else api.openMovie(m, false)
        }
        stage.appendChild(card)
      }
    }

    function shift(delta) {
      centerIdx = (centerIdx + delta + list.length) % list.length
      render()
    }

    stage.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); shift(-1) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); shift(1) }
    })

    render()
    sec.append(head, stage)
    return sec
  }

  // ---- Home Sections ----
  function injectHomeSections(main) {
    const api = window.MeloraDesktop
    if (!api || !main || api.getTab() !== 'Home') return
    if (main.querySelector('.melora-quick-bar')) return
    ensureLiveCatalogPool()

    const hero = main.querySelector('.hero')
    const bar = document.createElement('div')
    bar.className = 'melora-quick-bar'
    const quickItems = [
      ['Mood Cinema', () => api.selectTab('Moods')],
      ['Ask MELORA', () => api.selectTab('Ask MELORA')],
      ['Mystery Premiere', () => api.selectTab('Mystery')],
      ['Movie Night Match', () => openMovieNightMatchModal()],
      ['Watch Queue (' + getQueue().length + ')', () => openWatchQueueModal()],
      ['Watch Handoff', () => openWatchHandoffModal()],
      ['Cinema Night Mode', () => openCinemaNightMode()]
    ]
    for (const [labelText, fn] of quickItems) {
      const b = document.createElement('button')
      b.className = 'melora-pill-btn'
      b.textContent = labelText
      b.onclick = fn
      bar.appendChild(b)
    }
    if (hero) hero.after(bar)
    else main.prepend(bar)

    const catalog = getFilteredCatalog()
    const carousel3d = build3DCarouselSection(catalog)
    if (carousel3d) bar.after(carousel3d)

    // Editorial Collections
    const collections = Core.buildEditorialCollections(catalog)
    if (collections.length) {
      const sec = document.createElement('section')
      sec.className = 'melora-collections-sec'
      const h2 = document.createElement('h2')
      h2.textContent = 'Editorial Collections'
      sec.appendChild(h2)
      const grid = document.createElement('div')
      grid.className = 'melora-collections-grid'
      for (const col of collections) {
        const card = document.createElement('button')
        card.className = 'melora-collection-card'
        card.innerHTML = `<span class="mc-eyebrow">${col.items.length} Titles</span><span class="mc-title"></span><span class="mc-sub"></span>`
        card.querySelector('.mc-title').textContent = col.title
        card.querySelector('.mc-sub').textContent = col.subtitle || ''
        card.onclick = () => openCollectionDetail(col)
        grid.appendChild(card)
      }
      sec.appendChild(grid)
      const anchor = main.querySelector('.next-eps') || main.querySelector('.watching') || carousel3d || bar
      anchor.after(sec)
    }

    // Personalized Discovery: Hide / Reduce similar
    const hiddenRails = new Set(readJson(STORAGE.hiddenRails, []))
    for (const sec of main.querySelectorAll('section[data-rail-id]')) {
      const rid = sec.dataset.railId
      if (hiddenRails.has(rid)) { sec.remove(); continue }
      const h2 = sec.querySelector('h2')
      if (!h2 || sec.querySelector('.melora-rail-head')) continue
      const head = document.createElement('div')
      head.className = 'melora-rail-head'
      h2.replaceWith(head)
      head.appendChild(h2)
      const btn = document.createElement('button')
      btn.className = 'melora-reduce-btn'
      btn.textContent = 'Hide / Reduce similar'
      btn.onclick = () => {
        const list = readJson(STORAGE.hiddenRails, [])
        if (!list.includes(rid)) list.push(rid)
        writeJson(STORAGE.hiddenRails, list)
        const firstMovie = sec.querySelector('.poster')?.movie
        if (firstMovie) api.sendRecEvent('dismiss', firstMovie)
        sec.remove()
      }
      head.appendChild(btn)
    }
  }

  function openCollectionDetail(col) {
    const api = window.MeloraDesktop
    const p = api.page(col.title)
    const sub = document.createElement('p')
    sub.textContent = col.subtitle || 'Curated editorial selection'
    p.appendChild(sub)
    const backRow = document.createElement('div')
    backRow.className = 'row'
    api.button(backRow, 'Back to Collections', () => api.selectTab('Collections'))
    p.appendChild(backRow)
    const grid = document.createElement('div')
    grid.className = 'grid'
    p.appendChild(grid)
    col.items.forEach(m => api.poster(grid, m, m.releaseInfo || ''))
  }

  // ---- Tab Router ----
  function handleTab(name, p) {
    const api = window.MeloraDesktop
    const catalog = getFilteredCatalog()
    if (name === 'Movies') {
      renderFilteredGrid(p, catalog.filter(m => m.mediaKind === 'movie' || m.type === 'movie'), 'Movies')
      return true
    }
    if (name === 'Series') {
      renderFilteredGrid(p, catalog.filter(m => m.type === 'series' && m.mediaKind !== 'anime'), 'Series')
      return true
    }
    if (name === 'Anime') {
      renderFilteredGrid(p, catalog.filter(m => m.mediaKind === 'anime' || (m.genres || []).some(g => /animation|anime/i.test(g))), 'Anime')
      return true
    }
    if (name === 'Collections') {
      const cols = Core.buildEditorialCollections(catalog)
      const grid = document.createElement('div')
      grid.className = 'melora-collections-grid'
      grid.style.margin = '12px 0'
      for (const col of cols) {
        const card = document.createElement('button')
        card.className = 'melora-collection-card'
        card.innerHTML = `<span class="mc-eyebrow">${col.items.length} Titles</span><span class="mc-title"></span><span class="mc-sub"></span>`
        card.querySelector('.mc-title').textContent = col.title
        card.querySelector('.mc-sub').textContent = col.subtitle || ''
        card.onclick = () => openCollectionDetail(col)
        grid.appendChild(card)
      }
      p.appendChild(grid)
      return true
    }
    if (name === 'Continue Watching') {
      const items = api.buildContinueItems?.() || []
      const grid = document.createElement('div')
      grid.className = 'grid'
      if (!items.length) {
        const empty = document.createElement('p')
        empty.textContent = 'Nothing in Continue Watching yet.'
        p.appendChild(empty)
      } else {
        items.forEach(({ movie, badge, frac }) => api.poster(grid, movie, badge, frac))
        p.appendChild(grid)
      }
      return true
    }
    if (name === 'Moods') { renderMoodCinema(p, catalog); return true }
    if (name === 'Ask MELORA') { renderAskMelora(p, catalog); return true }
    if (name === 'Mystery') { renderMysteryPremiere(p, catalog); return true }
    if (name === 'Journal') { renderFilmJournalPage(p); return true }
    return false
  }

  function renderFilteredGrid(p, items) {
    const api = window.MeloraDesktop
    ensureLiveCatalogPool().then(() => {
      if (!p.isConnected) return
      const grid = p.querySelector('.grid') || document.createElement('div')
      grid.className = 'grid'
      grid.replaceChildren()
      items.slice(0, 60).forEach(m => api.poster(grid, m, m.releaseInfo || ''))
      if (!grid.parentElement) p.appendChild(grid)
    })
  }

  // ---- Mood Cinema (Contract Fixed) ----
  function renderMoodCinema(p, initialCatalog) {
    const api = window.MeloraDesktop
    let activeMood = Core.MOOD_DEFINITIONS[0].id
    const filters = { maxRuntimeMin: null, languages: [], type: '' }
    let previousIds = []

    const panel = document.createElement('div')
    panel.className = 'melora-panel'
    panel.innerHTML = '<h2>Mood Cinema</h2><p>Pick a mood and optional constraints. Searches your live unified catalogue.</p>'
    const moodRow = document.createElement('div')
    moodRow.className = 'melora-chip-row'
    const filterRow = document.createElement('div')
    filterRow.className = 'melora-chip-row'
    const actionsRow = document.createElement('div')
    actionsRow.className = 'row'
    const hintsEl = document.createElement('div')
    hintsEl.className = 'melora-chip-row'
    const grid = document.createElement('div')
    grid.className = 'grid'

    function paint(refresh = false) {
      const catalog = getFilteredCatalog()
      for (const b of moodRow.children) b.classList.toggle('active', b.dataset.mood === activeMood)
      const res = refresh
        ? Core.refreshMoodPicks(catalog, activeMood, filters, previousIds, { limit: 12 })
        : Core.recommendByMood(catalog, activeMood, filters, { limit: 12 })
      const picks = res.picks || []
      previousIds = picks.map(x => api.canonicalId(x))
      grid.replaceChildren()
      hintsEl.replaceChildren()
      if (!picks.length) {
        const msg = document.createElement('p')
        msg.textContent = 'No exact matches with current filters.'
        hintsEl.appendChild(msg)
        for (const h of res.relaxHints || []) {
          const hb = document.createElement('button')
          hb.className = 'melora-chip'
          hb.textContent = h.label || ('Relax ' + h.filterKey)
          hb.onclick = () => {
            if (h.filterKey === 'maxRuntimeMin') filters.maxRuntimeMin = null
            if (h.filterKey === 'languages') filters.languages = []
            if (h.filterKey === 'type') filters.type = ''
            paint(false)
          }
          hintsEl.appendChild(hb)
        }
        return
      }
      picks.forEach(item => {
        const badge = item.matchScore ? `${Math.round(item.matchScore)}% match` : ''
        const btn = api.poster(grid, item, badge)
        if (item.reasons?.length) btn.title = item.reasons.join(' · ')
      })
    }

    for (const m of Core.MOOD_DEFINITIONS) {
      const b = document.createElement('button')
      b.className = 'melora-chip'
      b.dataset.mood = m.id
      b.textContent = m.label
      b.onclick = () => { activeMood = m.id; paint(false) }
      moodRow.appendChild(b)
    }

    const rtBtn = document.createElement('button')
    rtBtn.className = 'melora-chip'
    rtBtn.textContent = 'Under 100m'
    rtBtn.onclick = () => {
      filters.maxRuntimeMin = filters.maxRuntimeMin ? null : 100
      rtBtn.classList.toggle('active', !!filters.maxRuntimeMin)
      paint(false)
    }
    const refreshBtn = api.button(actionsRow, 'Refresh picks', () => paint(true))
    refreshBtn.classList.add('melora-pill-btn')
    filterRow.appendChild(rtBtn)
    panel.append(moodRow, filterRow, actionsRow, hintsEl)
    p.append(panel, grid)
    ensureLiveCatalogPool().then(() => { if (p.isConnected) paint(false) })
    paint(false)
  }

  // ---- Multi-Turn Ask MELORA (Contract Fixed + Upgraded) ----
  function renderAskMelora(p) {
    const api = window.MeloraDesktop
    let conv = Core.createAskMeloraConversation()
    let lastQuery = ''

    const panel = document.createElement('div')
    panel.className = 'melora-panel'
    panel.innerHTML = '<h2>Ask MELORA <span class="melora-ask-badge">Local Deterministic Engine</span></h2><p>Ask naturally across movies, series & anime, then refine with follow-ups like "make it shorter", "something newer", or "different language".</p>'

    const suggestions = document.createElement('div')
    suggestions.className = 'melora-chip-row'
    for (const promptText of ['90-min thriller', 'mind-bending sci-fi', 'anime under 25m', 'Hindi with English subtitles', 'make it shorter', 'something newer']) {
      const sb = document.createElement('button')
      sb.className = 'melora-chip'
      sb.textContent = promptText
      sb.onclick = () => { input.value = promptText; submitTurn(promptText) }
      suggestions.appendChild(sb)
    }

    const input = document.createElement('input')
    input.className = 'melora-input'
    input.type = 'search'
    input.placeholder = 'e.g., mind-bending sci-fi under 2 hours unwatched'

    const ctrlRow = document.createElement('div')
    ctrlRow.className = 'row'
    ctrlRow.style.marginTop = '10px'
    const goBtn = api.button(ctrlRow, 'Ask MELORA', () => submitTurn(input.value))
    goBtn.classList.add('melora-pill-btn', 'active')
    const newBtn = api.button(ctrlRow, 'New Conversation', () => {
      conv = Core.createAskMeloraConversation()
      turnsEl.replaceChildren()
      chipsRow.replaceChildren()
      grid.replaceChildren()
      status.textContent = 'Started a fresh conversation.'
    })
    newBtn.classList.add('melora-pill-btn')
    const retryBtn = api.button(ctrlRow, 'Retry', () => { if (lastQuery) submitTurn(lastQuery) })
    retryBtn.classList.add('melora-pill-btn')
    const copyBtn = api.button(ctrlRow, 'Copy Summary', () => {
      const txt = conv.lastResults.slice(0, 5).map(r => r.name).join(', ')
      if (txt && navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {})
    })
    copyBtn.classList.add('melora-pill-btn')

    const turnsEl = document.createElement('div')
    turnsEl.className = 'melora-ask-turns'
    const chipsRow = document.createElement('div')
    chipsRow.className = 'melora-chip-row'
    const status = document.createElement('p')
    const grid = document.createElement('div')
    grid.className = 'grid'

    function renderChips() {
      chipsRow.replaceChildren()
      const st = conv.filterState
      if (!st) return
      const addChip = (labelText, onRemove) => {
        const c = document.createElement('button')
        c.className = 'melora-chip active'
        c.textContent = labelText + ' ×'
        c.onclick = () => { onRemove(); rerunState() }
        chipsRow.appendChild(c)
      }
      for (const lang of st.languages || []) addChip('Lang: ' + lang, () => { st.languages = st.languages.filter(x => x !== lang) })
      for (const g of st.includeGenres || []) addChip('Genre: ' + g, () => { st.includeGenres = st.includeGenres.filter(x => x !== g) })
      if (st.runtime?.maxMin) addChip('≤ ' + st.runtime.maxMin + 'm', () => { st.runtime.maxMin = null })
      if (st.year?.exact) addChip('Year: ' + st.year.exact, () => { st.year.exact = null })
      else if (st.year?.min || st.year?.max) addChip(`${st.year.min || ''}-${st.year.max || ''}`, () => { st.year = { exact: null, min: null, max: null } })
      if (st.unwatchedOnly) addChip('Unwatched only', () => { st.unwatchedOnly = false })
    }

    function paintResults(res) {
      renderChips()
      grid.replaceChildren()
      const list = res.results || []
      status.textContent = `${list.length} grounded matches (${res.totalMatches || list.length} total)`
      list.slice(0, 24).forEach(m => {
        const badge = m.matchReason || m.releaseInfo || ''
        api.poster(grid, m, badge)
      })
    }

    function rerunState() {
      const watchedIds = Object.keys(api.getProgress())
      const res = Core.executeAskMelora(getFilteredCatalog(), conv.filterState, { watchedIds })
      conv.filterState = res.filterState
      conv.lastResults = res.results || []
      paintResults(res)
    }

    function submitTurn(qText) {
      const text = String(qText || '').trim()
      if (!text) return
      lastQuery = text
      const watchedIds = Object.keys(api.getProgress())
      const res = Core.sendAskMeloraTurn(conv, text, getFilteredCatalog(), { watchedIds })
      const turn = document.createElement('div')
      turn.className = 'melora-ask-turn'
      turn.innerHTML = `<strong>You:</strong> ${escapeHtml(text)} — <span>${Number((res.results || []).length) || 0} matches</span>`
      turnsEl.appendChild(turn)
      turnsEl.scrollTop = turnsEl.scrollHeight
      input.value = ''
      paintResults(res)
    }

    input.addEventListener('keydown', e => { if (e.key === 'Enter') submitTurn(input.value) })
    panel.append(suggestions, input, ctrlRow, turnsEl, chipsRow, status)
    p.append(panel, grid)
    ensureLiveCatalogPool()
    input.focus({ preventScroll: true })
  }

  // ---- Mystery Premiere (Contract Fixed) ----
  function renderMysteryPremiere(p) {
    const api = window.MeloraDesktop
    const host = document.createElement('div')
    p.appendChild(host)

    function pick(revealedNow = false) {
      host.replaceChildren()
      const catalog = getFilteredCatalog()
      const watchedIds = Object.keys(api.getProgress())
      const dismissedIds = readJson(STORAGE.reducedItems, [])
      const res = Core.pickMysteryPremiere(catalog, { watchedIds, dismissedIds, seed: Date.now() })
      const item = res?.item
      if (!item || res.exhausted) {
        const empty = document.createElement('p')
        empty.textContent = 'No eligible titles found for Mystery Premiere.'
        host.appendChild(empty)
        return
      }
      if (!revealedNow && !isReducedMotion()) {
        const curtain = document.createElement('div')
        curtain.className = 'melora-mystery-curtain'
        curtain.innerHTML = '<h2>Your Mystery Premiere is Ready</h2><p>A curated surprise from your unified catalogue, chosen without spoilers.</p>'
        const revBtn = api.button(curtain, 'Reveal Premiere', () => pick(true))
        revBtn.classList.add('melora-pill-btn', 'active')
        const skipBtn = api.button(curtain, 'Skip & Play Now', () => api.openMovie(item, true))
        skipBtn.classList.add('melora-pill-btn')
        host.appendChild(curtain)
        return
      }
      const clean = Core.normalizeTitleForDisplay(item)
      const card = document.createElement('div')
      card.className = 'melora-panel'
      card.innerHTML = `<h2>${escapeHtml(clean.name)}</h2><p>${escapeHtml([clean.releaseInfo, clean.lang, clean.imdbRating ? 'IMDb ' + clean.imdbRating : ''].filter(Boolean).join(' · '))}</p><p>${escapeHtml(clean.description || '')}</p>`
      const row = document.createElement('div')
      row.className = 'row'
      const playB = api.button(row, 'Play', () => api.openMovie(clean, true))
      playB.classList.add('melora-pill-btn', 'active')
      const detB = api.button(row, 'Details', () => api.openMovie(clean, false))
      detB.classList.add('melora-pill-btn')
      const againB = api.button(row, 'Pick Another', () => pick(false))
      againB.classList.add('melora-pill-btn')
      card.appendChild(row)
      host.appendChild(card)
    }
    ensureLiveCatalogPool().then(() => { if (p.isConnected) pick(false) })
    pick(false)
  }

  function renderFilmJournalPage(p) {
    const api = window.MeloraDesktop
    const panel = document.createElement('div')
    panel.className = 'melora-panel'
    panel.innerHTML = '<h2>Personal Film Journal</h2><p>Private ratings, notes, and rewatch logs stored locally on your device.</p>'
    const row = document.createElement('div')
    row.className = 'row'
    const expBtn = api.button(row, 'Export JSON', () => {
      const blob = new Blob([getJournal().exportJson()], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'melora-film-journal.json'
      a.click()
      URL.revokeObjectURL(a.href)
    })
    expBtn.classList.add('melora-pill-btn')
    panel.appendChild(row)

    const listHost = document.createElement('div')
    listHost.className = 'melora-detail-cards'
    const entries = getJournal().list()
    if (!entries.length) {
      const empty = document.createElement('p')
      empty.textContent = 'No journal entries yet. Open any movie or show and click "Film Journal" to log your thoughts.'
      panel.appendChild(empty)
    } else {
      for (const e of entries) {
        const c = document.createElement('div')
        c.className = 'melora-card'
        c.innerHTML = `<h3>${escapeHtml(e.title || e.titleId)} · ${escapeHtml(e.rating || '-')}/10</h3><p>${escapeHtml(e.notes || '')}</p>`
        const del = api.button(c, 'Delete', () => {
          getJournal().remove(e.id)
          persistJournal()
          api.selectTab('Journal')
        })
        del.classList.add('melora-reduce-btn')
        listHost.appendChild(c)
      }
    }
    p.append(panel, listHost)
  }

  // ---- Detail Enhancements ----
  function enhanceDetail(detail, m, ctx) {
    const api = window.MeloraDesktop
    if (!api || !detail) return
    const clean = Core.normalizeTitleForDisplay(m)
    const bar = document.createElement('div')
    bar.className = 'melora-detail-tools'

    const qBtn = api.button(bar, inQueue(clean) ? 'In Watch Queue' : '+ Watch Queue', () => {
      qBtn.textContent = toggleQueue(clean) ? 'In Watch Queue' : '+ Watch Queue'
    })
    qBtn.className = 'melora-pill-btn'

    const jBtn = api.button(bar, 'Film Journal', () => openJournalEntryModal(clean))
    jBtn.className = 'melora-pill-btn'

    const subBtn = api.button(bar, 'Subtitle Studio', () => openSubtitleStudioModal())
    subBtn.className = 'melora-pill-btn'

    const healthBtn = api.button(bar, 'Playback Health', () => openPlaybackHealthModal())
    healthBtn.className = 'melora-pill-btn'

    const nightBtn = api.button(bar, 'Cinema Night Mode', () => openCinemaNightMode(() => ctx.start()))
    nightBtn.className = 'melora-pill-btn'

    const handoffBtn = api.button(bar, 'Watch Handoff', () => openWatchHandoffModal(clean, ctx.currentProgressKey()))
    handoffBtn.className = 'melora-pill-btn'

    ctx.row.after(bar)

    const cards = document.createElement('div')
    cards.className = 'melora-detail-cards'

    const recap = document.createElement('div')
    recap.className = 'melora-card'
    const genres = Array.isArray(clean.genres) ? clean.genres : []
    recap.innerHTML = `<h3>Spoiler-Free Recap</h3><p>${clean.type === 'series' ? 'Series context: ' : 'Feature context: '}Released ${escapeHtml(clean.releaseInfo || 'recently')} in ${escapeHtml(ctx.getOrigLang() || clean.lang || 'Original language')}${genres.length ? ' · ' + escapeHtml(genres.slice(0, 3).join(', ')) : ''}. Safe overview with zero plot spoilers.</p>`

    const credits = document.createElement('div')
    credits.className = 'melora-card'
    const dirs = Array.isArray(clean.director) ? clean.director : (clean.director ? [clean.director] : [])
    const cast = Array.isArray(clean.cast) ? clean.cast : []
    credits.innerHTML = `<h3>Credits Companion</h3><p><strong>Director:</strong> ${dirs.length ? escapeHtml(dirs.join(', ')) : 'Listed in metadata'}<br><strong>Cast:</strong> ${cast.length ? escapeHtml(cast.slice(0, 4).join(', ')) : 'Full cast in Cinemeta'}<br><strong>ID:</strong> ${escapeHtml(api.getImdb(clean) || api.canonicalId(clean))}</p>`

    cards.append(recap, credits)
    bar.after(cards)
  }

  function openJournalEntryModal(m) {
    const api = window.MeloraDesktop
    const titleId = api.canonicalId(m)
    openModal('Film Journal · ' + (m.name || ''), modal => {
      const form = document.createElement('div')
      form.className = 'melora-form-grid'
      form.innerHTML = `
        <label>Rating (1-10)<input type="number" min="1" max="10" value="8" id="mj-rating"></label>
        <label>Notes<textarea rows="3" id="mj-notes" placeholder="Memorable scenes, cinematography, thoughts..."></textarea></label>
      `
      const saveBtn = document.createElement('button')
      saveBtn.className = 'melora-pill-btn active'
      saveBtn.textContent = 'Save Entry'
      saveBtn.onclick = () => {
        const rating = Number(form.querySelector('#mj-rating').value) || 8
        const notes = form.querySelector('#mj-notes').value || ''
        getJournal().add({ titleId, title: m.name, rating, notes })
        persistJournal()
        closeModal()
      }
      modal.append(form, saveBtn)
    })
  }

  function openSubtitleStudioModal() {
    const prefs = readJson(STORAGE.subtitles, { size: 22, opacity: 0.65, color: '#FFFFFF', offsetMs: 0 })
    openModal('Smart Subtitle Studio', modal => {
      const preview = document.createElement('div')
      preview.className = 'melora-sub-preview'
      const sample = document.createElement('span')
      sample.textContent = 'Sample subtitle dialogue — crisp & readable.'
      preview.appendChild(sample)

      const form = document.createElement('div')
      form.className = 'melora-form-grid'
      form.innerHTML = `
        <label>Font Size (px)<input type="range" min="16" max="34" value="${Number(prefs.size) || 22}" id="ms-size"></label>
        <label>Background Opacity<input type="range" min="0" max="0.9" step="0.05" value="${Number(prefs.opacity) ?? 0.65}" id="ms-op"></label>
        <label>Text Color<select id="ms-col"><option value="#FFFFFF">White</option><option value="#FDE047">Cinema Yellow</option><option value="#E4E4E7">Silver</option></select></label>
        <label>Timing Offset (ms)<input type="number" step="50" min="-2000" max="2000" value="${Number(prefs.offsetMs) || 0}" id="ms-off"></label>
      `
      form.querySelector('#ms-col').value = prefs.color

      const syncPreview = () => {
        sample.style.fontSize = form.querySelector('#ms-size').value + 'px'
        sample.style.color = form.querySelector('#ms-col').value
        sample.style.background = `rgba(0,0,0,${form.querySelector('#ms-op').value})`
        sample.style.padding = '4px 10px'
        sample.style.borderRadius = '6px'
      }
      form.addEventListener('input', syncPreview)
      syncPreview()

      const saveBtn = document.createElement('button')
      saveBtn.className = 'melora-pill-btn active'
      saveBtn.textContent = 'Save Subtitle Preset'
      saveBtn.onclick = () => {
        writeJson(STORAGE.subtitles, {
          size: Number(form.querySelector('#ms-size').value),
          opacity: Number(form.querySelector('#ms-op').value),
          color: form.querySelector('#ms-col').value,
          offsetMs: Number(form.querySelector('#ms-off').value)
        })
        closeModal()
      }
      modal.append(preview, form, saveBtn)
    })
  }

  function openPlaybackHealthModal() {
    const api = window.MeloraDesktop
    openModal('Playback Health', modal => {
      const box = document.createElement('div')
      box.className = 'melora-card'
      box.innerHTML = `<h3>MELORA Stream Engine Diagnostics</h3><p>Audio Language: ${escapeHtml(api.getPrefLang())}<br>Render Quality: ${escapeHtml(getRenderQuality())}<br>Local Engine: Connected (Adaptive Range Proxy + mpv)</p>`
      modal.appendChild(box)
    })
  }

  function openCinemaNightMode(onContinue) {
    closeModal()
    const overlay = document.createElement('div')
    overlay.className = 'melora-night-mode'
    overlay.innerHTML = '<h2>Cinema Night Mode</h2><p>Ambient dimming enabled. Lights down, distractions cleared.</p>'
    const row = document.createElement('div')
    row.className = 'row'
    if (onContinue) {
      const playB = document.createElement('button')
      playB.className = 'melora-pill-btn active'
      playB.textContent = 'Start Feature'
      playB.onclick = () => { closeModal(); onContinue() }
      row.appendChild(playB)
    }
    const exitB = document.createElement('button')
    exitB.className = 'melora-pill-btn'
    exitB.textContent = 'Skip / Exit Night Mode'
    exitB.onclick = closeModal
    row.appendChild(exitB)
    overlay.appendChild(row)
    document.body.appendChild(overlay)
    activeModal = overlay
    exitB.focus({ preventScroll: true })
  }

  function openWatchQueueModal() {
    const api = window.MeloraDesktop
    openModal('Saved Watch Queue', modal => {
      const q = getQueue()
      if (!q.length) {
        const p = document.createElement('p')
        p.textContent = 'Your Watch Queue is empty. Add titles from any detail page or hover preview.'
        modal.appendChild(p)
        return
      }
      q.forEach((item, idx) => {
        const row = document.createElement('div')
        row.className = 'melora-card'
        row.style.marginBottom = '8px'
        row.innerHTML = `<h3>${idx + 1}. ${escapeHtml(item.name)}</h3>`
        const btns = document.createElement('div')
        btns.className = 'row'
        const playB = document.createElement('button')
        playB.className = 'melora-pill-btn active'
        playB.textContent = 'Play'
        playB.onclick = () => { closeModal(); api.openMovie(item, true) }
        const upB = document.createElement('button')
        upB.className = 'melora-reduce-btn'
        upB.textContent = '↑'
        upB.onclick = () => {
          if (idx === 0) return
          ;[q[idx - 1], q[idx]] = [q[idx], q[idx - 1]]
          setQueue(q)
          openWatchQueueModal()
        }
        const rmB = document.createElement('button')
        rmB.className = 'melora-reduce-btn'
        rmB.textContent = 'Remove'
        rmB.onclick = () => { q.splice(idx, 1); setQueue(q); openWatchQueueModal() }
        btns.append(playB, upB, rmB)
        row.appendChild(btns)
        modal.appendChild(row)
      })
    })
  }

  function openHouseholdProfilesModal() {
    const api = window.MeloraDesktop
    const store = getHouseholdStore()
    openModal('Household Profiles', modal => {
      const list = store.listProfiles()
      const active = store.getActiveProfile()
      for (const prof of list) {
        const card = document.createElement('div')
        card.className = 'melora-card'
        card.style.marginBottom = '10px'
        card.innerHTML = `<h3>${escapeHtml(prof.name)} ${prof.isChild ? '(Kids · Max ' + escapeHtml(prof.maxAgeRating || 'PG') + ')' : '(Adult)'} ${active?.id === prof.id ? '· Active' : ''}</h3>`
        const row = document.createElement('div')
        row.className = 'row'
        const sw = document.createElement('button')
        sw.className = 'melora-pill-btn' + (active?.id === prof.id ? ' active' : '')
        sw.textContent = active?.id === prof.id ? 'Active' : 'Switch'
        sw.onclick = () => {
          if (!prof.isChild && prof.pinHash) {
            const pin = window.prompt('Enter Adult PIN:')
            if (!pin || !store.verifyPin(prof.id, pin)) return
          }
          store.switchProfile(prof.id)
          persistHousehold()
          closeModal()
          if (api.getTab() === 'Home') api.home()
        }
        const exp = document.createElement('button')
        exp.className = 'melora-reduce-btn'
        exp.textContent = 'Export'
        exp.onclick = () => {
          const data = store.exportProfile(prof.id)
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
          const a = document.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download = `melora-profile-${prof.name.toLowerCase()}.json`
          a.click()
          URL.revokeObjectURL(a.href)
        }
        row.append(sw, exp)
        if (!prof.isChild) {
          const pinB = document.createElement('button')
          pinB.className = 'melora-reduce-btn'
          pinB.textContent = prof.pinHash ? 'Change PIN' : 'Set PIN'
          pinB.onclick = () => {
            const p = window.prompt('Set 4-digit Adult PIN:')
            if (p && p.length >= 4) { store.setPin(prof.id, p); persistHousehold(); openHouseholdProfilesModal() }
          }
          row.appendChild(pinB)
        }
        if (list.length > 1) {
          const del = document.createElement('button')
          del.className = 'melora-reduce-btn'
          del.textContent = 'Delete'
          del.onclick = () => { store.deleteProfile(prof.id); persistHousehold(); openHouseholdProfilesModal() }
          row.appendChild(del)
        }
        card.appendChild(row)
        modal.appendChild(card)
      }
      const addB = document.createElement('button')
      addB.className = 'melora-pill-btn'
      addB.textContent = '+ Add Kids Profile'
      addB.onclick = () => { store.createProfile({ name: 'Kids ' + (list.length + 1), isChild: true, maxAgeRating: 'PG' }); persistHousehold(); openHouseholdProfilesModal() }
      modal.appendChild(addB)
    })
  }

  function openMovieNightMatchModal() {
    const api = window.MeloraDesktop
    const candidates = getFilteredCatalog().slice(0, 6)
    const session = Core.createMovieNightSession(candidates, { mode: 'pass-and-play' })
    let playerIdx = 1
    let cardIdx = 0
    openModal('Movie Night Match (Pass & Play)', modal => {
      const box = document.createElement('div')
      modal.appendChild(box)
      function render() {
        box.replaceChildren()
        if (cardIdx >= candidates.length) {
          const nextP = document.createElement('button')
          nextP.className = 'melora-pill-btn'
          nextP.textContent = `Pass to Player ${playerIdx + 1}`
          nextP.onclick = () => { playerIdx++; cardIdx = 0; render() }
          const tallyB = document.createElement('button')
          tallyB.className = 'melora-pill-btn active'
          tallyB.textContent = 'Tally Sealed Ballots'
          tallyB.onclick = () => {
            const res = session.tallyResults()
            box.replaceChildren()
            const h = document.createElement('h3')
            h.textContent = res.winner ? `Winner: ${res.winner.name}` : 'No clear winner'
            box.appendChild(h)
            if (res.winner) {
              const playW = document.createElement('button')
              playW.className = 'melora-pill-btn active'
              playW.textContent = 'Play Winner'
              playW.onclick = () => { closeModal(); api.openMovie(res.winner, true) }
              box.appendChild(playW)
            }
          }
          box.append(nextP, tallyB)
          return
        }
        const c = candidates[cardIdx]
        const info = document.createElement('div')
        info.className = 'melora-card'
        info.innerHTML = `<h3>Player ${playerIdx} (Ballots Sealed)</h3><p><strong>${escapeHtml(c.name)}</strong> · ${escapeHtml(c.releaseInfo || '')} · ${escapeHtml(c.lang || '')}</p>`
        const row = document.createElement('div')
        row.className = 'row'
        const likeB = document.createElement('button')
        likeB.className = 'melora-pill-btn active'
        likeB.textContent = 'Vote Yes'
        likeB.onclick = () => { session.submitVote('p' + playerIdx, api.canonicalId(c), 1); cardIdx++; render() }
        const passB = document.createElement('button')
        passB.className = 'melora-pill-btn'
        passB.textContent = 'Pass'
        passB.onclick = () => { session.submitVote('p' + playerIdx, api.canonicalId(c), 0); cardIdx++; render() }
        row.append(likeB, passB)
        box.append(info, row)
      }
      render()
    })
  }

  function openWatchHandoffModal(m, progressKey) {
    const api = window.MeloraDesktop
    const pairing = Core.createPocketPairingCode({ device: 'Melora Desktop' }, Date.now(), 120000)
    openModal('Watch Handoff & Pocket Remote', modal => {
      const card = document.createElement('div')
      card.className = 'melora-card'
      card.innerHTML = `<h3>Short-Lived Pairing Code</h3><p style="font-size:28px;font-weight:800;letter-spacing:.2em;color:#fff">${escapeHtml(pairing.code)}</p><p>Expires in 2 minutes. Transfers only titleId, episodeId, and positionMs (never raw URLs or tokens).</p>`
      modal.appendChild(card)
      if (m) {
        const curSec = api.getProgress()[progressKey]?.seconds || 0
        const payload = Core.buildWatchHandoffPayload({
          titleId: api.canonicalId(m),
          episodeId: m._resumeEpisode ? `s${m._resumeSeason || 1}e${m._resumeEpisode}` : undefined,
          positionMs: Math.round(curSec * 1000)
        })
        const pCard = document.createElement('div')
        pCard.className = 'melora-card'
        pCard.style.marginTop = '12px'
        pCard.innerHTML = `<h3>Ready Handoff Payload</h3><p>Title: ${escapeHtml(payload.titleId)} · Position: ${Math.round(payload.positionMs / 1000)}s</p>`
        modal.appendChild(pCard)
      }
    })
  }

  function enhanceProfileSheet(sheet) {
    const api = window.MeloraDesktop
    if (!api || !sheet) return
    const items = sheet.items
    const active = getHouseholdStore().getActiveProfile()
    api.button(items, 'Household profile · ' + (active?.name || 'Adult'), () => { api.closeSheet(); openHouseholdProfilesModal() })
    api.button(items, 'Render quality · ' + getRenderQuality(), () => {
      const order = ['HIGH', 'BALANCED', 'PERFORMANCE']
      const next = order[(order.indexOf(getRenderQuality()) + 1) % order.length]
      localStorage.setItem(STORAGE.renderQuality, next)
      applyMotionTokens()
      api.closeSheet()
    })
    api.button(items, 'Reduced motion · ' + (isReducedMotion() ? 'On' : 'Auto/Off'), () => {
      const next = !isReducedMotion()
      localStorage.setItem(STORAGE.reducedMotion, next ? '1' : '0')
      applyMotionTokens()
      api.closeSheet()
    })
    api.button(items, 'Subtitle Studio', () => { api.closeSheet(); openSubtitleStudioModal() })
    api.button(items, 'Playback Health', () => { api.closeSheet(); openPlaybackHealthModal() })
    api.button(items, 'Watch Queue (' + getQueue().length + ')', () => { api.closeSheet(); openWatchQueueModal() })
    api.button(items, 'Movie Night Match', () => { api.closeSheet(); openMovieNightMatchModal() })
    api.button(items, 'Check for Updates', () => { api.closeSheet(); openDesktopUpdateModal(true) })
  }

  let latestUpdateState = null

  function updateStatusText(st) {
    if (!st) return 'Checking update status...'
    if (st.state === 'checking') return 'Checking for updates...'
    if (st.state === 'available') return `Update v${escapeHtml(st.version)} is ready to download.`
    if (st.state === 'downloading') return `Downloading v${escapeHtml(st.version)} (${Math.round(st.progress || 0)}%)...`
    if (st.state === 'verifying') return 'Verifying SHA-256 checksum...'
    if (st.state === 'installing') return 'Launching installer...'
    if (st.state === 'up-to-date') return `You are on the latest version (v${escapeHtml(st.currentVersion || '')}).`
    if (st.state === 'error') return escapeHtml(st.error || 'Unable to check for updates.')
    return `Current version: v${escapeHtml(st.currentVersion || '')}`
  }

  function renderDesktopUpdateBanner(st) {
    latestUpdateState = st || latestUpdateState
    let banner = document.getElementById('melora-desktop-update-banner')
    const show = st && ['available', 'downloading', 'verifying', 'installing', 'error'].includes(st.state) && !(st.state === 'error' && !st.error)
    if (!show) {
      if (banner) banner.remove()
      return
    }
    if (!banner) {
      banner = document.createElement('div')
      banner.id = 'melora-desktop-update-banner'
      banner.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:9999;max-width:360px;padding:14px 16px;border-radius:14px;background:rgba(16,16,20,0.96);border:1px solid rgba(229,9,20,0.45);color:#f4f4f5;box-shadow:0 16px 40px rgba(0,0,0,0.65);backdrop-filter:blur(12px);font-size:13px;'
      document.body.appendChild(banner)
    }
    const busy = st.state === 'downloading' || st.state === 'verifying' || st.state === 'installing'
    const btnLabel = st.state === 'error' ? 'Retry' : (busy ? 'Working...' : 'Update Now')
    banner.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px">
        <strong style="color:#fff">MELORA Update ${st.version ? 'v' + escapeHtml(st.version) : ''}</strong>
        ${busy ? '' : '<button type="button" data-upd-dismiss style="background:none;border:0;color:#a1a1aa;cursor:pointer;font-size:16px">×</button>'}
      </div>
      <div style="color:#d4d4d8;margin-bottom:10px">${updateStatusText(st)}</div>
      ${st.state === 'downloading' ? `<div style="height:4px;border-radius:4px;background:#27272a;overflow:hidden;margin-bottom:10px"><div style="height:100%;width:${Math.min(100, Math.max(0, Number(st.progress || 0)))}%;background:#e50914"></div></div>` : ''}
      <div style="display:flex;gap:8px">
        <button type="button" data-upd-act ${busy ? 'disabled' : ''} style="flex:1;padding:8px 12px;border-radius:8px;border:0;background:#e50914;color:#fff;font-weight:600;cursor:pointer">${btnLabel}</button>
      </div>`
    const dismissBtn = banner.querySelector('[data-upd-dismiss]')
    if (dismissBtn) dismissBtn.onclick = () => banner.remove()
    const actBtn = banner.querySelector('[data-upd-act]')
    if (actBtn) {
      actBtn.onclick = () => {
        if (st.state === 'error') fetch('fdapp://library/update/check?force=1').then(r => r.json()).then(renderDesktopUpdateBanner).catch(() => {})
        else fetch('fdapp://library/update/install').then(r => r.json()).then(renderDesktopUpdateBanner).catch(() => {})
      }
    }
  }

  function openDesktopUpdateModal(forceCheck) {
    const paint = st => {
      latestUpdateState = st || latestUpdateState
      const box = openModal('MELORA Desktop Updates', `
        <p style="margin:0 0 12px;color:#d4d4d8">${updateStatusText(latestUpdateState)}</p>
        ${latestUpdateState?.notes ? `<p style="margin:0 0 12px;color:#a1a1aa;font-size:13px">${escapeHtml(latestUpdateState.notes)}</p>` : ''}
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button type="button" class="melora-btn" data-m-upd-check>Check Again</button>
          ${latestUpdateState?.available ? '<button type="button" class="melora-btn melora-btn-primary" data-m-upd-install>Download & Install</button>' : ''}
        </div>
      `)
      if (!box) return
      const chk = box.querySelector('[data-m-upd-check]')
      if (chk) chk.onclick = () => fetch('fdapp://library/update/check?force=1').then(r => r.json()).then(paint).catch(() => {})
      const inst = box.querySelector('[data-m-upd-install]')
      if (inst) inst.onclick = () => { closeModal(); fetch('fdapp://library/update/install').then(r => r.json()).then(renderDesktopUpdateBanner).catch(() => {}) }
    }
    if (forceCheck) {
      fetch('fdapp://library/update/check?force=1').then(r => r.json()).then(paint).catch(() => paint(latestUpdateState))
    } else {
      fetch('fdapp://library/update/status').then(r => r.json()).then(paint).catch(() => paint(latestUpdateState))
    }
  }

  function initDesktopUpdater() {
    fetch('fdapp://library/update/status').then(r => r.json()).then(renderDesktopUpdateBanner).catch(() => {})
    if (window.freedooomDesktop && typeof window.freedooomDesktop.on === 'function') {
      window.freedooomDesktop.on(ev => {
        if (ev && ev.type === 'update-status') {
          renderDesktopUpdateBanner(ev.payload || ev)
        }
      })
    }
  }

  function init() {
    applyMotionTokens()
    ensureLiveCatalogPool()
    initDesktopUpdater()
    document.addEventListener('pointerenter', e => {
      const p = e.target?.closest?.('.poster')
      if (p && p.movie) scheduleCinemaPreview(p)
    }, true)
    document.addEventListener('pointerleave', e => {
      if (e.target?.closest?.('.poster') === previewTarget) clearTimeout(previewTimer)
    }, true)
    document.addEventListener('focusin', e => {
      const p = e.target?.closest?.('.poster')
      if (p && p.movie) scheduleCinemaPreview(p)
      else if (!e.target?.closest?.('.melora-cinema-preview')) stopCinemaPreview()
    }, true)
    document.addEventListener('focusout', e => {
      if (!e.relatedTarget?.closest?.('.melora-cinema-preview')) clearTimeout(previewTimer)
    }, true)
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopCinemaPreview() })
    window.addEventListener('blur', stopCinemaPreview)
    window.addEventListener('scroll', stopCinemaPreview, { capture: true, passive: true })
  }

  window.MeloraDesktopFeatures = {
    init,
    enhanceHero,
    enhanceContinueWatching,
    injectHomeSections,
    handleTab,
    enhanceDetail,
    enhanceProfileSheet,
    openHouseholdProfilesModal,
    closeActiveOverlay: () => {
      stopCinemaPreview()
      return closeModal()
    }
  }
})()
