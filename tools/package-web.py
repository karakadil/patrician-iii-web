"""Package a standalone copy of the portable browser build."""

import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
portable = root / ".build/portable-web"
dist = portable / "dist"
manifest = json.loads((dist/"build.json").read_text(encoding="utf8"))
assert manifest["embedded"] and not manifest["intros"] and not manifest["bundledRussianResources"]
assert json.loads((dist/"ru-resources.json").read_text(encoding="utf8")) == []
wasm = dist/"p3_web.wasm"
assert wasm.stat().st_size == manifest["size"]
assert hashlib.sha256(wasm.read_bytes()).hexdigest() == manifest["sha256"]

archive = portable/"bundle.zip"
with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=6, allowZip64=False) as package:
    for path in sorted(dist.rglob("*")):
        if not path.is_file():
            continue
        assert path.suffix in {".html", ".css", ".js", ".mjs", ".json", ".png", ".webp", ".txt", ".xml"} or path == wasm
        package.write(path, path.relative_to(portable).as_posix())
    for name in ("Play.cmd", "tools/serve.mjs"):
        package.write(root/name, name)
    package.writestr("README.txt", """Patrician III Web

Extract the ZIP on your computer.
With Node.js 22 or newer, run Play.cmd on Windows or node tools/serve.mjs on
other systems. Open http://127.0.0.1:8080/ in Chrome or Edge, then connect your
own installed copy of Patrician III GOG 1.1 and choose Play.

Credits and license texts are included in dist/notices.txt.
""")

print(f"{archive} ({archive.stat().st_size} bytes)")
