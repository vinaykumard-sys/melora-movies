'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const core = require('./melora-cinema-core.cjs');
const realCatalog = require('../freedooom/assets/catalog.json');

test('1. Design tokens: near-black, charcoal, crimson, silver, and reduced-motion', () => {
  const tokens = core.MELORA_DESIGN_TOKENS;
  assert.equal(tokens.brand, 'MELORA MOVIES');
  assert.equal(tokens.colors.nearBlack, '#09090B');
  assert.equal(tokens.colors.charcoal, '#141418');
  assert.equal(tokens.colors.crimson, '#E50914');
  assert.equal(tokens.colors.silver, '#E4E4E7');

  const normalMotion = core.resolveMotionTokens(false);
  assert.ok(normalMotion.durationNormalMs > 0);
  assert.equal(normalMotion.disableParallax, false);

  const reducedMotion = core.resolveMotionTokens(true);
  assert.equal(reducedMotion.durationFastMs, 0);
  assert.equal(reducedMotion.durationNormalMs, 0);
  assert.equal(reducedMotion.durationSlowMs, 0);
  assert.equal(reducedMotion.disableParallax, true);
  assert.equal(reducedMotion.disableAutoScroll, true);
});

test('1b. UMD browser global compatibility without CommonJS module', () => {
  const code = fs.readFileSync(path.join(__dirname, 'melora-cinema-core.cjs'), 'utf8');
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  assert.ok(sandbox.MeloraCinemaCore);
  assert.equal(typeof sandbox.MeloraCinemaCore.buildEditorialCollections, 'function');
  assert.equal(sandbox.MeloraCinemaCore.MOOD_DEFINITIONS.length, 8);
});

test('2. Editorial Collections: builds from real catalog and skips empty collections', () => {
  const collections = core.buildEditorialCollections(realCatalog);
  const ids = collections.map((c) => c.id);

  assert.ok(ids.includes('friday-night-thrillers'));
  assert.ok(ids.includes('indian-cinema-across-languages'));
  assert.ok(ids.includes('mind-bending-stories'));
  // Director Spotlights & 90-Minute Escapes have no matching items in raw catalog.json, so they must be skipped
  assert.ok(!ids.includes('director-spotlights'));
  assert.ok(!ids.includes('90-minute-escapes'));

  for (const col of collections) {
    assert.ok(col.items.length > 0, `Collection ${col.id} must not be empty`);
  }

  // Indian Cinema Across Languages should span multiple Indian languages
  const indian = collections.find((c) => c.id === 'indian-cinema-across-languages');
  const langs = new Set(indian.items.map((x) => x.lang));
  assert.ok(langs.size >= 4, 'Indian Cinema collection should span multiple languages');

  // Enriched catalog with short films and directors includes all 5 collections
  const enriched = [
    ...realCatalog,
    { id: 'short1', name: 'Crisp Escape', lang: 'English', genre: ['Thriller'], runtime: '88 min', imdbRating: '7.9', director: 'Jane Doe' },
    { id: 'short2', name: 'Second Cut', lang: 'English', genre: ['Drama'], runtime: '92 min', imdbRating: '8.1', director: 'Jane Doe' },
  ];
  const enrichedCols = core.buildEditorialCollections(enriched);
  const enrichedIds = enrichedCols.map((c) => c.id);
  assert.ok(enrichedIds.includes('90-minute-escapes'));
  assert.ok(enrichedIds.includes('director-spotlights'));
});

