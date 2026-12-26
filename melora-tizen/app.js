(function () {
  'use strict';

  var TIZEN_KEYS = [
    'MediaPlayPause',
    'MediaPlay',
    'MediaPause',
    'MediaStop',
    'MediaRewind',
    'MediaFastForward',
    'ColorF0Red',
    'ColorF1Green',
    'ColorF2Yellow',
    'ColorF3Blue',
    'Info'
  ];

  var AUTHORIZED_STREAMS = [
    {
      id: 'bbb-mp4',
      title: 'Big Buck Bunny (MP4)',
      format: 'MP4 · H.264 / AAC',
      url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
      badge: 'HTML5 + AVPlay',
      year: '2008',
      genre: 'Animation · Comedy',
      duration: '10 min',
      description: 'Authorized Blender Foundation open-movie MP4 sample for baseline H.264 hardware decode verification.'
    },
    {
      id: 'sintel-mp4',
      title: 'Sintel (MP4)',
      format: 'MP4 · H.264 / AAC',
      url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
      badge: '1080p Sample',
      year: '2010',
      genre: 'Fantasy · Animation',
      duration: '15 min',
      description: 'Blender Institute open-license short film used to test dark-scene shadow gradients and 10-foot UI contrast.'
    },
    {
      id: 'tos-mp4',
      title: 'Tears of Steel (MP4)',
      format: 'MP4 · H.264 / AAC',
      url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
      badge: 'Live Action VFX',
      year: '2012',
      genre: 'Sci-Fi · Action',
      duration: '12 min',
      description: 'Live-action and CGI open-movie reference stream for testing motion handling and seek responsiveness.'
    },
    {
      id: 'mux-hls',
      title: 'Big Buck Bunny (HLS)',
      format: 'HLS · .m3u8 Adaptive',
      url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      badge: 'HLS / AVPlay',
      year: '2008',
      genre: 'Adaptive Stream',
      duration: '10 min',
      description: 'Authorized Mux public HLS test stream for verifying Tizen AVPlay adaptive bitrate vs browser MSE support.'
    }
  ];

  var RAILS = [
    {
      id: 'featured',
      title: 'Featured Stage & Authorized Samples',
      subtitle: 'D-pad Left/Right to browse, Enter to play',
      filter: 'all',
      items: [
        AUTHORIZED_STREAMS[0],
        AUTHORIZED_STREAMS[1],
        AUTHORIZED_STREAMS[2],
        AUTHORIZED_STREAMS[3]
      ]
    },
    {
      id: 'cinema',
      title: 'Melora Cinema Showcase',
      subtitle: '10-foot poster cards & focus ring preview',
      filter: 'movies',
      items: [
        {
          id: 'showcase-thriller',
          title: 'Midnight Signal',
          badge: '4K HDR',
          year: '2025',
          genre: 'Mystery · Thriller',
          duration: '118 min',
          description: 'A late-night radio archivist uncovers a recurring numbers broadcast across coastal relay towers.',
          streamId: 'tos-mp4'
        },
        {
          id: 'showcase-indian',
          title: 'Monsoon Express',
          badge: 'Telugu · Hindi',
          year: '2024',
          genre: 'Drama · Adventure',
          duration: '132 min',
          description: 'Three strangers share a sleeper compartment across the Western Ghats as a cyclone closes in.',
          streamId: 'sintel-mp4'
        },
        {
          id: 'showcase-scifi',
          title: 'Orbital Glass',
          badge: 'Dolby Audio',
          year: '2025',
          genre: 'Sci-Fi · Drama',
          duration: '104 min',
          description: 'An orbital telescope engineer races to realign a drifting mirror array before solar minimum.',
          streamId: 'bbb-mp4'
        }
      ]
    },
    {
      id: 'series',
      title: 'Series & Episodic Rails',
      subtitle: 'Built for Samsung Tizen 6.0+ TVs',
      filter: 'series',
      items: [
        {
          id: 'series-1',
          title: 'Crimson Relay',
          badge: 'S1 · 8 Eps',
          year: '2025',
          genre: 'Crime · Mystery',
          duration: '48 min / ep',
          description: 'A maritime customs analyst traces encrypted container manifests across three port cities.',
          streamId: 'mux-hls'
        },
        {
          id: 'series-2',
          title: 'Silver Screen Notes',
          badge: 'Docuseries',
          year: '2024',
          genre: 'Documentary',
          duration: '35 min / ep',
          description: 'Behind-the-scenes essays on sound design, anamorphic lenses, and independent cinema.',
          streamId: 'sintel-mp4'
        },
        {
          id: 'series-3',
          title: 'Parallel Frame',
          badge: 'S2 · 6 Eps',
          year: '2025',
          genre: 'Sci-Fi · Thriller',
          duration: '52 min / ep',
          description: 'Two film restorationists discover spliced frames that predict local power grid blackouts.',
          streamId: 'tos-mp4'
        }
      ]
    }
  ];

  var RENDER_QUALITIES = ['HIGH', 'BALANCED', 'PERFORMANCE'];

  var PROVIDER_WORDS_RE = /\b(stremio|cinemeta|tmdb|imdb|fmhy|lagoon|freedooom|mux|blender\s+foundation|blender\s+institute)\b/gi;
  var RAW_URL_RE = /https?:\/\/\S+/gi;

  function sanitizeDisplayText(text) {
    if (!text) return '';
    return String(text)
      .replace(RAW_URL_RE, '')
      .replace(PROVIDER_WORDS_RE, 'MELORA')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function normalizeTitleForDisplay(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var title = sanitizeDisplayText(raw.title || raw.name || 'Untitled');
    var badge = sanitizeDisplayText(raw.badge || 'HD');
    var year = raw.year ? String(raw.year) : '';
    var genre = sanitizeDisplayText(raw.genre || 'Cinema');
    var duration = sanitizeDisplayText(raw.duration || '');
    var description = sanitizeDisplayText(raw.description || '');
    return {
      id: raw.id || title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      type: raw.type === 'series' ? 'series' : 'movie',
      title: title,
      badge: badge,
      year: year,
      genre: genre,
      duration: duration,
      description: description,
      streamId: raw.streamId || (raw.url ? raw.id : 'bbb-mp4'),
      url: raw.url || ''
    };
  }

  function deduplicateUnifiedCatalog(items) {
    var seen = Object.create(null);
    var result = [];
    (items || []).forEach(function (raw) {
      var norm = normalizeTitleForDisplay(raw);
      if (!norm) return;
      var key = norm.type + ':' + norm.title.toLowerCase() + ':' + norm.year;
      if (seen[key]) return;
      seen[key] = true;
      result.push(norm);
    });
    return result;
  }

  function detectDefaultRenderQuality() {
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return 'PERFORMANCE';
    try {
      var saved = window.localStorage.getItem('meloraRenderQuality');
      if (RENDER_QUALITIES.indexOf(saved) !== -1) return saved;
    } catch (_err) {}
    return 'BALANCED';
  }

  var state = {
    activeNav: 'home',
    activeView: 'home',
    selectedStream: AUTHORIZED_STREAMS[0],
    engineMode: 'auto', // 'auto' | 'html5' | 'avplay'
    renderQuality: detectDefaultRenderQuality(),
    carouselIndex: 0,
    playbackState: 'IDLE',
    avplayOpen: false,
    keyLog: []
  };

  var els = {};

  function hasTizen() {
    return typeof window.tizen !== 'undefined';
  }

  function hasAvPlay() {
    return typeof window.webapis !== 'undefined' && Boolean(window.webapis.avplay);
  }

  function cacheElements() {
    els.runtimePill = document.getElementById('runtime-pill');
    els.runtimeLabel = document.getElementById('runtime-label');
    els.qualityToggleBtn = document.getElementById('quality-toggle-btn');
    els.qualityLabel = document.getElementById('quality-label');
    els.carouselQualityHint = document.getElementById('carousel-quality-hint');
    els.carousel3d = document.getElementById('carousel-3d');
    els.homeView = document.getElementById('home-view');
    els.compatView = document.getElementById('compat-view');
    els.heroEyebrow = document.getElementById('hero-eyebrow');
    els.heroTitle = document.getElementById('hero-title');
    els.heroMeta = document.getElementById('hero-meta');
    els.heroDesc = document.getElementById('hero-desc');
    els.heroPlayBtn = document.getElementById('hero-play-btn');
    els.heroCompatBtn = document.getElementById('hero-compat-btn');
    els.railsContainer = document.getElementById('rails-container');
    els.compatBackBtn = document.getElementById('compat-back-btn');
    els.html5Player = document.getElementById('html5-player');
    els.avPlayerObj = document.getElementById('av-player-obj');
    els.playerStatusBadge = document.getElementById('player-status-badge');
    els.playerStreamName = document.getElementById('player-stream-name');
    els.playerTime = document.getElementById('player-time');
    els.ctrlPlayPause = document.getElementById('ctrl-play-pause');
    els.ctrlRew = document.getElementById('ctrl-rew');
    els.ctrlFwd = document.getElementById('ctrl-fwd');
    els.ctrlStop = document.getElementById('ctrl-stop');
    els.ctrlEngine = document.getElementById('ctrl-engine');
    els.streamSelector = document.getElementById('stream-selector');
    els.capList = document.getElementById('cap-list');
    els.keyLog = document.getElementById('key-log');
    els.exitDialog = document.getElementById('exit-dialog');
    els.exitConfirmBtn = document.getElementById('exit-confirm-btn');
    els.exitCancelBtn = document.getElementById('exit-cancel-btn');
  }

  function registerTizenKeys() {
    if (!hasTizen() || !window.tizen.tvinputdevice) {
      return;
    }
    try {
      if (typeof window.tizen.tvinputdevice.registerKeyBatch === 'function') {
        window.tizen.tvinputdevice.registerKeyBatch(TIZEN_KEYS);
      } else {
        TIZEN_KEYS.forEach(function (keyName) {
          window.tizen.tvinputdevice.registerKey(keyName);
        });
      }
    } catch (err) {
      logKeyEvent('Tizen key registration warning: ' + err.message, 0);
    }
  }

  function updateRuntimeBanner() {
    var onTizen = hasTizen();
    var avplayReady = hasAvPlay();
    if (onTizen) {
      els.runtimePill.classList.add('is-tizen');
      els.runtimeLabel.textContent = avplayReady ? 'Tizen TV · AVPlay Ready' : 'Tizen TV · HTML5 Mode';
    } else {
      els.runtimePill.classList.remove('is-tizen');
      els.runtimeLabel.textContent = 'Browser Preview · HTML5 Fallback';
    }
  }

  function applyRenderQuality(quality) {
    var normalized = RENDER_QUALITIES.indexOf(quality) !== -1 ? quality : 'BALANCED';
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var effective = reduced ? 'PERFORMANCE' : normalized;
    state.renderQuality = effective;
    document.documentElement.setAttribute('data-render-quality', effective);
    if (els.qualityLabel) els.qualityLabel.textContent = effective;
    if (els.carouselQualityHint) {
      els.carouselQualityHint.textContent = effective === 'PERFORMANCE'
        ? '2D Performance Mode · D-pad Left/Right · Enter to watch'
        : '3D Perspective (' + effective + ') · D-pad Left/Right · Enter to watch';
    }
    try {
      window.localStorage.setItem('meloraRenderQuality', normalized);
    } catch (_err) {}
  }

  function cycleRenderQuality() {
    var next = RENDER_QUALITIES[(RENDER_QUALITIES.indexOf(state.renderQuality) + 1) % RENDER_QUALITIES.length];
    applyRenderQuality(next);
  }

  function updateHero(item) {
    var clean = normalizeTitleForDisplay(item);
    if (!clean) return;
    els.heroEyebrow.textContent = clean.badge || 'FEATURED';
    els.heroTitle.textContent = clean.title;
    els.heroMeta.innerHTML = '';

    [clean.badge, clean.year, clean.genre, clean.duration].filter(Boolean).forEach(function (text, idx) {
      var span = document.createElement('span');
      if (idx === 0) span.className = 'meta-badge';
      span.textContent = text;
      els.heroMeta.appendChild(span);
    });

    els.heroDesc.textContent = clean.description || '';
  }

  function getCarouselItems() {
    var combined = [];
    RAILS.forEach(function (rail) {
      rail.items.forEach(function (item) {
        combined.push(item);
      });
    });
    return deduplicateUnifiedCatalog(combined).slice(0, 5);
  }

  function updateCarouselPerspective(activeIndex) {
    if (!els.carousel3d) return;
    state.carouselIndex = activeIndex;
    var cards = els.carousel3d.querySelectorAll('.carousel-3d-card');
    cards.forEach(function (card, idx) {
      card.classList.remove('is-center', 'is-left', 'is-right', 'is-far');
      var diff = idx - activeIndex;
      if (diff === 0) card.classList.add('is-center');
      else if (diff === -1) card.classList.add('is-left');
      else if (diff === 1) card.classList.add('is-right');
      else card.classList.add('is-far');
    });
  }

  function render3DCarousel() {
    if (!els.carousel3d) return;
    els.carousel3d.innerHTML = '';
    var items = getCarouselItems();
    items.forEach(function (item, idx) {
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'carousel-3d-card';
      card.setAttribute('data-focus-group', 'carousel-3d');
      card.setAttribute('aria-label', item.title);

      var tag = document.createElement('span');
      tag.className = 'card-tag';
      tag.textContent = item.badge || '4K';

      var title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = item.title;

      var sub = document.createElement('div');
      sub.className = 'card-sub';
      sub.textContent = [item.year, item.genre].filter(Boolean).join(' · ');

      card.appendChild(tag);
      card.appendChild(title);
      card.appendChild(sub);

      card.addEventListener('focus', function () {
        updateCarouselPerspective(idx);
        updateHero(item);
      });

      card.addEventListener('click', function () {
        var stream = resolveStreamForItem(item);
        openCompatView(stream, true);
      });

      els.carousel3d.appendChild(card);
    });
    updateCarouselPerspective(Math.min(state.carouselIndex, Math.max(0, items.length - 1)));
  }

  function resolveStreamForItem(item) {
    if (!item) return AUTHORIZED_STREAMS[0];
    if (item.url) return item;
    var match = AUTHORIZED_STREAMS.find(function (s) { return s.id === item.streamId; });
    return match || AUTHORIZED_STREAMS[0];
  }

  function renderRails() {
    els.railsContainer.innerHTML = '';
    var visibleRails = RAILS.filter(function (rail) {
      if (state.activeNav === 'movies') return rail.filter === 'all' || rail.filter === 'movies';
      if (state.activeNav === 'series') return rail.filter === 'series' || rail.filter === 'all';
      return true;
    });

    visibleRails.forEach(function (rail) {
      var section = document.createElement('section');
      section.className = 'rail-section';
      section.setAttribute('data-rail-id', rail.id);

      var heading = document.createElement('div');
      heading.className = 'rail-heading';
      var h2 = document.createElement('h2');
      h2.textContent = rail.title;
      var sub = document.createElement('span');
      sub.textContent = rail.subtitle;
      heading.appendChild(h2);
      heading.appendChild(sub);

      var strip = document.createElement('div');
      strip.className = 'rail-strip';

      deduplicateUnifiedCatalog(rail.items).forEach(function (item) {
        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'poster-card';
        card.setAttribute('data-focus-group', 'rail-' + rail.id);
        card.setAttribute('aria-label', item.title);

        var tag = document.createElement('span');
        tag.className = 'card-tag';
        tag.textContent = item.badge || 'HD';

        var title = document.createElement('div');
        title.className = 'card-title';
        title.textContent = item.title;

        var meta = document.createElement('div');
        meta.className = 'card-sub';
        meta.textContent = [item.year, item.genre].filter(Boolean).join(' · ');

        card.appendChild(tag);
        card.appendChild(title);
        card.appendChild(meta);

        card.addEventListener('focus', function () {
          updateHero(item);
          card.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
        });

        card.addEventListener('click', function () {
          var stream = resolveStreamForItem(item);
          openCompatView(stream, true);
        });

        strip.appendChild(card);
      });

      section.appendChild(heading);
      section.appendChild(strip);
      els.railsContainer.appendChild(section);
    });
  }

  function renderStreamSelector() {
    els.streamSelector.innerHTML = '';
    AUTHORIZED_STREAMS.forEach(function (stream) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stream-btn' + (state.selectedStream.id === stream.id ? ' is-selected' : '');
      btn.setAttribute('data-focus-group', 'streams');

      var strong = document.createElement('strong');
      strong.textContent = stream.title;
      var small = document.createElement('small');
      small.textContent = stream.format;

      btn.appendChild(strong);
      btn.appendChild(small);

      btn.addEventListener('click', function () {
        selectStream(stream, true);
      });

      els.streamSelector.appendChild(btn);
    });
  }

  function renderCapabilities() {
    var video = document.createElement('video');
    var h264 = video.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') || 'no';
    var hevc = video.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') || 'no';
    var hlsNative = video.canPlayType('application/vnd.apple.mpegurl') || 'no';
    var mseSupported = typeof window.MediaSource !== 'undefined';

    var caps = [
      ['Tizen Runtime', hasTizen() ? 'Detected' : 'Not detected (Browser)', hasTizen()],
      ['webapis.avplay', hasAvPlay() ? 'Available' : 'Unavailable (Fallback HTML5)', hasAvPlay()],
      ['H.264 / MP4', h264, h264 !== 'no'],
      ['HEVC / H.265', hevc, hevc !== 'no'],
      ['Native HLS', hlsNative, hlsNative !== 'no'],
      ['MediaSource (MSE)', mseSupported ? 'Supported' : 'Unsupported', mseSupported],
      ['Viewport', window.innerWidth + 'x' + window.innerHeight, true]
    ];

    els.capList.innerHTML = '';
    caps.forEach(function (row) {
      var dt = document.createElement('dt');
      dt.textContent = row[0];
      var dd = document.createElement('dd');
      dd.textContent = row[1];
      dd.className = row[2] ? 'is-ok' : 'is-warn';
      els.capList.appendChild(dt);
      els.capList.appendChild(dd);
    });
  }

  function logKeyEvent(label, keyCode) {
    var time = new Date().toLocaleTimeString();
    state.keyLog.unshift({ label: label, keyCode: keyCode, time: time });
    if (state.keyLog.length > 10) state.keyLog.length = 10;

    if (!els.keyLog) return;
    els.keyLog.innerHTML = '';
    state.keyLog.forEach(function (entry) {
      var li = document.createElement('li');
      var left = document.createElement('span');
      left.textContent = entry.label + (entry.keyCode ? ' (code ' + entry.keyCode + ')' : '');
      var right = document.createElement('span');
      right.textContent = entry.time;
      li.appendChild(left);
      li.appendChild(right);
      els.keyLog.appendChild(li);
    });
  }

  function setPlaybackStatus(statusText) {
    state.playbackState = statusText;
    els.playerStatusBadge.textContent = statusText;
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function activeEngine() {
    if (state.engineMode === 'avplay') return hasAvPlay() ? 'avplay' : 'html5';
    if (state.engineMode === 'html5') return 'html5';
    return hasAvPlay() ? 'avplay' : 'html5';
  }

  function stopPlayback() {
    if (state.avplayOpen && hasAvPlay()) {
      try {
        window.webapis.avplay.stop();
        window.webapis.avplay.close();
      } catch (_err) {
        // Ignore close errors if already idle
      }
      state.avplayOpen = false;
    }
    els.html5Player.pause();
    els.html5Player.removeAttribute('src');
    els.html5Player.load();
    setPlaybackStatus('STOPPED');
    els.playerTime.textContent = '00:00 / 00:00';
  }

  function selectStream(stream, autoplay) {
    state.selectedStream = stream;
    els.playerStreamName.textContent = stream.title + ' — ' + stream.format;
    renderStreamSelector();
    stopPlayback();

    var engine = activeEngine();
    if (engine === 'avplay') {
      els.html5Player.hidden = true;
      els.avPlayerObj.hidden = false;
      try {
        var avplay = window.webapis.avplay;
        avplay.open(stream.url);
        state.avplayOpen = true;
        avplay.setDisplayRect(0, 0, 1920, 1080);
        avplay.setListener({
          onbufferingstart: function () { setPlaybackStatus('BUFFERING'); },
          onbufferingcomplete: function () { setPlaybackStatus('PLAYING'); },
          oncurrentplaytime: function (ms) {
            var dur = 0;
            try { dur = avplay.getDuration(); } catch (_e) {}
            els.playerTime.textContent = formatTime(ms / 1000) + ' / ' + formatTime(dur / 1000);
          },
          onstreamcompleted: function () { stopPlayback(); },
          onerror: function (errType) { setPlaybackStatus('AVPLAY ERR: ' + errType); }
        });
        setPlaybackStatus('PREPARING');
        avplay.prepareAsync(function () {
          setPlaybackStatus('READY');
          if (autoplay) {
            avplay.play();
            setPlaybackStatus('PLAYING');
          }
        }, function () {
          setPlaybackStatus('PREPARE ERR');
        });
      } catch (err) {
        setPlaybackStatus('AVPLAY ERR');
        logKeyEvent('AVPlay error: ' + err.message, 0);
      }
      return;
    }

    els.avPlayerObj.hidden = true;
    els.html5Player.hidden = false;
    els.html5Player.src = stream.url;
    setPlaybackStatus('LOADING');
    if (autoplay) {
      var p = els.html5Player.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function () {
          setPlaybackStatus('READY (PRESS PLAY)');
        });
      }
    }
  }

  function togglePlayPause() {
    var engine = activeEngine();
    if (engine === 'avplay' && state.avplayOpen) {
      var avState = window.webapis.avplay.getState();
      if (avState === 'PLAYING') {
        window.webapis.avplay.pause();
        setPlaybackStatus('PAUSED');
      } else {
        window.webapis.avplay.play();
        setPlaybackStatus('PLAYING');
      }
      return;
    }

    if (!els.html5Player.src) {
      selectStream(state.selectedStream, true);
      return;
    }
    if (els.html5Player.paused) {
      els.html5Player.play();
    } else {
      els.html5Player.pause();
    }
  }

  function seekBy(seconds) {
    var engine = activeEngine();
    if (engine === 'avplay' && state.avplayOpen) {
      try {
        if (seconds < 0) window.webapis.avplay.jumpBackward(Math.abs(seconds) * 1000);
        else window.webapis.avplay.jumpForward(seconds * 1000);
      } catch (_err) {}
      return;
    }
    if (Number.isFinite(els.html5Player.duration)) {
      els.html5Player.currentTime = Math.max(0, Math.min(els.html5Player.duration, els.html5Player.currentTime + seconds));
    }
  }

  function cycleEngineMode() {
    var modes = ['auto', 'html5', 'avplay'];
    var next = modes[(modes.indexOf(state.engineMode) + 1) % modes.length];
    state.engineMode = next;
    els.ctrlEngine.textContent = 'Engine: ' + next.toUpperCase();
    selectStream(state.selectedStream, false);
  }

  function switchNav(navKey) {
    state.activeNav = navKey;
    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-nav') === navKey);
    });
    if (navKey === 'compat') {
      openCompatView(state.selectedStream, false);
    } else {
      openHomeView();
      renderRails();
    }
  }

  function openHomeView() {
    state.activeView = 'home';
    stopPlayback();
    els.compatView.hidden = true;
    els.homeView.hidden = false;
  }

  function openCompatView(stream, autoplay) {
    state.activeView = 'compat';
    state.activeNav = 'compat';
    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-nav') === 'compat');
    });
    els.homeView.hidden = true;
    els.compatView.hidden = false;
    selectStream(stream || state.selectedStream, autoplay);
    els.ctrlPlayPause.focus();
  }

  function openExitDialog() {
    els.exitDialog.hidden = false;
    els.exitCancelBtn.focus();
  }

  function closeExitDialog() {
    els.exitDialog.hidden = true;
    els.heroPlayBtn.focus();
  }

  function exitApp() {
    if (hasTizen() && window.tizen.application) {
      try {
        window.tizen.application.getCurrentApplication().exit();
        return;
      } catch (_err) {}
    }
    closeExitDialog();
    logKeyEvent('Exit requested (browser preview)', 0);
  }

  function getVisibleFocusables() {
    var root = !els.exitDialog.hidden
      ? els.exitDialog
      : (state.activeView === 'compat' ? els.compatView : document.getElementById('tv-shell'));
    return Array.prototype.slice.call(root.querySelectorAll('button:not([disabled])')).filter(function (el) {
      return el.offsetParent !== null;
    });
  }

  function moveSpatialFocus(direction) {
    var focusables = getVisibleFocusables();
    if (!focusables.length) return;
    var current = document.activeElement;
    if (focusables.indexOf(current) === -1) {
      focusables[0].focus();
      return;
    }

    var rect = current.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;

    var best = null;
    var bestScore = Infinity;

    focusables.forEach(function (candidate) {
      if (candidate === current) return;
      var r = candidate.getBoundingClientRect();
      var tx = r.left + r.width / 2;
      var ty = r.top + r.height / 2;
      var dx = tx - cx;
      var dy = ty - cy;

      var valid =
        (direction === 'left' && dx < -8) ||
        (direction === 'right' && dx > 8) ||
        (direction === 'up' && dy < -8) ||
        (direction === 'down' && dy > 8);
      if (!valid) return;

      var primary = (direction === 'left' || direction === 'right') ? Math.abs(dx) : Math.abs(dy);
      var secondary = (direction === 'left' || direction === 'right') ? Math.abs(dy) : Math.abs(dx);
      var score = primary + secondary * 2.2;
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    });

    if (best) best.focus();
  }

  function handleKeyDown(event) {
    var code = event.keyCode;
    var key = event.key || '';

    if (code === 37 || key === 'ArrowLeft') {
      event.preventDefault();
      logKeyEvent('ArrowLeft', code);
      moveSpatialFocus('left');
    } else if (code === 38 || key === 'ArrowUp') {
      event.preventDefault();
      logKeyEvent('ArrowUp', code);
      moveSpatialFocus('up');
    } else if (code === 39 || key === 'ArrowRight') {
      event.preventDefault();
      logKeyEvent('ArrowRight', code);
      moveSpatialFocus('right');
    } else if (code === 40 || key === 'ArrowDown') {
      event.preventDefault();
      logKeyEvent('ArrowDown', code);
      moveSpatialFocus('down');
    } else if (code === 13 || key === 'Enter') {
      logKeyEvent('Enter', code);
      if (document.activeElement && typeof document.activeElement.click === 'function') {
        event.preventDefault();
        document.activeElement.click();
      }
    } else if (code === 10009 || key === 'Escape' || key === 'Backspace') {
      event.preventDefault();
      logKeyEvent('Back', code);
      if (!els.exitDialog.hidden) {
        closeExitDialog();
      } else if (state.activeView === 'compat') {
        switchNav('home');
        els.heroCompatBtn.focus();
      } else {
        openExitDialog();
      }
    } else if (code === 10252 || code === 415 || code === 19 || code === 32) {
      event.preventDefault();
      logKeyEvent('MediaPlayPause', code);
      if (state.activeView === 'compat') togglePlayPause();
    } else if (code === 413) {
      event.preventDefault();
      logKeyEvent('MediaStop', code);
      if (state.activeView === 'compat') stopPlayback();
    } else if (code === 412) {
      event.preventDefault();
      logKeyEvent('MediaRewind', code);
      if (state.activeView === 'compat') seekBy(-10);
    } else if (code === 417) {
      event.preventDefault();
      logKeyEvent('MediaFastForward', code);
      if (state.activeView === 'compat') seekBy(10);
    }
  }

  function bindEvents() {
    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchNav(btn.getAttribute('data-nav'));
      });
    });

    els.qualityToggleBtn.addEventListener('click', cycleRenderQuality);
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', function () { applyRenderQuality(state.renderQuality); });
      }
    }

    els.heroPlayBtn.addEventListener('click', function () {
      openCompatView(AUTHORIZED_STREAMS[0], true);
    });
    els.heroCompatBtn.addEventListener('click', function () {
      openCompatView(state.selectedStream, false);
    });
    els.compatBackBtn.addEventListener('click', function () {
      switchNav('home');
      els.heroCompatBtn.focus();
    });

    els.ctrlPlayPause.addEventListener('click', togglePlayPause);
    els.ctrlRew.addEventListener('click', function () { seekBy(-10); });
    els.ctrlFwd.addEventListener('click', function () { seekBy(10); });
    els.ctrlStop.addEventListener('click', stopPlayback);
    els.ctrlEngine.addEventListener('click', cycleEngineMode);

    els.exitConfirmBtn.addEventListener('click', exitApp);
    els.exitCancelBtn.addEventListener('click', closeExitDialog);

    els.html5Player.addEventListener('playing', function () { setPlaybackStatus('PLAYING (HTML5)'); });
    els.html5Player.addEventListener('pause', function () {
      if (els.html5Player.src) setPlaybackStatus('PAUSED (HTML5)');
    });
    els.html5Player.addEventListener('waiting', function () { setPlaybackStatus('BUFFERING (HTML5)'); });
    els.html5Player.addEventListener('error', function () { setPlaybackStatus('HTML5 ERROR'); });
    els.html5Player.addEventListener('timeupdate', function () {
      els.playerTime.textContent = formatTime(els.html5Player.currentTime) + ' / ' + formatTime(els.html5Player.duration);
    });

    document.addEventListener('keydown', handleKeyDown);
  }

  function init() {
    cacheElements();
    registerTizenKeys();
    applyRenderQuality(state.renderQuality);
    updateRuntimeBanner();
    var initialCarousel = getCarouselItems();
    updateHero(initialCarousel[0] || AUTHORIZED_STREAMS[0]);
    render3DCarousel();
    renderRails();
    renderStreamSelector();
    renderCapabilities();
    bindEvents();
    els.heroPlayBtn.focus();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
