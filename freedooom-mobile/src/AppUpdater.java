package com.freedooom.tv;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Over-the-air updater backed by GitHub Releases (no external server required).
 * Fetches update.json from releases/latest/download, downloads the platform APK,
 * verifies its SHA-256 digest, and launches Android's package installer.
 */
final class AppUpdater {
    private static final String TAG = "MeloraUpdater";
    static final String FEED_URL = "https://github.com/vinaykumard-sys/melora-movies/releases/latest/download/update.json";
    private static final String ALLOWED_PREFIX = "https://github.com/vinaykumard-sys/melora-movies/";
    private static final String USER_AGENT = "MeloraMovies-Updater/1.0";

    interface Listener {
        void onStateChanged(String statusJson);
    }

    private final Context appContext;
    private final String assetKey;
    private final String currentVersion;
    private final long currentVersionCode;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService exec = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "melora-updater");
        t.setDaemon(true);
        return t;
    });

    private volatile Listener listener;
    private volatile String state = "idle";
    private volatile boolean available;
    private volatile String latestVersion = "";
    private volatile long latestVersionCode;
    private volatile String notes = "";
    private volatile String downloadUrl = "";
    private volatile String expectedSha256 = "";
    private volatile int progress;
    private volatile String error = "";
    private volatile long lastCheckMs;
    private volatile boolean pendingInstallAfterPermission;

    AppUpdater(Context context, String assetKey, Listener listener) {
        this.appContext = context.getApplicationContext();
        this.assetKey = assetKey;
        this.listener = listener;
        String ver = "2.5.0";
        long code = 12L;
        try {
            PackageInfo pi = appContext.getPackageManager().getPackageInfo(appContext.getPackageName(), 0);
            if (pi.versionName != null && !pi.versionName.isEmpty()) ver = pi.versionName;
            code = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Exception ignored) {}
        this.currentVersion = cleanVersion(ver);
        this.currentVersionCode = code;
    }

    static String cleanVersion(String v) {
        if (v == null) return "0.0.0";
        String s = v.trim();
        if (s.startsWith("v") || s.startsWith("V")) s = s.substring(1);
        int dash = s.indexOf('-');
        return dash > 0 ? s.substring(0, dash) : s;
    }

    static int compareVersions(String a, String b) {
        String[] pa = cleanVersion(a).split("\\.");
        String[] pb = cleanVersion(b).split("\\.");
        int n = Math.max(pa.length, pb.length);
        for (int i = 0; i < n; i++) {
            int va = i < pa.length ? parseIntSafe(pa[i]) : 0;
            int vb = i < pb.length ? parseIntSafe(pb[i]) : 0;
            if (va != vb) return Integer.compare(va, vb);
        }
        return 0;
    }

    private static int parseIntSafe(String s) {
        try { return Integer.parseInt(s.replaceAll("[^0-9]", "")); } catch (Exception e) { return 0; }
    }

    synchronized String statusJson() {
        try {
            return new JSONObject()
                .put("currentVersion", currentVersion)
                .put("currentVersionCode", currentVersionCode)
                .put("state", state)
                .put("available", available)
                .put("version", latestVersion)
                .put("versionCode", latestVersionCode)
                .put("notes", notes)
                .put("progress", progress)
                .put("error", error)
                .toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    private void notifyState() {
        Listener l = listener;
        if (l == null) return;
        String payload = statusJson();
        main.post(() -> l.onStateChanged(payload));
    }

    void checkAsync(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && lastCheckMs > 0 && now - lastCheckMs < 15 * 60_000L) return;
        if ("downloading".equals(state) || "verifying".equals(state) || "checking".equals(state)) return;
        state = "checking";
        error = "";
        notifyState();
        exec.execute(() -> {
            try {
                String body = fetchString(FEED_URL);
                JSONObject json = new JSONObject(body);
                String ver = cleanVersion(json.optString("version", ""));
                long code = json.optLong("versionCode", 0L);
                String relNotes = json.optString("notes", "");
                JSONObject assets = json.optJSONObject("assets");
                JSONObject asset = assets != null ? assets.optJSONObject(assetKey) : null;
                String url = asset != null ? asset.optString("url", "") : "";
                String sha = asset != null ? asset.optString("sha256", "").trim().toLowerCase(Locale.ROOT) : "";

                if (ver.isEmpty() || !isAllowedUrl(url) || !sha.matches("[0-9a-f]{64}")) {
                    throw new IllegalStateException("Invalid update manifest");
                }
                boolean isNewer = (code > 0 && code > currentVersionCode)
                    || (code == 0 && compareVersions(ver, currentVersion) > 0)
                    || compareVersions(ver, currentVersion) > 0;

                latestVersion = ver;
                latestVersionCode = code;
                notes = relNotes;
                downloadUrl = url;
                expectedSha256 = sha;
                available = isNewer;
                lastCheckMs = System.currentTimeMillis();
                state = isNewer ? "available" : "up-to-date";
                error = "";
            } catch (Exception e) {
                Log.w(TAG, "Update check failed: " + e.getMessage());
                state = available ? "available" : "error";
                error = force ? "Couldn’t check for updates right now." : "";
            }
            notifyState();
        });
    }

    void startInstall(Activity activity) {
        if ("downloading".equals(state) || "verifying".equals(state)) return;
        if (!available || !isAllowedUrl(downloadUrl) || expectedSha256.length() != 64) {
            checkAsync(true);
            return;
        }
        state = "downloading";
        progress = 0;
        error = "";
        notifyState();

        exec.execute(() -> {
            File target = ApkFileProvider.apkFile(appContext);
            File part = new File(target.getParentFile(), target.getName() + ".part");
            try {
                // Reuse already-verified downloaded APK if it matches expected SHA-256
                if (target.isFile() && sha256File(target).equals(expectedSha256)) {
                    progress = 100;
                    state = "installing";
                    notifyState();
                    main.post(() -> launchInstaller(activity));
                    return;
                }
                downloadVerified(downloadUrl, part, expectedSha256);
                if (target.exists()) target.delete();
                if (!part.renameTo(target)) throw new IllegalStateException("Failed to stage update APK");
                progress = 100;
                state = "installing";
                notifyState();
                main.post(() -> launchInstaller(activity));
            } catch (Exception e) {
                Log.w(TAG, "Update download failed", e);
                if (part.exists()) part.delete();
                state = "error";
                error = e.getMessage() != null && !e.getMessage().isEmpty()
                    ? e.getMessage() : "Update download failed. Please try again.";
                notifyState();
            }
        });
    }

    void onActivityResume(Activity activity) {
        if (!pendingInstallAfterPermission) return;
        if (Build.VERSION.SDK_INT < 26 || activity.getPackageManager().canRequestPackageInstalls()) {
            pendingInstallAfterPermission = false;
            launchInstaller(activity);
        }
    }

    private void launchInstaller(Activity activity) {
        if (activity == null || activity.isFinishing()) return;
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            pendingInstallAfterPermission = true;
            state = "permission";
            error = "Allow Melora Movies to install updates, then return.";
            notifyState();
            try {
                Intent perm = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName()));
                activity.startActivity(perm);
            } catch (Exception e) {
                state = "error";
                error = "Enable Install unknown apps for Melora Movies in Settings.";
                notifyState();
            }
            return;
        }
        try {
            Uri apkUri = ApkFileProvider.apkUri(activity);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(apkUri, ApkFileProvider.APK_MIME);
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            state = "installing";
            error = "";
            notifyState();
            activity.startActivity(install);
        } catch (Exception e) {
            Log.w(TAG, "Installer launch failed", e);
            state = "error";
            error = "Couldn’t open Android installer.";
            notifyState();
        }
    }

    private static boolean isAllowedUrl(String url) {
        return url != null && url.startsWith(ALLOWED_PREFIX);
    }

    private static HttpURLConnection openWithRedirects(String rawUrl) throws Exception {
        String current = rawUrl;
        for (int hops = 0; hops < 6; hops++) {
            URL url = new URL(current);
            if (!"https".equalsIgnoreCase(url.getProtocol())) {
                throw new SecurityException("Refusing non-HTTPS update URL");
            }
            HttpURLConnection c = (HttpURLConnection) url.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(12_000);
            c.setReadTimeout(25_000);
            c.setRequestProperty("User-Agent", USER_AGENT);
            int code = c.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null || loc.isEmpty()) throw new IllegalStateException("Redirect missing Location");
                current = new URL(url, loc).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                c.disconnect();
                throw new IllegalStateException("HTTP " + code);
            }
            return c;
        }
        throw new IllegalStateException("Too many redirects");
    }

    private static String fetchString(String url) throws Exception {
        HttpURLConnection c = openWithRedirects(url);
        try (InputStream in = new BufferedInputStream(c.getInputStream());
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) >= 0) {
                if (out.size() + n > 256 * 1024) throw new IllegalStateException("Manifest too large");
                out.write(buf, 0, n);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }

    private void downloadVerified(String url, File part, String expectedHex) throws Exception {
        HttpURLConnection c = openWithRedirects(url);
        long total = c.getContentLengthLong();
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        long read = 0L;
        int lastPct = -1;
        try (InputStream in = new BufferedInputStream(c.getInputStream());
             FileOutputStream out = new FileOutputStream(part)) {
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = in.read(buf)) >= 0) {
                out.write(buf, 0, n);
                sha.update(buf, 0, n);
                read += n;
                if (total > 0) {
                    int pct = (int) Math.min(99L, (read * 100L) / total);
                    if (pct != lastPct && (pct - lastPct >= 2 || pct == 99)) {
                        lastPct = pct;
                        progress = pct;
                        notifyState();
                    }
                }
            }
            out.getFD().sync();
        } finally {
            c.disconnect();
        }
        state = "verifying";
        notifyState();
        String actual = toHex(sha.digest());
        if (!actual.equals(expectedHex)) {
            throw new SecurityException("Update integrity check failed (SHA-256 mismatch)");
        }
    }

    private static String sha256File(File file) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new java.io.FileInputStream(file))) {
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = in.read(buf)) >= 0) sha.update(buf, 0, n);
        }
        return toHex(sha.digest());
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return sb.toString();
    }

    void shutdown() {
        listener = null;
        exec.shutdownNow();
    }
}
