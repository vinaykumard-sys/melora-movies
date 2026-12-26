package com.freedooom.tv;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Probes movie sites in silent off-screen WebViews using a sliding worker pool, inspects their
 * HLS/MP4 streams for resolution and audio languages, and selects the highest-quality match
 * (or falls back to Original audio + highest quality with a clear notice if requested audio is unavailable).
 */
final class AutoStreamPicker {
    private static final String TAG = "FreedooomPicker";
    private static final int MAX_PARALLEL = 3;
    private static final long PROBE_TIMEOUT_MS = 8500L;
    private static final long PROBE_POST_FOUND_GRACE_MS = 2400L;
    private static final long IDEAL_SETTLE_MS = 1800L;
    private static final long MAX_TOTAL_SCAN_MS = 38000L;
    private static final long POLL_INTERVAL_MS = 650L;

    // Ensures silent background probing without any audio bleed on TV speakers.
    private static final String SILENT_PROBE_JS =
        "(() => { try {" +
        "  const origPlay = HTMLMediaElement.prototype.play;" +
        "  HTMLMediaElement.prototype.play = function() { try { this.muted = true; this.volume = 0; } catch {} return origPlay.apply(this, arguments); };" +
        "  new MutationObserver(() => { try { document.querySelectorAll('video,audio').forEach(m => { m.muted = true; m.volume = 0; }); } catch {} }).observe(document.documentElement || document, { childList: true, subtree: true });" +
        "} catch {} })();";

    interface Callback {
        void onPicked(List<StreamSniffer.StreamInfo> streams, List<StreamSniffer.SubtitleTrack> subs,
                      String resolvedOriginalLanguage, String audioFallbackNotice);
        void onFallback(String siteName, String siteUrl);
    }

    private final Context context;
    private final FrameLayout root;
    private final String remoteScript;
    private final String tmdbId;
    private final String movieTitle;
    private final String preferredLanguage;
    private final String originalLanguage;
    private final boolean scanAllSites;
    private final List<String> queue;
    private final int totalSites;
    private final Callback callback;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService inspectPool = Executors.newFixedThreadPool(4);
    private final AtomicInteger pendingInspections = new AtomicInteger(0);

    private final List<Probe> activeProbes = new ArrayList<>();
    private final List<StreamSniffer.StreamInfo> foundStreams = new CopyOnWriteArrayList<>();
    private final List<StreamSniffer.SubtitleTrack> foundSubs = new CopyOnWriteArrayList<>();
    private final Set<String> fetchedUrls = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final Map<String, String> pendingLangHints = new ConcurrentHashMap<>();
    private final Map<String, Integer> pendingHeightHints = new ConcurrentHashMap<>();
    private final Set<String> seenSubs = Collections.newSetFromMap(new ConcurrentHashMap<>());

    private FrameLayout overlay;
    private TextView statusView;
    private TextView detailView;
    private TextView hintView;
    private boolean finished;
    private boolean idealSettleScheduled;
    private boolean singleSiteMode;
    private int completedSites;
    private String detectedOriginalLanguage = "";
    private String firstSiteName = "";
    private String firstSiteUrl = "";

    private final Runnable totalTimeout = this::onTotalTimeout;
    private final Runnable idealSettleRunnable = this::finishWithBest;
    private final Runnable pollRunnable = new Runnable() {
        @Override public void run() {
            if (finished) return;
            long now = SystemClock.uptimeMillis();
            for (Probe probe : new ArrayList<>(activeProbes)) {
                if (probe.shouldRetire(now)) {
                    retireProbe(probe);
                } else {
                    probe.poll();
                }
            }
            main.postDelayed(this, POLL_INTERVAL_MS);
        }
    };

    AutoStreamPicker(Context context, FrameLayout root, String remoteScript,
                     String tmdbId, String movieTitle, String preferredLanguage,
                     String originalLanguage, List<String> sites, boolean scanAllSites,
                     Callback callback) {
        this.context = context;
        this.root = root;
        this.remoteScript = remoteScript;
        this.tmdbId = tmdbId;
        this.movieTitle = movieTitle;
        this.preferredLanguage = preferredLanguage != null && !preferredLanguage.isEmpty() ? preferredLanguage : "Original";
        String canonOrig = StreamSniffer.canonicalLanguage(originalLanguage);
        this.originalLanguage = canonOrig != null ? canonOrig : "";
        this.scanAllSites = scanAllSites;
        this.singleSiteMode = !scanAllSites;
        this.queue = new ArrayList<>(sites);
        this.totalSites = this.queue.size();
        this.callback = callback;
    }

