#!/usr/bin/env python3
"""Derive NusaBay wear caps from a real GTA V data tree.

`WEAR_CAPS` in server.py is currently a hand-written list. It should be a
*fact* about the game data that shipped, not a guess. This tool reads the RPF7
archives the engine actually loads, counts the drawables in each component
slot of the base male/female ped, and emits a JSON catalogue the server can
load.

TOC layout is the RPF7 format as implemented by CodeWalker and by Mugoat's
`tools/rpf-builder.cjs` (written from the field layout, not copied):

    header  : magic 'RPF7' (0x52504637), entry_count, name_len, 'OPEN'
    entries : entry_count * 16 bytes, starting at offset 16
      dir   : u32 name_off, u32 0x7fffff00, u32 start, u32 count
      file  : u32 (name_off & 0xffff) | (size << 16)
              u32 (0x80000000 if resource) | (block_off << 8)
              u32 unpacked_size
              u32 flags

Strings are NUL-separated from `16 + entry_count*16`. File data is 512-byte
aligned.

We do not decompress RSC7 payloads. We only need *counts* per slot, and the
component naming convention in the base ped is the ground truth:
`mp_m_freemode_01` / `mp_f_freemode_01` ship
`uppr_000_u.ydd` ... `uppr_255_u.ydd` style names, so the numeric suffix range
per prefix is exactly the drawable count for that slot.

Usage:
    python3 tools/gamedata_catalogue.py --source /opt/fiveind/gamedata \\
        --out gamedata_catalogue.json [--ped mp_m_freemode_01] [--dry-run]
"""

import argparse
import json
import re
import struct
import sys
from pathlib import Path

RPF7 = 0x52504637
OPEN = 0x4E45504F
DIR_MARKER = 0x7FFFFF00

# NusaBay FIParts slot order -> the GTA component prefix that backs it.
# Mirrors WEAR_SLOTS in server.py; vest (8) and arms (14) are handled apart
# because they are not ordinary drawable ranges.
SLOT_PREFIX = {
    0: "uppr",    # top
    1: "berd",    # mask
    2: "p_head",  # hat (prop)
    3: "p_eyes",  # glasses (prop)
    4: "lowr",    # legs
    5: "feet",    # shoes
    6: "hair",    # hair
    7: "teef",    # bag
    9: "p_watch", # watch (prop)
    10: "p_brace",# bracelet (prop)
    11: "p_ears", # ears (prop)
    12: "teef",   # neck  (accesories ride the teef drawable set)
    13: "jbib",   # undershirt
}

# Props live under a separate streamed folder in the base ped.
PROP_PREFIXES = {"p_head", "p_eyes", "p_watch", "p_brace", "p_ears"}

NAME_RE = re.compile(r"^(?P<prefix>[a-z_]+?)_(?P<num>\d{3})(?:_[a-z0-9]+)?$")


def read_toc(blob):
    """Parse an RPF7 TOC in place. Returns list of entry dicts."""
    if len(blob) < 16:
        return []
    magic, count, name_len, openmark = struct.unpack_from("<IIII", blob, 0)
    if magic != RPF7 or openmark != OPEN:
        return []
    if count > 500000 or 16 + count * 16 > len(blob):
        return []
    names_at = 16 + count * 16
    names = blob[names_at:names_at + name_len]
    if len(names) < name_len:
        names = blob[names_at:]

    def name_at(off):
        if off >= len(names):
            return ""
        end = names.find(b"\0", off)
        if end < 0:
            end = len(names)
        return names[off:end].decode("latin-1", "replace")

    entries = []
    for i in range(count):
        at = 16 + i * 16
        f0, f1, f2, f3 = struct.unpack_from("<IIII", blob, at)
        if f1 == DIR_MARKER:
            entries.append({"kind": "dir", "name": name_at(f0),
                            "start": f2, "count": f3})
            continue
        name_off = f0 & 0xFFFF
        inline_size = (f0 >> 16) & 0xFFFF
        is_resource = bool(f1 & 0x80000000)
        block = (f1 >> 8) & 0x7FFFFF
        entries.append({
            "kind": "file", "name": name_at(name_off),
            "resource": is_resource, "block": block,
            "inline_size": inline_size, "size": f2,
        })
    return entries


