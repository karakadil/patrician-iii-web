"""Package the game files used by the browser from a distributable GOG installation."""

import argparse
from hashlib import file_digest, sha256
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("game_folder", type=Path)
parser.add_argument("engine_manifest", type=Path)
args = parser.parse_args()
root = args.game_folder.resolve(strict=True)
expected_exe = "fe436dc5f8addc4d3aa437eb48a8bc6415d9ba5577c1027d06db9bb915eddece"
exe = next((root/name for name in ("Patrician3.exe", "Patrician3.exe.bak")
    if (root/name).is_file() and sha256((root/name).read_bytes()).hexdigest() == expected_exe), None)
if not exe or not (root/"p2arch0_eng.cpr").is_file():
    parser.error("Expected the English GOG 1.1 executable and its resource archive")

files = [(exe, "Patrician3.exe")]
for name in ("p2arch0_eng.cpr", "p2arch1_eng.cpr", "p2arch0_rus.cpr", "p2arch0_eng.cpr.delta"):
    if (root/name).is_file():
        files.append((root/name, name))
resources = {
    "images": {".bmp", ".aim", ".tga", ".jpg"},
    "maps": {".gmf", ".kef", ".town"},
    "scripts": {".ini", ".txt"},
    "musik": {".mp3", ".wav"},
    "videos": {".sks"},
}
for directory in sorted(root.iterdir()):
    allowed = resources.get(directory.name.lower())
    if allowed and directory.is_dir():
        files.extend((path, path.relative_to(root).as_posix()) for path in sorted(directory.rglob("*"))
                     if path.is_file() and path.suffix.lower() in allowed)

output = Path(__file__).resolve().parents[1]/".build/game-download"
output.mkdir(parents=True, exist_ok=True)
archive = output/"game.zip"
with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=4, allowZip64=False) as package:
    for path, name in files:
        assert path.resolve().is_relative_to(root)
        assert all(part.lower() != "save" for part in Path(name).parts)
        assert Path(name).suffix.lower() not in {".pat", ".pst"}
        method = ZIP_STORED if path.suffix.lower() in {".mp3", ".sks"} else ZIP_DEFLATED
        package.write(path, name, compress_type=method)
with ZipFile(archive) as package:
    assert package.testzip() is None
    assert len(package.namelist()) == len({name.lower() for name in package.namelist()})
    expanded = sum(entry.file_size for entry in package.infolist())

with archive.open("rb") as file:
    digest = file_digest(file, "sha256").hexdigest()
engine = json.loads(args.engine_manifest.read_text(encoding="utf8"))
manifest = {key:engine[key] for key in ("sha256", "size", "engineUrl")}
manifest["gameArchive"] = {
    "sha256": digest,
    "size": archive.stat().st_size,
    "url": f"/downloads/patrician-iii-game.{digest}.zip",
}
(output/"release.json").write_text(json.dumps(manifest, indent=2)+"\n", encoding="utf8")
print(f"{len(files)} files, {archive.stat().st_size} download bytes, {expanded} installed bytes")
