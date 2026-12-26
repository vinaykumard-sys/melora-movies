package com.freedooom.tv;

import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Loopback playback proxy for mpv. Desktop equivalent of the TV player's DataSource stack:
 *
 *   progressive (MKV/MP4):  mpv -> /p/{sid}/video.mkv -> ParallelRangeFetcher (adaptive parallel HTTP-206 workers,
 *                           head/tail caches, fast-host passthrough) — same decision as ParallelRangeDataSource.open()
 *   HLS/DASH:               mpv -> /h/{sid}/{url}.m3u8 -> playlists rewritten so every playlist, key, init map and
 *                           segment request carries the stream's headers; disguised image-prefixed segments are
 *                           stripped like StripPrefixDataSource.
 */
final class StreamProxy {
    private static final int CONNECT_TIMEOUT_MS = 7000;
    private static final int READ_TIMEOUT_MS = 12000;
    private static final int PEEK_SIZE = 2048;
    private static final Pattern URI_ATTR = Pattern.compile("URI=\"([^\"]*)\"");
    private static final SecureRandom RNG = new SecureRandom();

    static final class Session {
        final String id;
        final String url;
        final Map<String, String> headers;
        final boolean hls;
        volatile long totalLen = -1L;
        volatile double lastMbps;
        volatile int lastWorkers;

        Session(String id, String url, Map<String, String> headers, boolean hls) {
            this.id = id;
            this.url = url;
            this.headers = headers;
            this.hls = hls;
        }
    }

    private final Map<String, Session> sessions = new ConcurrentHashMap<>();

    /** Registers a stream and returns the loopback URL mpv should open. */
    String register(String url, Map<String, String> headers, boolean hls, boolean dash) {
        byte[] raw = new byte[12];
        RNG.nextBytes(raw);
        String sid = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        Map<String, String> h = new LinkedHashMap<>();
        if (headers != null) {
            for (Map.Entry<String, String> e : headers.entrySet()) {
                if (e.getKey() != null && e.getValue() != null && !e.getValue().isEmpty()) h.put(e.getKey(), e.getValue());
            }
        }
        boolean playlist = hls || dash;
        Session s = new Session(sid, url, h, playlist);
        sessions.put(sid, s);
        String base = "http://127.0.0.1:" + DesktopMain.port;
        if (playlist) {
            return base + "/h/" + sid + "/" + encodeUrl(url) + (dash ? ".mpd" : ".m3u8");
        }
        return base + "/p/" + sid + "/" + progressiveName(url);
    }

    void clear() {
        sessions.clear();
    }

