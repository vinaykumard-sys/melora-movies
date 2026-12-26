(function () {
  const REPO = 'vinaykumard-sys/melora-movies';
  const SB_URL = 'https://shayisuhjkpuulmouxju.supabase.co';
  const SB_KEY = 'sb_publishable_R4EYgtfRm5tNoGb61YdDng_JDTUTejW';

  function renderPlatformSplit(listEl, bp) {
    listEl.textContent = '';
    const rows = [
      ['Android Phone:', bp['android-mobile'] ?? 0],
      ['Android TV:', bp['android-tv'] ?? 0],
      ['Desktop (Win/Mac/Linux):', bp['desktop'] ?? 0]
    ];
    for (const [label, count] of rows) {
      const li = document.createElement('li');
      const strong = document.createElement('strong');
      strong.textContent = label;
      li.appendChild(strong);
      li.appendChild(document.createTextNode(' ' + Number(count).toLocaleString()));
      listEl.appendChild(li);
    }
  }

  async function loadStats() {
    // 1. Live release download counts from GitHub API
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`);
      if (r.ok) {
        const releases = await r.json();
        let total = 0;
        const byAsset = {};
        for (const rel of releases) {
          for (const a of rel.assets || []) {
            if (a.name === 'SHA256SUMS.txt' || a.name === 'update.json' || a.name === 'update-beta.json') continue;
            total += a.download_count || 0;
            byAsset[a.name] = (byAsset[a.name] || 0) + (a.download_count || 0);
          }
        }
        document.getElementById('stat-total-downloads').textContent = total.toLocaleString();
        const grid = document.getElementById('asset-downloads-grid');
        grid.textContent = '';
        const entries = Object.entries(byAsset).sort((a, b) => b[1] - a[1]);
        for (const [name, count] of entries) {
          const card = document.createElement('article');
          card.className = 'card';

          const badge = document.createElement('span');
          badge.className = 'badge';
          badge.textContent = 'Package';

          const h3 = document.createElement('h3');
          h3.textContent = String(name);

          const p = document.createElement('p');
          p.style.fontSize = '26px';
          p.style.fontWeight = '700';
          p.style.color = '#fff';
          p.textContent = `${Number(count).toLocaleString()} downloads`;

          card.appendChild(badge);
          card.appendChild(h3);
          card.appendChild(p);
          grid.appendChild(card);
        }
      }
    } catch {}

    // 2. Live anonymous install & active-user counts from Supabase RPC
    try {
      const sr = await fetch(`${SB_URL}/rest/v1/rpc/get_melora_usage_summary`, {
        method: 'POST',
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
        body: '{}'
      });
      const splitEl = document.getElementById('stat-platform-split');
      if (sr.ok) {
        const d = await sr.json();
        document.getElementById('stat-total-installs').textContent = (d.total_installs ?? 0).toLocaleString();
        document.getElementById('stat-installs-note').textContent = `Active in last 24h: ${d.active_24h ?? 0} · Last 7d: ${d.active_7d ?? 0}`;
        document.getElementById('stat-web-clicks').textContent = `Web download clicks: ${(d.web_download_clicks ?? 0).toLocaleString()}`;
        renderPlatformSplit(splitEl, d.by_platform || {});
      } else {
        document.getElementById('stat-total-installs').textContent = 'Setup SQL';
        document.getElementById('stat-installs-note').textContent = 'Run supabase/migrations/002_usage_telemetry.sql in Supabase SQL Editor to enable live active-user counts.';
        splitEl.textContent = '';
        const li = document.createElement('li');
        li.textContent = 'Waiting for telemetry migration';
        splitEl.appendChild(li);
      }
    } catch {}
  }

  document.getElementById('refresh-stats').addEventListener('click', loadStats);
  document.addEventListener('DOMContentLoaded', loadStats);
})();