    void start() {
        buildOverlay();
        fillSlots();
        main.postDelayed(pollRunnable, 900L);
        main.postDelayed(totalTimeout, MAX_TOTAL_SCAN_MS);
    }

    void cancel() {
        if (finished) return;
        finished = true;
        cleanup();
    }

    boolean isActive() {
        return !finished;
    }

    void playBestNow() {
        if (finished || eligibleStreams().isEmpty()) return;
        finishWithBest();
    }

    private boolean wantsSpecificLanguage() {
        return !"Original".equalsIgnoreCase(preferredLanguage);
    }

    private String effectiveOriginalLanguage() {
        return !originalLanguage.isEmpty() ? originalLanguage : detectedOriginalLanguage;
    }

    private TvUi.Loading loadingView;

    private void buildOverlay() {
        TvUi.Loading loading = new TvUi.Loading(context, movieTitle, "Preparing playback…");
        overlay = loading;
        statusView = loading.status;
        detailView = loading.detail;
        hintView = loading.hint;
        loadingView = loading;
        loading.playNow.setOnClickListener(v -> playBestNow());
        loading.cancel.setOnClickListener(v -> {
            if (context instanceof android.app.Activity) ((android.app.Activity) context).onBackPressed();
        });
        root.addView(overlay, new FrameLayout.LayoutParams(-1, -1));
        overlay.requestFocus();
    }

    private List<StreamSniffer.StreamInfo> eligibleStreams() {
        return StreamSniffer.playbackQueue(foundStreams, preferredLanguage, effectiveOriginalLanguage());
    }

    private void updateUi() {
        if (finished || statusView == null || detailView == null) return;
        String langNote = wantsSpecificLanguage() ? " · " + preferredLanguage + " audio" : "";
        List<StreamSniffer.StreamInfo> eligible = eligibleStreams();
        if (eligible.isEmpty()) {
            statusView.setText("Finding best quality" + langNote + "…");
        } else {
            StreamSniffer.StreamInfo top = eligible.get(0);
            statusView.setText("Ready · " + top.displayBadge(preferredLanguage)
                + (!top.is4K() && scanAllSites ? " · checking for 4K…" : ""));
        }

        detailView.setText(eligible.isEmpty()
            ? "Checking audio & video quality…"
            : (activeProbes.isEmpty() && pendingInspections.get() == 0 ? "Starting playback…" : "Checking for higher quality…"));
        if (loadingView != null) loadingView.setCanPlayNow(!eligible.isEmpty());
        if (overlay != null) overlay.bringToFront();
    }

    private void fillSlots() {
        if (finished) return;
        int limit = singleSiteMode ? 1 : MAX_PARALLEL;
        while (activeProbes.size() < limit && !queue.isEmpty()) {
            String site = queue.remove(0);
            String url = MovieSources.watchUrl(site, tmdbId, movieTitle);
            if (!MovieSources.allowed(url)) {
                completedSites++;
                continue;
            }
            if (firstSiteUrl.isEmpty()) {
                firstSiteName = site;
                firstSiteUrl = url;
            }
            Probe probe = new Probe(site, url);
            activeProbes.add(probe);
            Log.i(TAG, "Probing " + site + " (" + (completedSites + activeProbes.size()) + "/" + totalSites + ") tmdb=" + tmdbId);
            probe.start();
        }
        updateUi();
        maybeComplete();
    }

    private void retireProbe(Probe probe) {
        if (finished || !activeProbes.remove(probe)) return;
        probe.destroy();
        completedSites++;
        if (singleSiteMode) {
            if (!eligibleStreams().isEmpty()) {
                if (pendingInspections.get() == 0) {
                    finishWithBest();
                } else {
                    updateUi();
                }
                return;
            }
            // Chosen site produced nothing: fall back to scanning remaining sites
            singleSiteMode = false;
        }
        fillSlots();
    }

    private void maybeComplete() {
        if (finished) return;
        if (singleSiteMode && activeProbes.isEmpty() && pendingInspections.get() == 0) {
            if (!eligibleStreams().isEmpty()) finishWithBest();
            else {
                singleSiteMode = false;
                fillSlots();
            }
            return;
        }
        if (activeProbes.isEmpty() && queue.isEmpty() && pendingInspections.get() == 0) {
            if (!eligibleStreams().isEmpty()) finishWithBest();
            else finishWithFallback();
        }
    }

    private void onTotalTimeout() {
        if (finished) return;
        Log.i(TAG, "Scan cap reached with " + foundStreams.size() + " streams across " + completedSites + " sites");
        if (!eligibleStreams().isEmpty()) finishWithBest();
        else finishWithFallback();
    }

