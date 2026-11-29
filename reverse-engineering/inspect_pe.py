"""Print a PE32 file's identity, sections and static imports as JSON."""

import argparse
import hashlib
import json
from pathlib import Path
import struct


def inspect(path):
    data = path.read_bytes()

    def fields(fmt, offset):
        return struct.unpack_from("<" + fmt, data, offset)

    if data[:2] != b"MZ":
        raise ValueError("Expected MZ header")
    pe, = fields("I", 0x3C)
    if data[pe:pe + 4] != b"PE\0\0":
        raise ValueError("Expected PE signature")
    machine, count, timestamp, _, _, opt_size, _ = fields("HHIIIHH", pe + 4)
    opt = pe + 24
    if fields("H", opt)[0] != 0x10B or opt_size < 96:
        raise ValueError("Expected PE32 optional header")
    image_base, = fields("I", opt + 28)
    header_size, = fields("I", opt + 60)
    sections = []
    for i in range(count):
        section = opt + opt_size + 40 * i
        name, virtual_size, rva, raw_size, raw_offset = fields("8s4I", section)
        if raw_size and raw_offset + raw_size > len(data):
            raise ValueError("Section exceeds file size")
        sections.append(dict(name=name.rstrip(b"\x00").decode("ascii"),
                             rva=rva, virtual_size=virtual_size,
                             raw_offset=raw_offset, raw_size=raw_size))

    def locate(rva, length=1):
        if 0 <= rva and rva + length <= min(header_size, len(data)):
            return rva, min(header_size, len(data))
        for section in sections:
            delta = rva - section["rva"]
            if 0 <= delta and delta + length <= section["raw_size"]:
                start = section["raw_offset"]
                return start + delta, start + section["raw_size"]
        raise ValueError(f"RVA {rva:#x} has no corresponding file bytes")

    def string(rva):
        start, limit = locate(rva)
        end = data.find(b"\0", start, limit)
        if end == -1:
            raise ValueError("Unterminated PE name")
        return data[start:end].decode("ascii")

    imports = {}
    directories, = fields("I", opt + 92)
    if directories > 1:
        if opt_size < 112:
            raise ValueError("Truncated data directories")
        start_rva, byte_count = fields("II", opt + 104)
        for relative in range(0, byte_count - 19, 20):
            offset, _ = locate(start_rva + relative, 20)
            lookup, stamp, chain, name, iat = fields("5I", offset)
            if not any((lookup, stamp, chain, name, iat)):
                break
            names = imports.setdefault(string(name), [])
            thunk = lookup or iat
            while True:
                offset, _ = locate(thunk, 4)
                value, = fields("I", offset)
                if value == 0:
                    break
                if value & 0x80000000:
                    names.append(f"#{value & 0xffff}")
                else:
                    names.append(string(value + 2))
                thunk += 4
    return {
        "file": path.name,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "md5_for_version_table": hashlib.md5(data, usedforsecurity=False).hexdigest(),
        "machine": hex(machine),
        "coff_timestamp": timestamp,
        "image_base": hex(image_base),
        "entry_rva": hex(fields("I", opt + 16)[0]),
        "subsystem": fields("H", opt + 68)[0],
        "sections": sections,
        "imports": imports,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pe_file", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(inspect(args.pe_file), indent=2))
    except (OSError, ValueError, struct.error) as error:
        parser.exit(1, f"{args.pe_file}: {error}\n")
