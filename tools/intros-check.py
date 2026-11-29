"""Check the built launcher's optional movie playlist in an isolated browser."""

import argparse
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def log_message(self, *_):
        pass


def check(page, url):
    page.goto(url)
    page.wait_for_function("!!navigator.serviceWorker.controller")
    assert page.locator("#introfiles").count() == 0
    clips = page.evaluate("""async () => {
        const {intros} = await (await fetch('./build.json')).json();
        const {playIntros} = await import('./intros.js');
        window.testIntro = urls => {
            window.introDone = false;
            playIntros(urls).then(() => { window.introDone = true; });
        };
        return intros;
    }""")

    def start(urls):
        page.evaluate("urls => window.testIntro(urls)", urls)

    def finished():
        page.wait_for_function("window.introDone")
        assert page.locator("dialog").count() == 0

    start([])
    finished()
    missing = "./missing-intro.mp4"
    start([missing, *clips])
    for clip in clips:
        page.wait_for_function("""() => {
            const v = document.querySelector('video');
            return v?.currentSrc && v.currentSrc !== window.lastClip &&
                v.videoWidth > 0 && v.currentTime > 0.05;
        }""")
        duration = page.locator("video").evaluate("""v => {
            window.lastClip = v.currentSrc;
            v.currentTime = v.duration - 0.15;
            return v.duration;
        }""")
        print(f"Decoded {clip} ({duration:g} s)", flush=True)
    finished()
    if clips:
        start(clips)
        page.locator("dialog").wait_for()
        page.keyboard.press("Escape")
        finished()
        start(clips)
        page.get_by_role("button", name="Пропустить вступление").click()
        finished()
    print(f"Passed with {len(clips)} bundled clips, including missing-file handling.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", help="Path to a local Chrome executable")
    parser.add_argument("--shell", action="store_true", help="Test the public build")
    args = parser.parse_args()
    output = ROOT / ("public-shell" if args.shell else "dist")
    if not (output / "build.json").is_file():
        parser.error(f"Build {output.name} first")
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=output)) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(
                    executable_path=args.chrome, args=["--autoplay-policy=no-user-gesture-required"]
                )
                try:
                    check(browser.new_page(), f"http://127.0.0.1:{server.server_port}/")
                finally:
                    browser.close()
        finally:
            server.shutdown()
