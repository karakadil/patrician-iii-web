"""Opt-in browser test using an installed GOG copy, a disposable profile and a static HTTP server.

python tests/browser_roundtrip.py "E:/Games/Patrician 3" --shell
Requires Python Playwright, Google Chrome, dist/, and public-shell/ for --shell.
"""
import argparse
import hashlib
import http.server
import json
import shutil
import threading
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("game", type=Path)
parser.add_argument("--shell", action="store_true")
parser.add_argument("--check-language", action="store_true", help="Start offline in Russian, then switch back to English before loading the save")
parser.add_argument("--check-labels", action="store_true", help="Also exercise a long Russian button caption and its native tooltip")
parser.add_argument("--russian-pack", type=Path, help="Include an optional rus.pack in the selected game folder")
parser.add_argument("--english-only", action="store_true", help="Import only the English engine and archive and select Russian without any language files")
parser.add_argument("--export-dir", type=Path, help="Retain the exported PAT/PST pair in a new directory for native comparison")
args = parser.parse_args()
if args.check_labels:
    args.check_language = True
game = args.game.resolve()
site = root / ("public-shell" if args.shell else "dist")
build = json.loads((site/"build.json").read_text(encoding="utf8"))
engine_url = build.get("engineUrl")
manual_engine = args.shell and not engine_url


class StaticFiles(http.server.SimpleHTTPRequestHandler):
    # Deliberately no COOP/COEP headers to cover the service-worker bootstrap.
    def log_message(self, *unused):
        pass

    def translate_path(self, path):
        if path == "/eng":
            path = "/eng/index.html"
        if engine_url and path == engine_url:
            return str(root/"dist/p3_web.wasm")
        return super().translate_path(path)


def game_click(page, x, y):
    canvas = page.locator("canvas")
    rect = canvas.bounding_box()
    width, height = canvas.evaluate("c=>[c.width,c.height]")
    page.mouse.move(rect["x"] + rect["width"] * x / width, rect["y"] + rect["height"] * y / height)
    page.wait_for_timeout(100)
    page.mouse.down()
    page.wait_for_timeout(120)
    page.mouse.up()
    page.wait_for_timeout(800)


def load_first_save(page):
    game_click(page,196,339)
    label = page.locator("#screen").evaluate("c=>Array.from(c.getContext('2d').getImageData(160,472,100,16).data)")
    game_click(page,456,148)
    game_click(page,668,542)
    page.wait_for_timeout(6200)
    return label


