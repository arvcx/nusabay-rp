#!/usr/bin/env python3
"""Check a clothing add-on pack (dlc.rpf) before it goes on the server.

It reads the RPF7 table of contents only (no file bodies, no decompression) and
reports:
  - whether the archive is readable (RPF7 header) and unencrypted ('OPEN');
  - whether it has the files an add-on pack needs (setup2.xml, content.xml);
  - how many drawables it adds per ped model and per component or prop.

Add-on drawables are added after the game's own ones, in the order the game
mounts the packs, so the exact in-game number is "base count + position". The
editor reads the real count from the game (GET_NUMBER_OF_PED_DRAWABLE_VARIATIONS);
this report is for knowing what a pack contains and for writing `meta.jobs`.

Usage:
    python tools/clothes_pack_check.py path/to/dlc.rpf [--json]
    python tools/clothes_pack_check.py --selftest
"""

import argparse
import json
import re
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gamedata_catalogue import OPEN, RPF7, walk_names  # noqa: E402

COMPONENTS = {"head": 0, "berd": 1, "hair": 2, "uppr": 3, "lowr": 4, "hand": 5, "feet": 6,
              "teef": 7, "accs": 8, "task": 9, "decl": 10, "jbib": 11}
PROPS = {"p_head": 0, "p_eyes": 1, "p_ears": 2, "p_lwrist": 6, "p_rwrist": 7}
NAMES = {0: "kepala", 1: "masker", 2: "rambut", 3: "lengan", 4: "celana", 5: "tas", 6: "sepatu",
         7: "kalung/dasi", 8: "kaos dalam", 9: "rompi", 10: "stiker", 11: "atasan"}
PROP_NAMES = {0: "topi", 1: "kacamata", 2: "anting", 6: "jam", 7: "gelang"}
MODELS = ("mp_m_freemode_01", "mp_f_freemode_01")

# e.g. mp_m_freemode_01_mp_m_mypack^jbib_003_u.ydd  or  mp_f_freemode_01_p_mp_f_mypack^p_head_002.ydd
DRAWABLE_RE = re.compile(r"^(?P<model>mp_[mf]_freemode_01)[^^]*\^(?P<part>p_[a-z]+|[a-z]{4})_(?P<num>\d{3})")


def header(blob):
    if len(blob) < 16:
        return None, None
    magic, count, _name_len, enc = struct.unpack_from("<IIII", blob, 0)
    return magic, enc


def check(blob):
    magic, enc = header(blob)
    report = {"ok": False, "readable": magic == RPF7, "encrypted": None, "files": 0,
              "hasSetup": False, "hasContent": False, "models": {}, "problems": []}
    if magic != RPF7:
        report["problems"].append("Bukan arsip RPF7.")
        return report
    report["encrypted"] = enc != OPEN
    if enc != OPEN:
        report["problems"].append("Arsip terenkripsi (0x%08x). Simpan ulang tanpa enkripsi (OpenIV/CodeWalker: OPEN)." % enc)
        return report
    seen = {}
    for name in walk_names(blob):
        report["files"] += 1
        if name == "setup2.xml":
            report["hasSetup"] = True
        elif name == "content.xml":
            report["hasContent"] = True
        m = DRAWABLE_RE.match(name)
        if not m or not name.endswith(".ydd"):
            continue
        part = m.group("part")
        if part in PROPS:
            key = "p%d" % PROPS[part]
        elif part in COMPONENTS:
            key = "c%d" % COMPONENTS[part]
        else:
            continue
        seen.setdefault(m.group("model"), {}).setdefault(key, set()).add(int(m.group("num")))
    for model, parts in seen.items():
        report["models"][model] = {k: len(v) for k, v in sorted(parts.items(), key=lambda kv: (kv[0][0], int(kv[0][1:])))}
    if not report["hasSetup"]:
        report["problems"].append("setup2.xml tidak ada: game tidak akan memuat pack ini.")
    if not report["hasContent"]:
        report["problems"].append("content.xml tidak ada: game tidak akan memuat pack ini.")
    if not report["models"]:
        report["problems"].append("Tidak ada baju untuk mp_m_freemode_01 atau mp_f_freemode_01.")
    report["ok"] = not report["problems"]
    return report


def describe(report):
    lines = ["Arsip: %s" % ("RPF7, tidak terenkripsi" if report["readable"] and not report["encrypted"] else "tidak bisa dipakai"),
             "File: %d" % report["files"]]
    for model in MODELS:
        parts = report["models"].get(model)
        if not parts:
            continue
        lines.append("%s:" % model)
        for key, n in parts.items():
            idx = int(key[1:])
            label = (PROP_NAMES if key[0] == "p" else NAMES).get(idx, "?")
            lines.append("  %s %-3d %-12s +%d item" % ("prop" if key[0] == "p" else "comp", idx, label, n))
    for p in report["problems"]:
        lines.append("Masalah: " + p)
    lines.append("Siap dipasang." if report["ok"] else "Belum siap dipasang.")
    return "\n".join(lines)


def _rpf(names, enc=OPEN):
    """A minimal RPF7 TOC with one root folder and the given file names."""
    table = b"\0"
    offsets = []
    for n in names:
        offsets.append(len(table))
        table += n.encode() + b"\0"
    count = 1 + len(names)
    entries = struct.pack("<IIII", 0, 0x7FFFFF00, 1, len(names))
    for off in offsets:
        entries += struct.pack("<IIII", off & 0xFFFF, 0, 0, 0)
    return struct.pack("<IIII", RPF7, count, len(table), enc) + entries + table


def selftest():
    good = _rpf(["setup2.xml", "content.xml",
                 "mp_m_freemode_01_mp_m_nusa^jbib_000_u.ydd", "mp_m_freemode_01_mp_m_nusa^jbib_000_u.ytd",
                 "mp_m_freemode_01_mp_m_nusa^jbib_001_u.ydd", "mp_f_freemode_01_p_mp_f_nusa^p_head_000.ydd"])
    r = check(good)
    assert r["ok"], r
    assert r["models"]["mp_m_freemode_01"] == {"c11": 2}, r
    assert r["models"]["mp_f_freemode_01"] == {"p0": 1}, r
    r = check(_rpf(["setup2.xml", "content.xml"], enc=0x0FFFFFF9))
    assert r["encrypted"] and not r["ok"], r
    r = check(_rpf(["mp_m_freemode_01_x^uppr_000_u.ydd"]))
    assert not r["ok"] and r["models"]["mp_m_freemode_01"] == {"c3": 1}, r
    assert not check(b"nope")["readable"]
    print("clothes_pack_check selftest OK")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("pack", nargs="?")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args(argv)
    if a.selftest:
        selftest()
        return 0
    if not a.pack:
        ap.error("butuh path dlc.rpf")
    report = check(Path(a.pack).read_bytes())
    print(json.dumps(report, indent=2) if a.json else describe(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
