(function () {
  const REPO = 'vinaykumard-sys/melora-movies';
  const RELEASE_API = `https://api.github.com/repos/${REPO}/releases?per_page=6`;
  const UPDATE_JSON_URL = `https://github.com/${REPO}/releases/latest/download/update.json`;

  const PLATFORM_LABELS = {
    'android-mobile': 'Android Phone (APK)',
    'android-tv': 'Android TV (APK)',
    'linux': 'Linux Desktop (tar.gz)',
    'windows-setup': 'Windows Installer (.exe)',
    'macos-arm64': 'macOS Apple Silicon (.dmg)'
  };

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

  function formatBytes(bytes) {
    if (!bytes || !Number.isFinite(bytes)) return '';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function renderDownloads(manifest, suggestedKey) {
    const grid = document.getElementById('downloads-grid');
    const primaryBtn = document.getElementById('hero-primary-download');
    const heroMeta = document.getElementById('hero-release-meta');
    if (!grid) return;

    const assets = manifest.assets || {};
    const version = manifest.version || '2.9.1';
    if (heroMeta) {
      heroMeta.textContent = `Latest stable: v${version} · Suggested for your device: ${PLATFORM_LABELS[suggestedKey] || 'Android Phone'} · Free & Open Source`;
    }

    const suggestedAsset = assets[suggestedKey];
    if (primaryBtn) {
      if (suggestedAsset && suggestedAsset.url) {
        primaryBtn.href = suggestedAsset.url;
        primaryBtn.textContent = `Download for ${PLATFORM_LABELS[suggestedKey]} · v${version}`;
        primaryBtn.classList.remove('btn-disabled');
      } else {
        primaryBtn.href = '#downloads';
        primaryBtn.textContent = 'View All Downloads';
      }
    }

    const order = ['android-mobile', 'android-tv', 'linux', 'windows-setup', 'macos-arm64'];
    grid.innerHTML = '';
    for (const key of order) {
      const item = assets[key] || { minOs: '', url: null };
      const isSuggested = key === suggestedKey;
      const card = document.createElement('article');
      card.className = 'card' + (isSuggested ? ' suggested' : '');

      const badge = document.createElement('span');
      badge.className = 'badge' + (isSuggested ? ' accent' : '');
      badge.textContent = isSuggested ? 'Recommended for this device' : (item.url ? `v${version}` : 'Upcoming');
      card.appendChild(badge);

      const h3 = document.createElement('h3');
      h3.textContent = PLATFORM_LABELS[key] || key;
      card.appendChild(h3);

      const meta = document.createElement('ul');
      meta.className = 'meta-list';
      const sizeText = item.sizeBytes ? formatBytes(item.sizeBytes) : (item.sizeLabel || (item.url ? 'GitHub Release' : 'Coming soon'));
      meta.innerHTML = `<li><strong>Compatibility:</strong> ${item.minOs || 'Standard'}</li><li><strong>Package:</strong> ${item.name || key} (${sizeText})</li>`;
      card.appendChild(meta);

      if (item.sha256) {
        const sha = document.createElement('div');
        sha.className = 'sha';
        sha.textContent = `SHA-256: ${item.sha256}`;
        card.appendChild(sha);
      }

      const action = document.createElement('a');
      if (item.url) {
        action.className = 'btn ' + (isSuggested ? 'btn-primary' : 'btn-secondary');
        action.href = item.url;
        action.textContent = `Download ${item.name || 'Package'}`;
      } else {
        action.className = 'btn btn-disabled';
        action.href = '#install-guides';
        action.setAttribute('aria-disabled', 'true');
        action.textContent = 'Coming soon';
      }
      card.appendChild(action);
      grid.appendChild(card);
    }
  }

  function renderReleases(releases) {
    const list = document.getElementById('releases-list');
    if (!list) return;
    list.innerHTML = '';
    for (const rel of releases) {
      const card = document.createElement('article');
      card.className = 'card';
      const tag = rel.tag_name || rel.tag || '';
      const date = (rel.published_at || rel.publishedAt || '').slice(0, 10);
      const isBeta = rel.prerelease || rel.channel === 'beta';
      card.innerHTML = `
        <span class="badge ${isBeta ? '' : 'accent'}">${isBeta ? 'Beta' : 'Stable'} · ${tag}</span>
        <h3>Melora Movies ${tag}</h3>
        <p>${(rel.body || rel.notes || '').replace(/</g, '&lt;')}</p>
        <div class="meta-list"><li>Released: ${date || 'Recent'}</li></div>
        <a class="btn btn-secondary" href="${rel.html_url || rel.releaseUrl || '#'}" target="_blank" rel="noopener">View on GitHub</a>
      `;
      list.appendChild(card);
    }
  }

  function initTabs() {
    const buttons = document.querySelectorAll('[data-guide-tab]');
    const panels = document.querySelectorAll('[data-guide-panel]');
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-guide-tab');
        buttons.forEach(b => b.setAttribute('aria-selected', String(b === btn)));
        panels.forEach(p => {
          p.hidden = p.getAttribute('data-guide-panel') !== target;
        });
      });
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

  async function init() {
    initTabs();
    initMobileNav();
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
          if (updRes && updRes.ok) {
            const manifest = await updRes.json();
            renderDownloads(manifest, suggested);
          } else if (latest && Array.isArray(latest.assets)) {
            const merged = fallback?.releases?.[0] ? JSON.parse(JSON.stringify(fallback.releases[0])) : { version: latest.tag_name.replace(/^v/, ''), assets: {} };
            merged.version = latest.tag_name.replace(/^v/, '');
            for (const a of latest.assets) {
              if (a.name === 'melora-movies.apk') merged.assets['android-mobile'] = { ...(merged.assets['android-mobile'] || {}), url: a.browser_download_url, sizeBytes: a.size, name: a.name };
              if (a.name === 'melora-movies-tv.apk') merged.assets['android-tv'] = { ...(merged.assets['android-tv'] || {}), url: a.browser_download_url, sizeBytes: a.size, name: a.name };
              if (a.name === 'melora-desktop-linux.tar.gz') merged.assets['linux'] = { ...(merged.assets['linux'] || {}), url: a.browser_download_url, sizeBytes: a.size, name: a.name };
              if (a.name === 'Melora-Setup.exe') merged.assets['windows-setup'] = { ...(merged.assets['windows-setup'] || {}), url: a.browser_download_url, sizeBytes: a.size, name: a.name };
              if (a.name === 'Melora-Movies-arm64.dmg') merged.assets['macos-arm64'] = { ...(merged.assets['macos-arm64'] || {}), url: a.browser_download_url, sizeBytes: a.size, name: a.name };
            }
            renderDownloads(merged, suggested);
          }
        }
      }
    } catch {}
  }

  document.addEventListener('DOMContentLoaded', init);
})();
