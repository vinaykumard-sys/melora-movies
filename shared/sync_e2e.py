import json
import os
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SB_HOST = "https://shayisuhjkpuulmouxju.supabase.co"


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server(directory: Path):
    handler = partial(QuietHandler, directory=str(directory))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{server.server_address[1]}"


def main():
    mobile_srv, mobile_url = start_server(ROOT / "freedooom-mobile" / "assets")
    tv_srv, tv_url = start_server(ROOT / "freedooom" / "assets")

    db_state = {}
    pair_codes = {}
    offline = {"enabled": False}
    users = {
        "a@melora.test": {"id": "uid-a", "email": "a@melora.test", "access_token": "tok-a", "refresh_token": "ref-a"},
        "b@melora.test": {"id": "uid-b", "email": "b@melora.test", "access_token": "tok-b", "refresh_token": "ref-b"},
    }
    tokens = {u["access_token"]: u for u in users.values()}
    refresh_tokens = {u["refresh_token"]: u for u in users.values()}

    def handle_route(route):
        url = route.request.url
        if not url.startswith(SB_HOST):
            if url.startswith(mobile_url) or url.startswith(tv_url):
                route.continue_()
            else:
                route.fulfill(status=200, content_type="application/json", body="{}")
            return

        if offline["enabled"]:
            route.abort("failed")
            return

        parsed = urlparse(url)
        path = parsed.path
        method = route.request.method
        headers = route.request.headers
        auth_tok = headers.get("authorization", "").replace("Bearer ", "")

        if path == "/auth/v1/token":
            qs = parse_qs(parsed.query)
            body = json.loads(route.request.post_data or "{}")
            grant = qs.get("grant_type", [""])[0]
            if grant == "password":
                u = users.get(body.get("email"))
                if not u:
                    route.fulfill(status=400, content_type="application/json", body=json.dumps({"msg": "Invalid login"}))
                    return
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "access_token": u["access_token"],
                        "refresh_token": u["refresh_token"],
                        "user": {"id": u["id"], "email": u["email"]},
                    }),
                )
                return
            if grant == "refresh_token":
                u = refresh_tokens.get(body.get("refresh_token"))
                if not u:
                    route.fulfill(status=400, content_type="application/json", body=json.dumps({"msg": "Invalid refresh"}))
                    return
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "access_token": u["access_token"],
                        "refresh_token": u["refresh_token"],
                        "user": {"id": u["id"], "email": u["email"]},
                    }),
                )
                return

        if path == "/rest/v1/melora_user_state":
            u = tokens.get(auth_tok)
            if not u:
                route.fulfill(status=401, content_type="application/json", body=json.dumps({"message": "Unauthorized"}))
                return
            if method == "GET":
                row = db_state.get(u["id"])
                route.fulfill(status=200, content_type="application/json", body=json.dumps([row] if row else []))
                return
            if method == "POST":
                body = json.loads(route.request.post_data or "{}")
                assert body.get("user_id") == u["id"]
                db_state[u["id"]] = body
                route.fulfill(status=201, content_type="application/json", body=json.dumps([body]))
                return

        if path == "/rest/v1/melora_pair_codes":
            qs = parse_qs(parsed.query)
            if method == "POST":
                body = json.loads(route.request.post_data or "{}")
                code = body["code"]
                pair_codes[code] = {"code": code, "status": "pending", "refresh_token": None}
                route.fulfill(status=201, content_type="application/json", body=json.dumps([pair_codes[code]]))
                return
            if method == "PATCH":
                u = tokens.get(auth_tok)
                if not u:
                    route.fulfill(status=401, content_type="application/json", body="{}")
                    return
                code = qs.get("code", [""])[0].replace("eq.", "")
                body = json.loads(route.request.post_data or "{}")
                if code in pair_codes:
                    pair_codes[code].update(body)
                    route.fulfill(status=200, content_type="application/json", body=json.dumps([pair_codes[code]]))
                else:
                    route.fulfill(status=200, content_type="application/json", body="[]")
                return
            if method == "GET":
                code = qs.get("code", [""])[0].replace("eq.", "")
                row = pair_codes.get(code)
                route.fulfill(status=200, content_type="application/json", body=json.dumps([row] if row else []))
                return

        route.fulfill(status=200, content_type="application/json", body="{}")

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # 1. Account A on Mobile: sign in, save movie with secret fields, verify sanitization
        ctx_a = browser.new_context(viewport={"width": 412, "height": 915})
        ctx_a.route("**/*", handle_route)
        page_a = ctx_a.new_page()
        page_a.goto(mobile_url + "/index.html")
        page_a.wait_for_load_state("domcontentloaded")
        page_a.evaluate("""async () => {
            sbSession = {access_token:'tok-a', refresh_token:'ref-a', user:{id:'uid-a', email:'a@melora.test'}};
            localStorage.meloraSbSession = JSON.stringify(sbSession);
            saved = [{id:'tt9000001', type:'movie', name:'Account A Film', stream:'https://secret/token.m3u8', token:'secret', _savedAt: Date.now()}];
            progress = {'tt9000001': {id:'tt9000001', seconds:120, duration:3600, updated:Date.now(), url:'https://private.stream/abc'}};
            await cloudPush(true);
        }""")
        assert "uid-a" in db_state, "Account A state should be pushed"
        pushed_a = db_state["uid-a"]
        assert "stream" not in pushed_a["saved"][0] and "token" not in pushed_a["saved"][0], "Tokens/stream URLs must be stripped"
        assert "url" not in pushed_a["progress"]["tt9000001"], "Playback URL must be stripped from progress"

        # 2. Offline queue + online flush
        offline["enabled"] = True
        page_a.evaluate("""async () => {
            progress['tt9000002'] = {id:'tt9000002', seconds:45, duration:1800, updated:Date.now()};
            await cloudPush(true);
        }""")
        dirty = page_a.evaluate("() => localStorage.meloraSyncDirty")
        assert dirty == "1", f"Expected dirty flag while offline, got {dirty}"
        offline["enabled"] = False
        page_a.evaluate("() => window.dispatchEvent(new Event('online'))")
        page_a.wait_for_timeout(400)
        dirty_after = page_a.evaluate("() => localStorage.meloraSyncDirty || null")
        assert dirty_after is None, "Expected dirty flag cleared after online flush"
        assert "tt9000002" in db_state["uid-a"]["progress"], "Offline progress should sync after reconnect"

        # 3. Account B isolation on fresh Mobile context
        ctx_b = browser.new_context(viewport={"width": 412, "height": 915})
        ctx_b.route("**/*", handle_route)
        page_b = ctx_b.new_page()
        page_b.goto(mobile_url + "/index.html")
        page_b.wait_for_load_state("domcontentloaded")
        b_saved_len = page_b.evaluate("""async () => {
            sbSession = {access_token:'tok-b', refresh_token:'ref-b', user:{id:'uid-b', email:'b@melora.test'}};
            localStorage.meloraSbSession = JSON.stringify(sbSession);
            await cloudPull();
            return saved.length;
        }""")
        assert b_saved_len == 0, f"Account B must not see Account A saved items, got {b_saved_len}"

        # 4. TV Pairing code generation -> Account A approval -> TV session exchange
        ctx_tv = browser.new_context(viewport={"width": 1280, "height": 720})
        ctx_tv.route("**/*", handle_route)
        page_tv = ctx_tv.new_page()
        page_tv.goto(tv_url + "/index.html")
        page_tv.wait_for_load_state("domcontentloaded")
        page_tv.evaluate("() => openCloudSync(document.body)")
        page_tv.get_by_role("button", name="Pair this TV (6-char code)").click()
        page_tv.wait_for_timeout(300)
        assert len(pair_codes) == 1, "TV should register a 6-char pairing code"
        pair_code = next(iter(pair_codes.keys()))

        # Account A approves the code via Mobile UI
        page_a.evaluate("() => openCloudSync(document.body)")
        page_a.get_by_placeholder("Enter 6-char TV code (e.g. MLR742)").fill(pair_code)
        page_a.get_by_role("button", name="Approve TV pairing code").click()
        page_a.wait_for_timeout(300)
        assert pair_codes[pair_code]["status"] == "approved", "Pairing code should be approved by Account A"

        # Wait up to 4.5s for TV 3s poll to exchange refresh_token & pull Account A's state
        page_tv.wait_for_timeout(3600)
        tv_email = page_tv.evaluate("() => sbSession?.user?.email || ''")
        tv_saved = page_tv.evaluate("() => saved.map(x => x.id)")
        assert tv_email == "a@melora.test", f"Expected TV paired as a@melora.test, got {tv_email!r}"
        assert "tt9000001" in tv_saved, f"Expected TV to pull Account A saved movies, got {tv_saved}"

        browser.close()

    mobile_srv.shutdown()
    tv_srv.shutdown()
    print("PASS sync_e2e: two-account isolation, sanitization, offline queue flush, and TV pairing")


if __name__ == "__main__":
    main()
