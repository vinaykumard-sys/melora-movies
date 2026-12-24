package com.freedooom.tv;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Queue;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import java.util.zip.GZIPOutputStream;

/**
 * The testing log: what was played, every failure, and the app's own log lines, sent to the telemetry server so problems can
 * be fixed. Electron has the same thing in electron/activity.js; both speak the format activity-server/ expects.
 *
 * Events are appended to a file first and uploaded in the background, so nothing is lost offline or in a crash.
 * Nothing is uploaded until the viewer has answered the one-time notice, and nothing is kept once they turn it off.
 * Never logged: stream addresses (they carry access tokens, so only the host is kept), cookies or names.
 */
final class ActivityLog {
    static final String ENDPOINT =
        "https://br-billowing-shadow-bivbmzpu-ingest.compute.c-5.ap-southeast-1.aws.neon.tech/v1/events";
    private static final int BATCH_EVENTS = 200;
    private static final int BATCH_BYTES = 200_000;
    private static final int MAX_BATCHES = 60;
    private static final long FLUSH_SEC = 60L;
    private static final Pattern URL_TAIL = Pattern.compile("(?i)\\b(https?://)(?:[^\\s/@\"']*@)?([^\\s/?#\"']+)[^\\s\"']*");

    private static volatile ActivityLog instance;

    private final File dir;
    private final File current;
    private final File stateFile;
    private final String endpoint;
    private final Map<String, Object> device = new LinkedHashMap<>();
    private final String version;
    private final String session = UUID.randomUUID().toString();
    private final Properties state = new Properties();
    // Two threads, so a slow upload never holds up getting events onto the disk.
    private final ScheduledExecutorService uploader = thread("melora-activity-upload");
    private final ExecutorService writer = thread("melora-activity");
    private final Queue<Map<String, Object>> unwritten = new ConcurrentLinkedQueue<>();
    private final AtomicInteger seq = new AtomicInteger();
    private int plays, currentEvents;
    private volatile String playId;
    private volatile long lastProgressMs;
    private long retryAfterMs, backoffMs;

    private ActivityLog(File dir, String endpoint, String platform, String model, String os, String version) {
        this.dir = dir;
        this.endpoint = endpoint;
        this.version = version;
        current = new File(dir, "current.jsonl");
        stateFile = new File(dir, "state.properties");
        dir.mkdirs();
        try (InputStream in = new FileInputStream(stateFile)) { state.load(in); } catch (IOException ignored) {}
        if (state.getProperty("id") == null) {
            state.setProperty("id", UUID.randomUUID().toString());
            saveState();
        }
        device.put("id", state.getProperty("id"));
        device.put("platform", platform);
        device.put("model", model);
        device.put("os", os);
        device.put("version", version);
        rotate(); // whatever the last launch left behind
        uploader.scheduleWithFixedDelay(this::upload, 10L, FLUSH_SEC, TimeUnit.SECONDS);
    }

    static synchronized void init(File dir, String platform, String model, String os, String version) {
        if (instance == null) instance = new ActivityLog(dir, ENDPOINT, platform, model, os, version);
    }

    /** Tests only: a fresh log that talks to a local server. */
    static synchronized void initForTest(File dir, String endpoint) {
        if (instance != null) instance.uploader.shutdownNow();
        instance = new ActivityLog(dir, endpoint, "test", "test", "test", "0");
    }

    // ---- recording -------------------------------------------------------------------------------------------

    /** Starts a new play: everything after this belongs to it until the next one. */
    static void play(Object... data) {
        ActivityLog log = instance;
        if (log == null) return;
        log.playId = log.session.substring(0, 8) + "-" + (++log.plays);
        log.lastProgressMs = 0L;
        event("play", null, data);
    }

    static void event(String kind, String message, Object... data) {
        ActivityLog log = instance;
        if (log != null) log.add(kind, "info", message, map(data));
    }

    /** Something broke for the viewer; uploaded right away. */
    static void problem(String kind, String message, Object... data) {
        ActivityLog log = instance;
        if (log == null) return;
        log.add(kind, "error", message, map(data));
        flush();
    }

    /** Where the viewer is in the film; at most one a minute unless playback stopped. */
    static void progress(long positionSec, long durationSec, boolean stopped) {
        ActivityLog log = instance;
        if (log == null) return;
        long now = System.nanoTime() / 1_000_000L;
        if (!stopped && log.lastProgressMs != 0L && now - log.lastProgressMs < 60_000L) return;
        log.lastProgressMs = now;
        event("progress", null, "position", positionSec, "duration", durationSec, "stopped", stopped);
    }

    static void line(String level, String tag, String message, Throwable error) {
        ActivityLog log = instance;
        if (log == null) return;
        Map<String, Object> data = map("tag", tag);
        if (error != null) data.put("stack", stack(error));
        log.add("log", level, message, data);
    }

    /** Called from the uncaught-exception handler: written straight to disk, uploaded on the next launch. */
    static void crash(Thread thread, Throwable error) {
        ActivityLog log = instance;
        if (log == null) return;
        log.add("crash", "error", String.valueOf(error), map("thread", thread.getName(), "stack", stack(error)));
        log.writeAll();
    }

    // ---- viewer's choice -------------------------------------------------------------------------------------

    static String statusJson() {
        ActivityLog log = instance;
        if (log == null) return "{}";
        synchronized (log) {
            return MiniJson.stringify(map("enabled", log.enabled(), "asked", log.asked(),
                "code", log.state.getProperty("id").substring(0, 6).toUpperCase(Locale.ROOT)));
        }
    }

