package com.freedooom.tv;

import java.io.File;
import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.IntConsumer;

/**
 * Desktop port of the v9 MainActivity orchestration. Every decision, timeout and ordering rule is kept:
 * direct-backend resolve first (BackendResolver), audio-mismatch disclosure, position-preserving audio-safe
 * failover (findNextCompatibleStreamIndex / isAudioCompatibleForFailover), one-shot mid-playback provider refresh,
 * opt-in deep web search (top 6 sites), site fallback (max 4), recommendation signals and progress storage.
 *
 * Android views are replaced by events for the Electron shell (library window, resolver overlay, dialogs,
 * website windows) and by {@link MpvPlayer} for the native player. All state is confined to one "main" thread,
 * like the Android UI thread.
 */
final class DesktopController {
    private static final List<String> AUTO_PRIORITY = Arrays.asList(
        "LE MOVIE", "7Movies", "TaroFlix", "Catflix", "Sinya", "7Shows", "Cinezo", "Watched", "4Movie", "Meowly", "Cno"
    );
    static final int ERROR_CODE_DECODING_FAILED = 4003;

    private final Prefs progress;
    private final File assetsDir;
    private final File cacheDir;
    final ScheduledExecutorService main = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "freedooom-main");
        t.setDaemon(true);
        return t;
    });
    private final ExecutorService snifferExec = Executors.newFixedThreadPool(3, r -> {
        Thread t = new Thread(r, "freedooom-sniffer");
        t.setDaemon(true);
        return t;
    });
    private final ProviderHealth providerHealth = new ProviderHealth();
    private StreamProxy proxy;

    private boolean fromDirectory;
    private boolean sniffedNativeActive;
    private boolean preferWebPlayer;
    private boolean refreshedExpiredSession;
    private boolean deviceFailed4kDecode;
    private boolean deviceUnsupportedDolbyAudio;
    private boolean currentWarmHit;
    private long currentResumeMs;
    private volatile long activeAttemptId;
    private long playPressedElapsedMs;
    private long backendPickedElapsedMs;

    private MediaIdentity currentIdentity;
    private String currentMovieId = "";
    private String currentTmdbId = "";
    private String currentImdbId = "";
    private String currentMovieTitle = "";
    private String currentPoster = "";
    private String currentBackground = "";
    private String currentYear = "";
    private String currentNextLabel = "";
    private int currentNextSeason = 0;
    private int currentNextEpisode = 0;
    private String currentSiteName = "";
    private String currentSiteUrl = "";
    private String currentWebUserAgent = "";
    private volatile String preferredLanguage = "Original";
    private String currentOriginalLanguage = "";
    private String currentAudioNotice = null;
    private StreamSniffer.AudioEvidence currentAudioEvidence = StreamSniffer.AudioEvidence.UNVERIFIED;
    private int activeStreamIndex = 0;
    private String notifiedUpgradeUrl;
    private long refreshVersion;
    private int autoFallbackCount = 0;

    private final List<String> fallbackQueue = new ArrayList<>();
    private final List<StreamSniffer.StreamInfo> sniffedStreams = new CopyOnWriteArrayList<>();
    private final List<StreamSniffer.SubtitleTrack> sniffedSubs = new CopyOnWriteArrayList<>();
    private final Set<String> triedStreams = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final Set<String> seenSubUrls = Collections.newSetFromMap(new ConcurrentHashMap<>());

    private volatile BackendResolver backendResolver;
    private volatile CatalogRecommender catalogRecommender;
    private volatile Future<?> startupInitFuture;
    private final Object recEventLock = new Object();
    private volatile List<Object> direct, providers;
    private volatile String remoteScript = "";

    // Surfaces (Android views -> shell windows)
    private volatile boolean resolverOverlay;
    private int activeDialogId;
    private IntConsumer dialogPick;
    private Runnable dialogCancel;
    private int dialogSeq;
    private WebProbePicker autoPicker;
    private volatile MpvPlayer nativePlayer;
    /** Website player window id (Android: the "player" WebView); 0 when none. */
    private int player;
    private int siteSeq;
    private String siteHost = "";
    private boolean libraryVisible = true;

    DesktopController(Prefs prefs, File assetsDir, File cacheDir) {
        this.progress = prefs;
        this.assetsDir = assetsDir;
        this.cacheDir = cacheDir;
        cacheDir.mkdirs();
    }

    void attachProxy(StreamProxy proxy) {
        this.proxy = proxy;
    }

    StreamProxy proxy() {
        return proxy;
    }

    // ------------------------------------------------------------------------------------------------ startup

    void startInit() {
        preferredLanguage = progress.getString("preferredLanguage", "Original");
        providerHealth.loadRemembered(progress.getString("rememberedBackends", ""));
        providerHealth.loadManualAudio(progress.getString("manualAudioOverrides", ""));
        ParallelRangeFetcher.loadHostSpeeds(progress.getString("hostConnMbps", ""));
        BackendResolver.providerListener = (name, result, reason, streams, ms, prefetch) ->
            DesktopMain.activity("provider", null, "provider", name, "result", result, "reason", reason,
                "streams", streams, "ms", ms, "prefetch", prefetch);
        startupInitFuture = snifferExec.submit(() -> {
            try {
                List<StreamBackend.Spec> specs = StreamBackend.loadSpecs(readAssetText("backends.json"));
                backendResolver = new BackendResolver(StreamBackend.buildProviders(specs), providerHealth);
                direct = MiniJson.asArray(MiniJson.parse(readAssetText("direct.json")));
                catalogRecommender = new CatalogRecommender(
                    cacheDir, readAssetText("catalog.json"), CatalogRecommender.defaultStarterSeriesAndAnime());
                List<Object> prov = MiniJson.asArray(MiniJson.parse(readAssetText("providers.json")));
                if (prov != null) {
                    for (Object o : prov) {
                        Map<String, Object> entry = MiniJson.asObject(o);
                        if (entry == null) continue;
                        String adapter = MovieSources.adapter(MiniJson.str(entry, "url"));
                        if (!adapter.isEmpty()) entry.put("adapter", adapter);
                    }
                }
                providers = prov;
                remoteScript = readAssetText("site.js");
                DesktopMain.log("Startup init done: " + specs.size() + " backends, "
                    + (prov != null ? prov.size() : 0) + " providers");
            } catch (Exception e) {
                DesktopMain.log("Background startup init error: " + e);
                DesktopMain.activity("error", "Startup failed: " + e, "stack", DesktopMain.stack(e));
            }
        });
    }

    private void awaitStartupInit() {
        Future<?> f = startupInitFuture;
        if (f != null && !f.isDone()) {
            try { f.get(4000L, TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
        }
    }

    private void persistHostSpeedsIfDirty() {
        if (ParallelRangeFetcher.hasDirtyHostSpeeds()) {
            progress.edit().putString("hostConnMbps", ParallelRangeFetcher.exportHostSpeeds()).apply();
        }
    }

    void shutdown() {
        try {
            runOnMain(() -> {
                if (backendResolver != null) backendResolver.cancelActive();
                if (nativePlayer != null) nativePlayer.save(false);
                persistHostSpeedsIfDirty();
                return null;
            }, 2000L);
        } catch (Exception ignored) {}
    }

    private String readAssetText(String name) throws IOException {
        return DesktopMain.readText(new File(assetsDir, name));
    }

    // ------------------------------------------------------------------------------------------------ library endpoints

    private volatile String providersJsonCache;
    private volatile String sitesJsonCache;

    /** Equivalent of the library WebView's shouldInterceptRequest() for dynamic paths. Runs on an HTTP thread. */
    String libraryRequest(String path, Map<String, String> q) throws IOException {
        if (path.equals("providers")) {
            awaitStartupInit();
            if (providersJsonCache == null && providers != null) providersJsonCache = MiniJson.stringify(providers);
            return providersJsonCache != null ? providersJsonCache : "[]";
        }
        if (path.equals("progress")) return progress.getString("positions", "{}");
        if (path.equals("pref")) return preferredLanguage;
        if (path.matches("tmdb[.](latest|trending)([/&]skip=[0-9]+)?[.]json")) {
            return filterTmdbCatalogAntiSlop(MovieSources.catalog(path), path.contains("latest"));
        }
        if (path.startsWith("streaming/")) return CatalogRecommender.streamingCatalog(path.substring(10));
        if (path.equals("recommendations")) return handleRecommendationsRequest(q);
        if (path.equals("similar")) return handleSimilarRequest(q);
        if (path.equals("catalog/pool")) return handleCatalogPoolRequest(q);
        if (path.equals("rec/event")) {
            handleRecEventRequest(q);
            return "ok";
        }
        if (path.equals("releases")) return MovieSources.releases(q.get("language"), q.get("year"));
        if (path.equals("origlang")) return resolveAndCacheOrigLang(q.get("type"), q.get("imdb"));
        if (path.equals("prefetch")) {
            handlePrefetchRequest(q);
            return "ok";
        }
        if (path.equals("sites")) {
            if (sitesJsonCache == null) sitesJsonCache = MiniJson.stringify(MovieSources.directory());
            return sitesJsonCache;
        }
        return "";
    }

    private void handlePrefetchRequest(Map<String, String> q) {
        awaitStartupInit();
        if (backendResolver == null || nativePlayer != null || resolverOverlay) return;
        String mediaType = q.get("type");
        if (!"series".equalsIgnoreCase(mediaType)) mediaType = "movie";
        String id = MediaIdentity.cleanTmdb(q.get("id"));
        String imdb = MediaIdentity.cleanImdb(q.get("imdb"));
        String title = q.get("title");
        String year = q.get("year");
        int season = parseIntParam(q.get("season"), 0);
        int episode = parseIntParam(q.get("episode"), 0);
        String langParam = q.get("lang");
        String reqLang = (langParam != null && !langParam.isEmpty() && langParam.length() <= 24) ? langParam : preferredLanguage;
        String canonOrig = StreamSniffer.canonicalLanguage(q.get("origLang"));
        if (canonOrig == null && !imdb.isEmpty()) {
            canonOrig = StreamSniffer.canonicalLanguage(progress.getString("origlang_" + imdb, ""));
        }
        if (imdb.isEmpty() && (title == null || title.trim().isEmpty())) return;
        MediaIdentity prefetchId = new MediaIdentity(
            mediaType, imdb, id, title != null ? title : "", year != null ? year : "",
            q.get("edition"), season, episode, canonOrig != null ? canonOrig : "", reqLang,
            MediaIdentity.parseRuntimeMinutes(q.get("runtime")));
        backendResolver.prefetch(prefetchId);
        DesktopMain.log("Predictive 4K prefetch started for " + prefetchId.displayTitle() + " (" + reqLang + ")");
    }

    private String handleRecommendationsRequest(Map<String, String> q) {
        awaitStartupInit();
        if (catalogRecommender == null) return "{}";
        boolean allowNet = "live".equalsIgnoreCase(q.get("mode"));
        CatalogRecommender.FeedPayload payload = catalogRecommender.recommendWithJson(
            progress.getString("positions", "{}"), progress.getString("savedList", "[]"),
            progress.getString("recEvents", "[]"), preferredLanguage, allowNet);
        RecommendationEngine.HomeFeed feed = payload.feed;
        DesktopMain.log("ML RecSys mode=" + (allowNet ? "live" : "fast")
            + " cacheHit=" + payload.cacheHit
            + " candidates=" + feed.rawCandidates
            + " slopRejected=" + feed.filteredOutSlop
            + " alpha=" + String.format(Locale.US, "%.2f", feed.model.personalizationAlpha)
            + " pos=" + feed.model.positiveCount + " neg=" + feed.model.negativeCount
            + " topLangs=" + feed.model.topLanguages(3)
            + " topGenres=" + feed.model.topGenres(3)
            + " rails=" + feed.rails.size()
            + " computeMs=" + feed.computeMs);
        return payload.json;
    }

    private String handleSimilarRequest(Map<String, String> q) {
        awaitStartupInit();
        boolean wantSections = "1".equals(q.get("sections"));
        if (catalogRecommender == null) return wantSections ? "{\"similar\":[],\"explore\":[],\"exploreTitle\":\"\"}" : "[]";
        int refreshEpoch = Math.max(0, parseIntParam(q.get("refresh"), 0));
        int limit = Math.max(6, Math.min(18, parseIntParam(q.get("limit"), wantSections ? 14 : 10)));
        java.util.Set<String> exclude = CatalogRecommender.parseExcludeKeys(q.get("exclude"));
        RecommendationEngine.SimilarSections sections = catalogRecommender.similarSections(
            q.get("type"), q.get("imdb"), q.get("id"), q.get("title"),
            q.get("genres"), q.get("year"), q.get("lang"),
            progress.getString("positions", "{}"), progress.getString("savedList", "[]"),
            progress.getString("recEvents", "[]"), preferredLanguage, limit, wantSections ? 14 : 0,
            exclude, refreshEpoch, true);
        if (wantSections) return MiniJson.stringify(sections.toJsonMap());
        return MiniJson.stringify(sections.toJsonMap().get("similar"));
    }

    /** Returns the deduplicated live multi-provider catalog pool as a JSON array. */
    private String handleCatalogPoolRequest(Map<String, String> q) {
        awaitStartupInit();
        if (catalogRecommender == null) return "[]";
        boolean allowNet = "live".equalsIgnoreCase(q.get("mode"));
        catalogRecommender.recommendWithJson(
            progress.getString("positions", "{}"), progress.getString("savedList", "[]"),
            progress.getString("recEvents", "[]"), preferredLanguage, allowNet);
        try {
            java.lang.reflect.Method m = CatalogRecommender.class.getDeclaredMethod("getOrBuildPoolIndex", long.class);
            m.setAccessible(true);
            RecommendationEngine.PoolIndex idx = (RecommendationEngine.PoolIndex) m.invoke(catalogRecommender, System.currentTimeMillis());
            if (idx == null) return "[]";
            List<RecommendationEngine.MediaItem> pool = (idx.cleanPool != null && !idx.cleanPool.isEmpty()) ? idx.cleanPool : idx.allDedup;
            if (pool == null || pool.isEmpty()) return "[]";
            List<Map<String, Object>> out = new ArrayList<>(pool.size());
            for (RecommendationEngine.MediaItem item : pool) {
                if (item != null) out.add(item.toClientMap(0, "", ""));
            }
            return MiniJson.stringify(out);
        } catch (Exception e) {
            DesktopMain.log("catalog/pool failed: " + e.getMessage());
            return "[]";
        }
    }

    private void handleRecEventRequest(Map<String, String> q) {
        String action = q.get("action");
        if (action == null || action.isEmpty()) return;
        String type = "series".equalsIgnoreCase(q.get("type")) ? "series" : "movie";
        recordRecSignal(action, type, MediaIdentity.cleanImdb(q.get("imdb")), MediaIdentity.cleanTmdb(q.get("id")),
            q.get("rawId"), q.get("title"), q.get("year"), q.get("lang"), q.get("genres"), q.get("rating"),
            q.get("poster"), q.get("background"), q.get("country"), q.get("director"), q.get("cast"));
    }

    private void recordRecSignal(String action, String type, String imdb, String tmdb, String rawId,
                                 String title, String year, String lang, String genres,
                                 String rating, String poster, String background) {
        recordRecSignal(action, type, imdb, tmdb, rawId, title, year, lang, genres, rating, poster, background, "", "", "");
    }

    private void recordRecSignal(String action, String type, String imdb, String tmdb, String rawId,
                                 String title, String year, String lang, String genres,
                                 String rating, String poster, String background,
                                 String country, String director, String cast) {
        String cleanImdb = MediaIdentity.cleanImdb(imdb);
        String cleanTmdb = MediaIdentity.cleanTmdb(tmdb);
        String key = !cleanImdb.isEmpty() ? cleanImdb : (!cleanTmdb.isEmpty() ? ("tmdb:" + cleanTmdb) : (rawId != null ? rawId : ""));
        if (key.isEmpty()) return;
        synchronized (recEventLock) {
            List<Object> events = MiniJson.asArray(safeParse(progress.getString("recEvents", "[]")));
            if (events == null) events = new ArrayList<>();
            List<Object> next = new ArrayList<>();
            for (Object o : events) {
                Map<String, Object> ev = MiniJson.asObject(o);
                if (ev == null) continue;
                String evId = MiniJson.str(ev, "id");
                String evImdb = MiniJson.str(ev, "imdb");
                String evAction = MiniJson.str(ev, "action");
                boolean same = (!cleanImdb.isEmpty() && cleanImdb.equals(evImdb)) || key.equals(evId);
                // Drop stale duplicate of same action, or drop prior save on unsave, or drop dismiss on explicit play/save
                if (same && (action.equals(evAction)
                        || ("unsave".equals(action) && "save".equals(evAction))
                        || (("play".equals(action) || "save".equals(action)) && "dismiss".equals(evAction)))) {
                    continue;
                }
                next.add(ev);
            }
            if (!"unsave".equals(action)) {
                Map<String, Object> rec = new LinkedHashMap<>();
                rec.put("action", action);
                rec.put("type", "series".equalsIgnoreCase(type) ? "series" : "movie");
                rec.put("id", key);
                if (!cleanImdb.isEmpty()) rec.put("imdb", cleanImdb);
                if (!cleanTmdb.isEmpty()) rec.put("tmdb", cleanTmdb);
                rec.put("ts", System.currentTimeMillis());
                if (title != null && !title.isEmpty()) {
                    Map<String, Object> meta = new LinkedHashMap<>();
                    meta.put("id", key);
                    if (!cleanImdb.isEmpty()) meta.put("imdb_id", cleanImdb);
                    if (!cleanTmdb.isEmpty()) meta.put("moviedb_id", cleanTmdb);
                    meta.put("type", "series".equalsIgnoreCase(type) ? "series" : "movie");
                    meta.put("name", title);
                    if (year != null && !year.isEmpty()) meta.put("releaseInfo", year);
                    if (lang != null && !lang.isEmpty()) meta.put("lang", lang);
                    if (genres != null && !genres.isEmpty()) meta.put("genre", genres);
                    if (rating != null && !rating.isEmpty()) meta.put("imdbRating", rating);
                    if (poster != null && !poster.isEmpty()) meta.put("poster", poster);
                    if (background != null && !background.isEmpty()) meta.put("background", background);
                    if (country != null && !country.isEmpty()) meta.put("country", country);
                    if (director != null && !director.isEmpty()) meta.put("director", director);
                    if (cast != null && !cast.isEmpty()) meta.put("cast", cast);
                    rec.put("meta", meta);
                }
                next.add(rec);
            }
            // Keep bounded ring buffer of latest 250 signals
            int start = Math.max(0, next.size() - 250);
            Prefs.Editor ed = progress.edit().putString("recEvents", MiniJson.stringify(new ArrayList<>(next.subList(start, next.size()))));
            if ("save".equals(action) || "unsave".equals(action)) {
                List<Object> savedArr = MiniJson.asArray(safeParse(progress.getString("savedList", "[]")));
                List<Object> nextSaved = new ArrayList<>();
                if (savedArr != null) {
                    for (Object o : savedArr) {
                        Map<String, Object> so = MiniJson.asObject(o);
                        if (so == null) continue;
                        String sId = MiniJson.str(so, "id");
                        String sImdb = MiniJson.str(so, "imdb_id");
                        boolean match = (!cleanImdb.isEmpty() && cleanImdb.equals(sImdb)) || key.equals(sId);
                        if (!match) nextSaved.add(so);
                    }
                }
                if ("save".equals(action)) {
                    Map<String, Object> sm = new LinkedHashMap<>();
                    sm.put("id", key);
                    if (!cleanImdb.isEmpty()) sm.put("imdb_id", cleanImdb);
                    if (!cleanTmdb.isEmpty()) sm.put("moviedb_id", cleanTmdb);
                    sm.put("type", "series".equalsIgnoreCase(type) ? "series" : "movie");
                    if (title != null && !title.isEmpty()) sm.put("name", title);
                    if (year != null && !year.isEmpty()) sm.put("releaseInfo", year);
                    if (lang != null && !lang.isEmpty()) sm.put("lang", lang);
                    if (genres != null && !genres.isEmpty()) sm.put("genre", genres);
                    if (rating != null && !rating.isEmpty()) sm.put("imdbRating", rating);
                    if (poster != null && !poster.isEmpty()) sm.put("poster", poster);
                    if (background != null && !background.isEmpty()) sm.put("background", background);
                    nextSaved.add(sm);
                }
                ed.putString("savedList", MiniJson.stringify(nextSaved));
            }
            ed.apply();
            DesktopMain.log("ML signal recorded: action=" + action + " key=" + key + " title=" + title);
        }
    }

    private String filterTmdbCatalogAntiSlop(String rawJson, boolean strictNew) {
        if (rawJson == null || rawJson.isEmpty()) return rawJson;
        List<RecommendationEngine.MediaItem> parsed = CatalogRecommender.parseCinemetaMetas(rawJson, "movie", "tmdb");
        if (parsed.isEmpty()) return rawJson;
        long nowMs = System.currentTimeMillis();
        List<Map<String, Object>> clean = new ArrayList<>();
        for (RecommendationEngine.MediaItem m : parsed) {
            if (RecommendationEngine.passesAntiSlop(m, nowMs, strictNew)) {
                clean.add(m.toClientMap(0, "", ""));
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("metas", clean);
        return MiniJson.stringify(out);
    }

    private String resolveAndCacheOrigLang(String type, String imdb) {
        String clean = MediaIdentity.cleanImdb(imdb);
        if (clean.isEmpty()) return "";
        String key = "origlang_" + clean;
        String cached = progress.getString(key, null);
        if (cached != null) return cached;
        String resolved = MovieSources.originalLanguage(type, clean);
        if (!resolved.isEmpty()) {
            progress.edit().putString(key, resolved).apply();
        }
        return resolved;
    }

    // ------------------------------------------------------------------------------------------------ shell commands

    /** Handles one command from the Electron shell; runs on the main thread and returns a JSON reply. */
    String command(Map<String, Object> cmd) {
        String name = MiniJson.str(cmd, "cmd");
        try {
            return runOnMain(() -> dispatch(name, cmd), 6000L);
        } catch (Exception e) {
            DesktopMain.log("Command " + name + " failed: " + e);
            return "{\"ok\":false}";
        }
    }

    private <T> T runOnMain(Callable<T> task, long timeoutMs) throws Exception {
        if (Thread.currentThread().getName().equals("freedooom-main")) return task.call();
        return main.submit(task).get(timeoutMs, TimeUnit.MILLISECONDS);
    }

    void post(Runnable r) {
        main.execute(() -> {
            try {
                r.run();
            } catch (Throwable t) {
                DesktopMain.log("Main-thread task failed: " + t);
                DesktopMain.activity("error", "Engine task failed: " + t, "stack", DesktopMain.stack(t));
            }
        });
    }

    void postDelayed(Runnable r, long delayMs) {
        main.schedule(() -> {
            try {
                r.run();
            } catch (Throwable t) {
                DesktopMain.log("Main-thread task failed: " + t);
                DesktopMain.activity("error", "Engine task failed: " + t, "stack", DesktopMain.stack(t));
            }
        }, delayMs, TimeUnit.MILLISECONDS);
    }

    private String dispatch(String name, Map<String, Object> cmd) {
        switch (name) {
            case "nav":
                navigate(MiniJson.str(cmd, "url"));
                break;
            case "back":
                onBackPressed();
                break;
            case "ok":
                onOkPressed();
                break;
            case "dialog": {
                int id = MiniJson.numInt(cmd, "id", -1);
                int choice = MiniJson.numInt(cmd, "choice", -1);
                onDialogAnswer(id, choice);
                break;
            }
            case "player.tick": {
                MpvPlayer p = nativePlayer;
                if (p != null && p.session == MiniJson.numLong(cmd, "session", -1)) p.onTick(cmd);
                break;
            }
            case "player.error": {
                MpvPlayer p = nativePlayer;
                if (p != null && p.session == MiniJson.numLong(cmd, "session", -1)) p.onPlayerError(MiniJson.str(cmd, "reason"));
                break;
            }
            case "player.control": {
                MpvPlayer p = nativePlayer;
                if (p != null && p.session == MiniJson.numLong(cmd, "session", -1)) {
                    String value = MiniJson.str(cmd, "value");
                    if ("back".equals(value)) onBackPressed();
                    else if ("next-now".equals(value)) p.triggerNextNow();
                    else if ("next-cancel".equals(value)) p.cancelNextCountdown();
                    else p.control(value);
                }
                break;
            }
            case "player.closed": {
                // The user closed the player window itself: same as Back out of the player.
                MpvPlayer p = nativePlayer;
                if (p != null && p.session == MiniJson.numLong(cmd, "session", -1)) {
                    stopPlayer();
                    jsLibrary("restoreSource(false)");
                }
                break;
            }
            case "web.requests":
                onWebRequests(MiniJson.str(cmd, "ctx"), MiniJson.str(cmd, "ua"), MiniJson.asArray(cmd.get("items")));
                break;
            case "web.drain":
                Map<String, String> cookies = stringMap(cmd.get("cookies"));
                if (cookies != null) {
                    for (Map.Entry<String, String> e : cookies.entrySet()) {
                        if (!e.getValue().isEmpty()) webCookies.put(e.getKey(), e.getValue());
                    }
                }
                onWebDrain(MiniJson.str(cmd, "ctx"), MiniJson.str(cmd, "raw"));
                break;
            case "web.loaded":
                break;
            case "web.error":
                onWebError(MiniJson.str(cmd, "ctx"), MiniJson.numInt(cmd, "status", 0));
                break;
            case "site.leave": {
                int id = MiniJson.numInt(cmd, "id", -1);
                if (id == player) leaveSite(id, false);
                break;
            }
            default:
                DesktopMain.log("Unknown command " + name);
        }
        return "{\"ok\":true}";
    }

    private void navigate(String url) {
        if (url == null || !url.startsWith("freedooom://")) return;
        URI uri;
        try {
            uri = new URI(url);
        } catch (Exception e) {
            DesktopMain.log("Bad nav url");
            return;
        }
        Map<String, String> q = DesktopMain.query(uri.getRawQuery());
        if (url.startsWith("freedooom://watch?")) {
            handleWatchRequest(q);
        } else if (url.startsWith("freedooom://pref?")) {
            String lang = q.get("lang");
            if (lang != null && lang.length() <= 24) {
                preferredLanguage = lang;
                progress.edit().putString("preferredLanguage", lang).apply();
            }
        } else if (url.startsWith("freedooom://native/")) {
            playNative(lastPathSegment(uri), q);
        } else if (url.startsWith("freedooom://provider/")) {
            browseProvider(lastPathSegment(uri));
        }
        // freedooom://exit is ignored on desktop: the window's own close button quits.
    }

    private static String lastPathSegment(URI uri) {
        String p = uri.getPath();
        if (p == null) return null;
        int slash = p.lastIndexOf('/');
        String seg = slash >= 0 ? p.substring(slash + 1) : p;
        return seg.isEmpty() ? null : seg;
    }

    // ------------------------------------------------------------------------------------------------ surfaces

    private void jsLibrary(String code) {
        DesktopMain.emit(DesktopMain.event("js", "code", code));
    }

    private void toast(String text) {
        DesktopMain.emit(DesktopMain.event("toast", "text", text));
    }

    private void pauseLibraryWebView() {
        if (libraryVisible) {
            libraryVisible = false;
            DesktopMain.emit(DesktopMain.event("library", "visible", false));
        }
    }

    private void resumeLibraryWebView() {
        if (!libraryVisible) {
            libraryVisible = true;
            DesktopMain.emit(DesktopMain.event("library", "visible", true));
        }
    }

    private void showResolverOverlay(String titleText) {
        hideResolverOverlay();
        resolverOverlay = true;
        updateResolver(titleText, "Starting playback…", "", "Esc to cancel");
    }

    private void updateResolver(String title, String status, String detail, String hint) {
        Map<String, Object> ev = DesktopMain.event("resolver", "show", true);
        if (title != null) ev.put("title", title);
        if (status != null) ev.put("status", status);
        if (detail != null) ev.put("detail", detail);
        if (hint != null) ev.put("hint", hint);
        DesktopMain.emit(ev);
    }

    private void hideResolverOverlay() {
        if (resolverOverlay) {
            resolverOverlay = false;
            DesktopMain.emit(DesktopMain.event("resolver", "show", false));
        }
    }

    /** Shared by WebProbePicker for its scan overlay. */
    void showPickerOverlay(String title, String status, String detail, String hint) {
        updateResolver(title, status, detail, hint);
    }

    void hidePickerOverlay() {
        DesktopMain.emit(DesktopMain.event("resolver", "show", false));
    }

    private void showChoices(String title, String message, List<String> options, IntConsumer onPick, Runnable onCancel) {
        dismissDialog();
        activeDialogId = ++dialogSeq;
        dialogPick = which -> {
            if (which < options.size()) DesktopMain.activity("choice", options.get(which));
            onPick.accept(which);
        };
        dialogCancel = onCancel;
        Map<String, Object> ev = DesktopMain.event("dialog", "id", activeDialogId, "title", title,
            "message", message, "options", new ArrayList<>(options));
        DesktopMain.emit(ev);
    }

    private void onDialogAnswer(int id, int choice) {
        if (id != activeDialogId || activeDialogId == 0) return;
        IntConsumer pick = dialogPick;
        Runnable cancel = dialogCancel;
        activeDialogId = 0;
        dialogPick = null;
        dialogCancel = null;
        if (choice >= 0 && pick != null) pick.accept(choice);
        else if (cancel != null) cancel.run();
    }

    private void dismissDialog() {
        if (activeDialogId != 0) {
            DesktopMain.emit(DesktopMain.event("dialog", "id", activeDialogId, "close", true));
            activeDialogId = 0;
            dialogPick = null;
            dialogCancel = null;
        }
    }

    // ------------------------------------------------------------------------------------------------ play requests

    private void handleWatchRequest(Map<String, String> q) {
        awaitStartupInit();
        if (backendResolver == null) {
            toast("Still starting up · try again in a moment");
            jsLibrary("restoreSource(false)");
            return;
        }
        String site = q.get("site");
        String mediaType = q.get("type");
        if (!"series".equalsIgnoreCase(mediaType)) mediaType = "movie";
        String id = q.get("id");
        String imdb = q.get("imdb");
        String title = q.get("title");
        String year = q.get("year");
        String edition = q.get("edition");
        int season = parseIntParam(q.get("season"), 0);
        int episode = parseIntParam(q.get("episode"), 0);
        String secs = q.get("seconds");
        String langParam = q.get("lang");
        String origParam = q.get("origLang");
        String nextLabel = q.get("nextLabel");
        int nextSeason = parseIntParam(q.get("nextSeason"), 0);
        int nextEpisode = parseIntParam(q.get("nextEpisode"), 0);
        String poster = q.get("poster");
        String background = q.get("background");

        if (langParam != null && !langParam.isEmpty() && langParam.length() <= 24) {
            preferredLanguage = langParam;
            progress.edit().putString("preferredLanguage", langParam).apply();
        }

        String canonOrig = StreamSniffer.canonicalLanguage(origParam);
        if (canonOrig == null && imdb != null && !imdb.isEmpty()) {
            String cachedOrig = progress.getString("origlang_" + MediaIdentity.cleanImdb(imdb), "");
            canonOrig = StreamSniffer.canonicalLanguage(cachedOrig);
        }
        currentOriginalLanguage = canonOrig != null ? canonOrig : "";
        currentAudioNotice = null;
        currentAudioEvidence = StreamSniffer.AudioEvidence.UNVERIFIED;
        currentTmdbId = MediaIdentity.cleanTmdb(id);
        currentImdbId = MediaIdentity.cleanImdb(imdb);
        currentMovieTitle = title != null ? title : "";
        currentYear = year != null ? year : "";
        currentPoster = poster != null ? poster : "";
        currentBackground = background != null ? background : "";
        currentNextLabel = nextLabel != null ? nextLabel : "";
        currentNextSeason = nextSeason;
        currentNextEpisode = nextEpisode;
        currentResumeMs = secs != null && secs.matches("[0-9]{1,6}") ? Long.parseLong(secs) * 1000L : 0L;
        currentIdentity = new MediaIdentity(
            mediaType, currentImdbId, currentTmdbId, currentMovieTitle, currentYear,
            edition != null ? edition : "", season, episode, currentOriginalLanguage, preferredLanguage,
            MediaIdentity.parseRuntimeMinutes(q.get("runtime")));
        currentMovieId = currentIdentity.progressKey();
        autoFallbackCount = 0;
        refreshedExpiredSession = false;
        deviceFailed4kDecode = false;
        deviceUnsupportedDolbyAudio = false;
        playPressedElapsedMs = uptimeMillis();
        recordRecSignal("play", mediaType, currentImdbId, currentTmdbId, currentMovieId,
            currentMovieTitle, currentYear, currentOriginalLanguage, "", "", currentPoster, currentBackground);

        DesktopMain.activity("play", null, "title", currentMovieTitle, "year", currentYear, "type", mediaType,
            "imdb", currentImdbId, "tmdb", currentTmdbId, "season", season, "episode", episode,
            "language", preferredLanguage, "original", currentOriginalLanguage,
            "site", site == null || site.isEmpty() ? "Auto" : site, "resume", currentResumeMs / 1000L);

        if ("DeepSearch".equalsIgnoreCase(site)) {
            startOptInWebSearch(null);
            return;
        }
        if (site == null || site.isEmpty() || "Auto".equalsIgnoreCase(site)) {
            currentSiteName = "Auto";
            startDirectBackendResolve(currentIdentity);
            return;
        }
        // Explicit manual website chosen from More options
        String target = MovieSources.watchUrl(site, currentTmdbId, currentMovieTitle);
        if (MovieSources.allowed(target)) {
            currentSiteName = site;
            currentSiteUrl = target;
            buildFallbackQueue(site);
            startAutoBestPicker(buildSiteList(site), false);
        } else {
            jsLibrary("restoreSource(true)");
        }
    }

    private static int parseIntParam(String raw, int def) {
        if (raw == null || !raw.matches("[0-9]{1,5}")) return def;
        try { return Integer.parseInt(raw); } catch (NumberFormatException e) { return def; }
    }

    static long uptimeMillis() {
        return System.nanoTime() / 1_000_000L;
    }

    private void playNative(String id, Map<String, String> q) {
        awaitStartupInit();
        if (direct == null || id == null) return;
        String seconds = q.get("seconds");
        long resume = seconds != null && seconds.matches("[0-9]{1,6}") ? Long.parseLong(seconds) * 1000L : 0L;
        for (Object o : direct) {
            Map<String, Object> movie = MiniJson.asObject(o);
            if (movie == null || !MiniJson.str(movie, "id").equals(id)) continue;
            stopPlayer();
            currentIdentity = new MediaIdentity("movie", MiniJson.str(movie, "id"), MiniJson.str(movie, "moviedb_id"),
                MiniJson.str(movie, "name"), MiniJson.str(movie, "releaseInfo"), "", 0, 0, "English", preferredLanguage);
            currentMovieId = MiniJson.str(movie, "id");
            currentMovieTitle = MiniJson.str(movie, "name");
            currentPoster = MiniJson.str(movie, "poster");
            currentBackground = MiniJson.str(movie, "background");
            currentYear = MiniJson.str(movie, "releaseInfo");
            currentNextLabel = "";
            DesktopMain.activity("play", null, "title", currentMovieTitle, "year", currentYear, "type", "movie",
                "imdb", currentMovieId, "season", 0, "episode", 0, "language", preferredLanguage, "site", "Direct",
                "resume", resume / 1000L);
            pauseLibraryWebView();
            long now = uptimeMillis();
            String streamUrl = MiniJson.str(movie, "stream");
            Map<String, Object> payload = new LinkedHashMap<>(movie);
            payload.put("hls", StreamSniffer.isHls(streamUrl));
            payload.put("dash", StreamSniffer.isDash(streamUrl));
            nativePlayer = new MpvPlayer(this, MiniJson.str(movie, "name"), payload, resume, Collections.emptyMap(),
                preferredLanguage, "English", Collections.emptyList(), null,
                StreamSniffer.AudioEvidence.CONFIRMED, currentIdentity.canonicalTitleId(),
                providerHealth.manualAudioOverride(currentIdentity.canonicalTitleId()),
                "", ++activeAttemptId, now, now, true);
            nativePlayer.start();
            return;
        }
    }

    /** Primary Play path: pure direct HTTP backends via BackendResolver (no web pages). */
    private void startDirectBackendResolve(MediaIdentity identity) {
        stopPlayer();
        fromDirectory = false;
        showResolverOverlay(identity.displayTitle());

        long attemptId = backendResolver.start(identity, new BackendResolver.Listener() {
            @Override public void onProgress(BackendResolver.Progress p) {
                post(() -> {
                    if (p.attemptId != activeAttemptId || !resolverOverlay) return;
                    updateResolver(null, p.headline, p.detail, p.candidateCount > 0
                        ? "Enter to play now   ·   Esc to cancel"
                        : "Esc to cancel");
                });
            }

            @Override public void onComplete(BackendResolver.Outcome outcome) {
                post(() -> {
                    if (outcome.attemptId != activeAttemptId) return;
                    if (outcome.needsExtendedSearch()) {
                        updateResolver(null, "Checking audio & video quality…",
                            "Checking for best quality & audio…", "Esc to cancel");
                        backendResolver.refresh(identity, outcome.streams, outcome.subtitles, new BackendResolver.Listener() {
                            @Override public void onProgress(BackendResolver.Progress p) {}
                            @Override public void onComplete(BackendResolver.Outcome extended) {
                                post(() -> {
                                    if (outcome.attemptId != activeAttemptId || identity != currentIdentity) return;
                                    hideResolverOverlay();
                                    handleBackendOutcome(extended, true);
                                });
                            }
                        });
                    } else {
                        hideResolverOverlay();
                        handleBackendOutcome(outcome, false);
                    }
                });
            }
        });
        activeAttemptId = attemptId;
    }

    private void handleBackendOutcome(BackendResolver.Outcome outcome, boolean extended) {
        backendPickedElapsedMs = uptimeMillis();
        currentWarmHit = outcome.warmHit;
        DesktopMain.log("Telemetry attempt=" + outcome.attemptId + " resolveMs=" + outcome.elapsedMs
            + " warm=" + outcome.warmHit + " streams=" + outcome.streams.size()
            + " subs=" + outcome.subtitles.size() + " evidence=" + outcome.topEvidence
            + " fallback=" + outcome.languageFallback);

        List<StreamSniffer.StreamInfo> queue = StreamSniffer.playbackQueue(
            outcome.streams, preferredLanguage, currentOriginalLanguage);
        List<Object> best = new ArrayList<>();
        for (StreamSniffer.StreamInfo s : outcome.streams) {
            if (best.size() < 6) {
                int idx = best.size() + 1;
                best.add("Source " + idx + " · " + s.displayBadge(preferredLanguage));
            }
        }
        DesktopMain.activity("resolve", null, "ms", outcome.elapsedMs, "warm", outcome.warmHit, "extended", extended,
            "found", outcome.streams.size(), "playable", queue.size(), "best", best,
            "languages", new ArrayList<Object>(outcome.availableLanguages), "details", outcome.searchDetails.trim());
        if (queue.isEmpty()) {
            if (!outcome.streams.isEmpty() && (outcome.languageFallback || outcome.topEvidence == StreamSniffer.AudioEvidence.MISMATCH)) {
                sniffedStreams.clear();
                sniffedStreams.addAll(outcome.streams);
                sniffedSubs.clear();
                sniffedSubs.addAll(outcome.subtitles);
                activeStreamIndex = 0;
                showAudioMismatchDialog(outcome, outcome.streams.get(0));
                return;
            }
            returnToLibraryWithAlternatives(
                "No playable 1080p or 4K stream is ready for " + outcome.identity.displayTitle() + " right now.",
                outcome.availableLanguages, false);
            return;
        }

        sniffedStreams.clear();
        sniffedStreams.addAll(queue);
        sniffedSubs.clear();
        sniffedSubs.addAll(outcome.subtitles);
        activeStreamIndex = 0;

        StreamSniffer.StreamInfo top = queue.get(0);
        playResolvedSource(outcome, top, extended);
    }

    private void playResolvedSource(BackendResolver.Outcome outcome, StreamSniffer.StreamInfo top, boolean extended) {
        currentAudioEvidence = top.audioEvidence(preferredLanguage, currentOriginalLanguage);
        currentAudioNotice = currentAudioEvidence == StreamSniffer.AudioEvidence.UNVERIFIED
            ? ("Audio unverified · Use Audio or Streams (" + top.qualityLabel() + ")")
            : null;
        if (!top.siteName.isEmpty()) currentSiteName = top.siteName;
        startNativeFromSniffed(top);
        if (!extended) {
            refreshDirectSources(false, outcome.completedProviders);
        }
    }

    private void showAudioMismatchDialog(BackendResolver.Outcome outcome, StreamSniffer.StreamInfo top) {
        dismissDialog();
        resumeLibraryWebView();
        String wanted = outcome.identity.wantsSpecificLanguage()
            ? outcome.identity.requestedLanguage
            : (!outcome.identity.originalLanguage.isEmpty() ? outcome.identity.originalLanguage : "Requested");
        String avail = outcome.availableLanguages.isEmpty()
            ? "Unverified audio only"
            : String.join(", ", outcome.availableLanguages);
        String topBadge = top.displayBadge("Original");

        List<String> options = new ArrayList<>();
        options.add("Play " + topBadge + " (" + avail + ")");
        if (!outcome.identity.isSeries() && !currentTmdbId.isEmpty()) {
            options.add("Try extended search for " + wanted + " audio");
        }
        options.add("Back to details");

        showChoices(wanted + " audio not verified", "Available audio · " + avail, options, which -> {
            String picked = options.get(which);
            if (picked.startsWith("Play ")) {
                currentAudioEvidence = outcome.topEvidence;
                currentAudioNotice = wanted + " audio unavailable · Playing " + avail;
                startNativeFromSniffed(top);
            } else if (picked.startsWith("Try extended")) {
                startOptInWebSearch(null);
            } else {
                resumeLibraryWebView();
                jsLibrary("restoreSource(false)");
            }
        }, () -> {
            resumeLibraryWebView();
            jsLibrary("restoreSource(false)");
        });
    }

    private void returnToLibraryWithAlternatives(String reason, List<String> availableLangs, boolean isMidPlaybackFailure) {
        dismissDialog();
        stopPlayer();
        resumeLibraryWebView();
        List<String> options = new ArrayList<>();
        options.add("Retry playback");
        if (currentIdentity != null && !currentIdentity.isSeries() && !currentTmdbId.isEmpty()) {
            options.add("Try extended search");
        }
        options.add("Back to details");

        if (!availableLangs.isEmpty()) reason += "\nAvailable audio · " + String.join(", ", availableLangs);
        String title = isMidPlaybackFailure ? "Playback interrupted" : "Unable to play right now";
        DesktopMain.activity("failed", reason, "shown", title, "position", currentResumeMs / 1000L);
        showChoices(title, reason, options, which -> {
            String choice = options.get(which);
            if (choice.startsWith("Retry")) {
                if (currentIdentity != null) startDirectBackendResolve(currentIdentity);
            } else if (choice.startsWith("Try extended")) {
                startOptInWebSearch(null);
            } else {
                resumeLibraryWebView();
                jsLibrary("restoreSource(false)");
            }
        }, () -> {
            resumeLibraryWebView();
            jsLibrary("restoreSource(false)");
        });
    }

    private void startOptInWebSearch(String firstSite) {
        if (currentTmdbId.isEmpty()) {
            resumeLibraryWebView();
            jsLibrary("restoreSource(true)");
            return;
        }
        List<String> probeSites = buildSiteList(firstSite);
        // Limit opt-in web scan to top 6 embeds so it stays responsive
        if (probeSites.size() > 6) probeSites = new ArrayList<>(probeSites.subList(0, 6));
        buildFallbackQueue(firstSite);
        startAutoBestPicker(probeSites, true);
    }

    private List<String> buildSiteList(String firstSite) {
        List<String> out = new ArrayList<>();
        List<String> available = MovieSources.directory();
        if (firstSite != null && !firstSite.isEmpty() && available.contains(firstSite)) out.add(firstSite);
        for (String s : AUTO_PRIORITY) if (available.contains(s) && !out.contains(s)) out.add(s);
        for (String s : available) if (!out.contains(s)) out.add(s);
        return out;
    }

    private void buildFallbackQueue(String startSite) {
        fallbackQueue.clear();
        List<String> all = buildSiteList(null);
        for (String s : all) if (startSite == null || !s.equals(startSite)) fallbackQueue.add(s);
    }

    private void startAutoBestPicker(List<String> sites, boolean scanAllSites) {
        stopPlayer();
        fromDirectory = false;
        WebProbePicker picker = new WebProbePicker(
            this, currentTmdbId, currentMovieTitle, preferredLanguage,
            currentOriginalLanguage, sites, scanAllSites,
            new WebProbePicker.Callback() {
                @Override public void onPicked(List<StreamSniffer.StreamInfo> streams,
                                               List<StreamSniffer.SubtitleTrack> subs,
                                               String resolvedOriginalLanguage,
                                               String audioFallbackNotice) {
                    if (autoPicker == null) return;
                    autoPicker = null;
                    if (resolvedOriginalLanguage != null && !resolvedOriginalLanguage.isEmpty()) {
                        currentOriginalLanguage = resolvedOriginalLanguage;
                    }
                    currentAudioNotice = audioFallbackNotice;
                    if (streams.isEmpty()) {
                        returnToLibraryWithAlternatives("Deeper web search found no direct native stream.",
                            Collections.emptyList(), false);
                        return;
                    }
                    sniffedStreams.clear();
                    sniffedStreams.addAll(streams);
                    sniffedSubs.clear();
                    sniffedSubs.addAll(subs);
                    activeStreamIndex = 0;
                    StreamSniffer.StreamInfo winner = sniffedStreams.get(0);
                    currentAudioEvidence = winner.audioEvidence(preferredLanguage, currentOriginalLanguage);
                    if (!winner.siteName.isEmpty()) currentSiteName = winner.siteName;
                    if (!winner.pageUrl.isEmpty()) currentSiteUrl = winner.pageUrl;
                    fallbackQueue.remove(currentSiteName);
                    startNativeFromSniffed(winner);
                }

                @Override public void onFallback(String siteName, String siteUrl) {
                    if (autoPicker == null) return;
                    autoPicker = null;
                    returnToLibraryWithAlternatives("Unable to find a playable stream right now.",
                        Collections.emptyList(), false);
                }
            }
        );
        autoPicker = picker;
        picker.start();
    }

    private boolean advanceSiteFallback(String reason) {
        if (fromDirectory || currentTmdbId.isEmpty() || fallbackQueue.isEmpty() || autoFallbackCount >= 4) return false;
        while (!fallbackQueue.isEmpty()) {
            String nextSite = fallbackQueue.remove(0);
            String nextUrl = MovieSources.watchUrl(nextSite, currentTmdbId, currentMovieTitle);
            if (!MovieSources.allowed(nextUrl)) continue;
            autoFallbackCount++;
            currentSiteName = nextSite;
            currentSiteUrl = nextUrl;
            toast("Trying another stream…");
            openSite(nextUrl, false, false);
            return true;
        }
        return false;
    }

    private List<Object> buildSourceLabels() {
        List<Object> arr = new ArrayList<>();
        for (int i = 0; i < sniffedStreams.size(); i++) {
            StreamSniffer.StreamInfo s = sniffedStreams.get(i);
            String base = s.displayBadge(preferredLanguage);
            if (base.isEmpty()) base = s.qualityLabel();
            arr.add(base + (sniffedStreams.size() > 1 ? (" (#" + (i + 1) + ")") : ""));
        }
        arr.add("Check for higher quality");
        arr.add("Wrong audio? Try next stream");
        return arr;
    }

    private void refreshDirectSources(boolean manual) {
        refreshDirectSources(manual, Collections.emptySet());
    }

    private void refreshDirectSources(boolean manual, Set<String> completed) {
        if (backendResolver == null || currentIdentity == null || nativePlayer == null) return;
        MediaIdentity identity = currentIdentity;
        long attempt = activeAttemptId;
        long version = ++refreshVersion;
        if (manual) nativePlayer.showNotice("Checking audio & quality…", 2500L);
        backendResolver.refresh(identity, sniffedStreams, sniffedSubs, completed, new BackendResolver.Listener() {
            @Override public void onProgress(BackendResolver.Progress progress) {
                if (progress == null || progress.streams.isEmpty()) return;
                post(() -> {
                    if (identity != currentIdentity || attempt != activeAttemptId || version != refreshVersion
                            || nativePlayer == null || !sniffedNativeActive) return;
                    applySourceRanking(progress.streams, false, true);
                });
            }
            @Override public void onComplete(BackendResolver.Outcome result) {
                post(() -> {
                    if (identity != currentIdentity || attempt != activeAttemptId || version != refreshVersion
                            || nativePlayer == null || !sniffedNativeActive) return;
                    sniffedSubs.clear();
                    sniffedSubs.addAll(result.subtitles);
                    applySourceRanking(result.streams, manual, false);
                });
            }
        });
    }

    // Keep the active source tracked by URL when background providers find seekable 4K upgrades.
    private void applySourceRanking(List<StreamSniffer.StreamInfo> candidates, boolean manual, boolean liveProgress) {
        if (nativePlayer == null || !sniffedNativeActive || activeStreamIndex < 0 || activeStreamIndex >= sniffedStreams.size()) return;
        StreamSniffer.StreamInfo playing = sniffedStreams.get(activeStreamIndex);
        List<StreamSniffer.StreamInfo> available = new ArrayList<>();
        available.add(playing);
        for (StreamSniffer.StreamInfo s : candidates) {
            if (s.url.equals(playing.url) || providerHealth.isUrlDead(s.url)) continue;
            if (currentIdentity != null && providerHealth.isMislabeledAudio(currentIdentity.canonicalTitleId(), s.url)) continue;
            available.add(s);
        }
        List<StreamSniffer.StreamInfo> queue = StreamSniffer.playbackQueue(available, preferredLanguage, currentOriginalLanguage);
        if (!queue.contains(playing)) queue.add(playing);
        sniffedStreams.clear();
        sniffedStreams.addAll(queue);
        activeStreamIndex = sniffedStreams.indexOf(playing);
        refreshSourcesInNative();
        StreamSniffer.StreamInfo best = sniffedStreams.get(0);
        if (!best.improvesPlayback(playing, preferredLanguage, currentOriginalLanguage)
                || (best.isVerified4K() && deviceFailed4kDecode)
                || !isAudioCompatibleForFailover(best)) {
            if (manual && !liveProgress) nativePlayer.showNotice("Checked · " + sniffedStreams.size() + " streams ready", 3500L);
            return;
        }
        if (best.url.equals(notifiedUpgradeUrl) && !manual) return;
        notifiedUpgradeUrl = best.url;
        String msg = (!playing.isVerified4K() && best.isVerified4K() && best.seekable)
            ? ("4K seekable ready · Open Streams (" + best.displayBadge(preferredLanguage) + ")")
            : ("Better quality ready · Open Streams (" + best.displayBadge(preferredLanguage) + ")");
        nativePlayer.showNotice(msg, 9000L);
    }

    private void refreshSourcesInNative() {
        if (nativePlayer != null && sniffedNativeActive) {
            nativePlayer.setSources(buildSourceLabels(), activeStreamIndex);
        }
    }

    void selectSource(int index) {
        if (!sniffedNativeActive) return;
        int streamCount = sniffedStreams.size();
        if (index >= 0 && index < streamCount) {
            if (index == activeStreamIndex) return;
            long pos = nativePlayer != null ? nativePlayer.currentPositionMs() : currentResumeMs;
            if (nativePlayer == null || nativePlayer.isSeekable() || pos > currentResumeMs) {
                currentResumeMs = pos;
            }
            activeStreamIndex = index;
            StreamSniffer.StreamInfo chosen = sniffedStreams.get(index);
            if (!chosen.siteName.isEmpty()) currentSiteName = chosen.siteName;
            if (!chosen.pageUrl.isEmpty()) currentSiteUrl = chosen.pageUrl;
            currentAudioEvidence = chosen.audioEvidence(preferredLanguage, currentOriginalLanguage);
            teardownNativeOnly();
            currentAudioNotice = null;
            startNativeFromSniffed(chosen);
            return;
        }
        if (index == streamCount) {
            refreshDirectSources(true);
            return;
        }
        index--; // Remaining actions follow Refresh sources.
        if (index == streamCount) {
            // Flag wrong audio label: demote this stream URL, forget remembered winner, try next compatible stream
            long pos = nativePlayer != null ? nativePlayer.currentPositionMs() : currentResumeMs;
            currentResumeMs = pos;
            if (activeStreamIndex >= 0 && activeStreamIndex < sniffedStreams.size()) {
                StreamSniffer.StreamInfo flagged = sniffedStreams.get(activeStreamIndex);
                DesktopMain.activity("wrong_audio", "Viewer said the audio is wrong", "server", flagged.siteName,
                    "badge", flagged.displayBadge(preferredLanguage), "position", pos / 1000L);
                String titleId = currentIdentity != null ? currentIdentity.canonicalTitleId() : currentMovieId;
                providerHealth.flagMislabeledAudio(titleId, flagged.url);
                if (currentIdentity != null) {
                    providerHealth.forgetWinner(currentIdentity.rememberedKey());
                    persistProviderState();
                }
            }
            int nextIdx = findNextCompatibleStreamIndex(activeStreamIndex + 1);
            if (nextIdx >= 0) {
                activeStreamIndex = nextIdx;
                StreamSniffer.StreamInfo next = sniffedStreams.get(nextIdx);
                teardownNativeOnly();
                currentAudioNotice = "Flagged audio mismatch · Switched to " + next.displayBadge(preferredLanguage);
                startNativeFromSniffed(next);
            } else {
                toast("Trying another stream…");
                startOptInWebSearch(null);
            }
            return;
        }
        if (index == streamCount + 1) {
            if (nativePlayer != null) currentResumeMs = nativePlayer.currentPositionMs();
            startOptInWebSearch(null);
            return;
        }
        if (index == streamCount + 2) {
            long pos = nativePlayer != null ? nativePlayer.currentPositionMs() : currentResumeMs;
            currentResumeMs = pos;
            if (player != 0) {
                preferWebPlayer = true;
                sniffedNativeActive = false;
                teardownNativeOnly();
                siteWindow("show");
            } else if (!currentTmdbId.isEmpty()) {
                String manualUrl = !currentSiteUrl.isEmpty() && MovieSources.allowed(currentSiteUrl)
                    ? currentSiteUrl
                    : MovieSources.watchUrl("LE MOVIE", currentTmdbId, currentMovieTitle);
                if (MovieSources.allowed(manualUrl)) openSite(manualUrl, false, true);
            }
        }
    }

    private void teardownNativeOnly() {
        if (nativePlayer != null) {
            MpvPlayer old = nativePlayer;
            nativePlayer = null;
            old.release();
        }
    }

    private void onStreamSniffed(int p, StreamSniffer.StreamInfo info) {
        if (player != p || info == null) return;
        StreamSniffer.StreamInfo tagged = info.siteName.isEmpty() ? info.withSite(currentSiteName, currentSiteUrl) : info;
        sniffedStreams.add(tagged);
        StreamSniffer.RankedResult ranked = StreamSniffer.rankStreams(sniffedStreams, preferredLanguage, currentOriginalLanguage);
        sniffedStreams.clear();
        sniffedStreams.addAll(ranked.streams);
        if (nativePlayer != null && sniffedNativeActive) {
            refreshSourcesInNative();
            return;
        }
        if (preferWebPlayer || nativePlayer != null) return;
        activeStreamIndex = 0;
        StreamSniffer.StreamInfo winner = sniffedStreams.get(0);
        currentAudioEvidence = ranked.topEvidence;
        currentAudioNotice = ranked.languageFallback
            ? (preferredLanguage + " audio not available · Audio " + (ranked.topEvidence == StreamSniffer.AudioEvidence.UNVERIFIED ? "unverified" : "alternate"))
            : null;
        startNativeFromSniffed(winner);
    }

    private void startNativeFromSniffed(StreamSniffer.StreamInfo info) {
        if (nativePlayer != null || info == null) return;
        String displayTitle = currentIdentity != null ? currentIdentity.displayTitle() : currentMovieTitle;
        Map<String, Object> movie = new LinkedHashMap<>();
        movie.put("id", currentMovieId.isEmpty() ? info.url : currentMovieId);
        movie.put("name", displayTitle.isEmpty() ? currentSiteName : displayTitle);
        movie.put("stream", info.url);
        movie.put("hls", info.hls);
        movie.put("dash", info.dash);
        movie.put("seekable", info.seekable);
        sniffedNativeActive = true;
        pauseLibraryWebView();
        if (player != 0) siteWindow("hide");
        StreamSniffer.AudioEvidence evidence = info.audioEvidence(preferredLanguage, currentOriginalLanguage);
        currentAudioEvidence = evidence;
        String sourceTag = !info.siteName.isEmpty() ? info.siteName : currentSiteName;
        String titleLine = displayTitle.isEmpty() ? sourceTag : (displayTitle + "  ·  " + sourceTag);
        String titleId = currentIdentity != null ? currentIdentity.canonicalTitleId() : currentMovieId;
        String savedManual = providerHealth.manualAudioOverride(titleId);
        nativePlayer = new MpvPlayer(
            this, titleLine, movie, currentResumeMs, info.headers,
            preferredLanguage, currentOriginalLanguage, new ArrayList<>(sniffedSubs),
            currentAudioNotice, evidence, titleId, savedManual, currentNextLabel,
            activeAttemptId, playPressedElapsedMs, backendPickedElapsedMs, currentWarmHit);
        nativePlayer.setSources(buildSourceLabels(), activeStreamIndex);
        nativePlayer.start();
        DesktopMain.activity("source", null, "server", sourceTag, "host", StreamBackend.safeHost(info.url),
            "badge", info.displayBadge(preferredLanguage), "release", info.releaseLabel, "evidence", evidence.name(),
            "format", info.hls ? "hls" : info.dash ? "dash" : "file", "seekable", info.seekable,
            "index", activeStreamIndex, "of", sniffedStreams.size(), "resume", currentResumeMs / 1000L);
        DesktopMain.log("NativePlayer started (" + info.displayBadge(preferredLanguage)
            + ", evidence=" + evidence + ", host=" + StreamBackend.safeHost(info.url) + ")");
    }

    /** Called by MpvPlayer after first frame + 5s advancing playback: safe to remember winning backend. */
    void onPlaybackHealthy(MpvPlayer source) {
        if (source != nativePlayer || currentIdentity == null) return;
        if (activeStreamIndex >= 0 && activeStreamIndex < sniffedStreams.size()) {
            StreamSniffer.StreamInfo winner = sniffedStreams.get(activeStreamIndex);
            if (!winner.providerId.isEmpty() && winner.seekable) {
                providerHealth.rememberWinner(currentIdentity.rememberedKey(), winner.providerId);
                persistProviderState();
            }
        }
    }

    void onManualAudioSelected(String canonicalTitleId, String languageLabel) {
        if (canonicalTitleId == null || canonicalTitleId.isEmpty()) return;
        providerHealth.setManualAudioOverride(canonicalTitleId, languageLabel);
        persistProviderState();
    }

    private void persistProviderState() {
        progress.edit()
            .putString("rememberedBackends", providerHealth.serializeRemembered())
            .putString("manualAudioOverrides", providerHealth.serializeManualAudio())
            .apply();
    }

    /** Silently pre-resolves the next episode's verified 4K stream near the end of an episode. */
    void prefetchNextEpisodeIfReady(MpvPlayer source) {
        if (source != nativePlayer || backendResolver == null || currentIdentity == null || currentNextEpisode <= 0) return;
        MediaIdentity nextId = new MediaIdentity(
            "series", currentIdentity.imdbId, currentIdentity.tmdbId,
            currentIdentity.title, currentIdentity.year, currentIdentity.edition,
            currentNextSeason, currentNextEpisode, currentOriginalLanguage, preferredLanguage);
        backendResolver.prefetch(nextId);
        DesktopMain.log("Predictive next-episode 4K prefetch started for " + nextId.displayTitle());
    }

    /** Jumps directly to the next regular episode from the player's cancellable Up Next countdown. */
    void playNextEpisodeFromPlayer(MpvPlayer source) {
        if (source != nativePlayer || currentIdentity == null || currentNextEpisode <= 0) return;
        int ns = currentNextSeason;
        int ne = currentNextEpisode;
        stopPlayer();
        resumeLibraryWebView();
        jsLibrary("playNextEpisode(" + ns + "," + ne + ")");
    }

    // ------------------------------------------------------------------------------------------------ website sniffing

    private void onWebRequests(String ctx, String ua, List<Object> items) {
        if (items == null) return;
        if (ctx.startsWith("probe:")) {
            if (autoPicker != null) autoPicker.onRequests(parseCtxId(ctx), ua, items);
            return;
        }
        if (!ctx.startsWith("site:")) return;
        int p = parseCtxId(ctx);
        if (player != p || preferWebPlayer) return;
        if (ua != null && !ua.isEmpty()) currentWebUserAgent = ua;
        String originReferer = "https://" + siteHost + "/";
        for (Object o : items) {
            Map<String, Object> item = MiniJson.asObject(o);
            if (item == null) continue;
            String reqUrl = MiniJson.str(item, "url");
            if (StreamSniffer.isSubtitleCandidate(reqUrl) && seenSubUrls.add(reqUrl)) {
                StreamSniffer.SubtitleTrack sub = StreamSniffer.parseSubtitleUrl(reqUrl);
                if (sub != null) sniffedSubs.add(sub);
            } else if (StreamSniffer.isStreamCandidate(reqUrl) && triedStreams.add(reqUrl)) {
                String cookie = MiniJson.str(item, "cookie");
                Map<String, String> headers = StreamSniffer.normalizeHeaders(
                    stringMap(item.get("headers")), originReferer, currentWebUserAgent, cookie.isEmpty() ? null : cookie);
                snifferExec.execute(() -> {
                    StreamSniffer.StreamInfo info = StreamSniffer.inspect(reqUrl, headers);
                    if (info != null) post(() -> onStreamSniffed(p, info));
                });
            }
        }
    }

    private void onWebDrain(String ctx, String raw) {
        if (ctx.startsWith("probe:")) {
            if (autoPicker != null) autoPicker.onDrain(parseCtxId(ctx), raw);
            return;
        }
        if (!ctx.startsWith("site:")) return;
        int p = parseCtxId(ctx);
        drainWebMedia(p, raw);
    }

    private void onWebError(String ctx, int status) {
        if (ctx.startsWith("probe:")) {
            if (autoPicker != null) autoPicker.onMainFrameError(parseCtxId(ctx), status);
            return;
        }
        if (!ctx.startsWith("site:")) return;
        int p = parseCtxId(ctx);
        if (player != p) return;
        String reason = status >= 400 ? ("HTTP " + status) : "failed";
        if (!advanceSiteFallback(reason)) leaveSite(p, true);
    }

    static int parseCtxId(String ctx) {
        int colon = ctx.indexOf(':');
        try {
            return Integer.parseInt(ctx.substring(colon + 1));
        } catch (Exception e) {
            return -1;
        }
    }

    static Map<String, String> stringMap(Object o) {
        Map<String, Object> m = MiniJson.asObject(o);
        if (m == null) return null;
        Map<String, String> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : m.entrySet()) {
            if (e.getValue() != null) out.put(e.getKey(), String.valueOf(e.getValue()));
        }
        return out;
    }

    private void drainWebMedia(int p, String raw) {
        if (player != p || nativePlayer != null || preferWebPlayer || raw == null || raw.length() < 2) return;
        List<Object> items = MiniJson.asArray(safeParse(raw));
        if (items == null) return;
        for (Object o : items) {
            Map<String, Object> item = MiniJson.asObject(o);
            if (item == null) continue;
            String kind = MiniJson.str(item, "kind");
            if ("meta".equals(kind)) {
                String canon = StreamSniffer.canonicalLanguage(MiniJson.str(item, "origLang"));
                if (canon != null && currentOriginalLanguage.isEmpty()) currentOriginalLanguage = canon;
                continue;
            }
            String mediaUrl = MiniJson.str(item, "url");
            boolean hls = MiniJson.bool(item, "hls", false);
            String ref = item.containsKey("referer") ? MiniJson.str(item, "referer") : currentSiteUrl;
            String playlist = MiniJson.str(item, "playlist");
            String langHint = MiniJson.str(item, "langHint");
            int heightHint = MiniJson.numInt(item, "heightHint", 0);
            if ("sub".equals(kind)) {
                if (StreamSniffer.isSubtitleCandidate(mediaUrl) && seenSubUrls.add(mediaUrl)) {
                    StreamSniffer.SubtitleTrack sub = StreamSniffer.parseSubtitleUrl(mediaUrl);
                    String subLang = MiniJson.str(item, "subLang");
                    String subLabel = MiniJson.str(item, "subLabel");
                    if (sub != null) {
                        if (!subLabel.isEmpty() || !subLang.isEmpty()) {
                            sub = new StreamSniffer.SubtitleTrack(sub.url,
                                !subLang.isEmpty() ? subLang : sub.language,
                                !subLabel.isEmpty() ? subLabel : sub.label, sub.mimeType);
                        }
                        sniffedSubs.add(sub);
                    }
                }
            } else if (!StreamSniffer.isNoiseUrl(mediaUrl) && triedStreams.add(mediaUrl)) {
                String cookie = webCookies.get(mediaUrl);
                Map<String, String> headers = StreamSniffer.normalizeHeaders(null, ref, currentWebUserAgent, cookie);
                if (playlist.contains("#EXTM3U")) {
                    StreamSniffer.StreamInfo parsed = StreamSniffer.parsePlaylist(mediaUrl, headers, playlist);
                    if (parsed != null) {
                        StreamSniffer.StreamInfo hinted = parsed.withHints(langHint, heightHint);
                        post(() -> onStreamSniffed(p, hinted));
                        continue;
                    }
                }
                snifferExec.execute(() -> {
                    StreamSniffer.StreamInfo info = StreamSniffer.inspect(mediaUrl, headers, hls || StreamSniffer.isHls(mediaUrl));
                    if (info != null) {
                        StreamSniffer.StreamInfo hinted = info.withHints(langHint, heightHint);
                        post(() -> onStreamSniffed(p, hinted));
                    }
                });
            }
        }
    }

    /** Cookies the shell attached to drained media URLs (CookieManager.getCookie equivalent). */
    final Map<String, String> webCookies = new ConcurrentHashMap<>();

    static Object safeParse(String raw) {
        try {
            return MiniJson.parse(raw);
        } catch (RuntimeException e) {
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ progress

    /** Self-contained progress storage so Continue Watching & Next Episodes restore search-only titles after restart. */
    void savePosition(String id, long seconds, long durationSec, boolean completed, boolean finished) {
        Map<String, Object> positions = MiniJson.asObject(safeParse(progress.getString("positions", "{}")));
        if (positions == null) positions = new LinkedHashMap<>();
        if (seconds <= 0 && !completed) {
            positions.remove(id);
            if (currentIdentity != null && !currentIdentity.legacyMovieKey().isEmpty()) {
                positions.remove(currentIdentity.legacyMovieKey());
            }
        } else {
            Map<String, Object> rec = new LinkedHashMap<>();
            rec.put("seconds", completed ? 0L : seconds);
            rec.put("duration", Math.max(0L, durationSec));
            rec.put("completed", completed);
            rec.put("updated", System.currentTimeMillis());
            if (currentIdentity != null) {
                Map<String, Object> meta = new LinkedHashMap<>();
                meta.put("id", currentIdentity.canonicalTitleId());
                meta.put("imdb_id", currentIdentity.imdbId);
                meta.put("moviedb_id", currentIdentity.tmdbId);
                meta.put("type", currentIdentity.mediaType);
                meta.put("name", currentIdentity.title);
                meta.put("edition", currentIdentity.edition);
                meta.put("releaseInfo", currentIdentity.year);
                meta.put("poster", currentPoster);
                meta.put("background", currentBackground);
                meta.put("lang", currentIdentity.originalLanguage);
                if (currentIdentity.isSeries()) {
                    meta.put("season", currentIdentity.season);
                    meta.put("episode", currentIdentity.episode);
                    if (currentNextEpisode > 0) {
                        meta.put("nextSeason", currentNextSeason);
                        meta.put("nextEpisode", currentNextEpisode);
                        meta.put("nextLabel", currentNextLabel);
                    }
                }
                rec.put("meta", meta);
            }
            if (completed && (currentIdentity == null || !currentIdentity.isSeries())) {
                positions.remove(id);
                if (currentIdentity != null && !currentIdentity.legacyMovieKey().isEmpty()) {
                    positions.remove(currentIdentity.legacyMovieKey());
                }
            } else {
                positions.put(id, rec);
                // Clean legacy duplicate key for movies once migrated to canonical key
                if (currentIdentity != null && !currentIdentity.isSeries()) {
                    String leg = currentIdentity.legacyMovieKey();
                    if (!leg.isEmpty() && !leg.equals(id)) positions.remove(leg);
                }
            }
        }
        progress.edit().putString("positions", MiniJson.stringify(positions)).apply();
        if (finished) {
            long reportSec = completed ? 0L : seconds;
            Object recObj = positions.get(id);
            String jsonRec = recObj != null ? MiniJson.stringify(recObj) : "null";
            jsLibrary("nativeProgress(" + MiniJson.stringify(id) + "," + reportSec + "," + jsonRec + ")");
        }
    }

    // ------------------------------------------------------------------------------------------------ failover

    private boolean isAudioCompatibleForFailover(StreamSniffer.StreamInfo candidate) {
        if (candidate == null || providerHealth.isUrlDead(candidate.url)) return false;
        // A recovery that cannot resume would silently restart the movie.
        if (currentResumeMs > 5000L && !candidate.seekable) return false;
        String titleId = currentIdentity != null ? currentIdentity.canonicalTitleId() : currentMovieId;
        if (providerHealth.isMislabeledAudio(titleId, candidate.url)) return false;
        StreamSniffer.AudioEvidence ev = candidate.audioEvidence(preferredLanguage, currentOriginalLanguage);
        // Never silently fail over into a confirmed wrong-language dub!
        if (ev == StreamSniffer.AudioEvidence.MISMATCH) return false;
        if (currentIdentity != null && currentIdentity.wantsSpecificLanguage()
                && currentAudioEvidence == StreamSniffer.AudioEvidence.CONFIRMED) {
            return ev == StreamSniffer.AudioEvidence.CONFIRMED;
        }
        return true;
    }

    private int findNextCompatibleStreamIndex(int fromIdx) {
        if (deviceUnsupportedDolbyAudio) {
            for (int i = Math.max(0, fromIdx); i < sniffedStreams.size(); i++) {
                StreamSniffer.StreamInfo s = sniffedStreams.get(i);
                if (s.hls && isAudioCompatibleForFailover(s)) return i;
            }
            for (int i = Math.max(0, fromIdx); i < sniffedStreams.size(); i++) {
                StreamSniffer.StreamInfo s = sniffedStreams.get(i);
                String rel = s.releaseLabel != null ? s.releaseLabel.toLowerCase(Locale.ROOT) : "";
                boolean likelyDolby = rel.contains("ddp") || rel.contains("dd+") || rel.contains("eac3") || rel.contains("dts");
                if (!s.is4K() && !likelyDolby && isAudioCompatibleForFailover(s)) return i;
            }
        }
        if (deviceFailed4kDecode) {
            for (int i = Math.max(0, fromIdx); i < sniffedStreams.size(); i++) {
                StreamSniffer.StreamInfo s = sniffedStreams.get(i);
                if (!s.is4K() && isAudioCompatibleForFailover(s)) return i;
            }
        }
        for (int i = Math.max(0, fromIdx); i < sniffedStreams.size(); i++) {
            if (isAudioCompatibleForFailover(sniffedStreams.get(i))) return i;
        }
        return -1;
    }

    /** Fails over cleanly when a stream's audio codec cannot be decoded. */
    boolean nativeUnsupportedAudioCodec(MpvPlayer source, String mime) {
        if (source != nativePlayer || !sniffedNativeActive) return false;
        deviceUnsupportedDolbyAudio = true;
        long capturedPos = source.currentPositionMs();
        if (capturedPos > 0L) currentResumeMs = capturedPos;
        int nextIdx = findNextCompatibleStreamIndex(activeStreamIndex + 1);
        if (nextIdx < 0) return false;
        StreamSniffer.StreamInfo next = sniffedStreams.get(nextIdx);
        activeStreamIndex = nextIdx;
        if (!next.siteName.isEmpty()) currentSiteName = next.siteName;
        currentAudioNotice = "Can't decode " + mime + " audio · Switched to " + next.displayBadge(preferredLanguage);
        teardownNativeOnly();
        startNativeFromSniffed(next);
        return true;
    }

    /** Automatic position-preserving, audio-safe mid-playback recovery (never dumps to a random site!). */
    void nativeError(MpvPlayer source, int errorCode) {
        if (source != nativePlayer) return;
        // 1. Capture live playback position BEFORE tearing down the failed player
        long capturedPos = source.currentPositionMs();
        if (capturedPos > 0L && (source.isSeekable() || capturedPos > currentResumeMs)) currentResumeMs = capturedPos;
        boolean wasPlayingMidStream = source.hasRenderedFirstFrame() && capturedPos > 60_000L;

        StreamSniffer.StreamInfo failed = (activeStreamIndex >= 0 && activeStreamIndex < sniffedStreams.size())
            ? sniffedStreams.get(activeStreamIndex) : null;
        if (failed != null) {
            providerHealth.markUrlDead(failed.url);
            if (failed.is4K() && errorCode == ERROR_CODE_DECODING_FAILED) {
                deviceFailed4kDecode = true;
            }
        }

        if (sniffedNativeActive) {
            // 2. If signed URL expired mid-playback (403/410/IO), try 1 targeted provider refresh first
            if (wasPlayingMidStream && !refreshedExpiredSession && failed != null
                    && !failed.providerId.isEmpty() && currentIdentity != null) {
                refreshedExpiredSession = true;
                String pid = failed.providerId;
                MediaIdentity idCopy = currentIdentity;
                long attemptSnapshot = activeAttemptId;
                teardownNativeOnly();
                showResolverOverlay("Refreshing stream…");
                snifferExec.execute(() -> {
                    List<StreamSniffer.StreamInfo> refreshed = backendResolver.refreshSingleProvider(pid, idCopy);
                    post(() -> {
                        if (attemptSnapshot != activeAttemptId) return;
                        hideResolverOverlay();
                        for (StreamSniffer.StreamInfo r : refreshed) {
                            if (isAudioCompatibleForFailover(r)) {
                                sniffedStreams.add(0, r);
                                activeStreamIndex = 0;
                                currentAudioNotice = "Refreshed stream · Resuming at " + formatMinSec(currentResumeMs);
                                startNativeFromSniffed(r);
                                return;
                            }
                        }
                        failoverToNextCompatibleOrDialog();
                    });
                });
                return;
            }
            teardownNativeOnly();
            failoverToNextCompatibleOrDialog();
            return;
        }
        stopPlayer();
        jsLibrary("nativeFailed()");
    }

    private void failoverToNextCompatibleOrDialog() {
        int nextIdx = findNextCompatibleStreamIndex(activeStreamIndex + 1);
        if (nextIdx >= 0) {
            StreamSniffer.StreamInfo next = sniffedStreams.get(nextIdx);
            DesktopMain.log("Auto-recovering from stream #" + activeStreamIndex + " -> #" + nextIdx
                + " at " + currentResumeMs + "ms (" + next.displayBadge(preferredLanguage) + ")");
            activeStreamIndex = nextIdx;
            if (!next.siteName.isEmpty()) currentSiteName = next.siteName;
            if (!next.pageUrl.isEmpty()) currentSiteUrl = next.pageUrl;
            currentAudioNotice = "Switched to " + next.displayBadge(preferredLanguage)
                + (currentResumeMs > 5000L ? (" · Resuming " + formatMinSec(currentResumeMs)) : "");
            startNativeFromSniffed(next);
            return;
        }
        sniffedNativeActive = false;
        if (player != 0) {
            preferWebPlayer = true;
            siteWindow("show");
            return;
        }
        returnToLibraryWithAlternatives(
            "Playback stopped and no other compatible stream is available right now.",
            Collections.emptyList(), true);
    }

    static String formatMinSec(long ms) {
        long s = Math.max(0L, ms / 1000L);
        return (s / 60L) + ":" + String.format(Locale.ROOT, "%02d", s % 60L);
    }

    // ------------------------------------------------------------------------------------------------ website player

    private void browseProvider(String index) {
        awaitStartupInit();
        if (providers == null || index == null || !index.matches("[0-9]{1,4}")) return;
        int i = Integer.parseInt(index);
        if (i >= providers.size()) return;
        Map<String, Object> site = MiniJson.asObject(providers.get(i));
        if (site == null) return;
        currentIdentity = null;
        currentMovieId = "";
        currentTmdbId = "";
        currentImdbId = "";
        currentMovieTitle = "";
        currentSiteName = site.containsKey("adapter") ? MiniJson.str(site, "adapter") : MiniJson.str(site, "name");
        currentSiteUrl = MiniJson.str(site, "url");
        currentResumeMs = 0L;
        openSite(currentSiteUrl, true, false);
    }

    private void openSite(String url, boolean directory, boolean forceWebPlayer) {
        awaitStartupInit();
        stopPlayer();
        String host;
        try {
            host = new URI(url).getHost();
        } catch (Exception e) {
            host = null;
        }
        if (host == null) return;
        fromDirectory = directory;
        preferWebPlayer = forceWebPlayer;
        currentSiteUrl = url;
        pauseLibraryWebView();
        player = ++siteSeq;
        siteHost = host;
        DesktopMain.activity("website", currentSiteName, "host", host);
        Map<String, Object> ev = DesktopMain.event("site", "action", "open", "id", player, "url", url, "host", host,
            "directory", directory, "autoplay", !directory, "title",
            currentMovieTitle.isEmpty() ? currentSiteName : (currentMovieTitle + "  ·  " + currentSiteName));
        DesktopMain.emit(ev);
    }

    private void siteWindow(String action) {
        if (player == 0) return;
        DesktopMain.emit(DesktopMain.event("site", "action", action, "id", player));
    }

    private void leaveSite(int p, boolean failed) {
        if (player != p) return;
        stopPlayer();
        jsLibrary((fromDirectory ? "returnToProvider(" : "restoreSource(") + failed + ")");
    }

    void stopPlayer() {
        activeAttemptId++;
        if (backendResolver != null) backendResolver.cancelActive();
        hideResolverOverlay();
        dismissDialog();
        if (autoPicker != null) {
            WebProbePicker ap = autoPicker;
            autoPicker = null;
            ap.cancel();
        }
        sniffedNativeActive = false;
        preferWebPlayer = false;
        activeStreamIndex = 0;
        notifiedUpgradeUrl = null;
        refreshVersion++;
        sniffedStreams.clear();
        sniffedSubs.clear();
        triedStreams.clear();
        seenSubUrls.clear();
        webCookies.clear();
        if (nativePlayer != null) {
            MpvPlayer old = nativePlayer;
            nativePlayer = null;
            old.release();
            persistHostSpeedsIfDirty();
            resumeLibraryWebView();
        }
        if (player != 0) {
            siteWindow("close");
            player = 0;
            siteHost = "";
            resumeLibraryWebView();
        }
        resumeLibraryWebView();
    }

    // ------------------------------------------------------------------------------------------------ keys

    private void onOkPressed() {
        if (resolverOverlay) {
            if (backendResolver != null) backendResolver.playBestNow();
            return;
        }
        if (autoPicker != null && autoPicker.isActive()) autoPicker.playBestNow();
    }

    void onBackPressed() {
        if (activeDialogId != 0) {
            onDialogAnswer(activeDialogId, -1);
            return;
        }
        if (resolverOverlay || (backendResolver != null && backendResolver.isActive())) {
            DesktopMain.activity("cancelled", "Left while loading", "waitedMs", uptimeMillis() - playPressedElapsedMs);
            stopPlayer();
            resumeLibraryWebView();
            jsLibrary("restoreSource(false)");
            return;
        }
        if (autoPicker != null && autoPicker.isActive()) {
            DesktopMain.activity("cancelled", "Left while loading", "waitedMs", uptimeMillis() - playPressedElapsedMs);
            stopPlayer();
            resumeLibraryWebView();
            jsLibrary("restoreSource(false)");
            return;
        }
        if (nativePlayer != null && nativePlayer.cancelNextCountdown()) return;
        if (nativePlayer != null) {
            stopPlayer();
            jsLibrary("restoreSource(false)");
            return;
        }
        if (player != 0) {
            // The shell asks the page to close its own menus first, then goes back or leaves.
            DesktopMain.emit(DesktopMain.event("site", "action", "back", "id", player, "directory", fromDirectory));
        } else {
            jsLibrary("goBack()");
        }
    }
}
