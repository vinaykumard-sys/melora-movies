(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MeloraCinemaCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // =========================================================================
  // 1. MELORA MOVIES Design Tokens
  // =========================================================================

  const MELORA_DESIGN_TOKENS = Object.freeze({
    brand: 'MELORA MOVIES',
    colors: Object.freeze({
      nearBlack: '#09090B',
      charcoal: '#141418',
      charcoalElevated: '#1C1C22',
      charcoalBorder: '#27272F',
      crimson: '#E50914',
      crimsonHover: '#F42A35',
      crimsonMuted: 'rgba(229, 9, 20, 0.18)',
      silver: '#E4E4E7',
      silverMuted: '#A1A1AA',
      silverSubtle: '#71717A',
    }),
    radii: Object.freeze({
      sm: 6,
      md: 10,
      lg: 16,
      pill: 9999,
    }),
    spacing: Object.freeze({
      xs: 4,
      sm: 8,
      md: 16,
      lg: 24,
      xl: 32,
      safeMarginTv: 48,
    }),
    motion: Object.freeze({
      durationFastMs: 120,
      durationNormalMs: 220,
      durationSlowMs: 360,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      disableParallax: false,
      disableAutoScroll: false,
      reducedMotion: Object.freeze({
        durationFastMs: 0,
        durationNormalMs: 0,
        durationSlowMs: 0,
        easing: 'linear',
        disableParallax: true,
        disableAutoScroll: true,
      }),
    }),
  });

  function resolveMotionTokens(prefersReducedMotion) {
    if (prefersReducedMotion) {
      return { ...MELORA_DESIGN_TOKENS.motion.reducedMotion, reduced: true };
    }
    return {
      durationFastMs: MELORA_DESIGN_TOKENS.motion.durationFastMs,
      durationNormalMs: MELORA_DESIGN_TOKENS.motion.durationNormalMs,
      durationSlowMs: MELORA_DESIGN_TOKENS.motion.durationSlowMs,
      easing: MELORA_DESIGN_TOKENS.motion.easing,
      disableParallax: false,
      disableAutoScroll: false,
      reduced: false,
    };
  }

  // =========================================================================
  // Shared Catalogue Helpers
  // =========================================================================

  const INDIAN_LANGUAGES = new Set([
    'Telugu', 'Hindi', 'Tamil', 'Malayalam', 'Kannada',
    'Bengali', 'Marathi', 'Punjabi', 'Gujarati', 'Odia', 'Assamese',
  ]);

  const AGE_RATING_ORDER = Object.freeze({
    G: 1,
    U: 1,
    'TV-Y': 1,
    'TV-G': 1,
    PG: 2,
    UA: 2,
    'U/A': 2,
    'UA7+': 2,
    'TV-PG': 2,
    'PG-13': 3,
    'UA13+': 3,
    'TV-14': 3,
    'UA16+': 4,
    R: 4,
    'TV-MA': 4,
    A: 5,
    'NC-17': 5,
  });

  function getItemId(item) {
    if (!item || typeof item !== 'object') return '';
    return String(item.imdb_id || item.id || item.moviedb_id || item.name || '');
  }

  function parseRuntimeMinutes(item) {
    if (!item) return null;
    if (typeof item.runtimeMinutes === 'number' && Number.isFinite(item.runtimeMinutes)) {
      return item.runtimeMinutes;
    }
    if (typeof item.runtime === 'number' && Number.isFinite(item.runtime)) {
      return item.runtime;
    }
    if (typeof item.runtime === 'string') {
      const m = item.runtime.match(/(\d+)/);
      if (m) return Number(m[1]);
    }
    return null;
  }

  function parseReleaseYear(item) {
    if (!item) return null;
    if (typeof item.year === 'number' && Number.isFinite(item.year)) return item.year;
    const raw = item.releaseInfo || item.released || '';
    const m = String(raw).match(/\b(19\d{2}|20\d{2})\b/);
    return m ? Number(m[1]) : null;
  }

  function parseRating(item) {
    if (!item) return 0;
    const n = Number(item.imdbRating ?? item.rating ?? 0);
    return Number.isFinite(n) ? n : 0;
  }

  function getGenres(item) {
    if (!item) return [];
    if (Array.isArray(item.genre)) return item.genre.map(String).filter(Boolean);
    if (Array.isArray(item.genres)) return item.genres.map(String).filter(Boolean);
    if (typeof item.genre === 'string') return item.genre.split(',').map((s) => s.trim()).filter(Boolean);
    return [];
  }

  function getDirectors(item) {
    if (!item) return [];
    if (Array.isArray(item.directors)) return item.directors.map(String).filter(Boolean);
    if (Array.isArray(item.director)) return item.director.map(String).filter(Boolean);
    if (typeof item.director === 'string' && item.director.trim()) {
      return item.director.split(',').map((s) => s.trim()).filter(Boolean);
    }
    return [];
  }

  function getItemLanguage(item) {
    return item && item.lang ? String(item.lang) : (item && item.language ? String(item.language) : '');
  }

  function getItemType(item) {
    if (!item || !item.type) return 'movie';
    return String(item.type).toLowerCase() === 'series' ? 'series' : 'movie';
  }

  function sortByQuality(items) {
    return [...items].sort((a, b) => {
      const rDiff = parseRating(b) - parseRating(a);
      if (rDiff !== 0) return rDiff;
      return (parseReleaseYear(b) || 0) - (parseReleaseYear(a) || 0);
    });
  }

  // =========================================================================
  // 2. Editorial Collections Builder
  // =========================================================================

  function buildEditorialCollections(catalog, options = {}) {
    const items = Array.isArray(catalog) ? catalog.filter((x) => x && x.name) : [];
    const maxPerCollection = Number(options.maxPerCollection || 12);
    const shortMaxMin = Number(options.shortEscapeMaxMin || 105);
    const collections = [];

    // 1. Friday Night Thrillers
    const thrillerGenres = new Set(['thriller', 'crime', 'mystery']);
    const thrillers = sortByQuality(
      items.filter((item) => {
        const gs = getGenres(item).map((g) => g.toLowerCase());
        return gs.some((g) => thrillerGenres.has(g));
      })
    ).slice(0, maxPerCollection);
    if (thrillers.length > 0) {
      collections.push({
        id: 'friday-night-thrillers',
        title: 'Friday Night Thrillers',
        subtitle: 'Edge-of-your-seat crime, mystery, and suspense',
        items: thrillers,
        count: thrillers.length,
      });
    }

    // 2. Indian Cinema Across Languages (balanced across available Indian languages)
    const indianPool = sortByQuality(
      items.filter((item) => INDIAN_LANGUAGES.has(getItemLanguage(item)))
    );
    if (indianPool.length > 0) {
      const byLang = new Map();
      for (const item of indianPool) {
        const l = getItemLanguage(item);
        if (!byLang.has(l)) byLang.set(l, []);
        byLang.get(l).push(item);
      }
      const balanced = [];
      const langQueues = [...byLang.values()];
      let idx = 0;
      while (balanced.length < maxPerCollection && langQueues.some((q) => q.length > idx)) {
        for (const q of langQueues) {
          if (idx < q.length && balanced.length < maxPerCollection) {
            balanced.push(q[idx]);
          }
        }
        idx += 1;
      }
      collections.push({
        id: 'indian-cinema-across-languages',
        title: 'Indian Cinema Across Languages',
        subtitle: 'Celebrated stories from Telugu, Hindi, Tamil, Malayalam, Kannada & more',
        items: balanced,
        count: balanced.length,
      });
    }

    // 3. 90-Minute Escapes
    const escapes = sortByQuality(
      items.filter((item) => {
        const rt = parseRuntimeMinutes(item);
        return rt !== null && rt > 0 && rt <= shortMaxMin;
      })
    ).slice(0, maxPerCollection);
    if (escapes.length > 0) {
      collections.push({
        id: '90-minute-escapes',
        title: '90-Minute Escapes',
        subtitle: `Crisp watches under ${shortMaxMin} minutes`,
        items: escapes,
        count: escapes.length,
      });
    }

    // 4. Mind-Bending Stories
    const mindRegex = /\b(dream|memory|simulation|multiverse|time|parallel|twist|mind|illusion|swap|secret|unreliable|mystery|labyrinth)\b/i;
    const mindBending = sortByQuality(
      items.filter((item) => {
        const gs = getGenres(item).map((g) => g.toLowerCase());
        const desc = String(item.description || '');
        const hasMindGenre = gs.includes('sci-fi') || gs.includes('mystery');
        return hasMindGenre || mindRegex.test(desc);
      })
    ).slice(0, maxPerCollection);
    if (mindBending.length > 0) {
      collections.push({
        id: 'mind-bending-stories',
        title: 'Mind-Bending Stories',
        subtitle: 'Puzzle-box narratives, sci-fi concepts, and unforgettable twists',
        items: mindBending,
        count: mindBending.length,
      });
    }

    // 5. Director Spotlights (only when director metadata exists)
    const byDirector = new Map();
    for (const item of items) {
      for (const dir of getDirectors(item)) {
        if (!byDirector.has(dir)) byDirector.set(dir, []);
        byDirector.get(dir).push(item);
      }
    }
    const spotlightDirs = [...byDirector.entries()]
      .filter(([, list]) => list.length >= 2)
      .sort((a, b) => b[1].length - a[1].length || parseRating(b[1][0]) - parseRating(a[1][0]));

    if (spotlightDirs.length > 0) {
      const [topDirector, dirItems] = spotlightDirs[0];
      const sortedDirItems = sortByQuality(dirItems).slice(0, maxPerCollection);
      collections.push({
        id: 'director-spotlights',
        title: `Director Spotlight: ${topDirector}`,
        subtitle: `Signature films directed by ${topDirector}`,
        director: topDirector,
        items: sortedDirItems,
        count: sortedDirItems.length,
      });
    }

    return collections;
  }

  // =========================================================================
  // 3. Mood Cinema Engine (8 Moods)
  // =========================================================================

  const MOOD_DEFINITIONS = Object.freeze([
    {
      id: 'adrenaline',
      label: 'Adrenaline Rush',
      description: 'High-stakes action, chases, and visceral momentum',
      preferredGenres: ['Action', 'Adventure', 'Thriller'],
      excludedGenres: [],
      keywords: ['mission', 'war', 'battle', 'gangster', 'revenge', 'escape', 'cartel'],
      minRating: 6.5,
    },
    {
      id: 'mind_bend',
      label: 'Mind-Bending',
      description: 'Twists, mysteries, and reality-questioning stories',
      preferredGenres: ['Sci-Fi', 'Mystery', 'Thriller'],
      excludedGenres: [],
      keywords: ['dream', 'simulation', 'secret', 'mystery', 'memory', 'multiverse', 'murder'],
      minRating: 7.0,
    },
    {
      id: 'feel_good',
      label: 'Feel-Good & Warm',
      description: 'Uplifting journeys, friendship, and heart',
      preferredGenres: ['Comedy', 'Romance', 'Family', 'Musical'],
      excludedGenres: ['Horror'],
      keywords: ['love', 'friend', 'dream', 'family', 'happiness', 'reunion', 'pup'],
      minRating: 7.0,
    },
    {
      id: 'late_night_noir',
      label: 'Late-Night Noir',
      description: 'Shadowy crime, moral ambiguity, and tense mysteries',
      preferredGenres: ['Crime', 'Mystery', 'Thriller', 'Horror'],
      excludedGenres: ['Family', 'Animation'],
      keywords: ['crime', 'killer', 'murder', 'detective', 'prison', 'corrupt', 'revenge'],
      minRating: 6.8,
    },
    {
      id: 'epic_escape',
      label: 'Epic Escape',
      description: 'Grand worlds, sweeping sagas, and spectacle',
      preferredGenres: ['Adventure', 'Fantasy', 'Sci-Fi', 'History', 'Action'],
      excludedGenres: [],
      keywords: ['kingdom', 'planet', 'universe', 'ancient', 'empire', 'epic', 'expedition'],
      minRating: 7.0,
    },
    {
      id: 'heartbreak_drama',
      label: 'Deep Drama',
      description: 'Emotional, character-driven cinema that stays with you',
      preferredGenres: ['Drama', 'Biography', 'Romance', 'History'],
      excludedGenres: [],
      keywords: ['life', 'family', 'struggle', 'justice', 'memory', 'sacrifice'],
      minRating: 7.5,
    },
    {
      id: 'laugh_out_loud',
      label: 'Laugh Out Loud',
      description: 'Sharp comedies, chaotic capers, and light-hearted fun',
      preferredGenres: ['Comedy'],
      excludedGenres: ['Horror', 'War'],
      keywords: ['chaos', 'funny', 'friends', 'wedding', 'deception', 'comic'],
      minRating: 6.0,
    },
    {
      id: 'family_cozy',
      label: 'Cozy & Family',
      description: 'Magical, gentle, and crowd-pleasing watches for everyone',
      preferredGenres: ['Animation', 'Family', 'Fantasy', 'Adventure'],
      excludedGenres: ['Horror', 'Crime'],
      keywords: ['family', 'magic', 'girl', 'boy', 'castle', 'spirits', 'friend'],
      minRating: 7.0,
    },
  ]);

  const MOOD_MAP = new Map(MOOD_DEFINITIONS.map((m) => [m.id, m]));

  function applyCommonFilters(items, filters = {}) {
    const langSet = filters.languages && filters.languages.length
      ? new Set(filters.languages.map((l) => String(l).toLowerCase()))
      : null;
    const includeGenres = filters.genres && filters.genres.length
      ? new Set(filters.genres.map((g) => String(g).toLowerCase()))
      : null;
    const excludeGenres = filters.excludeGenres && filters.excludeGenres.length
      ? new Set(filters.excludeGenres.map((g) => String(g).toLowerCase()))
      : null;
    const maxRuntime = filters.maxRuntimeMin != null ? Number(filters.maxRuntimeMin) : null;
    const minRuntime = filters.minRuntimeMin != null ? Number(filters.minRuntimeMin) : null;
    const reqType = filters.type ? String(filters.type).toLowerCase() : null;
    const reqSource = filters.source ? String(filters.source).toLowerCase() : null;

    return items.filter((item) => {
      if (!item || !item.name) return false;
      if (langSet && !langSet.has(getItemLanguage(item).toLowerCase())) return false;
      const gs = getGenres(item).map((g) => g.toLowerCase());
      if (includeGenres && !gs.some((g) => includeGenres.has(g))) return false;
      if (excludeGenres && gs.some((g) => excludeGenres.has(g))) return false;
      const rt = parseRuntimeMinutes(item);
      if (maxRuntime !== null && (rt === null || rt > maxRuntime)) return false;
      if (minRuntime !== null && (rt === null || rt < minRuntime)) return false;
      if (reqType && getItemType(item) !== reqType) return false;
      if (reqSource && String(item.source || 'catalog').toLowerCase() !== reqSource) return false;
      return true;
    });
  }

  function buildRelaxFilterHints(filters = {}) {
    const hints = [];
    if (filters.maxRuntimeMin != null) {
      hints.push({
        filterKey: 'maxRuntimeMin',
        label: `Increase max runtime above ${filters.maxRuntimeMin} min`,
        suggestedValue: Number(filters.maxRuntimeMin) + 30,
      });
    }
    if (filters.languages && filters.languages.length) {
      hints.push({
        filterKey: 'languages',
        label: 'Include additional languages',
        suggestedValue: [],
      });
    }
    if (filters.genres && filters.genres.length) {
      hints.push({
        filterKey: 'genres',
        label: 'Broaden selected genres',
        suggestedValue: [],
      });
    }
    if (filters.excludeGenres && filters.excludeGenres.length) {
      hints.push({
        filterKey: 'excludeGenres',
        label: 'Clear excluded genres',
        suggestedValue: [],
      });
    }
    if (filters.type) {
      hints.push({
        filterKey: 'type',
        label: 'Include both movies and series',
        suggestedValue: null,
      });
    }
    if (filters.source) {
      hints.push({
        filterKey: 'source',
        label: 'Include all catalogue sources',
        suggestedValue: null,
      });
    }
    return hints;
  }

  function recommendByMood(catalog, moodId, filters = {}, options = {}) {
    const mood = MOOD_MAP.get(moodId);
    if (!mood) {
      throw new Error(`Unknown moodId: ${moodId}`);
    }
    const limit = Number(options.limit || 8);
    const excludeIds = new Set((options.excludeIds || []).map(String));
    const refreshCount = Number(options.refreshCount || 0);

    const basePool = applyCommonFilters(Array.isArray(catalog) ? catalog : [], filters);

    const scored = [];
    for (const item of basePool) {
      const gs = getGenres(item);
      const gsLower = gs.map((g) => g.toLowerCase());
      const excluded = mood.excludedGenres.some((eg) => gsLower.includes(eg.toLowerCase()));
      if (excluded) continue;

      const matchedGenres = mood.preferredGenres.filter((pg) => gsLower.includes(pg.toLowerCase()));
      const desc = String(item.description || '').toLowerCase();
      const matchedKeywords = mood.keywords.filter((kw) => desc.includes(kw));
      const rating = parseRating(item);

      if (matchedGenres.length === 0 && matchedKeywords.length === 0) continue;

      let score = matchedGenres.length * 30 + matchedKeywords.length * 10 + rating * 3;
      if (rating >= mood.minRating) score += 8;

      const reasons = [];
      if (matchedGenres.length > 0) {
        reasons.push(`Matches ${mood.label} (${matchedGenres.join(', ')})`);
      }
      if (matchedKeywords.length > 0) {
        reasons.push(`Story themes: ${matchedKeywords.slice(0, 3).join(', ')}`);
      }
      const rt = parseRuntimeMinutes(item);
      if (rt !== null && filters.maxRuntimeMin != null) {
        reasons.push(`${rt} min fits your runtime limit`);
      }
      if (rating > 0) {
        reasons.push(`IMDb ${rating.toFixed(1)}`);
      }

      scored.push({
        item,
        id: getItemId(item),
        matchScore: Math.round(score * 10) / 10,
        reasons,
      });
    }

    scored.sort((a, b) => b.matchScore - a.matchScore || parseRating(b.item) - parseRating(a.item));

    const fresh = scored.filter((entry) => !excludeIds.has(entry.id));
    let selected;
    let wrappedAround = false;
    if (fresh.length > 0) {
      const start = (refreshCount * limit) % fresh.length;
      const rotated = [...fresh.slice(start), ...fresh.slice(0, start)];
      selected = rotated.slice(0, limit);
    } else if (scored.length > 0) {
      wrappedAround = true;
      const start = (refreshCount * limit) % scored.length;
      const rotated = [...scored.slice(start), ...scored.slice(0, start)];
      selected = rotated.slice(0, limit);
    } else {
      selected = [];
    }

    const relaxHints = selected.length === 0 ? buildRelaxFilterHints(filters) : [];

    return {
      mood,
      picks: selected,
      totalMatches: scored.length,
      wrappedAround,
      relaxHints,
    };
  }

  function refreshMoodPicks(catalog, moodId, filters = {}, previousIds = [], options = {}) {
    return recommendByMood(catalog, moodId, filters, {
      ...options,
      excludeIds: previousIds,
    });
  }

  // =========================================================================
  // 4. Ask MELORA Deterministic Query Parser
  // =========================================================================

  const KNOWN_LANGUAGES = [
    'Telugu', 'Hindi', 'Tamil', 'Malayalam', 'Kannada',
    'Bengali', 'Marathi', 'Punjabi', 'English', 'Korean',
    'Japanese', 'Spanish', 'French',
  ];

  const LANGUAGE_ALIASES = {
    bollywood: 'Hindi',
    tollywood: 'Telugu',
    kollywood: 'Tamil',
    mollywood: 'Malayalam',
    sandalwood: 'Kannada',
    kdrama: 'Korean',
    'k-drama': 'Korean',
    anime: 'Japanese',
  };

  const KNOWN_GENRES = [
    'Action', 'Adventure', 'Animation', 'Biography', 'Comedy',
    'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy',
    'History', 'Horror', 'Musical', 'Mystery', 'Romance',
    'Sci-Fi', 'Sport', 'Thriller', 'War',
  ];

  function parseAskMeloraQuery(queryText) {
    const rawQuery = String(queryText || '').trim();
    const lower = rawQuery.toLowerCase();
    const tokensRecognized = [];

    const state = {
      rawQuery,
      runtime: { minMin: null, maxMin: null },
      languages: [],
      includeGenres: [],
      excludeGenres: [],
      year: { exact: null, min: null, max: null },
      similarTo: null,
      director: null,
      unwatchedOnly: false,
      type: null,
      sortBy: 'relevance',
      tokensRecognized,
    };

    if (!rawQuery) return state;

    if (/\b(?:under|less than|below|max|<=?)\s*(\d+)\s*(?:min|mins|minutes?)\b/.test(lower)) {
      const underMin = lower.match(/(?:under|less than|below|max|<=?)\s*(\d+)\s*(?:min|mins|minutes?)\b/);
      state.runtime.maxMin = Number(underMin[1]);
      tokensRecognized.push(`runtime<=${state.runtime.maxMin}m`);
    } else {
      const standaloneMin = lower.match(/\b(\d+)[-\s]+(?:min|mins|minutes?)\b/);
      if (standaloneMin) {
        state.runtime.maxMin = Number(standaloneMin[1]);
        tokensRecognized.push(`runtime<=${state.runtime.maxMin}m`);
      }
    }
    const wordNums = { one: 1, two: 2, three: 3, half: 0.5 };
    const underHr = lower.match(/(?:under|less than|below|max)\s*(\d+(?:\.\d+)?|one|two|three)\s*(?:hr|hrs|hour|hours)\b/);
    if (underHr && state.runtime.maxMin === null) {
      const hrs = wordNums[underHr[1]] !== undefined ? wordNums[underHr[1]] : Number(underHr[1]);
      state.runtime.maxMin = Math.round(hrs * 60);
      tokensRecognized.push(`runtime<=${state.runtime.maxMin}m`);
    }
    const overMin = lower.match(/(?:over|more than|at least|above|>=?)\s*(\d+)\s*(?:min|mins|minutes?)\b/);
    if (overMin) {
      state.runtime.minMin = Number(overMin[1]);
      tokensRecognized.push(`runtime>=${state.runtime.minMin}m`);
    }
    if (state.runtime.maxMin === null && /\bshort\b/.test(lower)) {
      state.runtime.maxMin = 105;
      tokensRecognized.push('short');
    }

    // Languages & aliases (strip subtitle phrase first so "with English subtitles" doesn't add English to spoken languages)
    let langQuery = lower;
    const subMatch = lower.match(/\bwith\s+([a-z]+)\s+subtitles?\b/i);
    if (subMatch) {
      const subLang = KNOWN_LANGUAGES.find((l) => l.toLowerCase() === subMatch[1].toLowerCase());
      if (subLang) {
        state.subtitles = subLang;
        tokensRecognized.push(`subtitles:${subLang}`);
        langQuery = lower.replace(subMatch[0], ' ');
      }
    }
    const langSet = new Set();
    for (const lang of KNOWN_LANGUAGES) {
      if (new RegExp(`\\b${lang.toLowerCase()}\\b`, 'i').test(langQuery)) {
        langSet.add(lang);
        tokensRecognized.push(`lang:${lang}`);
      }
    }
    for (const [alias, lang] of Object.entries(LANGUAGE_ALIASES)) {
      if (alias === 'anime') continue;
      if (new RegExp(`\\b${alias}\\b`, 'i').test(langQuery)) {
        langSet.add(lang);
        tokensRecognized.push(`lang:${lang}`);
      }
    }
    state.languages = [...langSet];

    // Excluded genres: "no horror", "without comedy", "not romance", "exclude drama"
    const excludedSet = new Set();
    const includedSet = new Set();
    for (const g of KNOWN_GENRES) {
      const gLower = g.toLowerCase();
      const esc = gLower.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
      const negRe = new RegExp(`\\b(?:no|without|not|exclude|skip)\\s+${esc}\\b`, 'i');
      if (negRe.test(lower)) {
        excludedSet.add(g);
        tokensRecognized.push(`exclude:${g}`);
      } else if (new RegExp(`\\b${esc}\\b`, 'i').test(lower)) {
        includedSet.add(g);
        tokensRecognized.push(`genre:${g}`);
      }
    }
    if (/\bscifi\b/i.test(lower) && !excludedSet.has('Sci-Fi')) {
      includedSet.add('Sci-Fi');
      tokensRecognized.push('genre:Sci-Fi');
    }
    state.excludeGenres = [...excludedSet];
    state.includeGenres = [...includedSet];

    // Year / decade
    const decadeMatch = lower.match(/\b(19\d0|20\d0)s\b/);
    if (decadeMatch) {
      const start = Number(decadeMatch[1]);
      state.year.min = start;
      state.year.max = start + 9;
      tokensRecognized.push(`year:${start}-${start + 9}`);
    } else {
      const afterYr = lower.match(/\b(?:after|since|from)\s+(19\d{2}|20\d{2})\b/);
      const beforeYr = lower.match(/\b(?:before|until)\s+(19\d{2}|20\d{2})\b/);
      const exactYr = lower.match(/\b(?:in\s+)?(19\d{2}|20\d{2})\b/);
      if (afterYr) {
        state.year.min = Number(afterYr[1]);
        tokensRecognized.push(`year>=${state.year.min}`);
      }
      if (beforeYr) {
        state.year.max = Number(beforeYr[1]);
        tokensRecognized.push(`year<=${state.year.max}`);
      }
      if (!afterYr && !beforeYr && exactYr) {
        state.year.exact = Number(exactYr[1]);
        tokensRecognized.push(`year:${state.year.exact}`);
      }
    }

    // Similar-to: "like Inception" / "similar to Parasite"
    const simMatch = rawQuery.match(/\b(?:similar to|movies like|films like|like)\s+([A-Za-z0-9][A-Za-z0-9\s:'!&.-]{1,40}?)(?=\s+(?:under|without|no|not|from|in|after|before|unwatched|by)\b|$)/i);
    if (simMatch) {
      state.similarTo = simMatch[1].trim();
      tokensRecognized.push(`similarTo:${state.similarTo}`);
    }

    // Director: "directed by X" / "director X" / "by X"
    const dirMatch = rawQuery.match(/\b(?:directed by|director|by)\s+([A-Za-z][A-Za-z\s.'-]{1,36}?)(?=\s+(?:unwatched|under|without|no|not|from|in|after|before)\b|$)/i);
    if (dirMatch) {
      state.director = dirMatch[1].trim();
      tokensRecognized.push(`director:${state.director}`);
    }

    // Unwatched
    if (/\b(?:unwatched|not watched|haven't watched|havent watched|not seen|unseen)\b/i.test(lower)) {
      state.unwatchedOnly = true;
      tokensRecognized.push('unwatchedOnly');
    }

    // Type & Anime handling
    if (/\banime\b/i.test(lower)) {
      if (!/\b(?:movies?|films?)\b/i.test(lower)) {
        state.type = 'series';
        tokensRecognized.push('type:series');
      } else {
        state.type = 'movie';
        tokensRecognized.push('type:movie');
      }
      state.mediaKind = 'anime';
      if (!state.includeGenres.includes('Animation') && !state.excludeGenres.includes('Animation')) {
        state.includeGenres.push('Animation');
        tokensRecognized.push('genre:Animation');
      }
      state.keywords = [...(state.keywords || []), 'anime', 'japanese'];
      tokensRecognized.push('mediaKind:anime');
    } else if (/\b(?:series|shows?|tv)\b/i.test(lower)) {
      state.type = 'series';
      tokensRecognized.push('type:series');
    } else if (/\b(?:movies?|films?)\b/i.test(lower)) {
      state.type = 'movie';
      tokensRecognized.push('type:movie');
    }

    // Mood / theme keywords
    const THEME_KEYWORDS = [
      'mind-bending', 'mind bending', 'emotional', 'overpowered',
      'slow mystery', 'weekend binge', 'feel-good', 'feel good',
      'cozy', 'dark', 'twist', 'revenge', 'space', 'time travel',
    ];
    const kwSet = new Set(state.keywords || []);
    for (const kw of THEME_KEYWORDS) {
      if (lower.includes(kw)) {
        kwSet.add(kw);
        tokensRecognized.push(`theme:${kw}`);
      }
    }
    state.keywords = [...kwSet];

    return state;
  }

  function executeAskMelora(catalog, queryOrState, userContext = {}) {
    const filterState = typeof queryOrState === 'string'
      ? parseAskMeloraQuery(queryOrState)
      : {
          rawQuery: '',
          runtime: { minMin: null, maxMin: null },
          languages: [],
          includeGenres: [],
          excludeGenres: [],
          year: { exact: null, min: null, max: null },
          similarTo: null,
          director: null,
          unwatchedOnly: false,
          type: null,
          mediaKind: null,
          subtitles: null,
          keywords: [],
          excludedLanguages: [],
          sortBy: 'relevance',
          tokensRecognized: [],
          ...(queryOrState || {}),
        };

    const items = Array.isArray(catalog) ? catalog : [];
    const watchedSet = new Set((userContext.watchedIds || []).map(String));
    const excludedLangSet = new Set((filterState.excludedLanguages || []).map((l) => String(l).toLowerCase()));

    let similarRef = null;
    if (filterState.similarTo) {
      const needle = filterState.similarTo.toLowerCase();
      similarRef = items.find((x) => String(x.name || '').toLowerCase() === needle)
        || items.find((x) => String(x.name || '').toLowerCase().includes(needle))
        || null;
    }

    const commonFiltered = applyCommonFilters(items, {
      languages: filterState.languages,
      genres: filterState.includeGenres,
      excludeGenres: filterState.excludeGenres,
      maxRuntimeMin: filterState.runtime && filterState.runtime.maxMin,
      minRuntimeMin: filterState.runtime && filterState.runtime.minMin,
      type: filterState.type,
    });

    const results = [];
    const explanations = {};
    const kws = Array.isArray(filterState.keywords) ? filterState.keywords.map((k) => String(k).toLowerCase()) : [];

    for (const item of commonFiltered) {
      const id = getItemId(item);
      if (filterState.unwatchedOnly && watchedSet.has(id)) continue;
      if (excludedLangSet.size > 0 && excludedLangSet.has(getItemLanguage(item).toLowerCase())) continue;

      const yr = parseReleaseYear(item);
      if (filterState.year) {
        if (filterState.year.exact != null && yr !== filterState.year.exact) continue;
        if (filterState.year.min != null && (yr === null || yr < filterState.year.min)) continue;
        if (filterState.year.max != null && (yr === null || yr > filterState.year.max)) continue;
      }

      if (filterState.director) {
        const dirNeedle = filterState.director.toLowerCase();
        const dirs = getDirectors(item).map((d) => d.toLowerCase());
        if (!dirs.some((d) => d.includes(dirNeedle))) continue;
      }

      if (similarRef && getItemId(similarRef) === id) continue;

      let score = parseRating(item) * 2;
      const itemReasons = [];

      if (filterState.languages && filterState.languages.length > 0) {
        itemReasons.push(`Language: ${getItemLanguage(item)}`);
      }
      if (filterState.includeGenres && filterState.includeGenres.length > 0) {
        itemReasons.push(`Matches ${getGenres(item).join(', ')}`);
      }
      if (filterState.mediaKind === 'anime') {
        if (item.mediaKind === 'anime' || getItemLanguage(item).toLowerCase() === 'japanese') {
          score += 12;
          itemReasons.push('Anime match');
        }
      }

      const textBlob = `${item.name || ''} ${item.description || ''} ${getGenres(item).join(' ')} ${getItemLanguage(item)}`.toLowerCase();
      for (const kw of kws) {
        const parts = kw.split(/[\s-]+/).filter((p) => p.length > 2);
        if (textBlob.includes(kw) || parts.some((p) => textBlob.includes(p))) {
          score += 8;
          itemReasons.push(`Theme: ${kw}`);
        }
      }

      if (similarRef) {
        const refGenres = new Set(getGenres(similarRef).map((g) => g.toLowerCase()));
        const itemGenres = getGenres(item).map((g) => g.toLowerCase());
        const overlap = itemGenres.filter((g) => refGenres.has(g)).length;
        if (overlap === 0 && getItemLanguage(similarRef) !== getItemLanguage(item)) continue;
        score += overlap * 15;
        if (getItemLanguage(similarRef) === getItemLanguage(item)) score += 6;
        itemReasons.push(`Similar to ${similarRef.name}`);
      }

      explanations[id] = itemReasons;
      results.push({ item, score });
    }

    results.sort((a, b) => b.score - a.score || parseRating(b.item) - parseRating(a.item));
    const finalItems = results.map((r) => r.item);

    const relaxHints = finalItems.length === 0
      ? buildRelaxFilterHints({
          maxRuntimeMin: filterState.runtime && filterState.runtime.maxMin,
          languages: filterState.languages,
          genres: filterState.includeGenres,
          excludeGenres: filterState.excludeGenres,
          type: filterState.type,
        })
      : [];

    return {
      filterState,
      results: finalItems,
      totalMatches: finalItems.length,
      relaxHints,
      explanations,
    };
  }

  function createAskMeloraConversation(initialState = null) {
    return {
      turns: [],
      filterState: initialState ? { ...initialState } : null,
      lastResults: [],
      excludedLanguages: [],
    };
  }

  function sendAskMeloraTurn(conv, text, catalog, userContext = {}) {
    if (!conv || typeof conv !== 'object') {
      throw new Error('Conversation object is required');
    }
    const raw = String(text || '').trim();
    const lower = raw.toLowerCase();

    if (!conv.filterState) {
      const parsed = parseAskMeloraQuery(raw);
      conv.filterState = parsed;
    } else {
      const cur = {
        ...conv.filterState,
        runtime: { ...(conv.filterState.runtime || { minMin: null, maxMin: null }) },
        year: { ...(conv.filterState.year || { exact: null, min: null, max: null }) },
        languages: [...(conv.filterState.languages || [])],
        includeGenres: [...(conv.filterState.includeGenres || [])],
        excludeGenres: [...(conv.filterState.excludeGenres || [])],
        keywords: [...(conv.filterState.keywords || [])],
        excludedLanguages: [...(conv.excludedLanguages || [])],
      };

      let handledFollowUp = false;

      if (/\b(?:make it shorter|shorter)\b/i.test(lower)) {
        cur.runtime.maxMin = cur.runtime.maxMin != null ? Math.max(45, cur.runtime.maxMin - 30) : 105;
        handledFollowUp = true;
      }

      if (/\b(?:something newer|newer)\b/i.test(lower)) {
        cur.year.min = Math.max(Number(cur.year.min || 0), 2018);
        cur.year.exact = null;
        handledFollowUp = true;
      }

      if (/\b(?:different language|another language)\b/i.test(lower)) {
        const prevLangs = cur.languages.length > 0
          ? cur.languages
          : (conv.lastResults.length > 0 ? [getItemLanguage(conv.lastResults[0])].filter(Boolean) : []);
        cur.excludedLanguages = [...new Set([...(cur.excludedLanguages || []), ...prevLangs])];
        conv.excludedLanguages = cur.excludedLanguages;
        cur.languages = [];
        handledFollowUp = true;
      }

      const ordinalMatch = lower.match(/\bmore like (?:the )?(first|1st|second|2nd|third|3rd|#1|#2|#3)\b/i);
      if (ordinalMatch && conv.lastResults.length > 0) {
        const ordMap = { first: 0, '1st': 0, '#1': 0, second: 1, '2nd': 1, '#2': 1, third: 2, '3rd': 2, '#3': 2 };
        const idx = ordMap[ordinalMatch[1].toLowerCase()];
        if (idx !== undefined && conv.lastResults[idx]) {
          cur.similarTo = conv.lastResults[idx].name;
          handledFollowUp = true;
        }
      }

      // Parse incremental genres/languages/runtime/year/exclusions from follow-up
      const delta = parseAskMeloraQuery(raw);
      if (delta.includeGenres.length > 0) {
        for (const g of delta.includeGenres) {
          if (!cur.includeGenres.includes(g)) cur.includeGenres.push(g);
          cur.excludeGenres = cur.excludeGenres.filter((x) => x !== g);
        }
        handledFollowUp = true;
      }
      if (delta.excludeGenres.length > 0) {
        for (const g of delta.excludeGenres) {
          if (!cur.excludeGenres.includes(g)) cur.excludeGenres.push(g);
          cur.includeGenres = cur.includeGenres.filter((x) => x !== g);
        }
        handledFollowUp = true;
      }
      if (delta.languages.length > 0) {
        cur.languages = delta.languages;
        handledFollowUp = true;
      }
      if (delta.runtime.maxMin != null) {
        cur.runtime.maxMin = delta.runtime.maxMin;
        handledFollowUp = true;
      }
      if (delta.year.min != null || delta.year.max != null || delta.year.exact != null) {
        cur.year = delta.year;
        handledFollowUp = true;
      }
      if (delta.similarTo && !ordinalMatch) {
        cur.similarTo = delta.similarTo;
        handledFollowUp = true;
      }
      if (delta.unwatchedOnly) {
        cur.unwatchedOnly = true;
        handledFollowUp = true;
      }
      if (!handledFollowUp && delta.tokensRecognized.length > 0) {
        Object.assign(cur, delta);
      }

      cur.rawQuery = raw;
      conv.filterState = cur;
    }

    const exec = executeAskMelora(catalog, conv.filterState, userContext);
    conv.lastResults = exec.results;
    conv.turns.push({
      role: 'user',
      text: raw,
      filterState: conv.filterState,
      totalMatches: exec.totalMatches,
    });

    return {
      ...exec,
      turnCount: conv.turns.length,
      history: [...conv.turns],
    };
  }

  // =========================================================================
  // 5. Mystery Premiere Picker
  // =========================================================================

  function pickMysteryPremiere(catalog, options = {}) {
    const items = Array.isArray(catalog) ? catalog.filter((x) => x && x.name) : [];
    const watched = new Set((options.watchedIds || []).map(String));
    const dismissed = new Set((options.dismissedIds || []).map(String));
    const prefLangs = options.preferredLanguages && options.preferredLanguages.length
      ? new Set(options.preferredLanguages.map((l) => String(l).toLowerCase()))
      : null;

    let pool = items.filter((item) => {
      const id = getItemId(item);
      if (watched.has(id) || dismissed.has(id)) return false;
      if (prefLangs && !prefLangs.has(getItemLanguage(item).toLowerCase())) return false;
      return true;
    });

    if (options.maxAgeRating) {
      pool = filterCatalogForProfile(pool, { isChild: true, maxAgeRating: options.maxAgeRating, allowUnrated: options.allowUnrated !== false });
    }

    if (pool.length === 0) {
      return { item: null, poolSize: 0, remainingCount: 0, exhausted: true };
    }

    const seed = options.seed != null ? Math.abs(Number(options.seed)) : Date.now();
    const index = Math.floor(seed) % pool.length;
    const picked = pool[index];

    return {
      item: picked,
      poolSize: pool.length,
      remainingCount: Math.max(0, pool.length - 1),
      exhausted: false,
    };
  }

  // =========================================================================
  // 6. Personal Film Journal
  // =========================================================================

  function normalizeRatingValue(rating) {
    if (rating == null) return null;
    const n = Number(rating);
    if (!Number.isFinite(n) || n < 0.5 || n > 5) {
      throw new Error('Journal rating must be between 0.5 and 5');
    }
    return Math.round(n * 2) / 2;
  }

  function createFilmJournal(initialEntries = []) {
    const entries = new Map();
    for (const raw of initialEntries) {
      if (raw && raw.id) entries.set(String(raw.id), { ...raw });
    }

    function add(input, nowMs = Date.now()) {
      if (!input || !input.titleId) throw new Error('titleId is required');
      const id = String(input.id || `jr_${nowMs}_${entries.size + 1}`);
      const entry = {
        id,
        titleId: String(input.titleId),
        titleName: String(input.titleName || ''),
        rating: normalizeRatingValue(input.rating),
        notes: String(input.notes || ''),
        tags: Array.isArray(input.tags) ? input.tags.map(String) : [],
        rewatch: Boolean(input.rewatch),
        watchedAt: Number(input.watchedAt || nowMs),
        createdAt: Number(input.createdAt || nowMs),
        updatedAt: Number(input.updatedAt || nowMs),
      };
      entries.set(id, entry);
      return { ...entry };
    }

    function get(id) {
      const e = entries.get(String(id));
      return e ? { ...e } : null;
    }

    function update(id, patch, nowMs = Date.now()) {
      const key = String(id);
      const cur = entries.get(key);
      if (!cur) return null;
      const next = {
        ...cur,
        ...(patch.titleName !== undefined ? { titleName: String(patch.titleName) } : {}),
        ...(patch.rating !== undefined ? { rating: normalizeRatingValue(patch.rating) } : {}),
        ...(patch.notes !== undefined ? { notes: String(patch.notes) } : {}),
        ...(patch.tags !== undefined ? { tags: Array.isArray(patch.tags) ? patch.tags.map(String) : cur.tags } : {}),
        ...(patch.rewatch !== undefined ? { rewatch: Boolean(patch.rewatch) } : {}),
        ...(patch.watchedAt !== undefined ? { watchedAt: Number(patch.watchedAt) } : {}),
        updatedAt: Number(nowMs),
      };
      entries.set(key, next);
      return { ...next };
    }

    function remove(id) {
      return entries.delete(String(id));
    }

    function list(filter = {}) {
      let out = [...entries.values()];
      if (filter.titleId) out = out.filter((e) => e.titleId === String(filter.titleId));
      if (filter.minRating != null) out = out.filter((e) => (e.rating || 0) >= Number(filter.minRating));
      if (filter.tag) out = out.filter((e) => e.tags.includes(String(filter.tag)));
      out.sort((a, b) => b.watchedAt - a.watchedAt || b.updatedAt - a.updatedAt);
      return out.map((e) => ({ ...e }));
    }

    function exportJson() {
      return JSON.stringify({
        schema: 'melora.film-journal.v1',
        exportedAt: Date.now(),
        entries: list(),
      }, null, 2);
    }

    function importJson(jsonStr) {
      const parsed = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
      if (!parsed || !Array.isArray(parsed.entries)) {
        throw new Error('Invalid film journal JSON');
      }
      let count = 0;
      for (const e of parsed.entries) {
        if (!e || !e.titleId) continue;
        add(e, e.updatedAt || Date.now());
        count += 1;
      }
      return count;
    }

    return { add, get, update, remove, list, exportJson, importJson };
  }

  // =========================================================================
  // 7. Household Profiles
  // =========================================================================

  function getNodeCrypto() {
    if (typeof require === 'function') {
      try {
        return require('node:crypto');
      } catch {}
    }
    return null;
  }

  function randomBytesCompat(len) {
    const buf = new Uint8Array(len);
    if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(buf);
      return buf;
    }
    const nc = getNodeCrypto();
    if (nc && typeof nc.randomBytes === 'function') {
      const rb = nc.randomBytes(len);
      buf.set(rb);
      return buf;
    }
    throw new Error('CSPRNG unavailable');
  }

  function bytesToHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  function constantTimeEqualStr(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  function legacyHashPin(pin, salt = 'melora-household-v1') {
    const str = `${salt}:${String(pin)}`;
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
  }

  function stretchedPinFallback(pin, saltHex) {
    let state = `${saltHex}:${String(pin)}`;
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let round = 0; round < 10000; round++) {
      const input = round === 0 ? state : `${saltHex}:${h1}:${h2}:${round}`;
      for (let i = 0; i < input.length; i++) {
        const c = input.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= c + i + round;
        h2 = Math.imul(h2, 0x85ebca6b);
      }
    }
    return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
  }

  function hashPin(pin, salt = null) {
    const saltHex = salt ? String(salt) : bytesToHex(randomBytesCompat(16));
    const nc = getNodeCrypto();
    if (nc && typeof nc.scryptSync === 'function') {
      const derived = nc.scryptSync(String(pin), saltHex, 32).toString('hex');
      return `v2:${saltHex}:${derived}`;
    }
    return `v2b:${saltHex}:${stretchedPinFallback(pin, saltHex)}`;
  }

  function verifyPinHash(pin, storedHash) {
    if (!storedHash || typeof storedHash !== 'string') return false;
    if (storedHash.startsWith('v2:')) {
      const parts = storedHash.split(':');
      if (parts.length !== 3) return false;
      const [, saltHex, expectedHex] = parts;
      const nc = getNodeCrypto();
      if (!nc || typeof nc.scryptSync !== 'function') return false;
      const derived = nc.scryptSync(String(pin), saltHex, 32);
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return nc.timingSafeEqual(derived, expected);
    }
    if (storedHash.startsWith('v2b:')) {
      const parts = storedHash.split(':');
      if (parts.length !== 3) return false;
      return constantTimeEqualStr(stretchedPinFallback(pin, parts[1]), parts[2]);
    }
    // Backwards compatibility with legacy 16-char FNV hashes
    return constantTimeEqualStr(legacyHashPin(pin), storedHash);
  }

  function getAgeRatingRank(rating) {
    if (!rating) return null;
    const key = String(rating).trim().toUpperCase();
    return AGE_RATING_ORDER[key] || null;
  }

  function filterCatalogForProfile(catalog, profile) {
    const items = Array.isArray(catalog) ? catalog : [];
    if (!profile || (!profile.isChild && !profile.maxAgeRating)) return [...items];

    const maxRank = getAgeRatingRank(profile.maxAgeRating || 'PG') || 2;
    const allowUnrated = profile.allowUnrated !== undefined ? Boolean(profile.allowUnrated) : false;

    return items.filter((item) => {
      const rawRating = item.ageRating || item.rated || item.certification || null;
      const rank = getAgeRatingRank(rawRating);
      if (rank === null) return allowUnrated;
      return rank <= maxRank;
    });
  }

  function createHouseholdStore(initialState = {}) {
    const profiles = new Map();
    if (Array.isArray(initialState.profiles)) {
      for (const p of initialState.profiles) {
        if (p && p.id) profiles.set(String(p.id), { ...p });
      }
    }
    let activeProfileId = initialState.activeProfileId ? String(initialState.activeProfileId) : null;

    function createProfile(input, nowMs = Date.now()) {
      if (!input || !input.name) throw new Error('Profile name is required');
      const id = String(input.id || `prof_${nowMs}_${profiles.size + 1}`);
      const isChild = Boolean(input.isChild);
      const profile = {
        id,
        name: String(input.name).trim(),
        avatar: String(input.avatar || (isChild ? 'kids' : 'crimson')),
        isChild,
        maxAgeRating: isChild ? String(input.maxAgeRating || 'PG') : (input.maxAgeRating ? String(input.maxAgeRating) : null),
        allowUnrated: input.allowUnrated !== undefined ? Boolean(input.allowUnrated) : !isChild,
        pinHash: !isChild && input.pin ? hashPin(input.pin) : null,
        preferredLanguages: Array.isArray(input.preferredLanguages) ? input.preferredLanguages.map(String) : [],
        saved: Array.isArray(input.saved) ? [...input.saved] : [],
        progress: input.progress && typeof input.progress === 'object' ? { ...input.progress } : {},
        journal: Array.isArray(input.journal) ? [...input.journal] : [],
        createdAt: Number(input.createdAt || nowMs),
      };
      profiles.set(id, profile);
      if (!activeProfileId) activeProfileId = id;
      return sanitizeProfilePublic(profile);
    }

    function sanitizeProfilePublic(p) {
      if (!p) return null;
      const { pinHash, ...rest } = p;
      return { ...rest, hasPin: Boolean(pinHash) };
    }

    function listProfiles() {
      return [...profiles.values()].map(sanitizeProfilePublic);
    }

    function setPin(profileId, pin) {
      const p = profiles.get(String(profileId));
      if (!p) throw new Error('Profile not found');
      if (p.isChild) throw new Error('Child profiles cannot hold an adult PIN lock');
      if (!/^\d{4,8}$/.test(String(pin || ''))) {
        throw new Error('PIN must be 4 to 8 digits');
      }
      p.pinHash = hashPin(pin);
      return sanitizeProfilePublic(p);
    }

    function verifyPin(profileId, pin) {
      const p = profiles.get(String(profileId));
      if (!p || !p.pinHash) return false;
      return verifyPinHash(pin, p.pinHash);
    }

    function switchProfile(targetProfileId, pin) {
      const target = profiles.get(String(targetProfileId));
      if (!target) return { ok: false, reason: 'profile_not_found' };
      if (target.pinHash) {
        if (!pin) return { ok: false, reason: 'pin_required' };
        if (!verifyPin(target.id, pin)) return { ok: false, reason: 'invalid_pin' };
      }
      activeProfileId = target.id;
      return { ok: true, profile: sanitizeProfilePublic(target) };
    }

    function getActiveProfile() {
      return activeProfileId ? sanitizeProfilePublic(profiles.get(activeProfileId)) : null;
    }

    function migrateSingleUser(legacyState = {}, profileName = 'Primary', nowMs = Date.now()) {
      const created = createProfile({
        name: profileName,
        isChild: false,
        preferredLanguages: legacyState.preferredLanguages || [],
        saved: legacyState.saved || [],
        progress: legacyState.progress || {},
        journal: legacyState.journal || [],
      }, nowMs);
      activeProfileId = created.id;
      return created;
    }

    function exportProfile(profileId) {
      const p = profiles.get(String(profileId));
      if (!p) return null;
      return JSON.stringify({
        schema: 'melora.profile.v1',
        exportedAt: Date.now(),
        profile: sanitizeProfilePublic(p),
      }, null, 2);
    }

    function deleteProfile(profileId, options = {}) {
      const key = String(profileId);
      if (!profiles.has(key)) return { deleted: false, reason: 'not_found' };
      if (profiles.size <= 1 && !options.force) {
        return { deleted: false, reason: 'last_profile_protected' };
      }
      profiles.delete(key);
      if (activeProfileId === key) {
        const next = profiles.values().next().value;
        activeProfileId = next ? next.id : null;
      }
      return { deleted: true, activeProfileId };
    }

    return {
      createProfile,
      listProfiles,
      setPin,
      verifyPin,
      switchProfile,
      getActiveProfile,
      migrateSingleUser,
      exportProfile,
      deleteProfile,
    };
  }

  // =========================================================================
  // 8. Movie Night Match (Pass-and-play & Room Voting, Private Ballots)
  // =========================================================================

  function createMovieNightSession(candidates, options = {}) {
    const items = Array.isArray(candidates) ? candidates.filter((x) => x && x.name) : [];
    const participants = Array.isArray(options.participants)
      ? options.participants.map(String)
      : [];
    const mode = options.mode === 'room' ? 'room' : 'pass_and_play';
    const sessionId = String(options.sessionId || `mn_${Date.now()}`);

    // Sealed internal ballot store — never returned by public views or tally
    const ballots = new Map();
    const candidateMap = new Map(items.map((item) => [getItemId(item), item]));

    function submitVote(participantId, votes) {
      const pid = String(participantId || '');
      if (!pid) throw new Error('participantId is required');
      if (participants.length > 0 && !participants.includes(pid)) {
        throw new Error(`Unknown participant: ${pid}`);
      }
      if (!votes || typeof votes !== 'object') {
        throw new Error('votes object is required');
      }
      // votes: { [titleId]: 'yes' | 'super' | 'no' | 'veto' | number }
      const normalized = {};
      for (const [tid, val] of Object.entries(votes)) {
        if (!candidateMap.has(String(tid))) continue;
        normalized[String(tid)] = val;
      }
      ballots.set(pid, normalized);
      return getPublicState();
    }

    function getPublicState() {
      const expected = participants.length || ballots.size;
      return {
        sessionId,
        mode,
        candidateCount: candidateMap.size,
        participantCount: expected,
        completedCount: ballots.size,
        allVoted: expected > 0 && ballots.size >= expected,
        // Deliberately omits individual participant IDs mapped to their votes
      };
    }

    function tallyResults() {
      const participantCount = Math.max(participants.length, ballots.size, 1);
      const scores = new Map();
      for (const [tid, item] of candidateMap.entries()) {
        scores.set(tid, { item, titleId: tid, score: 0, approvals: 0, vetoed: false });
      }

      for (const ballot of ballots.values()) {
        for (const [tid, val] of Object.entries(ballot)) {
          const rec = scores.get(tid);
          if (!rec) continue;
          if (val === 'veto') {
            rec.vetoed = true;
            rec.score -= 100;
          } else if (val === 'super') {
            rec.score += 3;
            rec.approvals += 1;
          } else if (val === 'yes' || val === true) {
            rec.score += 2;
            rec.approvals += 1;
          } else if (typeof val === 'number' && Number.isFinite(val)) {
            rec.score += val;
            if (val > 0) rec.approvals += 1;
          }
        }
      }

      const rankings = [...scores.values()]
        .map((r) => ({
          item: r.item,
          titleId: r.titleId,
          score: r.score,
          matchPercent: r.vetoed ? 0 : Math.min(100, Math.round((r.approvals / participantCount) * 100)),
          vetoed: r.vetoed,
        }))
        .sort((a, b) => Number(a.vetoed) - Number(b.vetoed) || b.score - a.score || parseRating(b.item) - parseRating(a.item));

      return {
        ...getPublicState(),
        rankings,
      };
    }

    return {
      submitVote,
      getPublicState,
      tallyResults,
    };
  }

  // =========================================================================
  // 9. Pocket Remote Pairing & Watch Handoff
  // =========================================================================

  const FORBIDDEN_HANDOFF_KEYS = new Set([
    'stream', 'url', 'streamurl', 'playbackurl', 'token',
    'access_token', 'refresh_token', 'headers', 'cookie', 'cookies', 'authorization',
  ]);

  function createPocketPairingCode(deviceInfo = {}, nowMs = Date.now(), ttlMs = 120000) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const maxValid = Math.floor(256 / alphabet.length) * alphabet.length;
    let code = '';
    while (code.length < 6) {
      const bytes = randomBytesCompat(12);
      for (let i = 0; i < bytes.length && code.length < 6; i++) {
        if (bytes[i] < maxValid) {
          code += alphabet[bytes[i] % alphabet.length];
        }
      }
    }
    return {
      code,
      deviceId: String(deviceInfo.deviceId || 'tv-primary'),
      deviceName: String(deviceInfo.deviceName || 'MELORA TV'),
      createdAt: Number(nowMs),
      expiresAt: Number(nowMs) + Number(ttlMs),
      consumed: false,
    };
  }

  function validatePocketPairingCode(record, inputCode, nowMs = Date.now()) {
    if (!record || !record.code) return { valid: false, reason: 'missing_pairing_record' };
    if (record.consumed) return { valid: false, reason: 'code_already_used' };
    if (Number(nowMs) > Number(record.expiresAt)) return { valid: false, reason: 'code_expired' };
    const normalizedInput = String(inputCode || '').trim().toUpperCase();
    if (!normalizedInput || normalizedInput !== String(record.code).toUpperCase()) {
      return { valid: false, reason: 'code_mismatch' };
    }
    return { valid: true, reason: 'paired' };
  }

  function validateWatchHandoffPayload(payload) {
    const errors = [];
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { valid: false, sanitized: null, errors: ['Payload must be an object'] };
    }

    for (const [k, v] of Object.entries(payload)) {
      if (FORBIDDEN_HANDOFF_KEYS.has(k.toLowerCase())) {
        errors.push(`Forbidden key in watch handoff payload: ${k}`);
      } else if (typeof v === 'string' && /^https?:\/\//i.test(v.trim())) {
        errors.push(`Raw URL values are forbidden in watch handoff payload (${k})`);
      }
    }

    if (!payload.titleId || typeof payload.titleId !== 'string') {
      errors.push('titleId must be a non-empty string');
    }

    const pos = Number(payload.positionMs);
    if (!Number.isFinite(pos) || pos < 0) {
      errors.push('positionMs must be a non-negative finite number');
    }

    if (payload.episodeId != null && typeof payload.episodeId !== 'string') {
      errors.push('episodeId must be a string when provided');
    }

    if (errors.length > 0) {
      return { valid: false, sanitized: null, errors };
    }

    const sanitized = {
      titleId: String(payload.titleId),
      ...(payload.episodeId ? { episodeId: String(payload.episodeId) } : {}),
      positionMs: Math.floor(pos),
      updatedAt: Number(payload.updatedAt || Date.now()),
      ...(payload.sourceDeviceId ? { sourceDeviceId: String(payload.sourceDeviceId) } : {}),
    };

    return { valid: true, sanitized, errors: [] };
  }

  function buildWatchHandoffPayload(input) {
    const check = validateWatchHandoffPayload(input);
    if (!check.valid) {
      throw new Error(check.errors.join('; '));
    }
    return check.sanitized;
  }

  function resolveWatchHandoffConflict(currentState, incomingPayload, options = {}) {
    const check = validateWatchHandoffPayload(incomingPayload);
    if (!check.valid) {
      return { accepted: false, reason: 'invalid_payload', errors: check.errors, state: currentState || null };
    }
    const incoming = check.sanitized;
    if (!currentState) {
      return { accepted: true, reason: 'accepted', state: incoming };
    }

    const sameTarget = currentState.titleId === incoming.titleId
      && (currentState.episodeId || null) === (incoming.episodeId || null);

    if (!sameTarget) {
      return { accepted: true, reason: 'new_title_accepted', state: incoming };
    }

    const curTs = Number(currentState.updatedAt || 0);
    const incTs = Number(incoming.updatedAt || 0);
    const tsDiff = incTs - curTs;
    const windowMs = Number(options.conflictWindowMs || 5000);

    if (tsDiff < -windowMs) {
      return { accepted: false, reason: 'stale_timestamp', state: currentState };
    }

    if (Math.abs(tsDiff) <= windowMs && incoming.positionMs < Number(currentState.positionMs || 0) && !options.forceRewind) {
      return { accepted: false, reason: 'older_position_protected', state: currentState };
    }

    return { accepted: true, reason: 'accepted', state: incoming };
  }

  // =========================================================================
  // 10. Unified Display Normalization & Deduplication
  // =========================================================================

  const PROVIDER_LEAK_WORDS = /\b(?:fmhy|plaviohd|hdhub|nuvibox|vegaplay|yastream|kydra|stremio|lemovie|hungrysturdy|arrowtv|cinezo|7movies|anicine|meowly|freedooom)\b/gi;

  function stripProviderLeaksFromText(text) {
    if (!text) return '';
    return String(text)
      .replace(/https?:\/\/\S+/gi, '')
      .replace(PROVIDER_LEAK_WORDS, '')
      .replace(/\[\s*\]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function isSafeArtworkUrl(val) {
    if (!val || typeof val !== 'string') return false;
    const s = val.trim();
    if (!s) return false;
    if (/^art\//i.test(s)) return true;
    if (/^https?:\/\/(?:images\.metahub\.space|live\.metahub\.space|image\.tmdb\.org|m\.media-amazon\.com)\//i.test(s)) {
      return true;
    }
    return /\.(?:jpg|jpeg|png|webp|avif)(?:\?.*)?$/i.test(s) && !/(?:stream|m3u8|mp4|mkv|token=)/i.test(s);
  }

  function normalizeTitleForDisplay(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const genres = getGenres(raw);
    const lang = getItemLanguage(raw);
    const rawType = raw.type ? String(raw.type).toLowerCase() : '';
    const isAnime = raw.mediaKind === 'anime'
      || (rawType === 'series' && genres.some((g) => g.toLowerCase() === 'animation') && (lang.toLowerCase() === 'japanese' || Boolean(raw.isAnime)));
    const type = rawType === 'series' ? 'series' : (isAnime && rawType !== 'movie' ? 'series' : 'movie');
    const mediaKind = isAnime ? 'anime' : type;

    const year = parseReleaseYear(raw);
    const rtMin = parseRuntimeMinutes(raw);
    const imdb = raw.imdb_id && /^tt\d+$/i.test(String(raw.imdb_id))
      ? String(raw.imdb_id)
      : (typeof raw.id === 'string' && /^tt\d+$/i.test(raw.id) ? raw.id : null);
    const tmdb = raw.moviedb_id && /^[1-9]\d*$/.test(String(raw.moviedb_id))
      ? Number(raw.moviedb_id)
      : null;

    const cleanName = stripProviderLeaksFromText(raw.name || raw.title || '') || 'Untitled';
    const cleanDesc = stripProviderLeaksFromText(raw.description || raw.overview || '');
    const edition = raw.edition ? String(raw.edition).trim() : (raw.cut ? String(raw.cut).trim() : null);

    const sourceLabel = raw.source || raw.provider || raw.siteName || 'catalog';

    return {
      id: imdb || (tmdb ? `tmdb:${tmdb}` : String(raw.id || cleanName.toLowerCase().replace(/\s+/g, '-'))),
      ...(imdb ? { imdb_id: imdb } : {}),
      ...(tmdb ? { moviedb_id: tmdb } : {}),
      name: cleanName,
      type,
      mediaKind,
      ...(edition ? { edition } : {}),
      lang,
      genre: genres,
      releaseInfo: year ? String(year) : (raw.releaseInfo ? String(raw.releaseInfo) : ''),
      year,
      runtime: rtMin ? `${rtMin} min` : '',
      runtimeMinutes: rtMin,
      imdbRating: raw.imdbRating != null ? String(raw.imdbRating) : (raw.rating != null ? String(raw.rating) : ''),
      description: cleanDesc,
      poster: isSafeArtworkUrl(raw.poster) ? String(raw.poster).trim() : '',
      background: isSafeArtworkUrl(raw.background) ? String(raw.background).trim() : '',
      director: getDirectors(raw),
      provenance: {
        sources: [String(sourceLabel)],
        rawIds: [String(raw.id || raw.imdb_id || raw.moviedb_id || '')].filter(Boolean),
      },
    };
  }

  function metadataRichness(item) {
    let score = 0;
    if (item.description) score += 3;
    if (item.poster) score += 2;
    if (item.background) score += 1;
    if (item.director && item.director.length) score += 2;
    if (item.imdbRating) score += 1;
    if (item.genre && item.genre.length) score += 1;
    return score;
  }

  function deduplicateUnifiedCatalog(items) {
    const list = Array.isArray(items) ? items : [];
    const byKey = new Map();

    for (const raw of list) {
      const norm = normalizeTitleForDisplay(raw);
      if (!norm) continue;

      const edKey = norm.edition ? `:${norm.edition.toLowerCase()}` : '';
      const yrKey = norm.year != null ? `:${norm.year}` : '';
      let key;
      if (norm.imdb_id) {
        key = `${norm.type}:${norm.imdb_id}${edKey}`;
      } else if (norm.moviedb_id) {
        key = `${norm.type}:tmdb:${norm.moviedb_id}${edKey}`;
      } else {
        key = `${norm.type}:name:${norm.name.toLowerCase()}${yrKey}${edKey}`;
      }

      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, norm);
        continue;
      }

      // Never merge remakes (years differ by > 1) or different editions
      if (existing.year != null && norm.year != null && Math.abs(existing.year - norm.year) > 1) {
        byKey.set(`${key}:y${norm.year}`, norm);
        continue;
      }

      const mergedSources = [...new Set([...existing.provenance.sources, ...norm.provenance.sources])];
      const mergedRawIds = [...new Set([...existing.provenance.rawIds, ...norm.provenance.rawIds])];
      const winner = metadataRichness(norm) > metadataRichness(existing) ? norm : existing;
      const loser = winner === norm ? existing : norm;

      byKey.set(key, {
        ...loser,
        ...winner,
        description: winner.description || loser.description,
        poster: winner.poster || loser.poster,
        background: winner.background || loser.background,
        genre: winner.genre.length >= loser.genre.length ? winner.genre : loser.genre,
        director: winner.director.length >= loser.director.length ? winner.director : loser.director,
        provenance: {
          sources: mergedSources,
          rawIds: mergedRawIds,
        },
      });
    }

    return [...byKey.values()];
  }

  // =========================================================================
  // 11. 3D Render Quality Levels
  // =========================================================================

  const RENDER_QUALITY_LEVELS = Object.freeze({
    HIGH: Object.freeze({
      id: 'HIGH',
      dprCap: 2,
      enable3DCarousel: true,
      enableBlur: true,
      enableParallax: true,
      maxParticles: 60,
      shadowQuality: 'high',
      targetFps: 60,
    }),
    BALANCED: Object.freeze({
      id: 'BALANCED',
      dprCap: 1.5,
      enable3DCarousel: true,
      enableBlur: true,
      enableParallax: false,
      maxParticles: 24,
      shadowQuality: 'medium',
      targetFps: 60,
    }),
    PERFORMANCE: Object.freeze({
      id: 'PERFORMANCE',
      dprCap: 1,
      enable3DCarousel: false,
      enableBlur: false,
      enableParallax: false,
      maxParticles: 0,
      shadowQuality: 'none',
      targetFps: 30,
    }),
  });

  function detectDefaultRenderQuality(env = {}) {
    if (!env || typeof env !== 'object') return 'BALANCED';
    if (env.prefersReducedMotion || env.isLowPowerMode || env.saveData) {
      return 'PERFORMANCE';
    }
    if ((env.deviceMemory && Number(env.deviceMemory) <= 2) || (env.hardwareConcurrency && Number(env.hardwareConcurrency) <= 2)) {
      return 'PERFORMANCE';
    }
    if (env.isTv || env.isMobile || (env.deviceMemory && Number(env.deviceMemory) <= 4) || (env.hardwareConcurrency && Number(env.hardwareConcurrency) <= 4)) {
      return 'BALANCED';
    }
    return 'HIGH';
  }

  return {
    MELORA_DESIGN_TOKENS,
    resolveMotionTokens,
    MOOD_DEFINITIONS,
    buildEditorialCollections,
    recommendByMood,
    refreshMoodPicks,
    parseAskMeloraQuery,
    executeAskMelora,
    createAskMeloraConversation,
    sendAskMeloraTurn,
    pickMysteryPremiere,
    createFilmJournal,
    createHouseholdStore,
    filterCatalogForProfile,
    createMovieNightSession,
    createPocketPairingCode,
    validatePocketPairingCode,
    buildWatchHandoffPayload,
    validateWatchHandoffPayload,
    resolveWatchHandoffConflict,
    normalizeTitleForDisplay,
    deduplicateUnifiedCatalog,
    RENDER_QUALITY_LEVELS,
    detectDefaultRenderQuality,
  };
});