test('3. Mood Cinema engine: 8 moods, filters, explanations, Refresh Picks, relax hints', () => {
  assert.equal(core.MOOD_DEFINITIONS.length, 8);

  const res = core.recommendByMood(
    realCatalog,
    'mind_bend',
    { languages: ['English', 'Korean'], maxRuntimeMin: 160 },
    { limit: 3 }
  );
  assert.equal(res.mood.id, 'mind_bend');
  assert.ok(res.picks.length > 0 && res.picks.length <= 3);
  for (const pick of res.picks) {
    assert.ok(['English', 'Korean'].includes(pick.item.lang));
    assert.ok(pick.reasons.length > 0);
    assert.ok(pick.matchScore > 0);
  }

  // Refresh Picks rotates away from previously shown IDs
  const prevIds = res.picks.map((p) => p.id);
  const refreshed = core.refreshMoodPicks(
    realCatalog,
    'mind_bend',
    { languages: ['English', 'Korean'], maxRuntimeMin: 160 },
    prevIds,
    { limit: 3 }
  );
  if (res.totalMatches > prevIds.length) {
    const newIds = refreshed.picks.map((p) => p.id);
    assert.ok(newIds.some((id) => !prevIds.includes(id)));
  }

  // Impossible filter triggers relaxHints
  const empty = core.recommendByMood(realCatalog, 'adrenaline', {
    languages: ['Telugu'],
    maxRuntimeMin: 40,
    type: 'series',
    source: 'custom',
  });
  assert.equal(empty.picks.length, 0);
  assert.ok(empty.relaxHints.length >= 3);
});

test('4. Ask MELORA deterministic query parser and editable filter execution', () => {
  const parsed = core.parseAskMeloraQuery(
    'Korean thriller no horror under 140 min from 2015'
  );
  assert.deepEqual(parsed.languages, ['Korean']);
  assert.deepEqual(parsed.includeGenres, ['Thriller']);
  assert.deepEqual(parsed.excludeGenres, ['Horror']);
  assert.equal(parsed.runtime.maxMin, 140);
  assert.equal(parsed.year.min, 2015);

  const exec1 = core.executeAskMelora(realCatalog, parsed);
  assert.ok(exec1.results.some((m) => m.name === 'Parasite'));
  assert.ok(!exec1.results.some((m) => m.name === 'Train to Busan')); // Horror excluded

  // Editable filter state: user removes Korean restriction and adds unwatchedOnly
  const editedState = {
    ...parsed,
    languages: [],
    unwatchedOnly: true,
  };
  const exec2 = core.executeAskMelora(realCatalog, editedState, {
    watchedIds: ['tt6751668'], // Parasite watched
  });
  assert.ok(!exec2.results.some((m) => m.imdb_id === 'tt6751668'));

  // Similar-to + director unwatched
  const simParsed = core.parseAskMeloraQuery('movies like Inception');
  assert.equal(simParsed.similarTo, 'Inception');
  const simExec = core.executeAskMelora(realCatalog, simParsed);
  assert.ok(simExec.results.length > 0);
  assert.ok(!simExec.results.some((m) => m.name === 'Inception'));

  const dirCatalog = [
    { id: 'd1', name: 'Film A', lang: 'English', genre: ['Drama'], releaseInfo: '2020', runtime: '110 min', imdbRating: '8.0', director: 'Nolan' },
    { id: 'd2', name: 'Film B', lang: 'English', genre: ['Sci-Fi'], releaseInfo: '2022', runtime: '120 min', imdbRating: '8.5', director: 'Nolan' },
  ];
  const dirExec = core.executeAskMelora(dirCatalog, 'directed by Nolan unwatched', { watchedIds: ['d1'] });
  assert.equal(dirExec.results.length, 1);
  assert.equal(dirExec.results[0].id, 'd2');
});

test('5. Mystery Premiere picker: avoids watched and dismissed items', () => {
  const mini = realCatalog.slice(0, 4);
  const res = core.pickMysteryPremiere(mini, {
    watchedIds: [mini[0].imdb_id],
    dismissedIds: [mini[1].imdb_id, mini[2].imdb_id],
    seed: 7,
  });
  assert.equal(res.exhausted, false);
  assert.equal(res.poolSize, 1);
  assert.equal(res.item.imdb_id, mini[3].imdb_id);

  const exhausted = core.pickMysteryPremiere(mini, {
    watchedIds: mini.map((m) => m.imdb_id),
  });
  assert.equal(exhausted.exhausted, true);
  assert.equal(exhausted.item, null);
});