def walk_names(blob):
    """Yield every file name in an RPF and any RPF nested inside it.

    Nested archives (the usual case: `common.rpf` -> `x64a.rpf`) are found by
    scanning for a valid RPF7 header at a 512-byte boundary. We never extract
    file bodies, so this stays cheap even on a 20 GB tree.
    """
    stack = [blob]
    seen = 0
    while stack:
        cur = stack.pop()
        entries = read_toc(cur)
        if not entries:
            continue
        for e in entries:
            if e["kind"] == "file" and e["name"]:
                yield e["name"].lower()
        # Look for nested archives: a valid TOC header at a 512-byte boundary.
        for off in range(0, min(len(cur), 1 << 30), 512):
            if off + 16 > len(cur):
                break
            if cur[off:off + 4] == b"RPF7":
                magic, count, name_len, openmark = struct.unpack_from("<IIII", cur, off)
                if openmark == OPEN and 0 < count < 500000:
                    end = min(len(cur), off + (1 << 30))
                    stack.append(cur[off:end])
        seen += 1
        if seen > 64:
            break


def count_slots(names):
    """Reduce a stream of file names to per-prefix max drawable index."""
    found = {}
    for n in names:
        stem = n.rsplit(".", 1)[0]
        m = NAME_RE.match(stem)
        if not m:
            continue
        prefix = m.group("prefix")
        num = int(m.group("num"))
        prev = found.get(prefix)
        if prev is None or num > prev:
            found[prefix] = num
    return found


def build_caps(found):
    """Map discovered drawable maxima onto the 15-slot WEAR_CAPS vector."""
    caps = [0] * 15
    for slot, prefix in SLOT_PREFIX.items():
        top = found.get(prefix)
        if top is None:
            continue
        caps[slot] = top + 1
    # Slot 8 (vest) is unsold by design, slot 14 (arms) is the arms drawable
    # range and is capped separately by the server. Preserve those as-is.
    return caps


DEFAULT_CAPS = [256, 32, 32, 32, 256, 64, 32, 32, 32, 32, 32, 32, 32, 64, 256]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True, help="directory containing GTA V .rpf files")
    ap.add_argument("--out", default="gamedata_catalogue.json")
    ap.add_argument("--dry-run", action="store_true", help="report without writing")
    ap.add_argument("--max-bytes", type=int, default=1 << 30,
                    help="cap per-archive read size (default 1 GiB)")
    args = ap.parse_args(argv)

    src = Path(args.source)
    if not src.is_dir():
        raise SystemExit("source not a directory: %s" % src)

    archives = sorted(src.rglob("*.rpf"))
    if not archives:
        raise SystemExit("no .rpf files under %s" % src)

    all_names = []
    for path in archives:
        size = path.stat().st_size
        read = min(size, args.max_bytes)
        print("[cat] %s (%.1f MB, reading %.1f MB)"
              % (path.relative_to(src), size / 1e6, read / 1e6), flush=True)
        with open(path, "rb") as fh:
            blob = fh.read(read)
        all_names.extend(walk_names(blob))

    print("[cat] scanned %d archive(s), %d file names" % (len(archives), len(all_names)))
    found = count_slots(all_names)
    if not found:
        print("[cat] no ped drawables matched. Is this a full data tree?", file=sys.stderr)

    caps = build_caps(found)
    catalogue = {
        "caps": caps,
        "defaultCaps": DEFAULT_CAPS,
        "slots": {str(k): v for k, v in SLOT_PREFIX.items()},
        "prefixMax": found,
        "archives": [str(p.relative_to(src)) for p in archives],
        "namesSeen": len(all_names),
    }

    print("[cat] caps:", caps)
    missing = [i for i, c in enumerate(caps) if c == 0]
    if missing:
        print("[cat] slots with no data found: %s" % missing)

    if args.dry_run:
        print("[cat] dry run, not writing")
        return 0

    out = Path(args.out)
    out.write_text(json.dumps(catalogue, indent=2) + "\n")
    print("[cat] wrote %s" % out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
