"""Check the shipped Russian text catalogues against a player's English GOG 1.1 EXE."""

import argparse
import hashlib
import json
import re
from pathlib import Path
from struct import unpack_from

import pefile


ROOT = Path(__file__).resolve().parents[1]
GOG_EXE = "fe436dc5f8addc4d3aa437eb48a8bc6415d9ba5577c1027d06db9bb915eddece"
BANKS = ((0x699858, 0x6B9638), (0x6C0810, 0x6C363C))
TOOLTIP_RANGES = ((20000, 20062), (30000, 30105))
DATA_BYTES = {"6b43d1", "6b72dd"}  # ASCII-looking bytes inside binary data, not display strings.
SHORT_WORDS = set(b"jan feb mar apr may jun jul aug sep oct nov dec yes buy cog day low new all inn bad tax rye pig ton rum".split())
PLACEHOLDER = re.compile(r"%(?:\$\d+\$|\d+\$)?[-+ #0-9.*]*(?:I64|[hlLw]+)?[A-Za-z%]")
COMMAND = re.compile(r"\\(?:[th][^\\_\r\n]+_|f\d+_?|d[A-Z]|[A-Za-z])|[\n\r\t_]")
CYRILLIC = re.compile(r"[А-Яа-яЁё]")
LATIN_NAMES = {"Patrician", "III", "SGL", "TCP", "exe"}
ARTICLE_OR_NAME = {
    "69dee4", "69deec", "6a1488", "6a1498", "6b91bc", "6b91c4",
    "6c0e94", "6c0e98", "6c0e9c", "6c0ea0", "6c0ea4", "6c0ea8", "6c0eac", "6c0eb0",
    "6c0eb4", "6c0eb8", "6c0ebc", "6c0ec0", "6c0ec4", "6c0ec8", "6c0ecc", "6c0ed0",
}


def read_tooltips(pe):
    strings = {}
    resources = next(entry for entry in pe.DIRECTORY_ENTRY_RESOURCE.entries if entry.id == 6)
    for block in resources.directory.entries:
        first = (block.id - 1) * 16
        if not any(first <= last and first + 15 >= start for start, last in TOOLTIP_RANGES):
            continue
        entry = block.directory.entries[0].data.struct
        data = pe.get_data(entry.OffsetToData, entry.Size)
        offset = 0
        for resource_id in range(first, first + 16):
            length = unpack_from("<H", data, offset)[0]
            offset += 2
            if length and any(start <= resource_id <= last for start, last in TOOLTIP_RANGES):
                strings[str(resource_id)] = data[offset:offset + 2 * length].decode("utf-16le")
            offset += 2 * length
    return strings


def read_text_banks(exe):
    if hashlib.sha256(exe.read_bytes()).hexdigest() != GOG_EXE:
        raise ValueError("Expected the English GOG 1.1 Patrician3.exe or its unmodified .exe.bak")
    pe = pefile.PE(str(exe))
    image = pe.get_memory_mapped_image()
    base = pe.OPTIONAL_HEADER.ImageBase
    literals, candidates = {}, {}
    for first, end in BANKS:
        address = first
        for raw in image[first-base:end-base].split(b"\0"):
            key = f"{address:x}"
            address += len(raw) + 1
            if not re.fullmatch(rb"[\x20-\x7e\xa0-\xff\r\n\t]+", raw):
                continue
            literals[key] = raw.decode("latin1")
            if key in DATA_BYTES or not re.search(rb"[a-zA-Z]{2}", raw):
                continue
            if len(raw) == 3 and 0x400000 <= int.from_bytes(raw, "little") < 0x800000 and raw.lower() not in SHORT_WORDS:
                continue
            if b" " not in raw and b"\\" not in raw and re.search(rb"\.(?:tga|ini|aim|pat|pst|wav|bmp|cfg|dll|exe|gmf|rou)\b|[a-z][A-Z][a-z]", raw):
                continue
            candidates[key] = literals[key]
    return literals, candidates, read_tooltips(pe)


def check_catalogue(catalogue, literals, candidates):
    for key, value in catalogue.items():
        source = literals.get(key)
        if source is None:
            yield f"{key}: address is not the start of an English text literal"
            continue
        if not isinstance(value, str) or "\0" in value:
            yield f"{key}: invalid translation"
            continue
        try:
            value.encode("cp1251")
        except UnicodeEncodeError:
            yield f"{key}: translation cannot be encoded in Windows-1251"
        if PLACEHOLDER.findall(source) != PLACEHOLDER.findall(value):
            yield f"{key}: changed format arguments"
        # Artwork initials encode English capitals. Russian letters are written inline.
        source_commands = [code for code in COMMAND.findall(source) if not re.fullmatch(r"\\d[A-Z]", code)]
        if source_commands != COMMAND.findall(value):
            yield f"{key}: changed layout commands"
        if key not in ARTICLE_OR_NAME and not CYRILLIC.search(value):
            yield f"{key}: Russian text is missing"
        plain = COMMAND.sub("", PLACEHOLDER.sub("", value))
        untranslated = set(re.findall(r"\b[A-Za-z]{3,}\b", plain)) - LATIN_NAMES
        if untranslated:
            yield f"{key}: leftover Latin words: {', '.join(sorted(untranslated))}"

    for key in candidates.keys() - catalogue.keys():
        yield f"{key}: no translation"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", type=Path)
    parser.add_argument("--built", type=Path, help="Check the built ru-text.json as well")
    args = parser.parse_args()
    literals, candidates, original_tooltips = read_text_banks(args.exe)
    dialogue = json.loads((ROOT/"web/ru-dialogue.json").read_text(encoding="utf8"))
    labels = json.loads((ROOT/"web/ru-ui.json").read_text(encoding="utf8"))
    catalogue = dialogue | labels
    tooltips = json.loads((ROOT/"web/ru-tooltips.json").read_text(encoding="utf8"))
    issues = sorted(check_catalogue(catalogue, literals, candidates))
    issues.extend(f"Tooltip {issue}" for issue in sorted(check_catalogue(tooltips, original_tooltips, original_tooltips)))
    if args.built and json.loads(args.built.read_text(encoding="utf8")) != catalogue:
        issues.append("Built catalogue differs from the source catalogues")
    print(f"{len(candidates.keys() & catalogue.keys())}/{len(candidates)} candidates, {len(catalogue)} translations, "
          f"{len(original_tooltips.keys() & tooltips.keys())}/{len(original_tooltips)} tooltips, {len(issues)} issues")
    for issue in issues:
        print(issue)
    return bool(issues)


if __name__ == "__main__":
    raise SystemExit(main())