    private boolean isUnbeatable(StreamSniffer.StreamInfo info) {
        return info != null && info.idealFor(preferredLanguage, effectiveOriginalLanguage());
    }

    private void mergeLateHints(String mediaUrl, String langHint, int heightHint) {
        if (mediaUrl == null || mediaUrl.isEmpty()) return;
        if (langHint != null && !langHint.isEmpty()) {
            pendingLangHints.merge(mediaUrl, langHint, (a, b) -> a.contains(b) ? a : (a + " " + b));
        }
        if (heightHint > 0) {
            pendingHeightHints.merge(mediaUrl, heightHint, Math::max);
        }
        for (int i = 0; i < foundStreams.size(); i++) {
            StreamSniffer.StreamInfo existing = foundStreams.get(i);
            if (existing.url.equals(mediaUrl)) {
                StreamSniffer.StreamInfo updated = existing.withHints(langHint, heightHint);
                if (updated != existing) {
                    foundStreams.set(i, updated);
                    updateUi();
                }
                return;
            }
        }
    }

    private void onCandidateInspected(Probe sourceProbe, StreamSniffer.StreamInfo info) {
        if (finished || info == null) return;
        String lateLang = pendingLangHints.get(info.url);
        Integer lateHeight = pendingHeightHints.get(info.url);
        if ((lateLang != null && !lateLang.isEmpty()) || (lateHeight != null && lateHeight > 0)) {
            info = info.withHints(lateLang, lateHeight != null ? lateHeight : 0);
        }
        boolean replaced = false;
        for (int i = 0; i < foundStreams.size(); i++) {
            StreamSniffer.StreamInfo existing = foundStreams.get(i);
            if (existing.url.equals(info.url)) {
                foundStreams.set(i, existing.merge(info));
                replaced = true;
                break;
            }
        }
        if (!replaced) foundStreams.add(info);
        List<StreamSniffer.StreamInfo> eligible = eligibleStreams();
        if (sourceProbe != null && info.canPrepare(preferredLanguage, effectiveOriginalLanguage())) sourceProbe.markFound();
        StreamSniffer.StreamInfo top = eligible.isEmpty() ? null : eligible.get(0);
        Log.i(TAG, "Candidate " + info.displayBadge(preferredLanguage)
            + " (effH=" + info.effectiveHeight() + ", langs=" + info.audioLanguages
            + ", host=" + StreamBackend.safeHost(info.url) + ")");

        updateUi();

        if (!idealSettleScheduled && isUnbeatable(top)) {
            idealSettleScheduled = true;
            Log.i(TAG, "Unbeatable stream found: " + top.displayBadge(preferredLanguage) + " — settling in " + IDEAL_SETTLE_MS + "ms");
            main.postDelayed(idealSettleRunnable, IDEAL_SETTLE_MS);
        }
    }

    private void finishWithBest() {
        if (finished) return;
        String effOrig = effectiveOriginalLanguage();
        List<StreamSniffer.StreamInfo> finalStreams = eligibleStreams();
        if (finalStreams.isEmpty()) {
            finishWithFallback();
            return;
        }
        finished = true;
        List<StreamSniffer.SubtitleTrack> finalSubs = new ArrayList<>(foundSubs);
        cleanup();
        callback.onPicked(finalStreams, finalSubs, effOrig, null);
    }

    private void finishWithFallback() {
        if (finished) return;
        finished = true;
        Log.i(TAG, "No native stream found across sites; falling back to website player: " + firstSiteName);
        cleanup();
        callback.onFallback(firstSiteName, firstSiteUrl);
    }

    private void destroyActiveProbes() {
        for (Probe probe : activeProbes) {
            probe.destroy();
        }
        activeProbes.clear();
    }

    private void cleanup() {
        main.removeCallbacks(totalTimeout);
        main.removeCallbacks(idealSettleRunnable);
        main.removeCallbacks(pollRunnable);
        destroyActiveProbes();
        inspectPool.shutdownNow();
        if (overlay != null) {
            root.removeView(overlay);
            overlay = null;
        }
    }

    private final class Probe {
        final String siteName;
        final String pageUrl;
        final String host;
        final String originReferer;
        final long startedAtMs;
        long firstFoundAtMs;
        WebView view;
        String userAgent = "";
        boolean failed;