    private static final java.util.concurrent.ScheduledExecutorService REAPER =
        java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "freedooom-proxy-reaper");
            t.setDaemon(true);
            return t;
        });

    /** Forgets a session shortly after its player is gone (mpv may still be finishing in-flight reads). */
    void remove(String sid) {
        if (sid != null) REAPER.schedule(() -> sessions.remove(sid), 20, java.util.concurrent.TimeUnit.SECONDS);
    }

    /** Session id of a URL returned by {@link #register}. */
    static String sidOf(String proxyUrl) {
        String[] parts = proxyUrl.split("/");
        // http: "" 127.0.0.1:port p|h sid name
        return parts.length > 4 ? parts[4] : "";
    }

    /** Loopback URL for an external subtitle, fetched with the stream session's headers. */
    String subtitleUrl(String sid, String url, String ext) {
        return "http://127.0.0.1:" + DesktopMain.port + "/h/" + sid + "/" + encodeUrl(url) + "." + ext;
    }

    Session session(String sid) {
        return sessions.get(sid);
    }

    private static String progressiveName(String url) {
        String lower = url.toLowerCase(Locale.ROOT);
        int q = lower.indexOf('?');
        if (q >= 0) lower = lower.substring(0, q);
        if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video.mp4";
        if (lower.endsWith(".webm")) return "video.webm";
        if (lower.endsWith(".avi")) return "video.avi";
        if (lower.endsWith(".ts")) return "video.ts";
        return "video.mkv";
    }

    private static String contentTypeFor(String name) {
        if (name.endsWith(".mp4")) return "video/mp4";
        if (name.endsWith(".webm")) return "video/webm";
        if (name.endsWith(".ts")) return "video/mp2t";
        if (name.endsWith(".mkv")) return "video/x-matroska";
        return "application/octet-stream";
    }

    static String encodeUrl(String url) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(url.getBytes(StandardCharsets.UTF_8));
    }

    static String decodeUrl(String b64) {
        return new String(Base64.getUrlDecoder().decode(b64), StandardCharsets.UTF_8);
    }

    // ---------------------------------------------------------------- progressive

    void handleProgressive(HttpExchange ex) throws IOException {
        try {
            String[] parts = ex.getRequestURI().getRawPath().split("/");
            // ["", "p", sid, name]
            Session s = parts.length >= 4 ? sessions.get(parts[2]) : null;
            if (s == null) {
                ex.sendResponseHeaders(404, -1);
                return;
            }
            String name = parts[3];
            long[] range = parseRange(ex.getRequestHeaders().getFirst("Range"));
            boolean hasRange = range != null;
            long start = hasRange ? range[0] : 0L;
            long reqLen = hasRange && range[1] >= 0 ? (range[1] - start + 1) : -1L;
            boolean head = "HEAD".equalsIgnoreCase(ex.getRequestMethod());

            if (ParallelRangeFetcher.shouldAccelerateUrl(s.url, reqLen)) {
                serveAccelerated(ex, s, name, start, reqLen, hasRange, head);
            } else {
                servePassthrough(ex, s.url, s.headers, ex.getRequestHeaders().getFirst("Range"), head, contentTypeFor(name));
            }
        } catch (IOException e) {
            // Client (mpv) went away or upstream failed after headers were sent.
            DesktopMain.log("Proxy: " + e.getClass().getSimpleName() + " " + e.getMessage());
        } finally {
            ex.close();
        }
    }

    private void serveAccelerated(HttpExchange ex, Session s, String name, long start, long reqLen,
                                  boolean hasRange, boolean head) throws IOException {
        ParallelRangeFetcher fetcher = new ParallelRangeFetcher(
            s.url, s.headers, start, reqLen);
        long t0 = System.nanoTime();
        long len;
        try {
            len = fetcher.open();
        } catch (IOException e) {
            fetcher.close();
            DesktopMain.log("Proxy open failed (" + StreamBackend.safeHost(s.url) + " @" + start + "): " + e.getMessage());
            ex.sendResponseHeaders(502, -1);
            return;
        }
        long sent = 0L;
        try {
            if (reqLen < 0 && len >= 0) s.totalLen = start + len;
            ex.getResponseHeaders().set("Content-Type", contentTypeFor(name));
            ex.getResponseHeaders().set("Accept-Ranges", "bytes");
            int status = 200;
            if (hasRange || start > 0) {
                status = 206;
                String total = s.totalLen > 0 ? String.valueOf(s.totalLen) : "*";
                String end = len >= 0 ? String.valueOf(start + len - 1) : (s.totalLen > 0 ? String.valueOf(s.totalLen - 1) : "");
                ex.getResponseHeaders().set("Content-Range", "bytes " + start + "-" + end + "/" + total);
            }
            if (head) {
                if (len >= 0) ex.getResponseHeaders().set("Content-Length", String.valueOf(len));
                ex.sendResponseHeaders(status, -1);
                return;
            }
            ex.sendResponseHeaders(status, len > 0 ? len : (len == 0 ? -1 : 0));
            if (len == 0) return;
            byte[] buf = new byte[256 * 1024];
            try (OutputStream os = ex.getResponseBody()) {
                long reopenedAt = -1;
                while (true) {
                    int want = buf.length;
                    if (len > 0) {
                        long left = len - sent;
                        if (left <= 0) break;
                        if (left < want) want = (int) left;
                    }
                    int n = fetcher.read(buf, 0, want);
                    // A reader can catch up with the v9 chunk queue on a very fast source.
                    // Finish the promised HTTP range without replaying bytes or retrying a stalled offset.
                    if (n < 0 && len > sent && sent > 0 && sent != reopenedAt && !fetcher.isPassthrough()) {
                        reopenedAt = sent;
                        fetcher.close();
                        fetcher = new ParallelRangeFetcher(s.url, s.headers, start + sent, len - sent);
                        fetcher.open();
                        continue;
                    }
                    if (n < 0) break;
                    if (n == 0) continue;
                    os.write(buf, 0, n);
                    sent += n;
                    double mbps = fetcher.currentThroughputMbps();
                    if (mbps > 0) s.lastMbps = mbps;
                    s.lastWorkers = fetcher.isPassthrough() ? 1 : fetcher.activeWorkerCount();
                }
            }
        } finally {
            fetcher.close();
            long ms = Math.max(1L, (System.nanoTime() - t0) / 1_000_000L);
            if (sent > 4 * 1024 * 1024) {
                DesktopMain.log(String.format(Locale.ROOT,
                    "Range read %s @%d: %.1f MB in %d ms (%.1f Mbps, workers=%d)",
                    StreamBackend.safeHost(s.url), start, sent / 1048576.0, ms, sent * 8.0 / 1000.0 / ms, s.lastWorkers));
            }
        }
    }

    // ---------------------------------------------------------------- HLS / DASH

    void handleHls(HttpExchange ex) throws IOException {
        try {
            String[] parts = ex.getRequestURI().getRawPath().split("/");
            // ["", "h", sid, b64.ext]
            Session s = parts.length >= 4 ? sessions.get(parts[2]) : null;
            if (s == null) {
                ex.sendResponseHeaders(404, -1);
                return;
            }
            String last = parts[3];
            int dot = last.indexOf('.');
            String target;
            try {
                target = decodeUrl(dot > 0 ? last.substring(0, dot) : last);
            } catch (IllegalArgumentException bad) {
                ex.sendResponseHeaders(400, -1);
                return;
            }
            if (!target.startsWith("https://") && !target.startsWith("http://")) {
                ex.sendResponseHeaders(400, -1);
                return;
            }
            try {
                validatePublicHttpUrl(target);
            } catch (IOException blocked) {
                DesktopMain.log("HLS proxy blocked SSRF target for " + StreamBackend.safeHost(target));
                ex.sendResponseHeaders(403, -1);
                return;
            }
            String range = ex.getRequestHeaders().getFirst("Range");
            long[] parsedRange = parseRange(range);
            // mpv asks for "bytes=0-" on every open; that is a whole-resource read (playlists must be rewritten).
            if (range != null && (parsedRange == null || (parsedRange[0] == 0L && parsedRange[1] < 0L))) range = null;
            boolean head = "HEAD".equalsIgnoreCase(ex.getRequestMethod());
            HttpURLConnection conn = open(target, s.headers, range);
            int code = conn.getResponseCode();
            if (code >= 400) {
                DesktopMain.log("HLS upstream HTTP " + code + " for " + StreamBackend.safeHost(target));
                conn.disconnect();
                ex.sendResponseHeaders(code == 404 ? 404 : 502, -1);
                return;
            }
            String finalUrl = conn.getURL().toString();
            String ctype = conn.getContentType() != null ? conn.getContentType().toLowerCase(Locale.ROOT) : "";
            String lowerPath = pathOf(finalUrl);
            boolean looksPlaylist = ctype.contains("mpegurl") || lowerPath.endsWith(".m3u8") || lowerPath.endsWith(".m3u")
                || last.endsWith(".m3u8");
            boolean looksMpd = ctype.contains("dash+xml") || lowerPath.endsWith(".mpd") || last.endsWith(".mpd");
            InputStream in = conn.getInputStream();
            if (range == null && !head) {
                byte[] peek = new byte[PEEK_SIZE];
                int got = readUpTo(in, peek);
                String headText = new String(peek, 0, Math.max(0, got), StandardCharsets.UTF_8).replace("\ufeff", "").stripLeading();
                if (looksPlaylist || headText.startsWith("#EXTM3U")) {
                    byte[] rest = DesktopMain.readAll(in, 32 * 1024 * 1024);
                    byte[] all = new byte[got + rest.length];
                    System.arraycopy(peek, 0, all, 0, got);
                    System.arraycopy(rest, 0, all, got, rest.length);
                    String text = new String(all, StandardCharsets.UTF_8);
                    text = text.replace("\ufeff", "").stripLeading();
                    if (text.startsWith("#EXTM3U")) {
                        byte[] out = rewritePlaylist(text, finalUrl, s).getBytes(StandardCharsets.UTF_8);
                        ex.getResponseHeaders().set("Content-Type", "application/vnd.apple.mpegurl");
                        ex.getResponseHeaders().set("Cache-Control", "no-store");
                        ex.sendResponseHeaders(200, out.length);
                        try (OutputStream os = ex.getResponseBody()) { os.write(out); }
                        conn.disconnect();
                        return;
                    }
                    sendBytes(ex, all, looksMpd ? "application/dash+xml" : ctype);
                    conn.disconnect();
                    return;
                }
                // Media segment from byte 0: strip disguised image prefixes exactly like StripPrefixDataSource.
                int skip = got > 0 ? StreamSniffer.findDisguisedMediaOffset(peek, got) : 0;
                String overrideType = null;
                if (skip > 0) {
                    overrideType = isTsAt(peek, skip, got) ? "video/mp2t" : "video/mp4";
                } else if (ctype.startsWith("image/")) {
                    if (isTsAt(peek, 0, got)) overrideType = "video/mp2t";
                    else if (isFmp4At(peek, 0, got)) overrideType = "video/mp4";
                }
                long upstreamLen = conn.getContentLengthLong();
                long outLen = upstreamLen >= 0 ? Math.max(0L, upstreamLen - skip) : -1L;
                ex.getResponseHeaders().set("Content-Type", overrideType != null ? overrideType
                    : (ctype.isEmpty() ? "application/octet-stream" : ctype));
                ex.sendResponseHeaders(200, outLen > 0 ? outLen : 0);
                try (OutputStream os = ex.getResponseBody()) {
                    if (got > skip) os.write(peek, skip, got - skip);
                    pipe(in, os);
                } finally {
                    conn.disconnect();
                }
                return;
            }
            // Ranged segment (EXT-X-BYTERANGE) or HEAD: relay as-is.
            copyResponseHeaders(conn, ex);
            long len = conn.getContentLengthLong();
            if (head) {
                ex.sendResponseHeaders(code, -1);
                conn.disconnect();
                return;
            }
            ex.sendResponseHeaders(code, len > 0 ? len : 0);
            try (OutputStream os = ex.getResponseBody()) {
                pipe(in, os);
            } finally {
                conn.disconnect();
            }
        } catch (IOException e) {
            DesktopMain.log("HLS proxy: " + e.getClass().getSimpleName() + " " + e.getMessage());
            try { ex.sendResponseHeaders(502, -1); } catch (IOException ignored) {}
        } finally {
            ex.close();
        }
    }

    String rewritePlaylist(String text, String playlistUrl, Session s) {
        String base = "http://127.0.0.1:" + DesktopMain.port + "/h/" + s.id + "/";
        boolean hasMap = text.contains("#EXT-X-MAP");
        StringBuilder out = new StringBuilder(text.length() + 4096);
        boolean nextIsPlaylist = false;
        for (String rawLine : text.split("\r?\n")) {
            String line = rawLine.trim();
            if (line.isEmpty()) {
                out.append('\n');
                continue;
            }
            if (line.startsWith("#")) {
                String upper = line.toUpperCase(Locale.ROOT);
                if (upper.startsWith("#EXT-X-STREAM-INF")) nextIsPlaylist = true;
                String ext = upper.startsWith("#EXT-X-MEDIA") || upper.startsWith("#EXT-X-I-FRAME-STREAM-INF")
                    || upper.startsWith("#EXT-X-RENDITION-REPORT") ? ".m3u8"
                    : upper.startsWith("#EXT-X-MAP") ? ".mp4"
                    : (upper.startsWith("#EXT-X-KEY") || upper.startsWith("#EXT-X-SESSION-KEY")) ? ".key"
                    : null;
                if (ext != null) {
                    Matcher m = URI_ATTR.matcher(line);
                    StringBuffer sb = new StringBuffer();
                    while (m.find()) {
                        String ref = m.group(1);
                        String replacement = ref;
                        if (!ref.startsWith("data:") && !ref.startsWith("skd:")) {
                            String abs = resolve(playlistUrl, ref);
                            if (abs != null) replacement = base + encodeUrl(abs) + ext;
                        }
                        m.appendReplacement(sb, Matcher.quoteReplacement("URI=\"" + replacement + "\""));
                    }
                    m.appendTail(sb);
                    out.append(sb).append('\n');
                } else {
                    out.append(line).append('\n');
                }
                continue;
            }
            String abs = resolve(playlistUrl, line);
            if (abs == null) {
                out.append(line).append('\n');
                nextIsPlaylist = false;
                continue;
            }
            String ext = nextIsPlaylist ? ".m3u8" : segmentExt(abs, hasMap);
            out.append(base).append(encodeUrl(abs)).append(ext).append('\n');
            nextIsPlaylist = false;
        }
        return out.toString();
    }

    private static String segmentExt(String url, boolean hasMap) {
        String p = pathOf(url);
        int dot = p.lastIndexOf('.');
        int slash = p.lastIndexOf('/');
        if (dot > slash && dot >= 0) {
            String e = p.substring(dot + 1);
            switch (e) {
                case "ts": case "m4s": case "mp4": case "m4a": case "m4v": case "aac": case "ac3": case "eac3":
                case "mp3": case "vtt": case "webvtt": case "mkv": case "cmfv": case "cmfa": case "m3u8":
                    return "." + e;
                default:
                    break;
            }
        }
        return hasMap ? ".m4s" : ".ts";
    }

    private static String pathOf(String url) {
        String lower = url.toLowerCase(Locale.ROOT);
        int q = lower.indexOf('?');
        if (q >= 0) lower = lower.substring(0, q);
        int h = lower.indexOf('#');
        if (h >= 0) lower = lower.substring(0, h);
        return lower;
    }

    private static String resolve(String base, String ref) {
        try {
            return new URL(new URL(base), ref).toString();
        } catch (Exception e) {
            return null;
        }
    }

    static boolean isTsAt(byte[] data, int offset, int len) {
        return offset >= 0 && offset + 188 < len && data[offset] == 0x47 && data[offset + 188] == 0x47;
    }

    static boolean isFmp4At(byte[] data, int offset, int len) {
        int i = offset + 4;
        if (offset < 0 || i + 4 > len) return false;
        return (data[i] == 'f' && data[i + 1] == 't' && data[i + 2] == 'y' && data[i + 3] == 'p')
            || (data[i] == 's' && data[i + 1] == 't' && data[i + 2] == 'y' && data[i + 3] == 'p')
            || (data[i] == 'm' && data[i + 1] == 'o' && data[i + 2] == 'o' && data[i + 3] == 'f');
    }

    // ---------------------------------------------------------------- plumbing

    /** Validates that a URL is HTTP(S) and does not resolve to loopback, private, link-local, or unspecified IPs. */
    static void validatePublicHttpUrl(String rawUrl) throws IOException {
        URL u;
        try {
            u = new URL(rawUrl);
        } catch (Exception e) {
            throw new IOException("Invalid URL");
        }
        String proto = u.getProtocol() != null ? u.getProtocol().toLowerCase(Locale.ROOT) : "";
        if (!"http".equals(proto) && !"https".equals(proto)) {
            throw new IOException("Disallowed protocol: " + proto);
        }
        String host = u.getHost();
        if (host == null || host.isEmpty()) {
            throw new IOException("Missing host");
        }
        if ("localhost".equalsIgnoreCase(host) || host.toLowerCase(Locale.ROOT).endsWith(".localhost")) {
            throw new IOException("Blocked loopback host");
        }
        InetAddress[] addrs = InetAddress.getAllByName(host);
        if (addrs == null || addrs.length == 0) {
            throw new IOException("Unresolvable host");
        }
        for (InetAddress addr : addrs) {
            if (isDisallowedAddress(addr)) {
                throw new IOException("Blocked non-public address for host " + host);
            }
        }
    }

    private static boolean isDisallowedAddress(InetAddress addr) {
        if (addr.isAnyLocalAddress() || addr.isLoopbackAddress() || addr.isLinkLocalAddress()
                || addr.isSiteLocalAddress() || addr.isMulticastAddress()) {
            return true;
        }
        byte[] b = addr.getAddress();
        if (addr instanceof Inet4Address && b.length == 4) {
            int b0 = b[0] & 0xFF;
            int b1 = b[1] & 0xFF;
            if (b0 == 0 || b0 == 127 || b0 == 10) return true;
            if (b0 == 172 && b1 >= 16 && b1 <= 31) return true;
            if (b0 == 192 && b1 == 168) return true;
            if (b0 == 169 && b1 == 254) return true;
        } else if (addr instanceof Inet6Address && b.length == 16) {
            // fc00::/7 Unique Local Addresses
            if ((b[0] & 0xFE) == 0xFC) return true;
            // ::ffff:0:0/96 IPv4-mapped IPv6
            boolean v4Mapped = true;
            for (int i = 0; i < 10; i++) {
                if (b[i] != 0) { v4Mapped = false; break; }
            }
            if (v4Mapped && (b[10] & 0xFF) == 0xFF && (b[11] & 0xFF) == 0xFF) {
                int b0 = b[12] & 0xFF;
                int b1 = b[13] & 0xFF;
                if (b0 == 0 || b0 == 127 || b0 == 10) return true;
                if (b0 == 172 && b1 >= 16 && b1 <= 31) return true;
                if (b0 == 192 && b1 == 168) return true;
                if (b0 == 169 && b1 == 254) return true;
            }
        }
        return false;
    }

    /** Opens an upstream connection following redirects across http/https (ExoPlayer allowCrossProtocolRedirects). */
    static HttpURLConnection open(String url, Map<String, String> headers, String range) throws IOException {
        String current = url;
        for (int hop = 0; hop < 6; hop++) {
            validatePublicHttpUrl(current);
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            boolean hasUa = false;
            if (headers != null) {
                for (Map.Entry<String, String> e : headers.entrySet()) {
                    if ("range".equalsIgnoreCase(e.getKey())) continue;
                    conn.setRequestProperty(e.getKey(), e.getValue());
                    if ("user-agent".equalsIgnoreCase(e.getKey())) hasUa = true;
                }
            }
            if (!hasUa) conn.setRequestProperty("User-Agent", StreamBackend.BROWSER_UA);
            if (range != null) conn.setRequestProperty("Range", range);
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400 && code != 304) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new IOException("Redirect without Location");
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many redirects");
    }

    private void servePassthrough(HttpExchange ex, String url, Map<String, String> headers, String range,
                                  boolean head, String fallbackType) throws IOException {
        HttpURLConnection conn;
        try {
            conn = open(url, headers, range);
        } catch (IOException e) {
            ex.sendResponseHeaders(502, -1);
            return;
        }
        int code = conn.getResponseCode();
        if (code >= 400) {
            DesktopMain.log("Upstream HTTP " + code + " for " + StreamBackend.safeHost(url));
            conn.disconnect();
            ex.sendResponseHeaders(502, -1);
            return;
        }
        copyResponseHeaders(conn, ex);
        if (ex.getResponseHeaders().getFirst("Content-Type") == null) {
            ex.getResponseHeaders().set("Content-Type", fallbackType);
        }
        long len = conn.getContentLengthLong();
        if (head) {
            ex.sendResponseHeaders(code, -1);
            conn.disconnect();
            return;
        }
        ex.sendResponseHeaders(code, len > 0 ? len : 0);
        try (InputStream in = conn.getInputStream(); OutputStream os = ex.getResponseBody()) {
            pipe(in, os);
        } finally {
            conn.disconnect();
        }
    }

    private static void copyResponseHeaders(HttpURLConnection conn, HttpExchange ex) {
        for (String h : new String[]{"Content-Type", "Content-Range", "Accept-Ranges", "Content-Length"}) {
            String v = conn.getHeaderField(h);
            if (v != null && !"Content-Length".equals(h)) ex.getResponseHeaders().set(h, v);
        }
    }

    private static void sendBytes(HttpExchange ex, byte[] body, String type) throws IOException {
        ex.getResponseHeaders().set("Content-Type", type == null || type.isEmpty() ? "application/octet-stream" : type);
        ex.sendResponseHeaders(200, body.length == 0 ? -1 : body.length);
        if (body.length > 0) {
            try (OutputStream os = ex.getResponseBody()) { os.write(body); }
        }
    }

    private static int readUpTo(InputStream in, byte[] buf) throws IOException {
        int total = 0;
        while (total < buf.length) {
            int n = in.read(buf, total, buf.length - total);
            if (n < 0) break;
            total += n;
        }
        return total;
    }

    private static void pipe(InputStream in, OutputStream os) throws IOException {
        byte[] buf = new byte[128 * 1024];
        int n;
        while ((n = in.read(buf)) >= 0) {
            if (n > 0) os.write(buf, 0, n);
        }
    }

    /** Parses "bytes=S-" / "bytes=S-E". Returns {start, end(-1 if open)} or null. */
    static long[] parseRange(String header) {
        if (header == null) return null;
        String h = header.trim().toLowerCase(Locale.ROOT);
        if (!h.startsWith("bytes=")) return null;
        String spec = h.substring(6);
        int comma = spec.indexOf(',');
        if (comma >= 0) spec = spec.substring(0, comma);
        int dash = spec.indexOf('-');
        if (dash <= 0) return null;
        try {
            long start = Long.parseLong(spec.substring(0, dash).trim());
            String endText = spec.substring(dash + 1).trim();
            long end = endText.isEmpty() ? -1L : Long.parseLong(endText);
            if (start < 0 || (end >= 0 && end < start)) return null;
            return new long[]{start, end};
        } catch (NumberFormatException e) {
            return null;
        }
    }
}
