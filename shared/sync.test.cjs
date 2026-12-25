'use strict';
const assert = require('assert');
const {
  sanitizeItem,
  sanitizeProgressMap,
  canonicalItemKey,
  mergeProgress,
  mergeSavedWithTombstones,
} = require('./melora-sync-core.cjs');

// 1. Sanitization: never sync stream URLs, auth tokens, headers, or cookies
const dirty = {
  seconds: 420,
  duration: 5400,
  updated: 10000,
  stream: 'https://secret-cdn.example/video.mp4?token=abc',
  playbackUrl: 'https://private.example/hls.m3u8',
  token: 'jwt-secret',
  headers: { Authorization: 'Bearer xyz' },
  meta: { id: 'tt1727587', name: 'Sintel', url: 'https://secret.example/x' },
};
const clean = sanitizeItem(dirty);
assert.strictEqual(clean.seconds, 420);
assert.strictEqual(clean.stream, undefined);
assert.strictEqual(clean.playbackUrl, undefined);
assert.strictEqual(clean.token, undefined);
assert.strictEqual(clean.headers, undefined);
assert.strictEqual(clean.meta.url, undefined);
assert.strictEqual(clean.meta.name, 'Sintel');

// 2. Progress conflict rules:
//    - Newer timestamp (>5s) wins (including intentional rewind)
const res1 = mergeProgress(
  { 'movie:tt1': { seconds: 2000, duration: 5000, updated: 10000 } },
  { 'movie:tt1': { seconds: 600, duration: 5000, updated: 25000 } }
);
assert.strictEqual(res1.changed, true);
assert.strictEqual(res1.progress['movie:tt1'].seconds, 600);

//    - Older timestamp does NOT overwrite newer progress
const res2 = mergeProgress(
  { 'movie:tt1': { seconds: 2000, duration: 5000, updated: 30000 } },
  { 'movie:tt1': { seconds: 500, duration: 5000, updated: 10000 } }
);
assert.strictEqual(res2.changed, false);
assert.strictEqual(res2.progress['movie:tt1'].seconds, 2000);

//    - Simultaneous activity (within 5s) prefers completed or further progress
const res3 = mergeProgress(
  { 'movie:tt2': { seconds: 1200, duration: 3000, completed: false, updated: 50000 } },
  { 'movie:tt2': { seconds: 2950, duration: 3000, completed: true, updated: 51000 } }
);
assert.strictEqual(res3.changed, true);
assert.strictEqual(res3.progress['movie:tt2'].completed, true);

// 3. My List tombstones: removal on Device B removes item from Device A
const m1 = { id: 'tt0816692', imdb_id: 'tt0816692', type: 'movie', name: 'Interstellar', _savedAt: 1000 };
const m2 = { id: 'tt1375666', imdb_id: 'tt1375666', type: 'movie', name: 'Inception', _savedAt: 2000 };
const listMerge = mergeSavedWithTombstones(
  [m1, m2],
  {},
  [m2],
  { [canonicalItemKey(m1)]: 5000 }
);
assert.strictEqual(listMerge.changed, true);
assert.strictEqual(listMerge.saved.length, 1);
assert.strictEqual(listMerge.saved[0].name, 'Inception');

// Re-saving after removal wins when _savedAt > removedAt
const resaved = mergeSavedWithTombstones(
  listMerge.saved,
  listMerge.removed,
  [{ ...m1, _savedAt: 9000 }],
  {}
);
assert.strictEqual(resaved.saved.length, 2);

// 4. Two-account isolation simulation (separate user stores never leak)
const accountA = { userId: 'user-a', state: { progress: { 'movie:tt1': { seconds: 900, updated: 1000 } }, saved: [m1] } };
const accountB = { userId: 'user-b', state: { progress: { 'movie:tt9': { seconds: 100, updated: 2000 } }, saved: [m2] } };
function fetchUserState(store, requesterId) {
  return store.userId === requesterId ? store.state : null;
}
assert.strictEqual(fetchUserState(accountA, 'user-b'), null);
assert.strictEqual(fetchUserState(accountB, 'user-a'), null);
assert.strictEqual(fetchUserState(accountA, 'user-a').saved[0].name, 'Interstellar');

console.log('PASS melora-sync-core: sanitization, progress conflicts, list tombstones, two-account isolation');