test('6. Personal Film Journal: CRUD, ratings, notes, timestamps, JSON export/import', () => {
  const journal = core.createFilmJournal();
  const added = journal.add({
    titleId: 'tt1375666',
    titleName: 'Inception',
    rating: 4.5,
    notes: 'Rewatched on OLED — stunning score.',
    tags: ['sci-fi', 'theater-worthy'],
  }, 1000);
  assert.equal(added.rating, 4.5);
  assert.equal(added.createdAt, 1000);

  const updated = journal.update(added.id, { rating: 5, notes: 'Masterpiece.' }, 2000);
  assert.equal(updated.rating, 5);
  assert.equal(updated.updatedAt, 2000);
  assert.equal(journal.list({ minRating: 5 }).length, 1);

  const exported = journal.exportJson();
  const journal2 = core.createFilmJournal();
  const importedCount = journal2.importJson(exported);
  assert.equal(importedCount, 1);
  assert.equal(journal2.get(added.id).notes, 'Masterpiece.');

  assert.equal(journal.remove(added.id), true);
  assert.equal(journal.list().length, 0);
});

test('7. Household Profiles: child age filter, adult PIN lock, migration, export/delete', () => {
  const store = core.createHouseholdStore();
  const adult = store.migrateSingleUser({
    preferredLanguages: ['Telugu', 'English'],
    saved: [{ id: 'tt8178634', name: 'RRR' }],
    progress: { 'movie:tt8178634': { seconds: 300, updated: 5000 } },
  }, 'Vinay', 1000);
  assert.equal(adult.name, 'Vinay');
  assert.equal(adult.saved.length, 1);

  store.setPin(adult.id, '4829');
  const kid = store.createProfile({ name: 'Kids', isChild: true, maxAgeRating: 'PG' }, 2000);

  // Switching to kid requires no PIN
  const swKid = store.switchProfile(kid.id);
  assert.equal(swKid.ok, true);
  assert.equal(store.getActiveProfile().id, kid.id);

  // Switching back to PIN-locked adult fails without PIN or with wrong PIN
  assert.equal(store.switchProfile(adult.id).reason, 'pin_required');
  assert.equal(store.switchProfile(adult.id, '0000').reason, 'invalid_pin');
  assert.equal(store.switchProfile(adult.id, '4829').ok, true);

  // Child age-rating filter
  const ratedCatalog = [
    { id: '1', name: 'Kids Adventure', ageRating: 'G' },
    { id: '2', name: 'Family Quest', ageRating: 'PG' },
    { id: '3', name: 'Dark Crime', ageRating: 'R' },
    { id: '4', name: 'Unrated Indie' },
  ];
  const kidFiltered = core.filterCatalogForProfile(ratedCatalog, kid);
  assert.deepEqual(kidFiltered.map((x) => x.id), ['1', '2']);

  // Export redacts pinHash
  const exported = JSON.parse(store.exportProfile(adult.id));
  assert.equal(exported.profile.pinHash, undefined);
  assert.equal(exported.profile.hasPin, true);

  // Delete kid profile works; deleting last profile is protected
  assert.equal(store.deleteProfile(kid.id).deleted, true);
  assert.equal(store.deleteProfile(adult.id).reason, 'last_profile_protected');
});

test('8. Movie Night Match: pass-and-play & room voting without exposing individual votes', () => {
  const candidates = realCatalog.slice(0, 3);
  const id0 = candidates[0].imdb_id;
  const id1 = candidates[1].imdb_id;
  const id2 = candidates[2].imdb_id;

  const session = core.createMovieNightSession(candidates, {
    mode: 'room',
    participants: ['alice', 'bob'],
    sessionId: 'room-42',
  });

  const pub1 = session.submitVote('alice', { [id0]: 'super', [id1]: 'yes', [id2]: 'veto' });
  assert.equal(pub1.completedCount, 1);
  assert.equal(pub1.allVoted, false);
  assert.equal(pub1.ballots, undefined);
  assert.equal(JSON.stringify(pub1).includes('alice'), false);

  const pub2 = session.submitVote('bob', { [id0]: 'yes', [id1]: 'super', [id2]: 'yes' });
  assert.equal(pub2.allVoted, true);

  const tally = session.tallyResults();
  assert.equal(tally.rankings.length, 3);
  // Vetoed item drops to bottom with 0% match
  assert.equal(tally.rankings[2].titleId, id2);
  assert.equal(tally.rankings[2].vetoed, true);
  assert.equal(tally.rankings[2].matchPercent, 0);
  // Individual voter names or ballots are never exposed in tally
  assert.equal(JSON.stringify(tally).includes('alice'), false);
  assert.equal(JSON.stringify(tally).includes('bob'), false);
});

