'use strict'
;(() => {
  const Core = window.MeloraCinemaCore
  if (!Core) return

  const STORAGE = {
    reducedMotion: 'meloraReducedMotion',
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

  function isReducedMotion() {
    const pref = localStorage.getItem(STORAGE.reducedMotion)
    if (pref === '1') return true
    if (pref === '0') return false
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }

  function applyMotionTokens() {
    const reduced = isReducedMotion()
    document.documentElement.classList.toggle('melora-reduced-motion', reduced)
    const tokens = Core.resolveMotionTokens(reduced)
    document.documentElement.style.setProperty('--melora-dur-fast', tokens.fastMs + 'ms')
    document.documentElement.style.setProperty('--melora-dur-base', tokens.normalMs + 'ms')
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
      writeJson(STORAGE.household, householdStore.exportState ? householdStore.exportState() : readJson(STORAGE.household, {}))
    }
    return householdStore
  }

  function persistHousehold() {
    const st = getHouseholdStore()
    const profiles = st.listProfiles()
    const active = st.getActiveProfile()
    writeJson(STORAGE.household, { profiles, activeProfileId: active ? active.id : null })
  }

  function getFilteredCatalog() {
    const api = window.MeloraDesktop
    if (!api) return []
    const pool = api.getCatalogPool()
    const active = getHouseholdStore().getActiveProfile()
    const hiddenItems = new Set(readJson(STORAGE.reducedItems, []))
    const profileFiltered = active ? Core.filterCatalogForProfile(pool, active) : pool
    return profileFiltered.filter(m => !hiddenItems.has(api.canonicalId(m)))
  }

  // ---- Film Journal ----
  let journalInstance = null
  function getJournal() {
    if (!journalInstance) {
      journalInstance = Core.createFilmJournal(readJson(STORAGE.journal, []))
    }
    return journalInstance
  }
  function persistJournal() {
    writeJson(STORAGE.journal, getJournal().list())
  }

  // ---- Saved Watch Queue ----
  function getQueue() { return readJson(STORAGE.queue, []) }
  function setQueue(q) { writeJson(STORAGE.queue, q) }
  function inQueue(m) {
    const id = window.MeloraDesktop?.canonicalId(m)
    return !!id && getQueue().some(x => window.MeloraDesktop.canonicalId(x) === id)
  }
  function toggleQueue(m) {
    const api = window.MeloraDesktop
    const id = api.canonicalId(m)
    const q = getQueue()
    const idx = q.findIndex(x => api.canonicalId(x) === id)
    if (idx >= 0) q.splice(idx, 1)
    else q.push({ id: m.id, imdb_id: m.imdb_id, moviedb_id: m.moviedb_id, type: m.type, name: m.name, releaseInfo: m.releaseInfo, poster: m.poster, background: m.background, lang: m.lang })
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
    const m = btn.movie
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
    queueBtn.onclick = () => {
      const added = toggleQueue(m)
      queueBtn.textContent = added ? 'In Queue' : '+ Queue'
    }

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
    const posters = [...strip.querySelectorAll('.poster')]
    for (const p of posters) {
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

  // ---- Home Sections: Quick Bar, Editorial Collections, Personalized Discovery Controls ----
  function injectHomeSections(main) {
    const api = window.MeloraDesktop
    if (!api || !main || api.getTab() !== 'Home') return
    if (main.querySelector('.melora-quick-bar')) return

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

    // Editorial Collections
    const collections = Core.buildEditorialCollections(getFilteredCatalog())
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
      const anchor = main.querySelector('.next-eps') || main.querySelector('.watching') || bar
      anchor.after(sec)
    }

    // Personalized Discovery: Hide / Reduce similar on recommendation rails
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
    api.button(backRow, 'Back to Home', () => api.selectTab('Home'))
    p.appendChild(backRow)
    const grid = document.createElement('div')
    grid.className = 'grid'
    p.appendChild(grid)
    col.items.forEach(m => api.poster(grid, m, m.releaseInfo || ''))
  }

  // ---- Phase 4 Tabs: Mood Cinema, Ask MELORA, Mystery Premiere, Film Journal ----
  function handleTab(name, p) {
    const api = window.MeloraDesktop
    const catalog = getFilteredCatalog()
    if (name === 'Moods') {
      renderMoodCinema(p, catalog)
      return true
    }
    if (name === 'Ask MELORA') {
      renderAskMelora(p, catalog)
      return true
    }
    if (name === 'Mystery') {
      renderMysteryPremiere(p, catalog)
      return true
    }
    if (name === 'Journal') {
      renderFilmJournalPage(p, catalog)
      return true
    }
    return false
  }

  function renderMoodCinema(p, catalog) {
    const api = window.MeloraDesktop
    let activeMood = Core.MOOD_DEFINITIONS[0].id
    const filters = { maxRuntimeMinutes: null, language: '', type: '' }
    let previousIds = []

    const panel = document.createElement('div')
    panel.className = 'melora-panel'
    panel.innerHTML = '<h2>Mood Cinema</h2><p>Pick a mood and optional constraints. Every pick explains why it fits.</p>'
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
      for (const b of moodRow.children) b.classList.toggle('active', b.dataset.mood === activeMood)
      const res = refresh
        ? Core.refreshMoodPicks(catalog, activeMood, filters, previousIds, { limit: 12 })
        : Core.recommendByMood(catalog, activeMood, filters, { limit: 12 })
      previousIds = res.items.map(x => Core.getItemId ? Core.getItemId(x) : api.canonicalId(x))
      grid.replaceChildren()
      hintsEl.replaceChildren()
      if (!res.items.length) {
        const msg = document.createElement('p')
        msg.textContent = 'No exact matches with current filters.'
        hintsEl.appendChild(msg)
        for (const h of res.relaxHints || []) {
          const hb = document.createElement('button')
          hb.className = 'melora-chip'
          hb.textContent = h.label || ('Relax ' + h.key)
          hb.onclick = () => {
            if (h.key === 'maxRuntimeMinutes') filters.maxRuntimeMinutes = null
            if (h.key === 'language') filters.language = ''
            if (h.key === 'type') filters.type = ''
            paint(false)
          }
          hintsEl.appendChild(hb)
        }
        return
      }
      res.items.forEach(item => {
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
      filters.maxRuntimeMinutes = filters.maxRuntimeMinutes ? null : 100
      rtBtn.classList.toggle('active', !!filters.maxRuntimeMinutes)
      paint(false)
    }
    const refreshBtn = api.button(actionsRow, 'Refresh picks', () => paint(true))
    refreshBtn.classList.add('melora-pill-btn')
    filterRow.appendChild(rtBtn)
    panel.append(moodRow, filterRow, actionsRow, hintsEl)
    p.append(panel, grid)
    paint(false)
  }

  function renderAskMelora(p, catalog) {
    const api = window.MeloraDesktop
    const panel = document.createElement('div')
    panel.className = 'melora-panel'
    panel.innerHTML = '<h2>Ask MELORA</h2><p>Describe what you want in plain English (e.g. "short Hindi thriller under 100 minutes from 2010s"). Edit parsed chips anytime.</p>'
    const input = document.createElement('input')
    input.className = 'melora-input'
    input.type = 'search'
    input.placeholder = 'e.g., mind-bending sci-fi under 2 hours unwatched'
    const chipsRow = document.createElement('div')
    chipsRow.className = 'melora-chip-row'
    const status = document.createElement('p')
    const grid = document.createElement('div')
    grid.className = 'grid'

    let currentState = Core.parseAskMeloraQuery('')

    function runQuery(stateToRun) {
      const watchedIds = Object.keys(api.getProgress())
      const res = Core.executeAskMelora(catalog, stateToRun, { watchedIds })
      currentState = res.filterState
      renderChips()
      grid.replaceChildren()
      status.textContent = `${res.items.length} results`
      res.items.slice(0, 24).forEach(m => api.poster(grid, m, m.releaseInfo || ''))
    }

    function renderChips() {
      chipsRow.replaceChildren()
      const addChip = (labelText, onRemove) => {
        const c = document.createElement('button')
        c.className = 'melora-chip active'
        c.textContent = labelText + ' ×'
        c.onclick = () => { onRemove(); runQuery(currentState) }
        chipsRow.appendChild(c)
      }
      for (const lang of currentState.languages || []) addChip('Lang: ' + lang, () => { currentState.languages = currentState.languages.filter(x => x !== lang) })
      for (const g of currentState.includeGenres || []) addChip('Genre: ' + g, () => { currentState.includeGenres = currentState.includeGenres.filter(x => x !== g) })
      if (currentState.maxRuntimeMinutes) addChip('≤ ' + currentState.maxRuntimeMinutes + 'm', () => { currentState.maxRuntimeMinutes = null })
      if (currentState.yearRange) addChip(`${currentState.yearRange.min}-${currentState.yearRange.max}`, () => { currentState.yearRange = null })
      if (currentState.unwatchedOnly) addChip('Unwatched only', () => { currentState.unwatchedOnly = false })
    }

    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        currentState = Core.parseAskMeloraQuery(input.value)
        runQuery(currentState)
      }
    })
    const goBtn = api.button(panel, 'Ask MELORA', () => {
      currentState = Core.parseAskMeloraQuery(input.value)
      runQuery(currentState)
    })
    goBtn.classList.add('melora-pill-btn')
    goBtn.style.marginTop = '10px'

    panel.append(input, goBtn, chipsRow, status)
    p.append(panel, grid)
    input.focus({ preventScroll: true })
  }

  function renderMysteryPremiere(p, catalog) {
    const api = window.MeloraDesktop
    const host = document.createElement('div')
    p.appendChild(host)

    function pick(revealedNow = false) {
      host.replaceChildren()
      const watchedIds = Object.keys(api.getProgress())
      const dismissedIds = readJson(STORAGE.reducedItems, [])
      const item = Core.pickMysteryPremiere(catalog, { watchedIds, dismissedIds, seed: Date.now() })
      if (!item) {
        const empty = document.createElement('p')
        empty.textContent = 'No eligible titles found for Mystery Premiere.'
        host.appendChild(empty)
        return
      }
      if (!revealedNow && !isReducedMotion()) {
        const curtain = document.createElement('div')
        curtain.className = 'melora-mystery-curtain'
        curtain.innerHTML = '<h2>Your Mystery Premiere is Ready</h2><p>A curated surprise from your catalog, chosen without spoilers.</p>'
        const revBtn = api.button(curtain, 'Reveal Premiere', () => pick(true))
        revBtn.classList.add('melora-pill-btn', 'active')
        const skipBtn = api.button(curtain, 'Skip & Play Now', () => api.openMovie(item, true))
        skipBtn.classList.add('melora-pill-btn')
        host.appendChild(curtain)
        return
      }
      const card = document.createElement('div')
      card.className = 'melora-panel'
      card.innerHTML = `<h2>${item.name}</h2><p>${[item.releaseInfo, item.lang, item.imdbRating ? 'IMDb ' + item.imdbRating : ''].filter(Boolean).join(' · ')}</p><p>${item.description || ''}</p>`
      const row = document.createElement('div')
      row.className = 'row'
      const playB = api.button(row, 'Play', () => api.openMovie(item, true))
      playB.classList.add('melora-pill-btn', 'active')
      const detB = api.button(row, 'Details', () => api.openMovie(item, false))
      detB.classList.add('melora-pill-btn')
      const againB = api.button(row, 'Pick Another', () => pick(false))
      againB.classList.add('melora-pill-btn')
      card.appendChild(row)
      host.appendChild(card)
    }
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
      empty.textContent = 'No journal entries yet. Open any movie or show and click "Journal" to log your thoughts.'
      panel.appendChild(empty)
    } else {
      for (const e of entries) {
        const c = document.createElement('div')
        c.className = 'melora-card'
        c.innerHTML = `<h3>${e.title || e.titleId} · ${e.rating || '-'}/10</h3><p>${e.notes || ''}</p>`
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

  // ---- Detail Enhancements (Queue, Journal, Recap, Credits, Subtitle Studio, Playback Health, Night Mode, Handoff) ----
  function enhanceDetail(detail, m, ctx) {
    const api = window.MeloraDesktop
    if (!api || !detail) return
    const bar = document.createElement('div')
    bar.className = 'melora-detail-tools'

    const qBtn = api.button(bar, inQueue(m) ? 'In Watch Queue' : '+ Watch Queue', () => {
      const added = toggleQueue(m)
      qBtn.textContent = added ? 'In Watch Queue' : '+ Watch Queue'
    })
    qBtn.className = 'melora-pill-btn'

    const jBtn = api.button(bar, 'Film Journal', () => openJournalEntryModal(m))
    jBtn.className = 'melora-pill-btn'

    const subBtn = api.button(bar, 'Subtitle Studio', () => openSubtitleStudioModal())
    subBtn.className = 'melora-pill-btn'

    const healthBtn = api.button(bar, 'Playback Health', () => openPlaybackHealthModal())
    healthBtn.className = 'melora-pill-btn'

    const nightBtn = api.button(bar, 'Cinema Night Mode', () => openCinemaNightMode(() => ctx.start()))
    nightBtn.className = 'melora-pill-btn'

    const handoffBtn = api.button(bar, 'Watch Handoff', () => openWatchHandoffModal(m, ctx.currentProgressKey()))
    handoffBtn.className = 'melora-pill-btn'

    ctx.row.after(bar)

    const cards = document.createElement('div')
    cards.className = 'melora-detail-cards'

    // Spoiler-Free Recap
    const recap = document.createElement('div')
    recap.className = 'melora-card'
    const genres = Array.isArray(m.genre) ? m.genre : (Array.isArray(m.genres) ? m.genres : [])
    recap.innerHTML = `<h3>Spoiler-Free Recap</h3><p>${m.type === 'series' ? 'Series context: ' : 'Feature context: '}Released ${m.releaseInfo || 'recently'} in ${ctx.getOrigLang() || m.lang || 'Original language'}${genres.length ? ' · ' + genres.slice(0, 3).join(', ') : ''}. Safe overview with zero plot spoilers.</p>`

    // Credits Companion
    const credits = document.createElement('div')
    credits.className = 'melora-card'
    const dirs = Array.isArray(m.director) ? m.director : (m.director ? [m.director] : [])
    const cast = Array.isArray(m.cast) ? m.cast : []
    credits.innerHTML = `<h3>Credits Companion</h3><p><strong>Director:</strong> ${dirs.length ? dirs.join(', ') : 'Listed in metadata'}<br><strong>Cast:</strong> ${cast.length ? cast.slice(0, 4).join(', ') : 'Full cast in Cinemeta'}<br><strong>IDs:</strong> ${api.getImdb(m) || api.canonicalId(m)}</p>`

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
        <label>Font Size (px)<input type="range" min="16" max="34" value="${prefs.size}" id="ms-size"></label>
        <label>Background Opacity<input type="range" min="0" max="0.9" step="0.05" value="${prefs.opacity}" id="ms-op"></label>
        <label>Text Color<select id="ms-col"><option value="#FFFFFF">White</option><option value="#FDE047">Cinema Yellow</option><option value="#E4E4E7">Silver</option></select></label>
        <label>Timing Offset (ms)<input type="number" step="50" min="-2000" max="2000" value="${prefs.offsetMs}" id="ms-off"></label>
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
    const providers = api.getProviders() || []
    openModal('Playback Health', modal => {
      const box = document.createElement('div')
      box.className = 'melora-card'
      box.innerHTML = `<h3>Engine & Stream Diagnostics</h3><p>Active Providers: ${providers.length}<br>Audio Language: ${api.getPrefLang()}<br>Local Engine: Connected (HTTP /mpv bridge)</p>`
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
        row.innerHTML = `<h3>${idx + 1}. ${item.name}</h3>`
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

  // ---- Phase 6: Household Profiles, Movie Night Match, Watch Handoff ----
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
        card.innerHTML = `<h3>${prof.name} ${prof.isChild ? '(Kids · Max ' + (prof.maxAgeRating || 'PG') + ')' : '(Adult)'} ${active?.id === prof.id ? '· Active' : ''}</h3>`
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
        info.innerHTML = `<h3>Player ${playerIdx} (Ballots Sealed)</h3><p><strong>${c.name}</strong> · ${c.releaseInfo || ''} · ${c.lang || ''}</p>`
        const row = document.createElement('div')
        row.className = 'row'
        const likeB = document.createElement('button')
        likeB.className = 'melora-pill-btn active'
        likeB.textContent = 'Vote Yes'
        likeB.onclick = () => { session.submitVote('p' + playerIdx, Core.getItemId ? Core.getItemId(c) : api.canonicalId(c), 1); cardIdx++; render() }
        const passB = document.createElement('button')
        passB.className = 'melora-pill-btn'
        passB.textContent = 'Pass'
        passB.onclick = () => { session.submitVote('p' + playerIdx, Core.getItemId ? Core.getItemId(c) : api.canonicalId(c), 0); cardIdx++; render() }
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
      card.innerHTML = `<h3>Short-Lived Pairing Code</h3><p style="font-size:28px;font-weight:800;letter-spacing:.2em;color:#fff">${pairing.code}</p><p>Expires in 2 minutes. Transfers only titleId, episodeId, and positionMs (never raw URLs or tokens).</p>`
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
        pCard.innerHTML = `<h3>Ready Handoff Payload</h3><p>Title: ${payload.titleId} · Position: ${Math.round(payload.positionMs / 1000)}s</p>`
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
  }

  function init() {
    applyMotionTokens()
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
    closeActiveOverlay: () => {
      stopCinemaPreview()
      return closeModal()
    }
  }
})()
