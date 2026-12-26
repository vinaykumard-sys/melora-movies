package com.freedooom.tv;

import android.app.Activity;
import android.app.Dialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String TAG = "Freedooom";
    private static final List<String> AUTO_PRIORITY = Arrays.asList(
        "LE MOVIE", "7Movies", "TaroFlix", "Catflix", "Sinya", "7Shows", "Cinezo", "Watched", "4Movie", "Meowly", "Cno"
    );

    private boolean fromDirectory;
    private boolean siteUiActive;
    private boolean navInFlight;
    private boolean sniffedNativeActive;
    private boolean preferWebPlayer;
    private boolean refreshedExpiredSession;
    private boolean deviceFailed4kDecode;
    private boolean deviceUnsupportedDolbyAudio;
    private volatile boolean currentWarmHit;
    private volatile String pendingOAuthSessionJson;
    private long lastRepeatMs;
    private long currentResumeMs;
    private long activeAttemptId;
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
    private String preferredLanguage = "Original";
    private String currentOriginalLanguage = "";
    private String currentAudioNotice = null;
    private int activeStreamIndex = 0;
    private boolean sourcePinned;
    private boolean autoUpgraded;
    private String notifiedUpgradeUrl;
    private final Set<String> rejectedThisSession = new java.util.HashSet<>();
    private String lastRejection;
    private boolean refreshPending;
    private boolean waitingForAlternatives;
    private long refreshVersion;
    private String manualLanguage;
    private final Set<String> detectedLanguages = new java.util.LinkedHashSet<>();
    private final Set<String> unseekableDuringPlayback = new java.util.HashSet<>();
    private int autoFallbackCount = 0;

    private final List<String> fallbackQueue = new ArrayList<>();
    private final List<StreamSniffer.StreamInfo> sniffedStreams = new CopyOnWriteArrayList<>();
    private final List<StreamSniffer.SubtitleTrack> sniffedSubs = new CopyOnWriteArrayList<>();
    private final Set<String> triedStreams = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final Set<String> seenSubUrls = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final ExecutorService snifferExec = Executors.newFixedThreadPool(3);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ProviderHealth providerHealth = new ProviderHealth();

    private volatile BackendResolver backendResolver;
    private volatile CatalogRecommender catalogRecommender;
    private volatile AppUpdater appUpdater;
    private volatile java.util.concurrent.Future<?> startupInitFuture;
    private final Object recEventLock = new Object();
    private FrameLayout resolverOverlay;
    private TvUi.Loading resolverLoading;
    private TextView resolverStatus;
    private TextView resolverDetail;
    private TextView resolverHint;
    private Dialog activeDialog;

    private final Runnable hoverKeepAlive = new Runnable() {
        @Override public void run() {
            if (player != null && nativePlayer == null && pointer != null && siteUiActive) {
                pointer.keepHoverAwake(full != null ? full : player);
                player.postDelayed(this, 1100L);
            }
        }
    };
    private final Runnable mediaPoll = new Runnable() {
        @Override public void run() {
            WebView p = player;
            if (p == null || nativePlayer != null || preferWebPlayer) return;
            drainWebMedia(p);
            p.postDelayed(this, 1100L);
        }
    };

    private AutoStreamPicker autoPicker;
    private SitePointer pointer;
    private volatile String remoteScript = "";
    private PlayerControls controls;
    private NativePlayer nativePlayer;
    private volatile JSONArray direct, providers;
    private SharedPreferences progress;
    FrameLayout root;
    WebView library, player;
    View full;
    WebChromeClient.CustomViewCallback callback;

    private void awaitStartupInit() {
        java.util.concurrent.Future<?> f = startupInitFuture;
        if (f != null && !f.isDone()) {
            try { f.get(4000L, java.util.concurrent.TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
        }
    }

    private void persistHostSpeedsIfDirty() {
        if (progress != null && ParallelRangeFetcher.hasDirtyHostSpeeds()) {
            progress.edit().putString("hostConnMbps", ParallelRangeFetcher.exportHostSpeeds()).apply();
        }
    }

    public void onCreate(Bundle b) {
        super.onCreate(b);
        progress = getSharedPreferences("playback", MODE_PRIVATE);
        startActivityLog();
        preferredLanguage = progress.getString("preferredLanguage", "Original");
        providerHealth.loadRemembered(progress.getString("rememberedBackends", ""));
        providerHealth.loadManualAudio(progress.getString("manualAudioOverrides", ""));
        ParallelRangeFetcher.loadHostSpeeds(progress.getString("hostConnMbps", ""));
        // A language only counts as available when this device can decode one of its tracks.
        StreamSniffer.setAudioDecoderSupport(DeviceAudioDecoders::canDecode);

        // Run asset parsing, 226-site adapter indexing, ML catalog init, and TTF font warm-up in parallel with WebView startup
        startupInitFuture = snifferExec.submit(() -> {
            try {
                List<StreamBackend.Spec> specs = StreamBackend.loadSpecs(readAssetText("backends.json"));
                backendResolver = new BackendResolver(StreamBackend.buildProviders(specs), providerHealth);
                direct = new JSONArray(readAssetText("direct.json"));
                catalogRecommender = new CatalogRecommender(
                    getCacheDir(), readAssetText("catalog.json"), CatalogRecommender.defaultStarterSeriesAndAnime());
                JSONArray prov = new JSONArray(readAssetText("providers.json"));
                for (int i = 0; i < prov.length(); i++) {
                    JSONObject entry = prov.getJSONObject(i);
                    String adapter = MovieSources.adapter(entry.getString("url"));
                    if (!adapter.isEmpty()) entry.put("adapter", adapter);
                }
                providers = prov;
                remoteScript = readAssetText("site.js");
                TvUi.warmFonts(MainActivity.this);
            } catch (Exception e) {
                Log.e(TAG, "Background startup init error", e);
            }
        });

        root = new FrameLayout(this);
        root.setBackgroundColor(0xff000000);
        setContentView(root);
        applyOrientation();
        library = browser();
        library.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.messageLevel() != ConsoleMessage.MessageLevel.ERROR) return false;
                ActivityLog.line("error", "Library", m.message() + " (line " + m.lineNumber() + ")", null);
                return false;
            }
        });
        library.setWebViewClient(new WebViewClient() {
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (!r.isForMainFrame()) return true;
                String url = r.getUrl().toString();
                if (url.startsWith("freedooom://watch?")) {
                    handleWatchRequest(r.getUrl(), false);
                } else if (url.startsWith("freedooom://pref?")) {
                    String lang = r.getUrl().getQueryParameter("lang");
                    if (lang != null && lang.length() <= 24) {
                        preferredLanguage = lang;
                        progress.edit().putString("preferredLanguage", lang).apply();
                    }
                } else if (url.startsWith("freedooom://native/")) {
                    playNative(r.getUrl());
                } else if (url.startsWith("freedooom://provider/")) {
                    browseProvider(r.getUrl().getLastPathSegment());
                } else if ("freedooom://exit".equals(url)) {
                    finish();
                } else if (url.startsWith("https://github.com/vinaykumard-sys/melora-movies")) {
                    try {
                        startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, r.getUrl()));
                    } catch (Exception ignored) {}
                }
                return true;
            }

            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                android.net.Uri uri = r.getUrl();
                if (!uri.toString().startsWith(MovieSources.HOME)) return null;
                String path = uri.getPath().substring(1);
                try {
                    if (path.isEmpty()) return asset("index.html", "text/html");
                    if (path.matches("art/[0-9]+(poster|background).jpg")) return asset(path, "image/jpeg");
                    if (path.equals("catalog.json")) return asset(path, "application/json");
                    if (path.equals("direct.json")) return asset(path, "application/json");
                    if (path.equals("backends.json")) return asset(path, "application/json");
                    if (path.equals("providers")) {
                        awaitStartupInit();
                        if (providersJsonCache == null && providers != null) providersJsonCache = providers.toString();
                        return text(providersJsonCache != null ? providersJsonCache : "[]");
                    }
                    if (path.equals("progress")) return text(progress.getString("positions", "{}"));
                    if (path.equals("pref")) return text(preferredLanguage);
                    if (path.equals("manrope.woff2")) return asset(path, "font/woff2");
                    if (path.matches("fonts/[a-z0-9-]+\\.woff2")) return asset(path, "font/woff2");
                    if (path.matches("tmdb[.](latest|trending)([/&]skip=[0-9]+)?[.]json"))
                        return text(filterTmdbCatalogAntiSlop(MovieSources.catalog(path), path.contains("latest")));
                    if (path.startsWith("streaming/")) return text(CatalogRecommender.streamingCatalog(path.substring(10)));
                    if (path.equals("recommendations")) return text(handleRecommendationsRequest(uri));
                    if (path.equals("similar")) return text(handleSimilarRequest(uri));
                    if (path.equals("catalog/pool")) return text(handleCatalogPoolRequest(uri));
                    if (path.equals("rec/event")) {
                        handleRecEventRequest(uri);
                        return text("ok");
                    }
                    if (path.equals("releases")) return text(MovieSources.releases(
                        uri.getQueryParameter("language"), uri.getQueryParameter("year")));
                    if (path.equals("origlang")) return text(resolveAndCacheOrigLang(
                        uri.getQueryParameter("type"), uri.getQueryParameter("imdb")));
                    if (path.equals("prefetch")) {
                        handlePrefetchRequest(uri);
                        return text("ok");
                    }
                    if (path.equals("sites")) {
                        if (sitesJsonCache == null) sitesJsonCache = new JSONArray(MovieSources.directory()).toString();
                        return text(sitesJsonCache);
                    }
                    if (path.equals("activity/status")) return text(ActivityLog.statusJson());
                    if (path.equals("activity/set")) {
                        ActivityLog.setEnabled("1".equals(uri.getQueryParameter("on")));
                        return text(ActivityLog.statusJson());
                    }
                    if (path.equals("update/status")) {
                        return text(appUpdater != null ? appUpdater.statusJson() : "{}");
                    }
                    if (path.equals("update/check")) {
                        boolean force = "1".equals(uri.getQueryParameter("force"));
                        if (appUpdater != null) appUpdater.checkAsync(force);
                        return text(appUpdater != null ? appUpdater.statusJson() : "{}");
                    }
                    if (path.equals("update/install")) {
                        if (appUpdater != null) main.post(() -> appUpdater.startInstall(MainActivity.this));
                        return text(appUpdater != null ? appUpdater.statusJson() : "{}");
                    }
                    if (path.equals("auth/google")) {
                        try {
                            Intent authIntent = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(
                                "https://shayisuhjkpuulmouxju.supabase.co/auth/v1/authorize?provider=google&redirect_to=melora%3A%2F%2Fauth%2Fcallback"));
                            authIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(authIntent);
                            return text("{\"ok\":true}");
                        } catch (android.content.ActivityNotFoundException ex) {
                            return text("{\"ok\":false,\"error\":\"No browser app available to open Google sign-in.\"}");
                        }
                    }
                    if (path.equals("auth/pending")) {
                        String pending;
                        synchronized (this) {
                            pending = pendingOAuthSessionJson;
                            pendingOAuthSessionJson = null;
                        }
                        return text(pending != null ? pending : "null");
                    }
                } catch (IOException ignored) {}
                return text("");
            }
        });
        appUpdater = new AppUpdater(this, "android-mobile", json -> {
            if (library != null) library.evaluateJavascript("window.onUpdateState&&onUpdateState(" + json + ")", null);
        });
        library.loadUrl(MovieSources.HOME);
        main.postDelayed(() -> { if (appUpdater != null) appUpdater.checkAsync(false); }, 3500L);
        maybeHandleLaunchIntent(getIntent());
    }

    /** Records plays, failures and crashes for the people testing the app (see {@link ActivityLog}). */
    private void startActivityLog() {
        String version = "";
        try { version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception ignored) {}
        android.app.ActivityManager am = (android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE);
        android.app.ActivityManager.MemoryInfo ram = new android.app.ActivityManager.MemoryInfo();
        am.getMemoryInfo(ram);
        ActivityLog.init(new File(getFilesDir(), "activity"), "android-mobile",
            android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL,
            "Android " + android.os.Build.VERSION.RELEASE + " (API " + android.os.Build.VERSION.SDK_INT + ")", version);
        if (!crashHandlerSet) {
            crashHandlerSet = true;
            Thread.UncaughtExceptionHandler system = Thread.getDefaultUncaughtExceptionHandler();
            Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
                ActivityLog.crash(thread, error);
                if (system != null) system.uncaughtException(thread, error);
            });
        }
        ActivityLog.event("app_start", null, "ramMb", ram.totalMem / 1048576L, "freeMb", ram.availMem / 1048576L,
            "abi", android.os.Build.SUPPORTED_ABIS[0], "language", progress.getString("preferredLanguage", "Original"));
        BackendResolver.providerListener = (name, result, reason, streams, ms, prefetch) ->
            ActivityLog.event("provider", null, "provider", name, "result", result, "reason", reason,
                "streams", streams, "ms", ms, "prefetch", prefetch);
        if (android.os.Build.VERSION.SDK_INT >= 30) reportLastExit(am);
    }

    private static boolean crashHandlerSet;

    /** Android knows why the app last died (frozen, out of memory, native crash) even when the app could not say so. */
    @android.annotation.TargetApi(30)
    private void reportLastExit(android.app.ActivityManager am) {
        long seen = progress.getLong("lastExitSeen", 0L), newest = seen;
        for (android.app.ApplicationExitInfo exit : am.getHistoricalProcessExitReasons(null, 0, 5)) {
            if (exit.getTimestamp() <= seen) continue;
            newest = Math.max(newest, exit.getTimestamp());
            String why;
            switch (exit.getReason()) {
                case android.app.ApplicationExitInfo.REASON_ANR: why = "App froze (ANR)"; break;
                case android.app.ApplicationExitInfo.REASON_LOW_MEMORY: why = "Killed: device out of memory"; break;
                case android.app.ApplicationExitInfo.REASON_CRASH_NATIVE: why = "Native crash"; break;
                case android.app.ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE: why = "Killed: too many resources"; break;
                default: continue; // normal exits, and Java crashes the handler above already logged
            }
            // Low memory while in the background is Android tidying up, not a fault.
            boolean visible = exit.getImportance() <= android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE;
            String kind = visible || exit.getReason() != android.app.ApplicationExitInfo.REASON_LOW_MEMORY ? "crash" : "exit";
            ActivityLog.event(kind, why, "at", exit.getTimestamp(), "detail", exit.getDescription(), "visible", visible,
                "usedMb", exit.getRss() / 1024L);
        }
        if (newest > seen) progress.edit().putLong("lastExitSeen", newest).apply();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        maybeHandleLaunchIntent(intent);
    }

    private void maybeHandleLaunchIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        android.net.Uri data = intent.getData();
        if ("freedooom".equals(data.getScheme()) && "watch".equals(data.getHost())) {
            main.post(() -> handleWatchRequest(data, true));
            return;
        }
        if ("melora".equals(data.getScheme()) && "auth".equals(data.getHost())
                && (data.getPath() == null || data.getPath().isEmpty() || data.getPath().startsWith("/callback"))) {
            try {
                Map<String, String> params = new LinkedHashMap<>();
                for (String part : new String[]{ data.getEncodedQuery(), data.getEncodedFragment() }) {
                    if (part == null || part.isEmpty()) continue;
                    for (String pair : part.split("&")) {
                        int eq = pair.indexOf('=');
                        if (eq <= 0) continue;
                        String k = android.net.Uri.decode(pair.substring(0, eq));
                        String v = android.net.Uri.decode(pair.substring(eq + 1));
                        params.put(k, v);
                    }
                }
                JSONObject obj = new JSONObject();
                if (params.containsKey("access_token")) obj.put("access_token", params.get("access_token"));
                if (params.containsKey("refresh_token")) obj.put("refresh_token", params.get("refresh_token"));
                if (params.containsKey("token_type")) obj.put("token_type", params.get("token_type"));
                if (params.containsKey("expires_in")) {
                    try { obj.put("expires_in", Long.parseLong(params.get("expires_in"))); } catch (NumberFormatException ignored) {}
                }
                if (params.containsKey("error_description")) obj.put("error_description", params.get("error_description"));
                else if (params.containsKey("error")) obj.put("error", params.get("error"));
                final String json = obj.toString();
                synchronized (this) {
                    pendingOAuthSessionJson = json;
                }
                main.post(() -> {
                    if (library != null) {
                        library.evaluateJavascript("window.meloraReceiveOAuthSession && window.meloraReceiveOAuthSession(" + json + ")", null);
                    }
                });
            } catch (Exception ignored) {}
        }
    }

    private void handlePrefetchRequest(android.net.Uri uri) {
        awaitStartupInit();
        if (backendResolver == null || nativePlayer != null || resolverOverlay != null) return;
        String mediaType = uri.getQueryParameter("type");
        if (!"series".equalsIgnoreCase(mediaType)) mediaType = "movie";
        String id = MediaIdentity.cleanTmdb(uri.getQueryParameter("id"));
        String imdb = MediaIdentity.cleanImdb(uri.getQueryParameter("imdb"));
        String title = uri.getQueryParameter("title");
        String year = uri.getQueryParameter("year");
        int season = parseIntParam(uri.getQueryParameter("season"), 0);
        int episode = parseIntParam(uri.getQueryParameter("episode"), 0);
        String langParam = uri.getQueryParameter("lang");
        String reqLang = (langParam != null && !langParam.isEmpty() && langParam.length() <= 24) ? langParam : preferredLanguage;
        String origParam = uri.getQueryParameter("origLang");
        String canonOrig = StreamSniffer.canonicalLanguage(origParam);
        if (canonOrig == null && !imdb.isEmpty()) {
            canonOrig = StreamSniffer.canonicalLanguage(progress.getString("origlang_" + imdb, ""));
        }
        if (imdb.isEmpty() && (title == null || title.trim().isEmpty())) return;
        MediaIdentity prefetchId = new MediaIdentity(
            mediaType, imdb, id, title != null ? title : "", year != null ? year : "",
            uri.getQueryParameter("edition"), season, episode, canonOrig != null ? canonOrig : "", reqLang,
            MediaIdentity.parseRuntimeMinutes(uri.getQueryParameter("runtime")));
        backendResolver.prefetch(prefetchId);
        Log.i(TAG, "Predictive 4K prefetch started for " + prefetchId.displayTitle() + " (" + reqLang + ")");
    }

    private String handleRecommendationsRequest(android.net.Uri uri) {
        awaitStartupInit();
        if (catalogRecommender == null) return "{}";
        boolean allowNet = "live".equalsIgnoreCase(uri.getQueryParameter("mode"));
        String posJson = progress.getString("positions", "{}");
        String savedJson = progress.getString("savedList", "[]");
        String eventsJson = progress.getString("recEvents", "[]");
        CatalogRecommender.FeedPayload payload = catalogRecommender.recommendWithJson(
            posJson, savedJson, eventsJson, preferredLanguage, allowNet);
        RecommendationEngine.HomeFeed feed = payload.feed;
        Log.i(TAG, "ML RecSys mode=" + (allowNet ? "live" : "fast")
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

    private String handleSimilarRequest(android.net.Uri uri) {
        awaitStartupInit();
        boolean wantSections = "1".equals(uri.getQueryParameter("sections"));
        if (catalogRecommender == null) return wantSections ? "{\"similar\":[],\"explore\":[],\"exploreTitle\":\"\"}" : "[]";
        String type = uri.getQueryParameter("type");
        String imdb = uri.getQueryParameter("imdb");
        String id = uri.getQueryParameter("id");
        String title = uri.getQueryParameter("title");
        String genresHint = uri.getQueryParameter("genres");
        String yearHint = uri.getQueryParameter("year");
        String langHint = uri.getQueryParameter("lang");
        int refreshEpoch = Math.max(0, parseIntParam(uri.getQueryParameter("refresh"), 0));
        int limit = Math.max(6, Math.min(18, parseIntParam(uri.getQueryParameter("limit"), wantSections ? 14 : 10)));
        java.util.Set<String> exclude = CatalogRecommender.parseExcludeKeys(uri.getQueryParameter("exclude"));
        String posJson = progress.getString("positions", "{}");
        String savedJson = progress.getString("savedList", "[]");
        String eventsJson = progress.getString("recEvents", "[]");
        RecommendationEngine.SimilarSections sections = catalogRecommender.similarSections(
            type, imdb, id, title, genresHint, yearHint, langHint,
            posJson, savedJson, eventsJson, preferredLanguage, limit, wantSections ? 14 : 0,
            exclude, refreshEpoch, true);
        if (wantSections) return MiniJson.stringify(sections.toJsonMap());
        return MiniJson.stringify(sections.toJsonMap().get("similar"));
    }

    /** Returns the deduplicated live multi-provider catalog pool as a JSON array. */
    private String handleCatalogPoolRequest(android.net.Uri uri) {
        awaitStartupInit();
        if (catalogRecommender == null) return "[]";
        boolean allowNet = "live".equalsIgnoreCase(uri.getQueryParameter("mode"));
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
            Log.w(TAG, "catalog/pool failed", e);
            return "[]";
        }
    }

    private void handleRecEventRequest(android.net.Uri uri) {
        String action = uri.getQueryParameter("action");
        if (action == null || action.isEmpty()) return;
        String type = "series".equalsIgnoreCase(uri.getQueryParameter("type")) ? "series" : "movie";
        String imdb = MediaIdentity.cleanImdb(uri.getQueryParameter("imdb"));
        String tmdb = MediaIdentity.cleanTmdb(uri.getQueryParameter("id"));
        String rawId = uri.getQueryParameter("rawId");
        String title = uri.getQueryParameter("title");
        String year = uri.getQueryParameter("year");
        String lang = uri.getQueryParameter("lang");
        String genres = uri.getQueryParameter("genres");
        String rating = uri.getQueryParameter("rating");
        String poster = uri.getQueryParameter("poster");
        String background = uri.getQueryParameter("background");
        String country = uri.getQueryParameter("country");
        String director = uri.getQueryParameter("director");
        String cast = uri.getQueryParameter("cast");
        recordRecSignal(action, type, imdb, tmdb, rawId, title, year, lang, genres, rating, poster, background, country, director, cast);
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
            try {
                JSONArray events = new JSONArray(progress.getString("recEvents", "[]"));
                JSONArray next = new JSONArray();
                for (int i = 0; i < events.length(); i++) {
                    JSONObject ev = events.optJSONObject(i);
                    if (ev == null) continue;
                    String evId = ev.optString("id", "");
                    String evImdb = ev.optString("imdb", "");
                    String evAction = ev.optString("action", "");
                    boolean same = (!cleanImdb.isEmpty() && cleanImdb.equals(evImdb)) || key.equals(evId);
                    // Drop stale duplicate of same action, or drop prior save on unsave, or drop dismiss on explicit play/save
                    if (same && (action.equals(evAction)
                            || ("unsave".equals(action) && "save".equals(evAction))
                            || (("play".equals(action) || "save".equals(action)) && "dismiss".equals(evAction)))) {
                        continue;
                    }
                    next.put(ev);
                }
                if (!"unsave".equals(action)) {
                    JSONObject rec = new JSONObject();
                    rec.put("action", action);
                    rec.put("type", "series".equalsIgnoreCase(type) ? "series" : "movie");
                    rec.put("id", key);
                    if (!cleanImdb.isEmpty()) rec.put("imdb", cleanImdb);
                    if (!cleanTmdb.isEmpty()) rec.put("tmdb", cleanTmdb);
                    rec.put("ts", System.currentTimeMillis());
                    if (title != null && !title.isEmpty()) {
                        JSONObject meta = new JSONObject();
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
                    next.put(rec);
                }
                // Keep bounded ring buffer of latest 250 signals
                JSONArray trimmed = new JSONArray();
                int start = Math.max(0, next.length() - 250);
                for (int i = start; i < next.length(); i++) trimmed.put(next.get(i));
                SharedPreferences.Editor ed = progress.edit().putString("recEvents", trimmed.toString());
                if ("save".equals(action) || "unsave".equals(action)) {
                    JSONArray savedArr = new JSONArray(progress.getString("savedList", "[]"));
                    JSONArray nextSaved = new JSONArray();
                    for (int i = 0; i < savedArr.length(); i++) {
                        JSONObject so = savedArr.optJSONObject(i);
                        if (so == null) continue;
                        String sId = so.optString("id", "");
                        String sImdb = so.optString("imdb_id", "");
                        boolean match = (!cleanImdb.isEmpty() && cleanImdb.equals(sImdb)) || key.equals(sId);
                        if (!match) nextSaved.put(so);
                    }
                    if ("save".equals(action)) {
                        JSONObject sm = new JSONObject();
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
                        nextSaved.put(sm);
                    }
                    ed.putString("savedList", nextSaved.toString());
                }
                ed.apply();
                Log.i(TAG, "ML signal recorded: action=" + action + " key=" + key + " title=" + title);
            } catch (org.json.JSONException ignored) {}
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

    private boolean libraryPaused;

    private void pauseLibraryWebView() {
        if (library != null) {
            library.setVisibility(View.GONE);
            if (!libraryPaused) {
                libraryPaused = true;
                library.onPause();
            }
        }
    }

    private void resumeLibraryWebView() {
        if (library != null) {
            if (libraryPaused) {
                libraryPaused = false;
                library.onResume();
            }
            library.setVisibility(View.VISIBLE);
            library.requestFocus();
        }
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

    private static String sanitizeDeepLinkText(String raw, int maxLen) {
        if (raw == null) return "";
        String cleaned = raw.replaceAll("[\\p{Cntrl}]", " ").trim();
        return cleaned.length() > maxLen ? cleaned.substring(0, maxLen) : cleaned;
    }

    private static String sanitizeHttpsUrl(String raw, int maxLen) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        if (trimmed.length() > maxLen) return "";
        if (!trimmed.regionMatches(true, 0, "https://", 0, 8)) return "";
        android.net.Uri parsed = android.net.Uri.parse(trimmed);
        String host = parsed.getHost();
        return host != null && !host.isEmpty() && parsed.getUserInfo() == null ? trimmed : "";
    }

    private void handleWatchRequest(android.net.Uri uri, boolean fromExternalIntent) {
        awaitStartupInit();
        String site = uri.getQueryParameter("site");
        String mediaType = uri.getQueryParameter("type");
        if (!"series".equalsIgnoreCase(mediaType)) mediaType = "movie";
        String id = uri.getQueryParameter("id");
        String imdb = uri.getQueryParameter("imdb");
        String title = sanitizeDeepLinkText(uri.getQueryParameter("title"), 200);
        String year = sanitizeDeepLinkText(uri.getQueryParameter("year"), 16);
        String edition = sanitizeDeepLinkText(uri.getQueryParameter("edition"), 64);
        int season = parseIntParam(uri.getQueryParameter("season"), 0);
        int episode = parseIntParam(uri.getQueryParameter("episode"), 0);
        String secs = uri.getQueryParameter("seconds");
        String langParam = uri.getQueryParameter("lang");
        String origParam = uri.getQueryParameter("origLang");
        String nextLabel = sanitizeDeepLinkText(uri.getQueryParameter("nextLabel"), 120);
        int nextSeason = parseIntParam(uri.getQueryParameter("nextSeason"), 0);
        int nextEpisode = parseIntParam(uri.getQueryParameter("nextEpisode"), 0);
        String poster = sanitizeHttpsUrl(uri.getQueryParameter("poster"), 512);
        String background = sanitizeHttpsUrl(uri.getQueryParameter("background"), 512);

        if (!fromExternalIntent && langParam != null && !langParam.isEmpty() && langParam.length() <= 24) {
            preferredLanguage = langParam;
            progress.edit().putString("preferredLanguage", langParam).apply();
        }

        String canonOrig = StreamSniffer.canonicalLanguage(origParam);
        if (canonOrig == null && imdb != null && !imdb.isEmpty()) {
            String cachedOrig = progress.getString("origlang_" + MediaIdentity.cleanImdb(imdb), "");
            canonOrig = StreamSniffer.canonicalLanguage(cachedOrig);
        }
        manualLanguage = null;
        currentOriginalLanguage = canonOrig != null ? canonOrig : "";
        currentAudioNotice = null;
        currentTmdbId = MediaIdentity.cleanTmdb(id);
        currentImdbId = MediaIdentity.cleanImdb(imdb);
        currentMovieTitle = title;
        currentYear = year;
        currentPoster = poster;
        currentBackground = background;
        currentNextLabel = nextLabel;
        currentNextSeason = nextSeason;
        currentNextEpisode = nextEpisode;
        currentResumeMs = secs != null && secs.matches("[0-9]{1,6}") ? Long.parseLong(secs) * 1000L : 0L;
        currentIdentity = new MediaIdentity(
            mediaType, currentImdbId, currentTmdbId, currentMovieTitle, currentYear,
            edition, season, episode, currentOriginalLanguage, preferredLanguage,
            MediaIdentity.parseRuntimeMinutes(uri.getQueryParameter("runtime")));
        currentMovieId = currentIdentity.progressKey();
        autoFallbackCount = 0;
        refreshedExpiredSession = false;
        deviceFailed4kDecode = false;
        deviceUnsupportedDolbyAudio = false;
        playPressedElapsedMs = SystemClock.uptimeMillis();
        ActivityLog.play("title", currentMovieTitle, "year", currentYear, "type", mediaType, "imdb", currentImdbId,
            "tmdb", currentTmdbId, "season", season, "episode", episode, "language", preferredLanguage,
            "original", currentOriginalLanguage, "site", site == null || site.isEmpty() ? "Auto" : site,
            "resume", currentResumeMs / 1000L);
        recordRecSignal("play", mediaType, currentImdbId, currentTmdbId, currentMovieId,
            currentMovieTitle, currentYear, currentOriginalLanguage, "", "", currentPoster, currentBackground);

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
            library.evaluateJavascript("restoreSource(true)", null);
        }
    }

    private static int parseIntParam(String raw, int def) {
        if (raw == null || !raw.matches("[0-9]{1,5}")) return def;
        try { return Integer.parseInt(raw); } catch (NumberFormatException e) { return def; }
    }

    private String readAssetText(String name) throws IOException {
        try (InputStream in = getAssets().open(name);
             java.util.Scanner scanner = new java.util.Scanner(in, "UTF-8")) {
            return scanner.useDelimiter("\\A").next();
        }
    }

    private volatile String providersJsonCache;
    private volatile String sitesJsonCache;

    WebResourceResponse asset(String path, String type) throws IOException {
        WebResourceResponse r = new WebResourceResponse(type, null, getAssets().open(path));
        if (path.startsWith("art/") || path.startsWith("fonts/") || path.endsWith(".woff2")) {
            r.setResponseHeaders(java.util.Collections.singletonMap("Cache-Control", "public, max-age=31536000, immutable"));
        }
        return r;
    }

    WebResourceResponse text(String value) {
        return new WebResourceResponse("text/plain", "utf-8",
            new ByteArrayInputStream(value.getBytes(StandardCharsets.UTF_8)));
    }

    WebView browser() {
        WebView v = new WebView(this);
        v.setBackgroundColor(0xff000000);
        v.getSettings().setJavaScriptEnabled(true);
        v.getSettings().setDomStorageEnabled(true);
        v.getSettings().setAllowFileAccess(false);
        v.getSettings().setAllowContentAccess(false);
        v.getSettings().setMediaPlaybackRequiresUserGesture(false);
        root.addView(v);
        v.requestFocus();
        return v;
    }

    private void playNative(android.net.Uri uri) {
        awaitStartupInit();
        if (direct == null) return;
        String id = uri.getLastPathSegment();
        String seconds = uri.getQueryParameter("seconds");
        long resume = seconds != null && seconds.matches("[0-9]{1,6}") ? Long.parseLong(seconds) * 1000L : 0L;
        for (int i = 0; i < direct.length(); i++) {
            JSONObject movie = direct.optJSONObject(i);
            if (movie == null || !movie.optString("id").equals(id)) continue;
            stopPlayer();
            currentIdentity = new MediaIdentity("movie", movie.optString("id"), movie.optString("moviedb_id"),
                movie.optString("name"), movie.optString("releaseInfo"), "", 0, 0, "English", preferredLanguage);
            currentMovieId = movie.optString("id");
            currentMovieTitle = movie.optString("name");
            currentPoster = movie.optString("poster");
            currentBackground = movie.optString("background");
            currentYear = movie.optString("releaseInfo");
            ActivityLog.play("title", currentMovieTitle, "year", currentYear, "type", "movie", "imdb", currentMovieId,
                "season", 0, "episode", 0, "language", preferredLanguage, "site", "Direct", "resume", resume / 1000L);
            currentNextLabel = "";
            pauseLibraryWebView();
            long now = SystemClock.uptimeMillis();
            controls = new PlayerControls(this, movie.optString("name"), command -> nativePlayer.control(command));
            String streamUrl = movie.optString("stream");
            try {
                JSONObject payload = new JSONObject(movie.toString())
                    .put("hls", StreamSniffer.isHls(streamUrl))
                    .put("dash", StreamSniffer.isDash(streamUrl));
                nativePlayer = new NativePlayer(this, controls, payload, resume, Collections.emptyMap(),
                    preferredLanguage, "English", Collections.emptyList(), null,
                    StreamSniffer.AudioEvidence.CONFIRMED, currentIdentity.canonicalTitleId(),
                    providerHealth.manualAudioOverride(currentIdentity.canonicalTitleId()),
                    "", ++activeAttemptId, now, now, true);
                root.addView(nativePlayer);
                root.addView(controls);
                nativePlayer.start();
                enterPlaybackMode();
            } catch (org.json.JSONException ignored) {}
            return;
        }
    }

    private void showResolverOverlay(String titleText) {
        hideResolverOverlay();
        TvUi.Loading loading = new TvUi.Loading(this, titleText, "Starting playback…");
        resolverOverlay = loading;
        resolverLoading = loading;
        loading.cancel.setOnClickListener(v -> onBackPressed());
        loading.playNow.setOnClickListener(v -> { if (backendResolver != null) backendResolver.playBestNow(); });
        resolverStatus = loading.status;
        resolverDetail = loading.detail;
        resolverHint = loading.hint;
        root.addView(resolverOverlay, new FrameLayout.LayoutParams(-1, -1));
        resolverOverlay.requestFocus();
    }

    private void hideResolverOverlay() {
        if (resolverOverlay != null) {
            root.removeView(resolverOverlay);
            resolverOverlay = null;
            resolverLoading = null;
            resolverStatus = null;
            resolverDetail = null;
            resolverHint = null;
        }
    }

    /** Primary Play path: pure direct HTTP backends via BackendResolver (NO WebViews, 1-3s warm / 3-6s cold / <=15s alternatives). */
    private void startDirectBackendResolve(MediaIdentity identity) {
        stopPlayer();
        fromDirectory = false;
        library.setVisibility(View.GONE);
        showResolverOverlay(identity.displayTitle());

        long attemptId = backendResolver.start(identity, new BackendResolver.Listener() {
            @Override public void onProgress(BackendResolver.Progress p) {
                main.post(() -> {
                    if (p.attemptId != activeAttemptId || resolverOverlay == null) return;
                    if (resolverStatus != null) resolverStatus.setText(p.headline);
                    if (resolverDetail != null) resolverDetail.setText(p.detail);
                    if (resolverLoading != null) resolverLoading.setCanPlayNow(p.candidateCount > 0);
                });
            }

            @Override public void onComplete(BackendResolver.Outcome outcome) {
                main.post(() -> {
                    if (outcome.attemptId != activeAttemptId) return;
                    if (outcome.needsExtendedSearch()) {
                        // One bounded pass includes providers skipped by cooldown or a slow first listing.
                        if (resolverStatus != null) resolverStatus.setText("Checking audio & video quality…");
                        if (resolverDetail != null) resolverDetail.setText("Checking for best quality & audio…");
                        if (resolverLoading != null) resolverLoading.setCanPlayNow(false);
                        backendResolver.refresh(identity, outcome.streams, outcome.subtitles, new BackendResolver.Listener() {
                            @Override public void onProgress(BackendResolver.Progress p) {}
                            @Override public void onComplete(BackendResolver.Outcome extended) {
                                main.post(() -> {
                                    if (outcome.attemptId != activeAttemptId || identity != currentIdentity) return;
                                    handleBackendOutcome(extended, true);
                                });
                            }
                        });
                    } else {
                        handleBackendOutcome(outcome, false);
                    }
                });
            }
        });
        activeAttemptId = attemptId;
    }

    private String playbackLanguage() {
        return manualLanguage == null ? preferredLanguage : manualLanguage;
    }

    private void handleBackendOutcome(BackendResolver.Outcome outcome, boolean extended) {
        hideResolverOverlay();
        backendPickedElapsedMs = SystemClock.uptimeMillis();
        currentWarmHit = outcome.warmHit;
        detectedLanguages.addAll(outcome.availableLanguages);
        Log.i(TAG, "Telemetry attempt=" + outcome.attemptId + " resolveMs=" + outcome.elapsedMs
            + " warm=" + outcome.warmHit + " streams=" + outcome.streams.size()
            + " subs=" + outcome.subtitles.size() + " evidence=" + outcome.topEvidence
            + " fallback=" + outcome.languageFallback);

        List<StreamSniffer.StreamInfo> queue = StreamSniffer.playbackQueue(outcome.streams, playbackLanguage(), currentOriginalLanguage);
        List<String> best = new ArrayList<>();
        for (StreamSniffer.StreamInfo s : outcome.streams) {
            if (best.size() < 6) {
                int idx = best.size() + 1;
                best.add("Source " + idx + " · " + s.displayBadge(playbackLanguage()));
            }
        }
        ActivityLog.event("resolve", null, "ms", outcome.elapsedMs, "warm", outcome.warmHit, "extended", extended,
            "found", outcome.streams.size(), "playable", queue.size(), "best", best,
            "languages", outcome.availableLanguages, "details", outcome.searchDetails.trim());
        if (queue.isEmpty()) {
            String reason = noMatchingSource();
            for (StreamSniffer.StreamInfo s : outcome.streams) {
                String codec = s.undecodableCodec(StreamSniffer.wantedLanguage(playbackLanguage(), currentOriginalLanguage));
                if (!codec.isEmpty()) {
                    reason += "\nAn audio track uses unsupported " + codec + ".";
                    break;
                }
            }
            returnToLibraryWithAlternatives(reason, outcome.availableLanguages, false);
            return;
        }
        sniffedStreams.clear();
        sniffedStreams.addAll(queue);
        sniffedSubs.clear();
        sniffedSubs.addAll(outcome.subtitles);
        activeStreamIndex = 0;
        StreamSniffer.StreamInfo top = queue.get(0);
        currentAudioNotice = null;
        if (!top.siteName.isEmpty()) currentSiteName = top.siteName;
        startNativeFromSniffed(top);
        // A fast UHD winner can cut discovery short. Fill out Sources without blocking startup.
        if (!extended) refreshDirectSources(false, outcome.completedProviders);
    }

    private String noMatchingSource() {
        String language = StreamSniffer.wantedLanguage(playbackLanguage(), currentOriginalLanguage);
        return "No playable 1080p or 4K stream with "
            + (language.isEmpty() ? "matching" : language) + " audio is ready right now.";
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
        ActivityLog.problem("failed", reason, "shown", title, "position", currentResumeMs / 1000L);
        activeDialog = TvUi.choices(this, title, reason, options.toArray(new String[0]), -1, which -> {
                String choice = options.get(which);
                ActivityLog.event("choice", choice);
                if (choice.startsWith("Retry")) {
                    if (currentIdentity != null) startDirectBackendResolve(currentIdentity);
                } else if (choice.startsWith("Try extended")) {
                    startOptInWebSearch(null);
                } else {
                    resumeLibraryWebView();
                    library.evaluateJavascript("restoreSource(false)", null);
                }
            }, () -> {
                resumeLibraryWebView();
                library.evaluateJavascript("restoreSource(false)", null);
            });
    }

    private void dismissDialog() {
        if (activeDialog != null) {
            try { activeDialog.dismiss(); } catch (Exception ignored) {}
            activeDialog = null;
        }
    }

    private void startOptInWebSearch(String firstSite) {
        if (currentTmdbId.isEmpty()) {
            resumeLibraryWebView();
            library.evaluateJavascript("restoreSource(true)", null);
            return;
        }
        List<String> probeSites = buildSiteList(firstSite);
        // Limit opt-in web scan to top 6 embeds so it stays responsive on 2 GB TVs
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
        library.setVisibility(View.GONE);
        AutoStreamPicker picker = new AutoStreamPicker(
            this, root, remoteScript, currentTmdbId, currentMovieTitle, playbackLanguage(),
            currentOriginalLanguage, sites, scanAllSites,
            new AutoStreamPicker.Callback() {
                @Override public void onPicked(List<StreamSniffer.StreamInfo> streams,
                                               List<StreamSniffer.SubtitleTrack> subs,
                                               String resolvedOriginalLanguage,
                                               String audioFallbackNotice) {
                    if (autoPicker == null) return;
                    autoPicker = null;
                    if (resolvedOriginalLanguage != null && !resolvedOriginalLanguage.isEmpty()) {
                        currentOriginalLanguage = resolvedOriginalLanguage;
                    }
                    currentAudioNotice = null;
                    streams = StreamSniffer.playbackQueue(streams, playbackLanguage(), currentOriginalLanguage);
                    if (streams.isEmpty()) {
                        returnToLibraryWithAlternatives(noMatchingSource(),
                            Collections.emptyList(), false);
                        return;
                    }
                    sniffedStreams.clear();
                    sniffedStreams.addAll(streams);
                    sniffedSubs.clear();
                    sniffedSubs.addAll(subs);
                    activeStreamIndex = 0;
                    StreamSniffer.StreamInfo winner = sniffedStreams.get(0);
                    if (!winner.siteName.isEmpty()) currentSiteName = winner.siteName;
                    if (!winner.pageUrl.isEmpty()) currentSiteUrl = winner.pageUrl;
                    fallbackQueue.remove(currentSiteName);
                    startNativeFromSniffed(winner);
                }

                @Override public void onFallback(String siteName, String siteUrl) {
                    if (autoPicker == null) return;
                    autoPicker = null;
                    returnToLibraryWithAlternatives("No direct stream is currently available for this title.",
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
            android.widget.Toast.makeText(this, "Trying another stream…", android.widget.Toast.LENGTH_SHORT).show();
            openSite(nextUrl, false, false);
            return true;
        }
        return false;
    }

    private JSONArray buildSourceLabels() {
        JSONArray arr = new JSONArray();
        for (int i = 0; i < sniffedStreams.size(); i++) {
            StreamSniffer.StreamInfo s = sniffedStreams.get(i);
            if (!s.audioHintOnly) {
                for (String lang : s.audioLanguages) {
                    String name = StreamSniffer.canonicalLanguage(lang);
                    if (name != null) detectedLanguages.add(name);
                }
            }
            arr.put(s.sourceLabel(playbackLanguage(), currentOriginalLanguage));
        }
        arr.put("Check for higher quality");
        arr.put("Wrong audio? Try next stream");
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
        refreshPending = true;
        if (manual) nativePlayer.showNotice("Checking audio & quality…", 2500L);
        backendResolver.refresh(identity, sniffedStreams, sniffedSubs, completed, new BackendResolver.Listener() {
            @Override public void onProgress(BackendResolver.Progress progress) {
                if (progress == null || progress.streams.isEmpty()) return;
                main.post(() -> {
                    if (identity != currentIdentity || attempt != activeAttemptId || version != refreshVersion) return;
                    if (!sniffedNativeActive || waitingForAlternatives) return;
                    applySourceRanking(progress.streams, false, true);
                });
            }
            @Override public void onComplete(BackendResolver.Outcome result) {
                main.post(() -> {
                    if (identity != currentIdentity || attempt != activeAttemptId || version != refreshVersion) return;
                    refreshPending = false;
                    detectedLanguages.addAll(result.availableLanguages);
                    if (!sniffedNativeActive) return;
                    sniffedSubs.clear();
                    sniffedSubs.addAll(result.subtitles);
                    if (waitingForAlternatives) {
                        waitingForAlternatives = false;
                        hideResolverOverlay();
                        List<StreamSniffer.StreamInfo> queue = StreamSniffer.playbackQueue(
                            result.streams, playbackLanguage(), currentOriginalLanguage);
                        queue.removeIf(s -> !isAudioCompatibleForFailover(s));
                        sniffedStreams.clear();
                        sniffedStreams.addAll(queue);
                        activeStreamIndex = -1;
                        failoverToNextCompatibleOrDialog();
                    } else {
                        applySourceRanking(result.streams, manual, false);
                    }
                });
            }
        });
    }

    // The active source is identified by URL, never by its old position in a refreshed list.
    private void applySourceRanking(List<StreamSniffer.StreamInfo> candidates, boolean manual) {
        applySourceRanking(candidates, manual, false);
    }

    private void applySourceRanking(List<StreamSniffer.StreamInfo> candidates, boolean manual, boolean liveProgress) {
        if (nativePlayer == null || !sniffedNativeActive || activeStreamIndex < 0 || activeStreamIndex >= sniffedStreams.size()) return;
        StreamSniffer.StreamInfo playing = sniffedStreams.get(activeStreamIndex);
        boolean rendered = nativePlayer.hasRenderedFirstFrame();
        if (rendered) {
            playing = nativePlayer.observedSource(playing);
            if (!playing.seekable) unseekableDuringPlayback.add(playing.url);
        }
        List<StreamSniffer.StreamInfo> available = new ArrayList<>();
        available.add(playing);
        for (StreamSniffer.StreamInfo s : candidates) {
            if (s.url.equals(playing.url) || providerHealth.isUrlDead(s.url) || rejectedThisSession.contains(s.url)) continue;
            if (currentIdentity != null && providerHealth.isMislabeledAudio(currentIdentity.canonicalTitleId(), s.url)) continue;
            available.add(unseekableDuringPlayback.contains(s.url) ? s.withSeekable(false) : s);
        }
        List<StreamSniffer.StreamInfo> queue = StreamSniffer.playbackQueue(available, playbackLanguage(), currentOriginalLanguage);
        if (!queue.contains(playing)) queue.add(playing);
        sniffedStreams.clear();
        sniffedStreams.addAll(queue);
        activeStreamIndex = sniffedStreams.indexOf(playing);
        refreshSourcesInNative();
        StreamSniffer.StreamInfo best = sniffedStreams.get(0);
        if (!best.improvesPlayback(playing, playbackLanguage(), currentOriginalLanguage)
                || (best.isVerified4K() && deviceFailed4kDecode)
                || !isAudioCompatibleForFailover(best)) {
            if (manual && !liveProgress) nativePlayer.showNotice("Checked · " + sniffedStreams.size() + " streams ready", 3500L);
            return;
        }
        if (best.url.equals(notifiedUpgradeUrl) && !manual) return;
        notifiedUpgradeUrl = best.url;
        String msg = (!playing.isVerified4K() && best.isVerified4K() && best.seekable)
            ? ("4K seekable ready · Tap Streams (" + best.displayBadge(playbackLanguage()) + ")")
            : ("Better quality ready · Tap Streams (" + best.displayBadge(playbackLanguage()) + ")");
        nativePlayer.showNotice(msg, 9000L);
    }

    // The menu may stay open while the provider order changes. Bind selections to the
    // displayed URLs and actions so a refresh cannot turn a click into the wrong movie stream.
    java.util.function.IntConsumer sourcePicker() {
        List<StreamSniffer.StreamInfo> shown = new ArrayList<>(sniffedStreams);
        NativePlayer owner = nativePlayer;
        return index -> {
            if (owner == null || owner != nativePlayer || index < 0) return;
            if (index >= shown.size()) {
                selectSource(sniffedStreams.size() + index - shown.size());
                return;
            }
            String url = shown.get(index).url;
            for (int i = 0; i < sniffedStreams.size(); i++) {
                if (url.equals(sniffedStreams.get(i).url)) {
                    selectSource(i);
                    return;
                }
            }
            owner.showNotice("That stream is no longer available", 3500L);
        };
    }

    private void switchSource(int index, String notice) {
        long pos = nativePlayer.currentPositionMs();
        currentResumeMs = nativePlayer.hasRenderedFirstFrame() && nativePlayer.isSeekable()
            ? pos : Math.max(pos, currentResumeMs);
        activeStreamIndex = index;
        StreamSniffer.StreamInfo chosen = sniffedStreams.get(index);
        if (!chosen.siteName.isEmpty()) currentSiteName = chosen.siteName;
        if (!chosen.pageUrl.isEmpty()) currentSiteUrl = chosen.pageUrl;
        teardownNativeOnly();
        currentAudioNotice = notice;
        startNativeFromSniffed(chosen);
    }

    private void refreshSourcesInNative() {
        if (nativePlayer != null && sniffedNativeActive) {
            nativePlayer.setSources(buildSourceLabels(), activeStreamIndex, String.join(", ", detectedLanguages));
        }
    }

    void selectSource(int index) {
        if (!sniffedNativeActive) return;
        int streamCount = sniffedStreams.size();
        if (index >= 0 && index < streamCount) {
            sourcePinned = true;
            if (index != activeStreamIndex) {
                if (isAudioCompatibleForFailover(sniffedStreams.get(index))) switchSource(index, null);
                else if (nativePlayer != null) nativePlayer.showNotice("Stream unavailable · Check for higher quality", 3000L);
            }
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
                String titleId = currentIdentity != null ? currentIdentity.canonicalTitleId() : currentMovieId;
                providerHealth.flagMislabeledAudio(titleId, flagged.url);
                ActivityLog.problem("wrong_audio", "Viewer said the audio is wrong", "server", flagged.siteName,
                    "badge", flagged.displayBadge(playbackLanguage()), "position", pos / 1000L);
                if (currentIdentity != null) {
                    providerHealth.forgetWinner(currentIdentity.rememberedKey());
                    persistProviderState();
                }
            }
            int nextIdx = findNextCompatibleStreamIndex();
            if (nextIdx >= 0) {
                activeStreamIndex = nextIdx;
                StreamSniffer.StreamInfo next = sniffedStreams.get(nextIdx);
                teardownNativeOnly();
                currentAudioNotice = "Flagged audio mismatch · Switched to " + next.displayBadge(playbackLanguage());
                startNativeFromSniffed(next);
            } else {
                android.widget.Toast.makeText(this, "Trying another stream…", android.widget.Toast.LENGTH_SHORT).show();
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
            if (player != null) {
                preferWebPlayer = true;
                sniffedNativeActive = false;
                teardownNativeOnly();
                player.setVisibility(View.VISIBLE);
                player.onResume();
                player.requestFocus();
            } else if (!currentTmdbId.isEmpty()) {
                String manualUrl = !currentSiteUrl.isEmpty() && MovieSources.allowed(currentSiteUrl)
                    ? currentSiteUrl
                    : MovieSources.watchUrl("LE MOVIE", currentTmdbId, currentMovieTitle);
                if (MovieSources.allowed(manualUrl)) openSite(manualUrl, false, true);
            }
        }
    }

    private void teardownNativeOnly() {
        if (controls != null) {
            controls.dispose();
            root.removeView(controls);
            controls = null;
        }
        if (nativePlayer != null) {
            NativePlayer old = nativePlayer;
            nativePlayer = null;
            root.removeView(old);
            old.release();
        }
    }

    private void onStreamSniffed(WebView p, StreamSniffer.StreamInfo info) {
        if (player != p || info == null) return;
        StreamSniffer.StreamInfo tagged = info.siteName.isEmpty() ? info.withSite(currentSiteName, currentSiteUrl) : info;
        List<StreamSniffer.StreamInfo> candidates = new ArrayList<>(sniffedStreams);
        candidates.add(tagged);
        if (nativePlayer != null && sniffedNativeActive) {
            applySourceRanking(candidates, false);
            return;
        }
        List<StreamSniffer.StreamInfo> queue = StreamSniffer.playbackQueue(candidates, playbackLanguage(), currentOriginalLanguage);
        if (queue.isEmpty() || preferWebPlayer || nativePlayer != null) return;
        sniffedStreams.clear();
        sniffedStreams.addAll(queue);
        activeStreamIndex = 0;
        StreamSniffer.StreamInfo winner = queue.get(0);
        currentAudioNotice = null;
        startNativeFromSniffed(winner);
    }

    private void startNativeFromSniffed(StreamSniffer.StreamInfo info) {
        if (nativePlayer != null || info == null) return;
        try {
            String displayTitle = currentIdentity != null ? currentIdentity.displayTitle() : currentMovieTitle;
            JSONObject movie = new JSONObject()
                .put("id", currentMovieId.isEmpty() ? info.url : currentMovieId)
                .put("name", displayTitle.isEmpty() ? currentSiteName : displayTitle)
                .put("stream", info.url)
                .put("hls", info.hls)
                .put("dash", info.dash)
                .put("seekable", info.seekable)
                .put("strictPlayback", true);
            sniffedNativeActive = true;
            pauseLibraryWebView();
            stopHoverKeepAlive();
            closeFull();
            if (pointer != null) pointer.hidePointer();
            if (player != null) {
                player.removeCallbacks(mediaPoll);
                player.onPause();
                player.setVisibility(View.GONE);
            }
            StreamSniffer.AudioEvidence evidence = info.audioEvidence(playbackLanguage(), currentOriginalLanguage);
            String sourceTag = !info.siteName.isEmpty() ? info.siteName : currentSiteName;
            String titleLine = displayTitle.isEmpty() ? sourceTag : (displayTitle + "  ·  " + sourceTag);
            String titleId = currentIdentity != null ? currentIdentity.canonicalTitleId() : currentMovieId;
            String savedManual = providerHealth.manualAudioOverride(titleId);
            controls = new PlayerControls(this, titleLine, command -> nativePlayer.control(command));
            nativePlayer = new NativePlayer(
                this, controls, movie, currentResumeMs, info.headers,
                playbackLanguage(), currentOriginalLanguage, new ArrayList<>(sniffedSubs),
                currentAudioNotice, evidence, titleId, savedManual, currentNextLabel,
                activeAttemptId, playPressedElapsedMs, backendPickedElapsedMs, currentWarmHit);
            nativePlayer.setSources(buildSourceLabels(), activeStreamIndex, String.join(", ", detectedLanguages));
            root.addView(nativePlayer);
            root.addView(controls);
            nativePlayer.start();
            enterPlaybackMode();
            ActivityLog.event("source", null, "server", sourceTag, "host", StreamBackend.safeHost(info.url),
                "badge", info.displayBadge(playbackLanguage()), "release", info.releaseLabel, "evidence", evidence.name(),
                "format", info.hls ? "hls" : info.dash ? "dash" : "file", "seekable", info.seekable,
                "index", activeStreamIndex, "of", sniffedStreams.size(), "resume", currentResumeMs / 1000L);
            Log.i(TAG, "NativePlayer started (" + info.displayBadge(playbackLanguage())
                + ", evidence=" + evidence + ", host=" + StreamBackend.safeHost(info.url) + ")");
        } catch (org.json.JSONException e) {
            Log.w(TAG, "Failed native handoff", e);
        }
    }

    /** Called by NativePlayer after first frame + 5s advancing playback: safe to remember winning backend. */
    void onPlaybackHealthy(NativePlayer source) {
        if (source != nativePlayer || currentIdentity == null) return;
        if (activeStreamIndex >= 0 && activeStreamIndex < sniffedStreams.size()) {
            StreamSniffer.StreamInfo winner = sniffedStreams.get(activeStreamIndex);
            StreamSniffer.StreamInfo actual = source.observedSource(winner);
            if (winner.seekable != actual.seekable || winner.maxWidth != actual.maxWidth
                    || winner.maxHeight != actual.maxHeight) {
                if (backendResolver != null) backendResolver.invalidateCache(currentIdentity);
                applySourceRanking(sniffedStreams, false);
                if (source != nativePlayer) return;
                if (!source.isSeekable() && winner.isVerified4K() && !sourcePinned && !autoUpgraded) {
                    refreshDirectSources(false);
                }
            }
            if (!winner.providerId.isEmpty() && source.isSeekable()) {
                providerHealth.rememberWinner(currentIdentity.rememberedKey(), winner.providerId);
                persistProviderState();
            }
        }
    }

    void onManualAudioSelected(String canonicalTitleId, String languageLabel) {
        if (canonicalTitleId == null || canonicalTitleId.isEmpty()) return;
        if (sniffedNativeActive) {
            manualLanguage = languageLabel;
            sourcePinned = true;
        }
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
    void prefetchNextEpisodeIfReady(NativePlayer source) {
        if (source != nativePlayer || backendResolver == null || currentIdentity == null || currentNextEpisode <= 0) return;
        MediaIdentity nextId = new MediaIdentity(
            "series", currentIdentity.imdbId, currentIdentity.tmdbId,
            currentIdentity.title, currentIdentity.year, currentIdentity.edition,
            currentNextSeason, currentNextEpisode, currentOriginalLanguage, playbackLanguage());
        backendResolver.prefetch(nextId);
        Log.i(TAG, "Predictive next-episode 4K prefetch started for " + nextId.displayTitle());
    }

    /** Jumps directly to the next regular episode from NativePlayer's cancellable Up Next countdown. */
    void playNextEpisodeFromPlayer(NativePlayer source) {
        if (source != nativePlayer || currentIdentity == null || currentNextEpisode <= 0) return;
        int ns = currentNextSeason;
        int ne = currentNextEpisode;
        stopPlayer();
        resumeLibraryWebView();
        library.evaluateJavascript("playNextEpisode(" + ns + "," + ne + ")", null);
    }

    private void drainWebMedia(WebView p) {
        if (player != p || nativePlayer != null || preferWebPlayer) return;
        p.evaluateJavascript("window.freedooomDrainMedia ? window.freedooomDrainMedia() : '[]'", raw -> {
            if (player != p || nativePlayer != null || preferWebPlayer || raw == null || raw.length() < 4 || "null".equals(raw)) return;
            try {
                String unquoted = new JSONArray("[" + raw + "]").optString(0, "[]");
                JSONArray items = new JSONArray(unquoted);
                for (int i = 0; i < items.length(); i++) {
                    JSONObject item = items.optJSONObject(i);
                    if (item == null) continue;
                    String kind = item.optString("kind");
                    if ("meta".equals(kind)) {
                        String canon = StreamSniffer.canonicalLanguage(item.optString("origLang"));
                        if (canon != null && currentOriginalLanguage.isEmpty()) currentOriginalLanguage = canon;
                        continue;
                    }
                    String mediaUrl = item.optString("url");
                    boolean hls = item.optBoolean("hls", false);
                    String ref = item.optString("referer", currentSiteUrl);
                    String playlist = item.optString("playlist", "");
                    String langHint = item.optString("langHint", "");
                    int heightHint = item.optInt("heightHint", 0);
                    if ("sub".equals(kind)) {
                        if (StreamSniffer.isSubtitleCandidate(mediaUrl) && seenSubUrls.add(mediaUrl)) {
                            StreamSniffer.SubtitleTrack sub = StreamSniffer.parseSubtitleUrl(mediaUrl);
                            String subLang = item.optString("subLang", "");
                            String subLabel = item.optString("subLabel", "");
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
                        String cookie = CookieManager.getInstance().getCookie(mediaUrl);
                        Map<String, String> headers = StreamSniffer.normalizeHeaders(null, ref, currentWebUserAgent, cookie);
                        if (playlist.contains("#EXTM3U")) {
                            StreamSniffer.StreamInfo parsed = StreamSniffer.parsePlaylist(mediaUrl, headers, playlist);
                            if (parsed != null) {
                                StreamSniffer.StreamInfo hinted = parsed.withHints(langHint, heightHint);
                                p.post(() -> onStreamSniffed(p, hinted));
                                continue;
                            }
                        }
                        snifferExec.execute(() -> {
                            StreamSniffer.StreamInfo info = StreamSniffer.inspect(mediaUrl, headers, hls || StreamSniffer.isHls(mediaUrl));
                            if (info != null) {
                                StreamSniffer.StreamInfo hinted = info.withHints(langHint, heightHint);
                                p.post(() -> onStreamSniffed(p, hinted));
                            }
                        });
                    }
                }
            } catch (Exception ignored) {}
        });
    }

    private void updateHoverKeepAlive() {
        if (player == null) return;
        player.removeCallbacks(hoverKeepAlive);
        if (nativePlayer == null && siteUiActive) {
            player.postDelayed(hoverKeepAlive, 1100L);
        } else if (nativePlayer == null && pointer != null) {
            pointer.parkHoverAway(full != null ? full : player);
        }
    }

    private void stopHoverKeepAlive() {
        if (player != null) player.removeCallbacks(hoverKeepAlive);
    }

    /** Self-contained progress storage so Continue Watching & Next Episodes restore search-only titles after restart. */
    void savePosition(String id, long seconds, long durationSec, boolean completed, boolean finished) {
        try {
            JSONObject positions = new JSONObject(progress.getString("positions", "{}"));
            if (seconds <= 0 && !completed) {
                positions.remove(id);
                if (currentIdentity != null && !currentIdentity.legacyMovieKey().isEmpty()) {
                    positions.remove(currentIdentity.legacyMovieKey());
                }
            } else {
                JSONObject rec = new JSONObject()
                    .put("seconds", completed ? 0L : seconds)
                    .put("duration", Math.max(0L, durationSec))
                    .put("completed", completed)
                    .put("updated", System.currentTimeMillis());
                if (currentIdentity != null) {
                    JSONObject meta = new JSONObject()
                        .put("id", currentIdentity.canonicalTitleId())
                        .put("imdb_id", currentIdentity.imdbId)
                        .put("edition", currentIdentity.edition)
                        .put("moviedb_id", currentIdentity.tmdbId)
                        .put("type", currentIdentity.mediaType)
                        .put("name", currentIdentity.title)
                        .put("releaseInfo", currentIdentity.year)
                        .put("poster", currentPoster)
                        .put("background", currentBackground)
                        .put("lang", currentIdentity.originalLanguage);
                    if (currentIdentity.isSeries()) {
                        meta.put("season", currentIdentity.season)
                            .put("episode", currentIdentity.episode);
                        if (currentNextEpisode > 0) {
                            meta.put("nextSeason", currentNextSeason)
                                .put("nextEpisode", currentNextEpisode)
                                .put("nextLabel", currentNextLabel);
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
            progress.edit().putString("positions", positions.toString()).apply();
            if (finished) {
                long reportSec = completed ? 0L : seconds;
                String jsonRec = positions.has(id) ? positions.optJSONObject(id).toString() : "null";
                library.evaluateJavascript("nativeProgress(" + JSONObject.quote(id) + "," + reportSec + "," + jsonRec + ")", null);
            }
        } catch (org.json.JSONException e) {
            Log.w(TAG, "Invalid playback history", e);
        }
    }

    private boolean isAudioCompatibleForFailover(StreamSniffer.StreamInfo candidate) {
        if (candidate == null || providerHealth.isUrlDead(candidate.url)) return false;
        if (rejectedThisSession.contains(candidate.url) || !candidate.canPrepare(playbackLanguage(), currentOriginalLanguage)) return false;
        String titleId = currentIdentity != null ? currentIdentity.canonicalTitleId() : currentMovieId;
        return !providerHealth.isMislabeledAudio(titleId, candidate.url);
    }

    private int findNextCompatibleStreamIndex() {
        int fallback = -1;
        for (int i = 0; i < sniffedStreams.size(); i++) {
            if (i == activeStreamIndex) continue;
            StreamSniffer.StreamInfo s = sniffedStreams.get(i);
            if (!isAudioCompatibleForFailover(s)) continue;
            if (fallback < 0) fallback = i;
            if (deviceFailed4kDecode && s.is4K()) continue;
            if (deviceUnsupportedDolbyAudio && !s.hls) {
                String rel = s.releaseLabel.toLowerCase(java.util.Locale.ROOT);
                if (rel.contains("ddp") || rel.contains("dd+") || rel.contains("eac3") || rel.contains("dts")) continue;
            }
            return i;
        }
        return fallback;
    }

    /** Fails over cleanly when a stream's audio codec (e.g. Dolby E-AC-3) is unsupported by the device hardware. */
    boolean nativeUnsupportedAudioCodec(NativePlayer source, String mime) {
        if (source != nativePlayer || !sniffedNativeActive) return false;
        deviceUnsupportedDolbyAudio = true;
        if (activeStreamIndex >= 0 && activeStreamIndex < sniffedStreams.size()) providerHealth.markUrlDead(sniffedStreams.get(activeStreamIndex).url);
        long capturedPos = source.currentPositionMs();
        if (capturedPos > 0L) currentResumeMs = capturedPos;
        int nextIdx = findNextCompatibleStreamIndex();
        if (nextIdx < 0) return false;
        StreamSniffer.StreamInfo next = sniffedStreams.get(nextIdx);
        activeStreamIndex = nextIdx;
        if (!next.siteName.isEmpty()) currentSiteName = next.siteName;
        currentAudioNotice = "Device lacks " + mime + " decoder · Switched to " + next.displayBadge(playbackLanguage());
        teardownNativeOnly();
        startNativeFromSniffed(next);
        return true;
    }

    /**
     * The wanted language is in this file only as a codec the device cannot decode (an English DTS-HD track the
     * container probe could not see). Switch to a source whose audio in that language plays here.
     */
    boolean nativeWantedAudioUndecodable(NativePlayer source, String language, String codec) {
        if (source != nativePlayer || !sniffedNativeActive) return false;
        int nextIdx = -1;
        for (int i = 0; i < sniffedStreams.size(); i++) {
            if (i == activeStreamIndex) continue;
            StreamSniffer.StreamInfo s = sniffedStreams.get(i);
            if (s.audioEvidence(language, currentOriginalLanguage) == StreamSniffer.AudioEvidence.CONFIRMED
                    && isAudioCompatibleForFailover(s)) {
                nextIdx = i;
                break;
            }
        }
        if (nextIdx < 0) return false;
        if (activeStreamIndex >= 0 && activeStreamIndex < sniffedStreams.size()) {
            // This copy cannot give this title its language on this device; keep it out of the next pick.
            String titleId = currentIdentity != null ? currentIdentity.canonicalTitleId() : currentMovieId;
            providerHealth.flagMislabeledAudio(titleId, sniffedStreams.get(activeStreamIndex).url);
            if (currentIdentity != null) {
                providerHealth.forgetWinner(currentIdentity.rememberedKey());
                if (backendResolver != null) backendResolver.invalidateCache(currentIdentity);
                persistProviderState();
            }
        }
        long capturedPos = source.currentPositionMs();
        if (capturedPos > 0L) currentResumeMs = capturedPos;
        StreamSniffer.StreamInfo next = sniffedStreams.get(nextIdx);
        activeStreamIndex = nextIdx;
        if (!next.siteName.isEmpty()) currentSiteName = next.siteName;
        Log.i(TAG, language + " track is " + codec + " (not decodable here); switching to " + next.displayBadge(playbackLanguage()));
        currentAudioNotice = language + " was " + codec + " (not supported on this phone) · Switched to "
            + next.displayBadge(playbackLanguage());
        teardownNativeOnly();
        startNativeFromSniffed(next);
        return true;
    }

    /** Automatic position-preserving, audio-safe mid-playback recovery (never dumps to a random site!). */
    void nativeRequirementFailed(NativePlayer source, String reason) {
        if (source != nativePlayer || !sniffedNativeActive) return;
        lastRejection = reason;
        if (source.hasRenderedFirstFrame() && source.isSeekable()) currentResumeMs = source.currentPositionMs();
        if (activeStreamIndex >= 0 && activeStreamIndex < sniffedStreams.size()) {
            rejectedThisSession.add(sniffedStreams.remove(activeStreamIndex).url);
            activeStreamIndex = -1;
        }
        if (backendResolver != null && currentIdentity != null) backendResolver.invalidateCache(currentIdentity);
        teardownNativeOnly();
        failoverToNextCompatibleOrDialog();
    }

    void nativeError(NativePlayer source, int errorCode) {
        if (source != nativePlayer) return;
        // 1. Capture live playback position BEFORE tearing down the failed player
        long capturedPos = source.currentPositionMs();
        if (capturedPos > 0L && (source.isSeekable() || capturedPos > currentResumeMs)) currentResumeMs = capturedPos;
        boolean wasPlayingMidStream = source.hasRenderedFirstFrame() && capturedPos > 60_000L;

        StreamSniffer.StreamInfo failed = (activeStreamIndex >= 0 && activeStreamIndex < sniffedStreams.size())
            ? sniffedStreams.get(activeStreamIndex) : null;
        if (failed != null) {
            providerHealth.markUrlDead(failed.url);
            if (failed.is4K() && errorCode == androidx.media3.common.PlaybackException.ERROR_CODE_DECODING_FAILED) {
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
                    main.post(() -> {
                        if (attemptSnapshot != activeAttemptId) return;
                        hideResolverOverlay();
                        List<StreamSniffer.StreamInfo> candidates = new ArrayList<>(sniffedStreams);
                        candidates.addAll(refreshed);
                        candidates.removeIf(s -> providerHealth.isUrlDead(s.url));
                        sniffedStreams.clear();
                        sniffedStreams.addAll(StreamSniffer.playbackQueue(candidates, playbackLanguage(), currentOriginalLanguage));
                        activeStreamIndex = -1;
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
        library.evaluateJavascript("nativeFailed()", null);
    }

    private void failoverToNextCompatibleOrDialog() {
        int nextIdx = findNextCompatibleStreamIndex();
        if (nextIdx >= 0) {
            StreamSniffer.StreamInfo next = sniffedStreams.get(nextIdx);
            Log.i(TAG, "Auto-recovering from stream #" + activeStreamIndex + " -> #" + nextIdx
                + " at " + currentResumeMs + "ms (" + next.displayBadge(playbackLanguage()) + ")");
            activeStreamIndex = nextIdx;
            if (!next.siteName.isEmpty()) currentSiteName = next.siteName;
            if (!next.pageUrl.isEmpty()) currentSiteUrl = next.pageUrl;
            currentAudioNotice = "Switched to " + next.displayBadge(playbackLanguage())
                + (currentResumeMs > 5000L ? (" · Resuming " + formatMinSec(currentResumeMs)) : "");
            startNativeFromSniffed(next);
            return;
        }
        // A quick first match can fail Media3 checks before the other servers respond.
        if (refreshPending) {
            waitingForAlternatives = true;
            showResolverOverlay("Checking playback options…");
            return;
        }
        sniffedNativeActive = false;
        String detail = lastRejection == null ? "" : lastRejection + ".\n";
        returnToLibraryWithAlternatives(detail + noMatchingSource(), Collections.emptyList(), true);
    }

    private static String formatMinSec(long ms) {
        long s = Math.max(0L, ms / 1000L);
        return (s / 60L) + ":" + String.format(java.util.Locale.ROOT, "%02d", s % 60L);
    }

    private void browseProvider(String index) {
        awaitStartupInit();
        if (providers == null || index == null || !index.matches("[0-9]{1,4}")) return;
        JSONObject site = providers.optJSONObject(Integer.parseInt(index));
        if (site == null) return;
        ActivityLog.event("website", site.optString("name"), "host", StreamBackend.safeHost(site.optString("url")));
        currentIdentity = null;
        manualLanguage = null;
        currentMovieId = "";
        currentTmdbId = "";
        currentImdbId = "";
        currentMovieTitle = "";
        currentSiteName = site.optString("adapter", site.optString("name"));
        currentSiteUrl = site.optString("url");
        currentResumeMs = 0L;
        openSite(currentSiteUrl, true, false);
    }

    private void openSite(String url, boolean directory, boolean forceWebPlayer) {
        awaitStartupInit();
        stopPlayer();
        String host = android.net.Uri.parse(url).getHost();
        String originReferer = "https://" + host + "/";
        fromDirectory = directory;
        preferWebPlayer = forceWebPlayer;
        currentSiteUrl = url;
        pauseLibraryWebView();
        WebView p = player = browser();
        currentWebUserAgent = p.getSettings().getUserAgentString();
        p.setKeepScreenOn(true);
        p.getSettings().setSupportMultipleWindows(true);
        p.getSettings().setMediaPlaybackRequiresUserGesture(directory);
        CookieManager.getInstance().setAcceptThirdPartyCookies(p, true);
        pointer = new SitePointer(this);
        root.addView(pointer);
        boolean early = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
        if (early) WebViewCompat.addDocumentStartJavaScript(p, remoteScript, Collections.singleton("*"));
        p.setWebChromeClient(new WebChromeClient() {
            public void onShowCustomView(View view, CustomViewCallback cb) {
                if (p != player || full != null) { cb.onCustomViewHidden(); return; }
                full = view; callback = cb; root.addView(view); pointer.bringToFront();
                view.requestFocus();
                setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                applySystemUi();
            }
            public void onHideCustomView() { if (p == player) closeFull(); }
        });
        p.setWebViewClient(new WebViewClient() {
            public void onPageFinished(WebView v, String pageUrl) {
                if (!early && player == p) p.evaluateJavascript(remoteScript, null);
                if (player == p && !preferWebPlayer && nativePlayer == null) {
                    p.removeCallbacks(mediaPoll);
                    p.postDelayed(mediaPoll, 1000L);
                }
            }
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (!r.isForMainFrame()) return false;
                android.net.Uri link = r.getUrl();
                return !"https".equals(link.getScheme()) || !host.equals(link.getHost())
                    || link.getUserInfo() != null || (link.getPort() != -1 && link.getPort() != 443);
            }
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (player == p && !preferWebPlayer) {
                    String reqUrl = r.getUrl().toString();
                    if (StreamSniffer.isSubtitleCandidate(reqUrl) && seenSubUrls.add(reqUrl)) {
                        StreamSniffer.SubtitleTrack sub = StreamSniffer.parseSubtitleUrl(reqUrl);
                        if (sub != null) sniffedSubs.add(sub);
                    } else if (StreamSniffer.isStreamCandidate(reqUrl) && triedStreams.add(reqUrl)) {
                        String cookie = CookieManager.getInstance().getCookie(reqUrl);
                        Map<String, String> headers = StreamSniffer.normalizeHeaders(
                            r.getRequestHeaders(), originReferer, currentWebUserAgent, cookie);
                        snifferExec.execute(() -> {
                            StreamSniffer.StreamInfo info = StreamSniffer.inspect(reqUrl, headers);
                            if (info != null) p.post(() -> onStreamSniffed(p, info));
                        });
                    }
                }
                return null;
            }
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) p.post(() -> {
                    if (player == p && !advanceSiteFallback("failed")) leaveSite(p, true);
                });
            }
            public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse response) {
                if (r.isForMainFrame() && response.getStatusCode() >= 400) p.post(() -> {
                    if (player == p && !advanceSiteFallback("HTTP " + response.getStatusCode())) leaveSite(p, true);
                });
            }
        });
        siteUiActive = false;
        navInFlight = false;
        p.loadUrl(url);
        if (!forceWebPlayer) p.postDelayed(mediaPoll, 1500L);
    }

    private void leaveSite(WebView p, boolean failed) {
        if (player != p) return;
        stopPlayer();
        library.evaluateJavascript((fromDirectory ? "returnToProvider(" : "restoreSource(") + failed + ")", null);
    }

    void closeFull() {
        if (full != null) {
            root.removeView(full); full = null;
            WebChromeClient.CustomViewCallback cb = callback;
            callback = null; cb.onCustomViewHidden();
            if (player != null) player.requestFocus();
            if (nativePlayer == null) applyOrientation();
            applySystemUi();
        }
    }

    void stopPlayer() {
        activeAttemptId++;
        if (backendResolver != null) backendResolver.cancelActive();
        hideResolverOverlay();
        dismissDialog();
        if (autoPicker != null) {
            AutoStreamPicker ap = autoPicker;
            autoPicker = null;
            ap.cancel();
        }
        stopHoverKeepAlive();
        if (player != null) player.removeCallbacks(mediaPoll);
        closeFull();
        siteUiActive = false;
        navInFlight = false;
        sniffedNativeActive = false;
        preferWebPlayer = false;
        activeStreamIndex = 0;
        sourcePinned = false;
        autoUpgraded = false;
        notifiedUpgradeUrl = null;
        unseekableDuringPlayback.clear();
        rejectedThisSession.clear();
        detectedLanguages.clear();
        lastRejection = null;
        refreshVersion++;
        refreshPending = false;
        waitingForAlternatives = false;
        sniffedStreams.clear();
        sniffedSubs.clear();
        triedStreams.clear();
        seenSubUrls.clear();
        if (pointer != null) { pointer.cancelHold(); root.removeView(pointer); pointer = null; }
        if (controls != null) { controls.dispose(); root.removeView(controls); controls = null; }
        if (nativePlayer != null) {
            NativePlayer old = nativePlayer;
            nativePlayer = null;
            old.release();
            root.removeView(old);
            persistHostSpeedsIfDirty();
            resumeLibraryWebView();
        }
        if (player != null) {
            WebView p = player; player = null; root.removeView(p); p.destroy();
            resumeLibraryWebView();
        }
        if (nativePlayer == null && player == null && resolverOverlay == null) {
            resumeLibraryWebView();
        }
        if (nativePlayer == null && full == null) {
            applyOrientation();
            applySystemUi();
            updatePipParams();
        }
    }

    private void sendPress(KeyEvent event) {
        super.dispatchKeyEvent(KeyEvent.changeAction(event, KeyEvent.ACTION_DOWN));
        super.dispatchKeyEvent(KeyEvent.changeAction(event, KeyEvent.ACTION_UP));
    }

    private static String siteCommand(int key) {
        switch (key) {
            case KeyEvent.KEYCODE_DPAD_DOWN: return "ArrowDown";
            case KeyEvent.KEYCODE_DPAD_UP: return "ArrowUp";
            case KeyEvent.KEYCODE_DPAD_LEFT: return "ArrowLeft";
            case KeyEvent.KEYCODE_DPAD_RIGHT: return "ArrowRight";
            case KeyEvent.KEYCODE_CAPTIONS: return "Subtitles";
            case KeyEvent.KEYCODE_MEDIA_AUDIO_TRACK:
            case KeyEvent.KEYCODE_PROG_YELLOW: return "Audio";
            case KeyEvent.KEYCODE_PROG_GREEN: return "Quality";
            case KeyEvent.KEYCODE_INFO:
            case KeyEvent.KEYCODE_GUIDE:
            case KeyEvent.KEYCODE_PROG_RED:
            case KeyEvent.KEYCODE_CHANNEL_UP:
            case KeyEvent.KEYCODE_CHANNEL_DOWN: return "Controls";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: return "PlayPause";
            case KeyEvent.KEYCODE_MEDIA_PLAY: return "Play";
            case KeyEvent.KEYCODE_MEDIA_PAUSE: return "Pause";
            case KeyEvent.KEYCODE_MEDIA_REWIND:
            case KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD: return "Rewind";
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
            case KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD: return "Forward";
            default: return null;
        }
    }

    private void dispatchSiteCommand(WebView p, String command, boolean repeat, KeyEvent fallback, boolean pointerIfUnhandled) {
        if (repeat) {
            long now = SystemClock.uptimeMillis();
            if (navInFlight || now - lastRepeatMs < 68L) return;
            lastRepeatMs = now;
        }
        navInFlight = true;
        String js = "window.freedooomDispatch?freedooomDispatch('" + command + "'," + repeat + "):"
            + "(window.freedooomRemote?(freedooomRemote('" + command + "'," + repeat + ")?'1:0':'0:0'):'0:0')";
        p.evaluateJavascript(js, raw -> {
            navInFlight = false;
            if (player != p) return;
            String value = raw == null ? "" : raw.replace("\"", "");
            String[] parts = value.split(":", 2);
            String res = parts.length > 0 ? parts[0] : "";
            siteUiActive = parts.length > 1 && "1".equals(parts[1]);
            updateHoverKeepAlive();
            View target = full != null ? full : p;
            if ("wake".equals(res)) pointer.reveal(target);
            else if ("hover".equals(res)) pointer.wakeHover(target);
            else if (!"1".equals(res)) {
                if (pointerIfUnhandled) pointer.showPointer(target);
                else if (fallback != null) sendPress(fallback);
            }
        });
    }

    public boolean dispatchKeyEvent(KeyEvent event) {
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_VOLUME_UP:
            case KeyEvent.KEYCODE_VOLUME_DOWN:
            case KeyEvent.KEYCODE_VOLUME_MUTE:
            case KeyEvent.KEYCODE_CAMERA:
            case KeyEvent.KEYCODE_POWER:
            case KeyEvent.KEYCODE_HEADSETHOOK:
                return super.dispatchKeyEvent(event);
        }
        if (resolverOverlay != null) {
            int code = event.getKeyCode();
            if (code == KeyEvent.KEYCODE_BACK) {
                if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) onBackPressed();
                return true;
            }
            if (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) {
                if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled() && backendResolver != null) {
                    backendResolver.playBestNow();
                }
                return true;
            }
            return true;
        }
        if (autoPicker != null && autoPicker.isActive()) {
            int code = event.getKeyCode();
            if (code == KeyEvent.KEYCODE_BACK) {
                if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) onBackPressed();
                return true;
            }
            if (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) {
                if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) autoPicker.playBestNow();
                return true;
            }
            return true;
        }
        if (nativePlayer != null) {
            if (event.getKeyCode() == KeyEvent.KEYCODE_BACK) {
                if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) onBackPressed();
                return true;
            }
            if (controls.key(event)) return true;
            String command = null;
            switch (event.getKeyCode()) {
                case KeyEvent.KEYCODE_DPAD_CENTER:
                case KeyEvent.KEYCODE_ENTER:
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: command = "toggle"; break;
                case KeyEvent.KEYCODE_MEDIA_PLAY: command = "play"; break;
                case KeyEvent.KEYCODE_MEDIA_PAUSE: command = "pause"; break;
                case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                case KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD: command = "forward"; break;
                case KeyEvent.KEYCODE_MEDIA_REWIND:
                case KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD: command = "rewind"; break;
            }
            if (command != null) {
                if (event.getAction() == KeyEvent.ACTION_DOWN && (event.getRepeatCount() == 0 || !"toggle".equals(command))) {
                    nativePlayer.control(command);
                }
                return true;
            }
            return true;
        }
        if (player != null && event.getKeyCode() == KeyEvent.KEYCODE_BACK) {
            if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) onBackPressed();
            return true;
        }
        if (player != null) {
            WebView p = player;
            View target = full != null ? full : p;
            KeyEvent copy = new KeyEvent(event);
            if (pointer.key(event, target, siteUiActive,
                () -> dispatchSiteCommand(p, "Enter", false, copy, false),
                () -> pointer.toggle(target))) return true;
            String key = siteCommand(event.getKeyCode());
            if (key != null) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) {
                    dispatchSiteCommand(p, key, event.getRepeatCount() > 0, copy, false);
                }
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    public void onBackPressed() {
        if (resolverOverlay != null || (backendResolver != null && backendResolver.isActive())) {
            ActivityLog.event("cancelled", "Left while loading", "waitedMs", SystemClock.uptimeMillis() - playPressedElapsedMs);
            stopPlayer();
            resumeLibraryWebView();
            library.evaluateJavascript("restoreSource(false)", null);
            return;
        }
        if (autoPicker != null && autoPicker.isActive()) {
            ActivityLog.event("cancelled", "Left while loading", "waitedMs", SystemClock.uptimeMillis() - playPressedElapsedMs);
            stopPlayer();
            resumeLibraryWebView();
            library.evaluateJavascript("restoreSource(false)", null);
            return;
        }
        if (pointer != null && pointer.hidePointer()) return;
        if (nativePlayer != null && nativePlayer.cancelNextCountdown()) return;
        if (controls != null && controls.back()) return;
        if (nativePlayer != null) {
            stopPlayer();
            library.evaluateJavascript("restoreSource(false)", null);
            return;
        }
        if (player != null) {
            WebView p = player;
            p.evaluateJavascript(
                "window.freedooomDispatch?freedooomDispatch('Close',false):(window.freedooomRemote&&freedooomRemote('Close')?'1:0':'0:0')",
                raw -> {
                    if (player != p) return;
                    String value = raw == null ? "" : raw.replace("\"", "");
                    String[] parts = value.split(":", 2);
                    siteUiActive = parts.length > 1 && "1".equals(parts[1]);
                    updateHoverKeepAlive();
                    if (!"1".equals(parts[0])) {
                        if (fromDirectory && p.canGoBack()) p.goBack();
                        else leaveSite(p, false);
                    }
                });
        } else {
            library.evaluateJavascript("goBack()", null);
        }
    }

    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) applySystemUi();
        else if (pointer != null) pointer.cancelHold();
    }

    protected void onPause() {
        if (resolverOverlay != null || (backendResolver != null && backendResolver.isActive())) {
            activeAttemptId++;
            if (backendResolver != null) backendResolver.cancelActive();
            hideResolverOverlay();
            resumeLibraryWebView();
        }
        if (autoPicker != null) {
            AutoStreamPicker ap = autoPicker;
            autoPicker = null;
            ap.cancel();
            resumeLibraryWebView();
        }
        stopHoverKeepAlive();
        if (player != null) player.removeCallbacks(mediaPoll);
        if (pointer != null) pointer.cancelHold();
        if (nativePlayer != null && !isInPictureInPictureMode()) nativePlayer.pause();
        persistHostSpeedsIfDirty();
        if (player != null) {
            player.evaluateJavascript("document.querySelectorAll('video,audio').forEach(m=>{try{m.pause()}catch{}})", null);
            player.onPause();
        }
        ActivityLog.flush();
        super.onPause();
    }

    protected void onResume() {
        super.onResume();
        if (appUpdater != null) appUpdater.onActivityResume(this);
        if (player != null) {
            player.onResume();
            if (nativePlayer == null && !preferWebPlayer) player.postDelayed(mediaPoll, 1100L);
        } else if (nativePlayer == null && resolverOverlay == null && autoPicker == null) {
            resumeLibraryWebView();
        }
    }


    // ---- phone presentation: rotation, system bars, picture-in-picture ----

    private boolean isPhone() {
        return getResources().getConfiguration().smallestScreenWidthDp < 600;
    }

    /** Browse in portrait on phones (any orientation on tablets); play in landscape. */
    private void applyOrientation() {
        setRequestedOrientation(isPhone()
            ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_FULL_USER);
    }

    private void enterPlaybackMode() {
        setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        applySystemUi();
        updatePipParams();
    }

    /** Immersive while video is on screen; normal black system bars while browsing. */
    @SuppressWarnings("deprecation")
    void applySystemUi() {
        View decor = getWindow().getDecorView();
        boolean video = nativePlayer != null || full != null;
        if (video) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            decor.setSystemUiVisibility(0);
            getWindow().setStatusBarColor(0xff000000);
            getWindow().setNavigationBarColor(0xff000000);
        }
    }

    static boolean canUsePip(android.content.Context c) {
        return c.getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    private android.app.PictureInPictureParams pipParams() {
        android.app.PictureInPictureParams.Builder b = new android.app.PictureInPictureParams.Builder();
        android.util.Rational ratio = nativePlayer != null ? nativePlayer.pipAspect() : null;
        if (ratio != null) b.setAspectRatio(ratio);
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            b.setAutoEnterEnabled(nativePlayer != null);
            b.setSeamlessResizeEnabled(true);
        }
        return b.build();
    }

    void updatePipParams() {
        if (!canUsePip(this)) return;
        try { setPictureInPictureParams(pipParams()); } catch (Exception ignored) {}
    }

    void enterPip() {
        if (nativePlayer == null || !canUsePip(this)) return;
        try { enterPictureInPictureMode(pipParams()); } catch (Exception e) { Log.w(TAG, "PiP unavailable", e); }
    }

    @Override protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (android.os.Build.VERSION.SDK_INT < 31 && nativePlayer != null && nativePlayer.isPlaying()) enterPip();
    }

    @Override public void onPictureInPictureModeChanged(boolean pip, android.content.res.Configuration config) {
        super.onPictureInPictureModeChanged(pip, config);
        if (controls != null) controls.setPictureInPicture(pip);
        if (nativePlayer != null) nativePlayer.setPictureInPicture(pip);
        if (!pip) applySystemUi();
    }

    @Override protected void onStop() {
        // Closing the picture-in-picture window stops the activity: pause instead of playing unseen.
        if (nativePlayer != null) nativePlayer.pause();
        super.onStop();
    }

    @Override public void onConfigurationChanged(android.content.res.Configuration c) {
        super.onConfigurationChanged(c);
        if (nativePlayer == null && full == null && !isInPictureInPictureMode()) applyOrientation();
    }

    protected void onDestroy() {
        if (appUpdater != null) appUpdater.shutdown();
        if (backendResolver != null) backendResolver.cancelActive();
        snifferExec.shutdownNow();
        stopPlayer();
        root.removeView(library);
        library.destroy();
        super.onDestroy();
    }
}