test('9. Pocket Remote pairing & Watch Handoff payloads and conflict protection', () => {
  const pairing = core.createPocketPairingCode({ deviceId: 'tv-1', deviceName: 'Living Room TV' }, 10000, 60000);
  assert.equal(pairing.code.length, 6);
  assert.equal(core.validatePocketPairingCode(pairing, pairing.code, 20000).valid, true);
  assert.equal(core.validatePocketPairingCode(pairing, 'WRONG1', 20000).reason, 'code_mismatch');
  assert.equal(core.validatePocketPairingCode(pairing, pairing.code, 80000).reason, 'code_expired');

  // Rejects raw stream URLs and tokens
  const badCheck = core.validateWatchHandoffPayload({
    titleId: 'tt8178634',
    positionMs: 120000,
    streamUrl: 'https://cdn.example/video.m3u8',
    token: 'secret-jwt',
  });
  assert.equal(badCheck.valid, false);
  assert.ok(badCheck.errors.length >= 2);
  assert.throws(() => core.buildWatchHandoffPayload({ titleId: 'tt1', positionMs: 0, url: 'https://evil.test/a.mp4' }));

  // Valid minimal payload
  const handoff1 = core.buildWatchHandoffPayload({
    titleId: 'tt8178634',
    episodeId: 's1e1',
    positionMs: 300000,
    updatedAt: 50000,
    sourceDeviceId: 'phone-1',
  });
  assert.equal(handoff1.positionMs, 300000);

  // Conflict protection: stale timestamp rejected
  const stale = core.resolveWatchHandoffConflict(handoff1, {
    titleId: 'tt8178634',
    episodeId: 's1e1',
    positionMs: 450000,
    updatedAt: 40000,
  });
  assert.equal(stale.accepted, false);
  assert.equal(stale.reason, 'stale_timestamp');

  // Conflict protection: simultaneous older position rejected unless forceRewind
  const olderPos = core.resolveWatchHandoffConflict(handoff1, {
    titleId: 'tt8178634',
    episodeId: 's1e1',
    positionMs: 100000,
    updatedAt: 51000,
  });
  assert.equal(olderPos.accepted, false);
  assert.equal(olderPos.reason, 'older_position_protected');

  // Newer position accepted
  const newer = core.resolveWatchHandoffConflict(handoff1, {
    titleId: 'tt8178634',
    episodeId: 's1e1',
    positionMs: 360000,
    updatedAt: 60000,
  });
  assert.equal(newer.accepted, true);
  assert.equal(newer.state.positionMs, 360000);
});