handler = partial(StaticFiles, directory=str(site))
with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, TemporaryDirectory() as tmp, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(channel="chrome", headless=True)
    context = browser.new_context(viewport={"width":900, "height":675}, accept_downloads=True)
    context.route("https://www.googletagmanager.com/**", lambda route: route.abort())
    if args.check_labels:
        # Use a deliberately oversized translation in this isolated profile.
        context.add_init_script("""const fetchFile = window.fetch;
          window.fetch = async (...args) => {
            const response = await fetchFile(...args);
            if (!String(args[0]).endsWith('ru-text.json')) return response;
            const text = await response.json();
            text['69afa4'] = 'Одиночная игра с очень длинным названием для проверки подсказки';
            return new Response(JSON.stringify(text));
          };
          const send = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function(message,...rest) {
            if (message.ring) window.inputRing = new Int32Array(message.ring);
            if (message.russian?.standalone) window.testAtlas = new Blob([message.russian.tail]);
            return send.call(this,message,...rest);
          };""")
    if args.check_language:
        context.add_init_script("""window.engineLogs = [];
          window.Worker = class extends Worker {
            constructor(...args) {
              super(...args);
              this.addEventListener('message', ({data}) => {
                if (data.type === 'log') window.engineLogs.push(data.text);
              });
            }
          };""")
    page = context.new_page()
    failures = []
    engine_requests = []
    page.on("pageerror", lambda e: failures.append(str(e)))
    page.on("request", lambda request: engine_requests.append(request.url) if request.url.endswith(".wasm") else None)
    page.set_default_timeout(90000)
    url = f"http://127.0.0.1:{server.server_port}/"
    page.goto(url)
    page.wait_for_function("!document.querySelector('#pick').disabled")
    print("Static launcher opened", flush=True)
    assert page.locator("#play").is_disabled()
    assert not page.locator("#addlanguage, #languagefile").count()
    page.get_by_role("link", name="Website in English").click()
    assert page.url == f"{url}eng"
    assert page.get_by_role("heading", name="How to play").is_visible()
    assert page.locator("html").get_attribute("lang") == "en"
    page.reload()
    page.wait_for_function("!document.querySelector('#pick').disabled")
    assert page.get_by_role("heading", name="How to play").is_visible()
    page.get_by_role("link", name="Сайт на русском").click()
    for alias in ("en", "eng"):
        page.goto(f"{url}?lang={alias}")
        page.wait_for_function("!document.querySelector('#pick').disabled")
        assert page.url == f"{url}eng"
        assert page.get_by_role("heading", name="How to play").is_visible()
        assert page.input_value("#language") == "eng"
    page.get_by_role("link", name="Сайт на русском").click()
    assert page.url == url
    page.reload()
    page.wait_for_function("!document.querySelector('#pick').disabled")
    assert page.get_by_role("heading", name="Как играть").is_visible()
    if args.english_only:
        page.select_option("#language", "rus")
        page.wait_for_function("!document.querySelector('#language').disabled")
    assert page.evaluate("crossOriginIsolated")
    install_dir = game
    if args.english_only or args.russian_pack:
        install_dir = Path(tmp)/"English GOG"
        install_dir.mkdir()
        names = ["Patrician3.exe", "Patrician3.exe.bak", "p2arch0_eng.cpr"]
        if not args.english_only:
            names.extend(["p2arch1_eng.cpr", "p2arch0_eng.cpr.delta", "p2arch0_rus.cpr"])
        for name in names:
            if (game/name).is_file():
                shutil.copyfile(game/name, install_dir/name)
        if args.russian_pack:
            (install_dir/"idioma").mkdir()
            shutil.copyfile(args.russian_pack.resolve(), install_dir/"idioma/rus.pack")
    page.locator("#folder").set_input_files(install_dir)
    page.wait_for_function("!document.querySelector('#play').disabled", timeout=180000)
    print("Installation mounted", flush=True)
    if args.english_only:
        assert page.input_value("#language") == "rus"
    if args.russian_pack:
        page.select_option("#language", "rus")
        page.wait_for_function("document.querySelector('#language').value === 'rus' && !document.querySelector('#play').disabled")
    page.click("#savesbox summary")
    page.locator("#savefiles").set_input_files([game/"save/Ein/AUTO.pat", game/"save/Ein/AUTO.pst"])
    page.wait_for_function("document.querySelector('#saves').textContent.includes('AUTO.pst')")
    assert not engine_requests
    page.click("#play")
    if manual_engine:
        page.locator("#wasm").wait_for(state="visible")
        page.locator("#wasm").set_input_files(root/"dist/p3_web.wasm")
        page.click("#play")
    if build.get("intros"):
        page.get_by_role("button", name="Пропустить вступление").click()
    page.locator("#stage").wait_for(state="visible")
    if not manual_engine:
        assert len(engine_requests) == 1
    print("First Play initialized WASM and imported queued saves", flush=True)
    # Stop the origin before navigating again. Every subsequent frame, file and save is offline.
    server.shutdown()
    server.server_close()
    context.set_offline(True)
    page.reload()
    page.wait_for_function("!document.querySelector('#play').disabled")
    print("Offline launcher ready", flush=True)
    if args.check_language:
        page.select_option("#language", "rus")
        page.wait_for_function("!document.querySelector('#language').disabled")
        page.reload()
        page.wait_for_function("!document.querySelector('#play').disabled")
        assert page.input_value("#language") == "rus"
        page.click("#play")
        page.wait_for_function("window.engineLogs.some(s => s.startsWith('idioma: rus '))")
        page.wait_for_function("document.querySelector('canvas').getContext('2d').getImageData(150,200,50,50).data.some((v,i)=>i%4===0 && v>100)")
        page.wait_for_timeout(900)
        # Compare the actual lettering of the book menu, away from the mouse pointer.
        menu_sample = "c => Array.from(c.getContext('2d').getImageData(285,211,80,16).data)"
        ru_menu = page.locator("#screen").evaluate(menu_sample)
        if args.russian_pack:
            page.wait_for_function("window.engineLogs.some(s => /^idioma rus: [1-9][0-9]{2,} cadenas traducidas/.test(s))")
        else:
            catalogue = json.loads((site/"ru-text.json").read_text(encoding="utf8"))
            loaded = f"idioma rus: {len(catalogue)} cadenas traducidas (0 descartadas), 0 tablas"
            page.wait_for_function("message => window.engineLogs.includes(message)", arg=loaded)
            assert "69c6c8" in catalogue
        if args.check_labels:
            if args.english_only:
                weights = page.evaluate("""async () => {
                  const {readCprIndex}=await import('./assets/cpr.mjs');
                  const {decodeAim}=await import('./assets/aim.mjs');
                  const entries=await readCprIndex(window.testAtlas);
                  const result=[];
                  for (const name of ['tiepolo_bold16.aim','tiepolo_black16.aim']) {
                    const e=entries.find(e=>e.path.toLowerCase().endsWith('/'+name));
                    const bytes=await testAtlas.slice(e.offset,e.offset+e.size).arrayBuffer();
                    const {data,width,height}=decodeAim(new Uint8Array(bytes));
                    const cell=width/(118+128);
                    let ink=0;
                    // Latin H/o and CP1251 Н/о share outlines. Compare every alpha.
                    for (const [latin,cp] of [['H',0xcd],['o',0xee]]) {
                      for(let y=0;y<height;y++) for(let x=0;x<cell;x++) {
                        const a=4*(y*width+(latin.charCodeAt(0)-32)*cell+x)+3;
                        const b=4*(y*width+(118+cp-128)*cell+x)+3;
                        if (data[a]!==data[b]) throw Error('Cyrillic outline mismatch: '+name);
                        ink+=data[b]/255;
                      }
                    }
                    result.push(ink);
                  }
                  return result;
                }""")
                assert 0 < weights[0] < weights[1], f"Row and heading weights {weights}"
            game_click(page,196,339)
            assert page.evaluate("""() => {
                const head = Atomics.load(window.inputRing,0);
                const wheel = new WheelEvent('wheel',{deltaY:120,bubbles:true,cancelable:true});
                document.querySelector('canvas').dispatchEvent(wheel);
                const offset = 4 + (head % 1024) * 4;
                return wheel.defaultPrevented && Atomics.load(window.inputRing,0) === head+1 &&
                    window.inputRing[offset] === 3 && window.inputRing[offset+1] === -120;
            }""")
            box = page.locator('#screen').bounding_box()
            page.mouse.move(box['x'] + box['width'] * 215/800, box['y'] + box['height'] * 480/600)
            # The native tooltip has a light background. Its horizontal edge
            # extends past the button only when it contains the full caption.
            page.wait_for_function("""() => {
                const c = document.querySelector('canvas').getContext('2d');
                const image = c.getImageData(215,444,420,48);
                for (let y=0; y<image.height; y++) {
                    let run = 0;
                    for (let x=0; x<image.width; x++) {
                        const i=4*(y*image.width+x), p=image.data;
                        run = Math.min(p[i],p[i+1],p[i+2]) > 180 ? run+1 : 0;
                        if (run > 300) return true;
                    }
                }
                return false;
            }""", timeout=10000)
            game_click(page,500,542)
            print("PASS: native wheel input and full native tooltip displayed", flush=True)
        ru_load_label = load_first_save(page)
        if args.check_labels:
            # A zoom changes the city geometry around the pointer. Sample a
            # wide piece of town, allowing animated sprites to change pixels.
            box = page.locator('#screen').bounding_box()
            page.mouse.move(box['x'] + box['width'] * .33, box['y'] + box['height'] * .46)
            page.wait_for_timeout(350)
            page.evaluate("""() => {
              window.townPixels = () => document.querySelector('canvas').getContext('2d')
                .getImageData(48,145,412,220).data;
              window.beforeWheel = townPixels();
            }""")
            page.mouse.wheel(0,-240)
            page.wait_for_timeout(450)
            identical = page.evaluate("""() => {
              const pixels=townPixels(); let same=0;
              for(let i=0;i<pixels.length;i+=4)
                if(pixels[i]===beforeWheel[i] && pixels[i+1]===beforeWheel[i+1] && pixels[i+2]===beforeWheel[i+2]) same++;
              return same / (pixels.length/4);
            }""")
            assert identical > .65, f"City view changed after mouse wheel ({identical:.1%} identical)"
            print(f"PASS: city scale unchanged after wheel ({identical:.1%} identical pixels)", flush=True)
        # The old Latin-only bitmap rendered the five bytes of Любек as just
        # two narrow accented letters. Measure the ink across the title itself.
        title_width = page.locator("#screen").evaluate("""c => {
          const scale=c.width/900;
          const w=Math.round(76*scale), h=Math.round(16*scale);
          const pixels=c.getContext('2d').getImageData(Math.round(290*scale),Math.round(2*scale),w,h).data;
          const columns=[];
          for(let x=0;x<w;x++) for(let y=0;y<h;y++){
            const i=4*(y*w+x);
            if(pixels[i]<95 && pixels[i+1]<100 && pixels[i+2]<100){columns.push(x);break;}
          }
          return (Math.max(...columns)-Math.min(...columns))/scale;
        }""")
        assert title_width >= 30, f"Narrow Cyrillic city name: {title_width}px"
        page.keyboard.press("F8",delay=150)
        page.wait_for_timeout(1000)
        page.reload()
        page.wait_for_function("!document.querySelector('#play').disabled")
        page.select_option("#language", "eng")
    page.click("#play")
    page.wait_for_function("!document.querySelector('#stage').hidden")
    page.wait_for_function("""() => {
      const c=document.querySelector('canvas').getContext('2d');
      return c.getImageData(150,200,50,50).data.some((v,i)=>i%4===0 && v>100);
    }""")
    page.wait_for_timeout(900)
    if args.check_language:
        assert not page.evaluate("window.engineLogs.some(s => s.startsWith('idioma: rus '))")
        en_menu = page.locator("#screen").evaluate(menu_sample)
        if not args.english_only or page.evaluate("(async ()=>(await (await fetch('./build.json')).json()).bundledRussianResources)()"):
            assert sum(abs(a-b) > 24 for a, b in zip(ru_menu, en_menu)) > 120
    en_load_label = load_first_save(page)
    if args.check_language:
        assert sum(abs(a-b) > 24 for a, b in zip(ru_load_label, en_load_label)) > 120
        print("PASS: persisted selection, Cyrillic map names, translated controls and offline switch to English", flush=True)
    page.keyboard.press("Escape",delay=120)
    page.wait_for_timeout(900)
    game_click(page,367,561)  # Options -> Save game
    game_click(page,601,148)
    page.keyboard.press("End")
    page.keyboard.press("B",delay=120)
    game_click(page,670,542)
    print("Game save requested", flush=True)
    page.wait_for_function("""async () => {
      try {
        const root = await navigator.storage.getDirectory();
        const saves = await (await root.getDirectoryHandle('save')).getDirectoryHandle('ein');
        const names = [];
        for await (const key of saves.keys()) names.push(key.toLowerCase());
        return names.includes('autob.pat') && names.includes('autob.pst');
      } catch { return false; }
    }""",timeout=45000)
    print("Both save files committed", flush=True)
    page.reload()
    page.wait_for_timeout(1400)
    print("Reload", ascii(page.locator("#message").inner_text()), ascii(page.locator("#files").inner_text()), flush=True)
    page.wait_for_function("!document.querySelector('#play').disabled")
    page.click("#savesbox summary")
    print("Restored saves", ascii(page.locator("#saves").inner_text()), flush=True)
    output = Path(tmp)
    if args.export_dir:
        output = args.export_dir.resolve()
        output.mkdir(parents=True, exist_ok=False)
    for ext in ["pat", "pst"]:
        row = page.locator("#saves li").filter(has_text=f"AUTOb.{ext}")
        with page.expect_download() as download:
            row.get_by_role("button").click()
        destination = output/f"BrowserParity.{ext}"
        download.value.save_as(destination)
        data = destination.read_bytes()
        assert len(data)>1000 and int.from_bytes(data[:4],"little",signed=True)>0
        print(ext, len(data), hashlib.sha256(data).hexdigest(), flush=True)
    assert not failures, failures
    if not manual_engine:
        assert len(engine_requests) == 1
    print("PASS: import, origin isolation, offline restart, load, save, both exports", flush=True)
    browser.close()