    static void setEnabled(boolean on) {
        ActivityLog log = instance;
        if (log == null) return;
        synchronized (log) {
            log.state.setProperty("enabled", String.valueOf(on));
            log.saveState();
            if (!on) {
                log.unwritten.clear();
                for (File f : log.batches()) f.delete();
                log.current.delete();
                log.currentEvents = 0;
            }
        }
        flush();
    }

    static void flush() {
        ActivityLog log = instance;
        if (log != null) log.uploader.execute(log::upload);
    }

    // ---- internals -------------------------------------------------------------------------------------------

    private static ScheduledExecutorService thread(String name) {
        return Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, name);
            t.setDaemon(true);
            t.setPriority(Thread.MIN_PRIORITY);
            return t;
        });
    }

    private boolean asked() { return state.getProperty("enabled") != null; }

    private boolean enabled() { return !"false".equals(state.getProperty("enabled")); }

    private void saveState() {
        try (OutputStream out = new FileOutputStream(stateFile)) { state.store(out, null); } catch (IOException ignored) {}
    }

    private void add(String kind, String level, String message, Map<String, Object> data) {
        if (!enabled()) return;
        Map<String, Object> e = new LinkedHashMap<>();
        e.put("s", session);
        e.put("n", seq.incrementAndGet());
        e.put("t", System.currentTimeMillis());
        e.put("v", version);
        if (playId != null) e.put("p", playId);
        e.put("k", kind);
        e.put("l", level);
        if (message != null) e.put("m", clean(message, 2000));
        for (Map.Entry<String, Object> d : data.entrySet()) {
            if (d.getValue() instanceof String) d.setValue(clean((String) d.getValue(), 6000));
        }
        e.put("d", data);
        unwritten.add(e);
        writer.execute(this::writeAll);
    }

    private synchronized void writeAll() {
        if (unwritten.isEmpty()) return;
        try (OutputStream out = new FileOutputStream(current, true)) {
            for (Map<String, Object> e; (e = unwritten.poll()) != null; currentEvents++) {
                if (enabled()) out.write((MiniJson.stringify(e) + "\n").getBytes(StandardCharsets.UTF_8));
            }
        } catch (IOException ignored) {
            return; // disk full or gone: logging must never get in the way of playback
        }
        if (currentEvents >= BATCH_EVENTS || current.length() >= BATCH_BYTES) rotate();
    }

    private synchronized void rotate() {
        currentEvents = 0;
        if (current.length() == 0L) return;
        current.renameTo(new File(dir, String.format(Locale.ROOT, "batch-%d-%09d.jsonl", System.currentTimeMillis(), seq.get())));
        List<File> all = batches();
        for (int i = 0; i < all.size() - MAX_BATCHES; i++) all.get(i).delete();
    }

    private List<File> batches() {
        File[] files = dir.listFiles((d, name) -> name.startsWith("batch-"));
        if (files == null) return new ArrayList<>();
        Arrays.sort(files);
        return new ArrayList<>(Arrays.asList(files));
    }

    private void upload() {
        long now = System.nanoTime() / 1_000_000L;
        List<File> waiting;
        synchronized (this) {
            if (!enabled() || !asked() || (backoffMs > 0L && now < retryAfterMs)) return;
            writeAll();
            rotate();
            waiting = batches();
        }
        for (File batch : waiting) {
            int status;
            try {
                status = post(batch);
            } catch (Exception e) {
                status = 0;
            }
            if (status == 0 || status == 429 || status >= 500 || status == 404) {
                backoffMs = Math.min(Math.max(FLUSH_SEC * 1000L, backoffMs * 2L), 1_800_000L);
                retryAfterMs = System.nanoTime() / 1_000_000L + backoffMs;
                return;
            }
            backoffMs = 0L;
            batch.delete(); // stored, or refused for good
        }
    }

    private int post(File batch) throws IOException {
        List<Object> events = new ArrayList<>();
        for (String line : new String(Files.readAllBytes(batch.toPath()), StandardCharsets.UTF_8).split("\n")) {
            Map<String, Object> e;
            try { e = MiniJson.asObject(MiniJson.parse(line)); } catch (RuntimeException torn) { continue; }
            if (e != null) events.add(e);
        }
        if (events.isEmpty()) return 200;
        ByteArrayOutputStream packed = new ByteArrayOutputStream();
        try (OutputStream gz = new GZIPOutputStream(packed)) {
            gz.write(MiniJson.stringify(map("sent", System.currentTimeMillis(), "device", device, "events", events))
                .getBytes(StandardCharsets.UTF_8));
        }
        HttpURLConnection c = (HttpURLConnection) new URL(endpoint).openConnection();
        try {
            c.setConnectTimeout(10_000);
            c.setReadTimeout(20_000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/octet-stream");
            c.setFixedLengthStreamingMode(packed.size());
            try (OutputStream out = c.getOutputStream()) { packed.writeTo(out); }
            return c.getResponseCode();
        } finally {
            c.disconnect();
        }
    }

    static String clean(String text, int max) {
        String s = URL_TAIL.matcher(text).replaceAll("$1$2/…");
        return s.length() > max ? s.substring(0, max) + "…" : s;
    }

    private static String stack(Throwable error) {
        StringWriter out = new StringWriter();
        error.printStackTrace(new PrintWriter(out));
        return out.toString();
    }

    private static Map<String, Object> map(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) if (kv[i + 1] != null) m.put(String.valueOf(kv[i]), kv[i + 1]);
        return m;
    }
}