test('10. Unified Display & Deduplication: provider-leak stripping, provenance, remakes/cuts, anime/series, empty catalog', () => {
  assert.deepEqual(core.deduplicateUnifiedCatalog([]), []);
  assert.equal(core.normalizeTitleForDisplay(null), null);

  const leakyRaw = {
    id: 'tt1375666',
    imdb_id: 'tt1375666',
    name: 'Inception [PlavioHD] https://evil-stream.test/watch',
    description: 'Dream heist via https://hdhub.example/123 on FMHY',
    lang: 'English',
    genre: ['Sci-Fi', 'Thriller'],
    releaseInfo: '2010',
    runtime: '148 min',
    poster: 'https://images.metahub.space/poster/medium/tt1375666/img',
    siteName: 'PlavioHD',
    streamUrl: 'https://secret.example/video.m3u8',
  };
  const norm = core.normalizeTitleForDisplay(leakyRaw);
  assert.equal(norm.name, 'Inception');
  assert.ok(!norm.description.includes('https://'));
  assert.ok(!norm.description.toLowerCase().includes('fmhy'));
  assert.equal(norm.siteName, undefined);
  assert.equal(norm.streamUrl, undefined);
  assert.deepEqual(norm.provenance.sources, ['PlavioHD']);

  // Deduplicates identical IMDb items while merging provenance & richer metadata
  const dupRich = {
    imdb_id: 'tt1375666',
    name: 'Inception',
    lang: 'English',
    genre: ['Sci-Fi', 'Thriller', 'Adventure'],
    releaseInfo: '2010',
    description: 'A thief who steals corporate secrets through dream-sharing technology.',
    director: 'Christopher Nolan',
    source: 'tmdb',
  };
  const deduped = core.deduplicateUnifiedCatalog([leakyRaw, dupRich]);
  assert.equal(deduped.length, 1);
  assert.deepEqual(deduped[0].provenance.sources, ['PlavioHD', 'tmdb']);
  assert.deepEqual(deduped[0].director, ['Christopher Nolan']);

  // Never merges remakes (different years) or different editions/cuts, or movie vs series
  const separated = core.deduplicateUnifiedCatalog([
    { name: 'Dune', type: 'movie', releaseInfo: '1984', lang: 'English' },
    { name: 'Dune', type: 'movie', releaseInfo: '2021', lang: 'English' },
    { id: 'tt0111161', name: 'Blade Runner', type: 'movie', edition: 'Theatrical', releaseInfo: '1982' },
    { id: 'tt0111161', name: 'Blade Runner', type: 'movie', edition: "Director's Cut", releaseInfo: '1982' },
    { name: 'Fargo', type: 'movie', releaseInfo: '1996', lang: 'English' },
    { name: 'Fargo', type: 'series', releaseInfo: '2014', lang: 'English' },
  ]);
  assert.equal(separated.length, 6);

  // Anime vs Series vs Movie distinction + missing metadata safety
  const animeItem = core.normalizeTitleForDisplay({
    name: 'Attack on Titan',
    type: 'series',
    lang: 'Japanese',
    genre: ['Animation', 'Action'],
  });
  assert.equal(animeItem.type, 'series');
  assert.equal(animeItem.mediaKind, 'anime');

  const missingMeta = core.normalizeTitleForDisplay({
    id: 'm_sparse',
    poster: 'https://bad-stream.example/video.mp4',
  });
  assert.equal(missingMeta.name, 'Untitled');
  assert.equal(missingMeta.poster, '');
});

test('11. Multi-Turn Ask MELORA: 90-min, under two hours, anime, subtitles, and follow-up refinements', () => {
  const p1 = core.parseAskMeloraQuery('90-min Hindi thriller with English subtitles');
  assert.equal(p1.runtime.maxMin, 90);
  assert.deepEqual(p1.languages, ['Hindi']);
  assert.deepEqual(p1.includeGenres, ['Thriller']);
  assert.equal(p1.subtitles, 'English');

  const p2 = core.parseAskMeloraQuery('emotional anime under two hours');
  assert.equal(p2.runtime.maxMin, 120);
  assert.equal(p2.type, 'series');
  assert.equal(p2.mediaKind, 'anime');
  assert.ok(p2.includeGenres.includes('Animation'));
  assert.ok(p2.keywords.includes('emotional'));

  const multiCatalog = [
    ...realCatalog,
    { id: 'an1', name: 'Solo Leveling', type: 'series', mediaKind: 'anime', lang: 'Japanese', genre: ['Animation', 'Action', 'Fantasy'], releaseInfo: '2024', runtime: '24 min', imdbRating: '8.3', description: 'An overpowered hunter levels up alone.' },
    { id: 'hi_short', name: 'Short Hindi Thriller', type: 'movie', lang: 'Hindi', genre: ['Thriller', 'Action'], releaseInfo: '2021', runtime: '95 min', imdbRating: '7.9', description: 'A tense race against time.' },
    { id: 'ko_short', name: 'Short Korean Action', type: 'movie', lang: 'Korean', genre: ['Action', 'Thriller'], releaseInfo: '2022', runtime: '98 min', imdbRating: '8.0', description: 'Fast-paced action.' },
  ];

  const conv = core.createAskMeloraConversation();
  const t1 = core.sendAskMeloraTurn(conv, 'Hindi thriller', multiCatalog);
  assert.ok(t1.totalMatches >= 1);
  assert.equal(t1.turnCount, 1);

  // Follow-up: "make it shorter" preserves Hindi + Thriller
  const t2 = core.sendAskMeloraTurn(conv, 'make it shorter', multiCatalog);
  assert.deepEqual(t2.filterState.languages, ['Hindi']);
  assert.ok(t2.filterState.includeGenres.includes('Thriller'));
  assert.equal(t2.filterState.runtime.maxMin, 105);
  assert.ok(t2.results.some((x) => x.id === 'hi_short'));

  // Follow-up: "more action" and "something newer"
  const t3 = core.sendAskMeloraTurn(conv, 'more action', multiCatalog);
  assert.ok(t3.filterState.includeGenres.includes('Action'));
  assert.ok(t3.filterState.includeGenres.includes('Thriller'));

  const t4 = core.sendAskMeloraTurn(conv, 'something newer', multiCatalog);
  assert.ok(t4.filterState.year.min >= 2018);

  // Follow-up: "different language" excludes Hindi and finds Korean
  const t5 = core.sendAskMeloraTurn(conv, 'different language', multiCatalog);
  assert.ok(t5.results.every((x) => x.lang !== 'Hindi'));
  assert.ok(t5.results.some((x) => x.id === 'ko_short'));

  // Follow-up: "more like the second result"
  const conv2 = core.createAskMeloraConversation();
  const s1 = core.sendAskMeloraTurn(conv2, 'Korean thriller', multiCatalog);
  assert.ok(s1.results.length >= 2);
  const secondName = s1.results[1].name;
  const s2 = core.sendAskMeloraTurn(conv2, 'more like the second result', multiCatalog);
  assert.equal(s2.filterState.similarTo, secondName);
});