        Probe(String siteName, String pageUrl) {
            this.siteName = siteName;
            this.pageUrl = pageUrl;
            Uri parsed = Uri.parse(pageUrl);
            this.host = parsed.getHost() != null ? parsed.getHost() : "";
            this.originReferer = "https://" + this.host + "/";
            this.startedAtMs = SystemClock.uptimeMillis();
        }

        void markFound() {
            if (firstFoundAtMs == 0L) {
                firstFoundAtMs = SystemClock.uptimeMillis();
            }
        }

        boolean shouldRetire(long nowMs) {
            if (failed) return true;
            if (firstFoundAtMs > 0L && nowMs - firstFoundAtMs >= PROBE_POST_FOUND_GRACE_MS) return true;
            return nowMs - startedAtMs >= PROBE_TIMEOUT_MS;
        }

        void start() {
            WebView w = new WebView(context);
            this.view = w;
            // Must remain VISIBLE behind the opaque loading overlay so Chromium runs JS/RAF/hls.js at full speed.
            w.setVisibility(View.VISIBLE);
            w.setFocusable(false);
            w.setFocusableInTouchMode(false);
            w.getSettings().setJavaScriptEnabled(true);
            w.getSettings().setDomStorageEnabled(true);
            w.getSettings().setAllowFileAccess(false);
            w.getSettings().setAllowContentAccess(false);
            w.getSettings().setMediaPlaybackRequiresUserGesture(false);
            CookieManager.getInstance().setAcceptThirdPartyCookies(w, true);
            this.userAgent = w.getSettings().getUserAgentString();

            boolean early = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
            if (early) {
                WebViewCompat.addDocumentStartJavaScript(w, SILENT_PROBE_JS + "\n" + remoteScript, Collections.singleton("*"));
            }
            w.setWebViewClient(new WebViewClient() {
                @Override public void onPageFinished(WebView v, String url) {
                    if (finished || view != v) return;
                    Log.i(TAG, siteName + " loaded " + StreamBackend.safeHost(url));
                    if (!early) {
                        v.evaluateJavascript(SILENT_PROBE_JS + "\n" + remoteScript, null);
                    }
                    v.evaluateJavascript("window.freedooomAutoStart && window.freedooomAutoStart()", null);
                }

                @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                    if (!r.isForMainFrame()) return false;
                    Uri link = r.getUrl();
                    return !"https".equals(link.getScheme()) || !host.equals(link.getHost());
                }

                @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                    if (finished || view != v) return null;
                    String reqUrl = r.getUrl().toString();
                    if (StreamSniffer.isSubtitleCandidate(reqUrl) && seenSubs.add(reqUrl)) {
                        StreamSniffer.SubtitleTrack sub = StreamSniffer.parseSubtitleUrl(reqUrl);
                        if (sub != null) foundSubs.add(sub);
                    } else if (StreamSniffer.isStreamCandidate(reqUrl) && fetchedUrls.add(reqUrl)) {
                        String cookie = CookieManager.getInstance().getCookie(reqUrl);
                        Map<String, String> headers = StreamSniffer.normalizeHeaders(
                            r.getRequestHeaders(), originReferer, userAgent, cookie);
                        Log.i(TAG, siteName + " intercepted " + StreamBackend.safeHost(reqUrl));
                        inspectAsync(reqUrl, headers, StreamSniffer.isHls(reqUrl), null, "", 0);
                    }
                    return null;
                }

                @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                    if (r.isForMainFrame()) {
                        Log.w(TAG, siteName + " main-frame error: " + e.getDescription());
                        failed = true;
                        main.post(() -> retireProbe(Probe.this));
                    }
                }

