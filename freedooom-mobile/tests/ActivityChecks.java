package com.freedooom.tv;

import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;
import java.util.zip.GZIPInputStream;

/** The activity log against a local server: consent first, nothing lost, no stream addresses, off means off. */
final class ActivityChecks {
    static volatile int answer = 200;
    static final List<Map<String, Object>> batches = new CopyOnWriteArrayList<>();

    public static void main(String[] args) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", x -> {
            byte[] body = new GZIPInputStream(new ByteArrayInputStream(x.getRequestBody().readAllBytes())).readAllBytes();
            batches.add(MiniJson.asObject(MiniJson.parse(new String(body, StandardCharsets.UTF_8))));
            x.sendResponseHeaders(answer, -1);
            x.close();
        });
        server.start();
        String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/events";
        File dir = Files.createTempDirectory("melora-activity").toFile();

        ActivityLog.initForTest(dir, url);
        assert ActivityLog.statusJson().contains("\"asked\":false");
        ActivityLog.play("title", "Dune", "year", 2021);
        ActivityLog.event("source", null, "best", Arrays.asList("A", "B"), "seekable", true, "nothing", null);
        ActivityLog.problem("error", "Failed https://cdn.example.com/token/abc.mkv?sig=SECRET now");
        ActivityLog.line("error", "Tag", "line", new RuntimeException("GET http://u:pw@host.example/x/SECRET"));
        Thread.sleep(400);
        assert batches.isEmpty() : "uploaded before the viewer answered";

        // A crash is on disk by the time the handler returns, and the next launch sends it.
        ActivityLog.crash(Thread.currentThread(), new IllegalStateException("boom"));
        assert read(dir).contains("boom") : "crash was not written straight away";
        String code = ActivityLog.statusJson();
        ActivityLog.initForTest(dir, url);
        assert ActivityLog.statusJson().equals(code) : "device id changed between launches";

        answer = 503;
        ActivityLog.setEnabled(true);
        until(() -> batches.size() == 1);
        Thread.sleep(200);
        assert queued(dir) == 1 : "a refused batch must stay queued";
        batches.clear();
        answer = 200;
        ActivityLog.initForTest(dir, url);
        ActivityLog.flush();
        until(() -> batches.size() == 1 && queued(dir) == 0);

        Map<String, Object> batch = batches.get(0);
        String sent = MiniJson.stringify(batch);
        assert !sent.contains("SECRET") && !sent.contains("pw@") : sent;
        assert sent.contains("cdn.example.com") && sent.contains("boom") : sent;
        List<?> events = (List<?>) batch.get("events");
        assert events.size() == 5 : events.size();
        for (int i = 0; i < events.size(); i++) {
            Map<String, Object> e = MiniJson.asObject(events.get(i));
            assert ((Number) e.get("n")).intValue() == i + 1 : "sequence " + e;
            assert e.get("p") != null && e.get("s") != null && e.get("t") != null : e;
        }

        answer = 400; // refused for good: drop it instead of retrying forever
        ActivityLog.problem("error", "bad batch");
        until(() -> batches.size() == 2 && queued(dir) == 0);

        ActivityLog.event("log", "held");
        ActivityLog.setEnabled(false);
        ActivityLog.problem("error", "after off");
        Thread.sleep(400);
        assert batches.size() == 2 : "uploaded after being turned off";
        assert read(dir).isEmpty() : "kept events after being turned off";
        ActivityLog.initForTest(dir, url);
        assert ActivityLog.statusJson().contains("\"enabled\":false") : "off did not survive a restart";

        server.stop(0);
        System.out.println("PASS activity log: consent, retry, order, url cleaning, crash, off");
        System.exit(0);
    }

    private static int queued(File dir) {
        String[] names = dir.list((d, n) -> n.endsWith(".jsonl"));
        return names == null ? 0 : names.length;
    }

    private static String read(File dir) throws Exception {
        StringBuilder all = new StringBuilder();
        for (File f : dir.listFiles((d, n) -> n.endsWith(".jsonl"))) all.append(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
        return all.toString();
    }

    private static void until(BooleanSupplier done) throws Exception {
        for (int i = 0; i < 100; i++) {
            if (done.getAsBoolean()) return;
            Thread.sleep(50);
        }
        throw new AssertionError("timed out; batches=" + batches.size());
    }
}
