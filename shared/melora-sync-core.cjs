'use strict';

/**
 * Pure conflict-resolution and sanitization helpers for Melora Movies Cloud Sync.
 * Never persists or transmits auth tokens, cookies, or private playback stream URLs.
 */

const STRIP_KEYS = new Set([
  'stream',
  'url',
  'streamurl',
  'playbackurl',
  'token',
  'access_token',
  'refresh_token',
  'headers',
  'cookie',
  'cookies',
  'authorization',
]);

function sanitizeValue(val) {
  if (Array.isArray(val)) {
    return val.map((entry) => (entry && typeof entry === 'object' ? sanitizeValue(entry) : entry));
  }
  if (!val || typeof val !== 'object') return val;
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (STRIP_KEYS.has(k.toLowerCase())) continue;
    out[k] = v && typeof v === 'object' ? sanitizeValue(v) : v;
  }
  return out;
}

function sanitizeItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  return sanitizeValue(item);
}

function sanitizeProgressMap(progress) {
  const out = {};
  if (!progress || typeof progress !== 'object') return out;
  for (const [k, rec] of Object.entries(progress)) {
    if (!rec || typeof rec !== 'object') continue;
    out[k] = sanitizeItem(rec);
  }
  return out;
}

function canonicalItemKey(m) {
  if (!m) return '';
  const type = m.type === 'series' ? 'series' : 'movie';
  const ed = m.edition ? ':' + m.edition : '';
  const imdb = m.imdb_id && /^tt\d+$/.test(m.imdb_id) ? m.imdb_id : (typeof m.id === 'string' && /^tt\d+$/.test(m.id) ? m.id : '');
  if (imdb) return `${type}${ed}:${imdb}`;
  const tmdb = m.moviedb_id && /^[1-9]\d*$/.test(String(m.moviedb_id)) ? String(m.moviedb_id) : '';
  if (tmdb) return `${type}${ed}:tmdb:${tmdb}`;
  return `${type}${ed}:${String(m.id || '')}`;
}

/**
 * Merge remote progress into local progress.
 * Rules:
 * 1. Newer `updated` timestamp (> 5s gap) wins, preserving intentional rewinds.
 * 2. Simultaneous updates (within 5s) prefer `completed: true` or higher `seconds`.
 * 3. Strips any private stream URLs or auth tokens.
 */
function mergeProgress(local, remote) {
  const out = sanitizeProgressMap(local);
  let changed = false;
  if (!remote || typeof remote !== 'object') return { progress: out, changed };

  for (const [k, raw] of Object.entries(remote)) {
    const r = sanitizeItem(raw);
    if (!r) continue;
    const cur = out[k];
    if (!cur) {
      out[k] = r;
      changed = true;
      continue;
    }
    const rTs = Number(r.updated || 0);
    const lTs = Number(cur.updated || 0);
    const diff = rTs - lTs;
    if (diff > 5000) {
      out[k] = r;
      changed = true;
    } else if (Math.abs(diff) <= 5000) {
      if ((r.completed && !cur.completed) || (Boolean(r.completed) === Boolean(cur.completed) && Number(r.seconds || 0) > Number(cur.seconds || 0))) {
        out[k] = r;
        changed = true;
      }
    }
  }
  return { progress: out, changed };
}

/**
 * Merge My List arrays with removal tombstones.
 * If an item's removal timestamp >= its _savedAt timestamp, it stays removed.
 */
function mergeSavedWithTombstones(localSaved, localRemoved, remoteSaved, remoteRemoved) {
  const removed = { ...(localRemoved || {}) };
  let changed = false;

  for (const [k, ts] of Object.entries(remoteRemoved || {})) {
    if (Number(ts || 0) > Number(removed[k] || 0)) {
      removed[k] = Number(ts);
      changed = true;
    }
  }

  const byKey = new Map();
  for (const raw of [...(localSaved || []), ...(remoteSaved || [])]) {
    const m = sanitizeItem(raw);
    if (!m || !m.name) continue;
    const k = canonicalItemKey(m);
    if (!k) continue;
    const savedAt = Number(m._savedAt || 1);
    const remAt = Number(removed[k] || 0);
    if (remAt >= savedAt) {
      if ((localSaved || []).some(x => canonicalItemKey(x) === k)) changed = true;
      continue;
    }
    const prev = byKey.get(k);
    if (!prev || savedAt > Number(prev._savedAt || 0)) {
      byKey.set(k, { ...m, _savedAt: savedAt });
    }
  }

  const merged = [...byKey.values()].sort((a, b) => Number(b._savedAt || 0) - Number(a._savedAt || 0));
  if (merged.length !== (localSaved || []).length) changed = true;
  return { saved: merged, removed, changed };
}

module.exports = {
  sanitizeItem,
  sanitizeProgressMap,
  canonicalItemKey,
  mergeProgress,
  mergeSavedWithTombstones,
};
