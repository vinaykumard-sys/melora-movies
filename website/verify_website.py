import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

WEBSITE_DIR = Path(__file__).resolve().parent
ARTIFACT_SCREENSHOT = Path("/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/0b34bc52-f2d7-4b95-869b-9374d40c5469/website_preview.png")


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(WEBSITE_DIR)))
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    base_url = f"http://127.0.0.1:{srv.server_address[1]}"

    with sync_playwright() as p:
        browser = p.chromium.launch()
        for name, vp in [("mobile", {"width": 390, "height": 844}), ("tablet", {"width": 768, "height": 1024}), ("desktop", {"width": 1366, "height": 860})]:
            ctx = browser.new_context(viewport=vp)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            # Block external GitHub network calls so test is deterministic and fast
            page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base_url) else r.abort())
            page.goto(base_url + "/index.html")
            page.wait_for_load_state("networkidle")
            page.wait_for_timeout(300)

            assert not errors, f"{name} page errors: {errors}"
            overflow = page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth")
            assert not overflow, f"{name} horizontal overflow detected"

            broken_imgs = page.evaluate("""() => {
                return [...document.images].filter(img => {
                    img.scrollIntoView();
                    return !img.complete || img.naturalWidth === 0;
                }).map(i => i.src);
            }""")
            assert not broken_imgs, f"{name} broken images: {broken_imgs}"

            cards = page.locator("#downloads-grid .card").count()
            assert cards == 5, f"{name} expected 5 download cards, got {cards}"
            coming_soon = page.locator("#downloads-grid", has_text="Coming soon").count()
            assert coming_soon >= 1, f"{name} expected Coming soon for unpublished desktop installers"

            # Device filter tab check
            page.get_by_role("tablist", name="Filter downloads by device").get_by_role("tab", name="Android TV").click()
            assert page.locator("#downloads-grid .card").count() == 1, f"{name} expected 1 card when filtered to TV"
            page.get_by_role("tablist", name="Filter downloads by device").get_by_role("tab", name="All Devices").click()
            assert page.locator("#downloads-grid .card").count() == 5, f"{name} expected 5 cards on All Devices"

            # Install guide tab switching check
            page.get_by_role("tablist", name="Platform installation guides").get_by_role("tab", name="Android TV").click()
            tv_guide_visible = page.locator('[data-guide-panel="android-tv"]').is_visible()
            assert tv_guide_visible, f"{name} Android TV install guide panel should become visible"

            if name == "mobile":
                page.locator("#nav-toggle").click()
                assert page.locator("#nav-links.open").count() == 1, "Mobile nav should open on toggle"

            if name == "desktop":
                page.evaluate("() => window.scrollTo(0, 0)")
                page.wait_for_timeout(150)
                page.screenshot(path=str(ARTIFACT_SCREENSHOT), full_page=False)

            print(f"PASS website {name} ({vp['width']}x{vp['height']})")
            ctx.close()
        browser.close()
    srv.shutdown()


if __name__ == "__main__":
    main()
