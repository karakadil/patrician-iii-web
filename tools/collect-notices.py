"""Refresh the checked-in license notices after changing the pinned Rust engine."""

from collections import defaultdict
import os
from pathlib import Path
import re
import shutil
import subprocess


ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT / "upstream" / "patrician3-reimpl" / "reimpl"
DOCS = ROOT / "docs"
LICENSE_NAME = re.compile(r"^(license|copying|copyright|notice|unlicense)(?:$|[-_.])", re.I)


def run(*args):
    return subprocess.check_output(args, cwd=WORKSPACE, text=True, encoding="utf-8").strip()


def main():
    cargo_home = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo"))
    graph = run("cargo", "tree", "--offline", "--locked", "--target", "wasm32-unknown-unknown",
                "-p", "p3-web", "-e", "normal", "--prefix", "none", "--format", "{p}|{l}")
    packages = {}
    for row in graph.splitlines():
        package, license_id = row.removesuffix(" (*)").split("|")
        if package.startswith("p3-"):
            continue
        name, version = package.split()[:2]
        packages[(name, version.removeprefix("v"))] = license_id

    lines = ["Rust dependencies of p3-web for wasm32-unknown-unknown",
             "The version-specific source URLs below include the corresponding license files.", ""]
    notices = defaultdict(list)
    for (name, version), license_id in sorted(packages.items()):
        key = f"{name}-{version}"
        locations = list((cargo_home / "registry" / "src").glob(f"*/{key}"))
        if len(locations) != 1:
            raise RuntimeError(f"Expected one cached source directory for {key}")
        directory = locations[0]
        lines.extend([f"{name} {version}  [{license_id}]",
                      f"https://static.crates.io/crates/{name}/{key}.crate"])
        files = sorted(p for p in directory.rglob("*") if p.is_file() and LICENSE_NAME.match(p.name))
        if not files:
            raise RuntimeError(f"Missing license material for {key}")
        for path in files:
            content = path.read_text(encoding="utf-8-sig").strip()
            notices[content].append(f"{key}/{path.relative_to(directory).as_posix()}")

    for content, sources in notices.items():
        lines.extend(["", "============================================================", *sources, "", content])
    (DOCS / "rust-dependency-notices.txt").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    sysroot = Path(run("rustc", "--print", "sysroot"))
    shutil.copyfile(sysroot / "share/doc/rust/COPYRIGHT-library.html", DOCS / "rust-library-notices.html")
    print(f"Collected {len(packages)} versioned crates, {len(notices)} distinct license texts and Rust library notices.")


if __name__ == "__main__":
    main()
