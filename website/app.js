(function () {
  const REPO = 'vinaykumard-sys/melora-movies';
  const RELEASE_API = `https://api.github.com/repos/${REPO}/releases?per_page=6`;
  const UPDATE_JSON_URL = `https://github.com/${REPO}/releases/latest/download/update.json`;

  const PLATFORM_INFO = {
    'android-mobile': { label: 'Android Phone', cta: 'Download for Phone', group: 'phone', packageLabel: 'Direct APK' },
    'android-tv': { label: 'Android TV', cta: 'Download for TV', group: 'tv', packageLabel: 'Direct TV APK' },
    'linux': { label: 'Linux Laptop / Desktop', cta: 'Download for Linux', group: 'laptop', packageLabel: 'Desktop Package (.tar.gz)' },
    'windows-setup': { label: 'Windows Laptop / PC', cta: 'Download for Windows', group: 'laptop', packageLabel: 'Windows Installer (.exe)' },
    'macos-arm64': { label: 'Mac (Apple Silicon)', cta: 'Download for Mac (M1–M4)', group: 'laptop', packageLabel: 'macOS Disk Image (.dmg)' },
    'macos-x64': { label: 'Mac (Intel)', cta: 'Download for Mac (Intel)', group: 'laptop', packageLabel: 'macOS Disk Image (.dmg)' }
  };

  let currentFilter = 'all';
  let lastManifest = null;
  let suggestedKey = 'android-mobile';

  function detectVisitorPlatform() {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) {
      return /TV|BRAVIA|AFT|Shield|GoogleTV/i.test(ua) ? 'android-tv' : 'android-mobile';
    }
    if (/Win/i.test(ua)) return 'windows-setup';
    if (/Mac/i.test(ua)) return 'macos-arm64';
    if (/Linux/i.test(ua)) return 'linux';
    return 'android-mobile';
  }

  const SB_URL = 'https://shayisuhjkpuulmouxju.supabase.co';
  const SB_KEY = 'sb_publishable_R4EYgtfRm5tNoGb61YdDng_JDTUTejW';

  function trackDownload(platform, version) {
    try {
      fetch(`${SB_URL}/rest/v1/melora_download_events`, {
        method: 'POST',
        keepalive: true,
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, app_version: version || 'unknown' })
      }).catch(() => {});
    } catch {}
  }

  function isSafeHttpsUrl(val) {
    if (typeof val !== 'string') return false;
    try {
      const u = new URL(val);
      return u.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function formatBytes(bytes) {
    if (!bytes || !Number.isFinite(bytes)) return '';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function renderDownloads(manifest, suggested) {
    lastManifest = manifest;
    suggestedKey = suggested;
    const grid = document.getElementById('downloads-grid');
    const primaryBtn = document.getElementById('hero-primary-download');
    const heroMeta = document.getElementById('hero-release-meta');
    if (!grid) return;

    const assets = manifest.assets || {};
    const version = manifest.version || '2.9.2';
    const suggestedInfo = PLATFORM_INFO[suggested] || PLATFORM_INFO['android-mobile'];
    const suggestedAsset = assets[suggested];

    if (heroMeta) {
      heroMeta.textContent = `Latest v${version} · Detected device: ${suggestedInfo.label} · Direct one-click download`;
    }

    if (primaryBtn) {
      if (suggestedAsset && isSafeHttpsUrl(suggestedAsset.url)) {
        primaryBtn.href = suggestedAsset.url;
        primaryBtn.setAttribute('download', suggestedAsset.name || '');
        primaryBtn.textContent = `${suggestedInfo.cta} (v${version})`;
        primaryBtn.classList.remove('btn-disabled');
        primaryBtn.onclick = () => trackDownload(suggested, version);
      } else {
        primaryBtn.href = '#downloads';
        primaryBtn.removeAttribute('download');
        primaryBtn.textContent = `Choose Your Device (v${version})`;
        primaryBtn.onclick = null;
      }
    }

    const order = ['android-mobile', 'android-tv', 'linux', 'macos-arm64', 'macos-x64', 'windows-setup'];
    grid.innerHTML = '';
    for (const key of order) {
      const info = PLATFORM_INFO[key];
      if (currentFilter !== 'all' && info.group !== currentFilter) continue;

      const item = assets[key] || { minOs: '', url: null };
      const isSuggested = key === suggested;
      const card = document.createElement('article');
      card.className = 'card' + (isSuggested ? ' suggested' : '');

      const badge = document.createElement('span');
      badge.className = 'badge' + (isSuggested ? ' accent' : '');
      badge.textContent = isSuggested ? 'Recommended for your device' : (item.url ? `v${version} · Ready` : 'Upcoming');
      card.appendChild(badge);

      const h3 = document.createElement('h3');
      h3.textContent = info.label;
      card.appendChild(h3);

      const meta = document.createElement('ul');
      meta.className = 'meta-list';
      const sizeText = item.sizeBytes ? formatBytes(item.sizeBytes) : (item.url ? 'Ready' : 'Coming soon');

      const liReq = document.createElement('li');
      const strongReq = document.createElement('strong');
      strongReq.textContent = 'Requires:';
      liReq.appendChild(strongReq);
      liReq.appendChild(document.createTextNode(' ' + (item.minOs || 'Standard')));

      const liFmt = document.createElement('li');
      const strongFmt = document.createElement('strong');
      strongFmt.textContent = 'Format:';
      liFmt.appendChild(strongFmt);
      liFmt.appendChild(document.createTextNode(` ${info.packageLabel} · ${sizeText}`));

      meta.appendChild(liReq);
      meta.appendChild(liFmt);
      card.appendChild(meta);

      const action = document.createElement('a');
      if (isSafeHttpsUrl(item.url)) {
        action.className = 'btn ' + (isSuggested ? 'btn-primary' : 'btn-secondary');
        action.href = item.url;
        action.setAttribute('download', item.name || '');
        action.textContent = `${info.cta} (v${version})`;
        action.addEventListener('click', () => trackDownload(key, version));
      } else {
        action.className = 'btn btn-disabled';
        action.href = '#install-guides';
        action.setAttribute('aria-disabled', 'true');
        action.textContent = 'Coming soon';
      }
      card.appendChild(action);

      if (item.sha256) {
        const chk = document.createElement('details');
        chk.className = 'checksum-toggle';
        const sum = document.createElement('summary');
        sum.textContent = 'Verify SHA-256';
        const shaDiv = document.createElement('div');
        shaDiv.className = 'sha';
        shaDiv.textContent = String(item.sha256);
        chk.appendChild(sum);
        chk.appendChild(shaDiv);
        card.appendChild(chk);
      }

      grid.appendChild(card);
    }
  }

  function renderReleases(releases) {
    const list = document.getElementById('releases-list');
    if (!list) return;
    list.textContent = '';
    for (const rel of releases) {
      const card = document.createElement('article');
      card.className = 'card';
      const tag = String(rel.tag_name || rel.tag || '');
      const date = String(rel.published_at || rel.publishedAt || '').slice(0, 10);
      const isBeta = Boolean(rel.prerelease || rel.channel === 'beta');

      const badge = document.createElement('span');
      badge.className = 'badge' + (isBeta ? '' : ' accent');
      badge.textContent = `${isBeta ? 'Beta' : 'Latest'} · ${tag}`;

      const h3 = document.createElement('h3');
      h3.textContent = `Melora Movies ${tag}`;

      const p = document.createElement('p');
      p.textContent = String(rel.body || rel.notes || '');

      const meta = document.createElement('div');
      meta.className = 'meta-list';
      const li = document.createElement('li');
      li.textContent = `Released: ${date || 'Recent'}`;
      meta.appendChild(li);

      card.appendChild(badge);
      card.appendChild(h3);
      card.appendChild(p);
      card.appendChild(meta);
      list.appendChild(card);
    }
  }

  function applyDeviceFilter(group) {
    currentFilter = group;
    document.querySelectorAll('[data-device-filter]').forEach(b => {
      b.setAttribute('aria-selected', String(b.getAttribute('data-device-filter') === group));
    });
    if (lastManifest) renderDownloads(lastManifest, suggestedKey);
  }

  function initTabs() {
    document.querySelectorAll('[data-guide-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-guide-tab');
        document.querySelectorAll('[data-guide-tab]').forEach(b => b.setAttribute('aria-selected', String(b === btn)));
        document.querySelectorAll('[data-guide-panel]').forEach(p => {
          p.hidden = p.getAttribute('data-guide-panel') !== target;
        });
      });
    });

    document.querySelectorAll('[data-device-filter]').forEach(btn => {
      btn.addEventListener('click', () => applyDeviceFilter(btn.getAttribute('data-device-filter')));
    });

    document.querySelectorAll('[data-jump-device]').forEach(link => {
      link.addEventListener('click', () => applyDeviceFilter(link.getAttribute('data-jump-device')));
    });
  }

  function initMobileNav() {
    const toggle = document.getElementById('nav-toggle');
    const links = document.getElementById('nav-links');
    if (!toggle || !links) return;
    toggle.addEventListener('click', () => {
      const open = links.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
    links.querySelectorAll('a').forEach(a => a.addEventListener('click', () => {
      links.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
    }));
  }

  function mergeGhAssets(target, ghAssets) {
    if (!Array.isArray(ghAssets)) return;
    const map = {
      'melora-movies.apk': 'android-mobile',
      'melora-movies-tv.apk': 'android-tv',
      'melora-desktop-linux.tar.gz': 'linux',
      'Melora-Setup.exe': 'windows-setup',
      'Melora-Movies-arm64.dmg': 'macos-arm64',
      'Melora-Movies-x64.dmg': 'macos-x64'
    };
    for (const a of ghAssets) {
      const key = map[a.name];
      if (key) target.assets[key] = { ...(target.assets[key] || {}), url: a.browser_download_url, sizeBytes: a.size, name: a.name };
    }
  }

  const TOUR_META = [
    { title: 'Android TV · 10-Foot Cinema Home', badge: 'D-Pad Ready' },
    { title: 'Android TV · Movie Details & Tracks', badge: 'Multi-Audio & Subtitles' },
    { title: 'Laptop & Desktop · Wide Cinema UI', badge: 'Native mpv Player' },
    { title: 'Android Mobile · Pocket Cinema', badge: '6-Char TV Pairing' }
  ];

  function initShowcaseTour() {
    const slides = document.querySelectorAll('[data-tour-slide]');
    const btns = document.querySelectorAll('[data-tour-btn]');
    const titleEl = document.getElementById('tour-caption-title');
    const badgeEl = document.getElementById('tour-caption-badge');
    if (!slides.length || !btns.length) return;
    let idx = 0;
    let timer = null;

    function show(n) {
      idx = n % slides.length;
      slides.forEach((s, i) => s.classList.toggle('active', i === idx));
      btns.forEach((b, i) => {
        b.classList.remove('active');
        void b.offsetWidth;
        b.classList.toggle('active', i === idx);
      });
      if (titleEl) titleEl.textContent = TOUR_META[idx].title;
      if (badgeEl) badgeEl.textContent = TOUR_META[idx].badge;
    }

    function start() {
      clearInterval(timer);
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      timer = setInterval(() => show((idx + 1) % slides.length), 4500);
    }

    btns.forEach(btn => {
      btn.addEventListener('click', () => {
        show(Number(btn.getAttribute('data-tour-btn')) || 0);
        start();
      });
    });
    start();
  }

  function initScrollAnimations() {
    const bar = document.getElementById('scroll-progress');
    if (bar) {
      window.addEventListener('scroll', () => {
        const doc = document.documentElement;
        const max = doc.scrollHeight - doc.clientHeight;
        bar.style.width = (max > 0 ? (doc.scrollTop / max) * 100 : 0) + '%';
      }, { passive: true });
    }
    const items = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window)) {
      items.forEach(el => el.classList.add('in-view'));
      return;
    }
    const obs = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          e.target.classList.add('in-view');
          obs.unobserve(e.target);
        }
      });
    }, { threshold: 0.12 });
    items.forEach(el => obs.observe(el));
  }

  async function init() {
    initTabs();
    initMobileNav();
    initShowcaseTour();
    initScrollAnimations();
    const suggested = detectVisitorPlatform();

    let fallback = null;
    try {
      const r = await fetch('./data/releases.json');
      if (r.ok) fallback = await r.json();
    } catch {}

    if (fallback && fallback.releases && fallback.releases[0]) {
      renderDownloads(fallback.releases[0], suggested);
      renderReleases(fallback.releases);
    }

    try {
      const [relRes, updRes] = await Promise.all([
        fetch(RELEASE_API),
        fetch(UPDATE_JSON_URL).catch(() => null)
      ]);
      if (relRes.ok) {
        const ghReleases = await relRes.json();
        if (Array.isArray(ghReleases) && ghReleases.length) {
          renderReleases(ghReleases.slice(0, 4));
          const latest = ghReleases.find(r => !r.prerelease) || ghReleases[0];
          const manifest = (updRes && updRes.ok)
            ? await updRes.json()
            : (fallback?.releases?.[0] ? JSON.parse(JSON.stringify(fallback.releases[0])) : { version: latest.tag_name.replace(/^v/, ''), assets: {} });
          if (!manifest.version && latest?.tag_name) manifest.version = latest.tag_name.replace(/^v/, '');
          if (fallback?.releases?.[0]?.assets) {
            for (const [k, v] of Object.entries(fallback.releases[0].assets)) {
              if (!manifest.assets[k]) manifest.assets[k] = { ...v, url: null };
            }
          }
          mergeGhAssets(manifest, latest?.assets);
          renderDownloads(manifest, suggested);
        }
      }
    } catch {}
  }

  document.addEventListener('DOMContentLoaded', init);
})();