                @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse resp) {
                    if (r.isForMainFrame() && resp.getStatusCode() >= 400) {
                        Log.w(TAG, siteName + " HTTP " + resp.getStatusCode());
                        failed = true;
                        main.post(() -> retireProbe(Probe.this));
                    }
                }
            });

            // Insert behind opaque overlay at full viewport size so players initialize normally without flashing
            root.addView(w, 0, new FrameLayout.LayoutParams(-1, -1));
            w.loadUrl(pageUrl);
        }

        void poll() {
            if (finished || view == null || failed) return;
            view.evaluateJavascript("window.freedooomAutoStart && window.freedooomAutoStart()", null);
            view.evaluateJavascript("window.freedooomDrainMedia ? window.freedooomDrainMedia() : '[]'", raw -> {
                if (finished || raw == null || raw.length() < 4 || "null".equals(raw)) return;
                try {
                    String unquoted = new JSONArray("[" + raw + "]").optString(0, "[]");
                    JSONArray items = new JSONArray(unquoted);
                    for (int i = 0; i < items.length(); i++) {
                        JSONObject item = items.optJSONObject(i);
                        if (item == null) continue;
                        String kind = item.optString("kind");
                        if ("meta".equals(kind)) {
                            String canon = StreamSniffer.canonicalLanguage(item.optString("origLang"));
                            if (canon != null && detectedOriginalLanguage.isEmpty()) {
                                detectedOriginalLanguage = canon;
                                Log.i(TAG, siteName + " reported original language: " + canon);
                            }
                            continue;
                        }
                        String mediaUrl = item.optString("url");
                        boolean hls = item.optBoolean("hls", false);
                        String ref = item.optString("referer", originReferer);
                        String playlist = item.optString("playlist", "");
                        String langHint = item.optString("langHint", "");
                        int heightHint = item.optInt("heightHint", 0);
                        if ("sub".equals(kind)) {
                            if (StreamSniffer.isSubtitleCandidate(mediaUrl) && seenSubs.add(mediaUrl)) {
                                StreamSniffer.SubtitleTrack sub = StreamSniffer.parseSubtitleUrl(mediaUrl);
                                String subLang = item.optString("subLang", "");
                                String subLabel = item.optString("subLabel", "");
                                if (sub != null) {
                                    if (!subLabel.isEmpty() || !subLang.isEmpty()) {
                                        String code = !subLang.isEmpty() ? subLang : sub.language;
                                        String lbl = !subLabel.isEmpty() ? subLabel : sub.label;
                                        sub = new StreamSniffer.SubtitleTrack(sub.url, code, lbl, sub.mimeType);
                                    }
                                    foundSubs.add(sub);
                                }
                            }
                        } else if (!StreamSniffer.isNoiseUrl(mediaUrl)) {
                            if (fetchedUrls.add(mediaUrl)) {
                                String cookie = CookieManager.getInstance().getCookie(mediaUrl);
                                Map<String, String> headers = StreamSniffer.normalizeHeaders(
                                    null, ref.isEmpty() ? originReferer : ref, userAgent, cookie);
                                Log.i(TAG, siteName + " JS-drained (hls=" + hls + ", body=" + playlist.length()
                                    + ", lang=" + langHint + ", h=" + heightHint + ") " + StreamBackend.safeHost(mediaUrl));
                                inspectAsync(mediaUrl, headers, hls || StreamSniffer.isHls(mediaUrl),
                                    playlist, langHint, heightHint);
                            } else if ((langHint != null && !langHint.isEmpty()) || heightHint > 0) {
                                // Separate fetch dedup from evidence merging so late audio/quality hints are never lost
                                mergeLateHints(mediaUrl, langHint, heightHint);
                            }
                        }
                    }
                } catch (Exception ignored) {}
            });
        }

        private void inspectAsync(String reqUrl, Map<String, String> headers, boolean forceHls,
                                  String inlinePlaylist, String langHint, int heightHint) {
            if (finished) return;
            if (inlinePlaylist != null && inlinePlaylist.contains("#EXTM3U")) {
                StreamSniffer.StreamInfo parsed = StreamSniffer.parsePlaylist(reqUrl, headers, inlinePlaylist);
                if (parsed != null) {
                    StreamSniffer.StreamInfo tagged = parsed.withHints(langHint, heightHint).withSite(siteName, pageUrl);
                    main.post(() -> onCandidateInspected(Probe.this, tagged));
                    return;
                }
            }
            pendingInspections.incrementAndGet();
            try {
                inspectPool.execute(() -> {
                    StreamSniffer.StreamInfo info = null;
                    try {
                        if (!finished) {
                            info = StreamSniffer.inspect(reqUrl, headers, forceHls);
                        }
                    } finally {
                        StreamSniffer.StreamInfo finalInfo = info;
                        main.post(() -> {
                            pendingInspections.decrementAndGet();
                            if (finalInfo != null && !finished) {
                                StreamSniffer.StreamInfo tagged = finalInfo.withHints(langHint, heightHint)
                                    .withSite(siteName, pageUrl);
                                onCandidateInspected(Probe.this, tagged);
                            } else if (!finished) {
                                Log.w(TAG, siteName + " inspect rejected " + StreamBackend.safeHost(reqUrl));
                                maybeComplete();
                            }
                        });
                    }
                });
            } catch (Exception ignored) {
                pendingInspections.decrementAndGet();
            }
        }

        void destroy() {
            if (view != null) {
                WebView w = view;
                view = null;
                w.stopLoading();
                w.onPause();
                root.removeView(w);
                w.destroy();
            }
        }
    }
}
