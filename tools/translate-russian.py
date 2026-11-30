"""Prepare optional local Russian dialogue for the English GOG 1.1 executable.

Usage: python tools/translate-russian.py PATH_TO_EXE UNPACKED_ARGOS_MODEL
Requires pefile, ctranslate2 and sentencepiece. No game text leaves the machine.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path

import ctranslate2
import pefile
import sentencepiece

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("exe", type=Path)
parser.add_argument("model", type=Path)
args = parser.parse_args()
if hashlib.sha256(args.exe.read_bytes()).hexdigest() != "fe436dc5f8addc4d3aa437eb48a8bc6415d9ba5577c1027d06db9bb915eddece":
    parser.error("Expected the English GOG 1.1 executable")

# These are the two display-text banks of this executable. Asset names, INI
# keys and the pointer arrays interleaved with display strings are not prose.
pe = pefile.PE(str(args.exe))
image = pe.get_memory_mapped_image()
base = pe.OPTIONAL_HEADER.ImageBase
literals = {}
for start, last in [(0x699858, 0x6b9638), (0x6c0810, 0x6c363c)]:
    pos = start
    for raw in image[start-base:last-base].split(b"\0"):
        address = pos
        pos += len(raw) + 1
        if not re.fullmatch(rb"[\x20-\x7e\xa0-\xff\r\n\t]+", raw) or not re.search(rb"[a-zA-Z]{2}", raw):
            continue
        if len(raw) == 3 and 0x400000 <= int.from_bytes(raw, "little") < 0x800000:
            # A few three-letter words also look like addresses. Only keep
            # genuine month names and short UI words.
            if raw.lower() not in b"jan feb mar apr may jun jul aug sep oct nov dec yes buy cog day low new all inn bad tax rye pig ton rum".split():
                continue
        if b" " not in raw and b"\\" not in raw and re.search(rb"\.(?:tga|ini|aim|pat|pst|wav|bmp|cfg|dll|exe|gmf|rou)\b|[a-z][A-Z][a-z]", raw):
            continue
        literals[f"{address:x}"] = raw.decode("latin1")

# Keep every formatting argument and every parchment command byte-for-byte,
# in order, including the game's inline currency glyph and forced line breaks.
printf = re.compile(r"%(?:\$\d+\$)?[-+ #0-9.*hl]*[A-Za-z%]")
markup = re.compile(r"(\\(?:f\d+_|[A-Za-z])|[\n\r\t]+|_)")

def placeholders(line):
    slots = []
    def replace(match):
        slots.append(match[0])
        return str(75100 + len(slots))
    return printf.sub(replace, line), slots

phrases = {v.strip() for line in literals.values() for v in markup.split(line)[::2]}
# Ask for each sentence as a unit, so the grammar has context. Also prepare
# literal segments for sentences in which the model drops or reorders slots.
segments = set()
for phrase in phrases:
    segments.add(placeholders(phrase)[0])
    segments.update(v.strip() for v in printf.split(phrase))
segments = sorted((s for s in segments if re.search("[A-Za-z]{2}", s)), key=lambda s: (len(s), s))
tokenizer = sentencepiece.SentencePieceProcessor(model_file=str(args.model/"sentencepiece.model"))
model = ctranslate2.Translator(str(args.model/"model"), device="cpu", compute_type="int8", intra_threads=6)
translated = {}
for start in range(0, len(segments), 48):
    batch = segments[start:start+48]
    tokens = [tokenizer.encode(s, out_type=str) for s in batch]
    results = model.translate_batch(tokens, beam_size=2, max_decoding_length=256, repetition_penalty=1.08)
    for src, result in zip(batch, results):
        value = tokenizer.decode(result.hypotheses[0]).strip()
        if re.search("[А-Яа-яЁё]", value) and not re.search(r"[%\\_]", value):
            translated[src] = value
    if start % 480 == 0:
        print(start, "/", len(segments), flush=True)

catalogue = {}
for addr, original in literals.items():
    chunks = markup.split(original)
    for index in range(0, len(chunks), 2):
        v = chunks[index]
        source = v.strip()
        if not source:
            continue
        masked, slots = placeholders(source)
        value = translated.get(masked, "")
        expected = [str(75101+i) for i in range(len(slots))]
        if value and re.findall(r"751\d\d", value) == expected:
            for token, slot in zip(expected, slots):
                value = value.replace(token, slot)
        else:
            split = re.split("("+printf.pattern+")", source)
            for i in range(0,len(split),2):
                term = split[i].strip()
                if term in translated:
                    split[i] = split[i].replace(term, translated[term], 1)
            value = "".join(split)
        chunks[index] = v.replace(source, value, 1)
    out = "".join(chunks)
    if out != original and printf.findall(out) == printf.findall(original) and markup.findall(out) == markup.findall(original):
        catalogue[addr] = out
target = Path(__file__).resolve().parents[1]/"private/languages/rus-extra.json"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(json.dumps(catalogue, ensure_ascii=False, indent=2), encoding="utf8")
print(f"{len(catalogue)} translated literals -> {target}")
web = Path(__file__).resolve().parents[1]/"web"
dialogue = json.loads((web/"ru-dialogue.json").read_text(encoding="utf8"))
labels = json.loads((web/"ru-ui.json").read_text(encoding="utf8"))
combined = catalogue | dialogue | labels
target.with_name("rus.pack").write_text("".join(
    f"S {addr} {value.encode('cp1251', errors='replace').hex()}\n" for addr, value in combined.items()
), encoding="ascii")