test('12. 3D Render Quality Levels & Environment Detection', () => {
  assert.equal(core.RENDER_QUALITY_LEVELS.HIGH.targetFps, 60);
  assert.equal(core.RENDER_QUALITY_LEVELS.BALANCED.enable3DCarousel, true);
  assert.equal(core.RENDER_QUALITY_LEVELS.PERFORMANCE.enable3DCarousel, false);

  assert.equal(core.detectDefaultRenderQuality({ prefersReducedMotion: true }), 'PERFORMANCE');
  assert.equal(core.detectDefaultRenderQuality({ deviceMemory: 2, hardwareConcurrency: 8 }), 'PERFORMANCE');
  assert.equal(core.detectDefaultRenderQuality({ isTv: true, deviceMemory: 4 }), 'BALANCED');
  assert.equal(core.detectDefaultRenderQuality({ deviceMemory: 8, hardwareConcurrency: 8 }), 'HIGH');
});

test('13. Security Hardening: CSPRNG pairing codes & salted scrypt PIN verification', () => {
  // Identical timestamps must still produce distinct CSPRNG pairing codes
  const codes = new Set();
  for (let i = 0; i < 12; i++) {
    codes.add(core.createPocketPairingCode({ deviceId: 'tv-1' }, 1700000000000, 60000).code);
  }
  assert.ok(codes.size >= 10, `Expected non-deterministic CSPRNG pairing codes, got ${codes.size} unique`);

  // New PINs use v2 salted scrypt hashes and verify properly
  const store = core.createHouseholdStore();
  const adult = store.createProfile({ name: 'Adult', isChild: false, pin: '4829' }, 1000);
  assert.equal(adult.hasPin, true);
  assert.equal(store.verifyPin(adult.id, '4829'), true);
  assert.equal(store.verifyPin(adult.id, '9999'), false);

  // Legacy 16-char FNV-1a hash for '4829' ('848d0a2e123e8a00') remains backwards-compatible
  const legacyStore = core.createHouseholdStore({
    profiles: [{ id: 'legacy-1', name: 'Legacy', isChild: false, pinHash: '848d0a2e123e8a00' }],
  });
  assert.equal(legacyStore.verifyPin('legacy-1', '4829'), true);
  assert.equal(legacyStore.verifyPin('legacy-1', '0000'), false);
});
