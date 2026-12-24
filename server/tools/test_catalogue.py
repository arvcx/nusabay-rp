#!/usr/bin/env python3
"""Tests for the RPF catalogue reader, using synthetic archives.

We build a minimal RPF7 with the same TOC layout the tool parses, so the
reader is exercised against the real byte layout without needing a 20 GB game
tree.
"""

import struct
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import gamedata_catalogue as cat  # noqa: E402

RPF7 = 0x52504637
OPEN = 0x4E45504F
DIR_MARKER = 0x7FFFFF00


def build_rpf(file_names):
    """Build a valid RPF7 TOC with the given file names (no bodies)."""
    # one root dir + one file entry per name
    names = bytearray(b"\0")
    offsets = {}
    for n in file_names:
        offsets[n] = len(names)
        names += n.encode() + b"\0"

    count = 1 + len(file_names)
    toc = bytearray()
    # root dir entry
    toc += struct.pack("<IIII", 0, DIR_MARKER, 1, len(file_names))
    for i, n in enumerate(file_names):
        name_off = offsets[n]
        # inline size 0, resource flag set, block index i
        f0 = name_off & 0xFFFF
        f1 = 0x80000000 | ((i & 0x7FFFFF) << 8)
        toc += struct.pack("<IIII", f0, f1, 0, 0)

    header = struct.pack("<IIII", RPF7, count, len(names), OPEN)
    body = bytes(header) + bytes(toc) + bytes(names)
    # pad to 512 boundary
    pad = (-len(body)) % 512
    return body + b"\0" * pad


def test_read_toc():
    blob = build_rpf(["uppr_000_u.ydd", "uppr_005_u.ydd", "lowr_010_u.ydd"])
    entries = cat.read_toc(blob)
    names = [e["name"] for e in entries if e["kind"] == "file"]
    assert names == ["uppr_000_u.ydd", "uppr_005_u.ydd", "lowr_010_u.ydd"], names
    assert entries[0]["kind"] == "dir"
    print("read_toc OK")


def test_walk_and_count():
    blob = build_rpf([
        "uppr_000_u.ydd", "uppr_005_u.ydd", "uppr_010_u.ydd",
        "lowr_000_u.ydd", "lowr_007_u.ydd",
        "feet_003_u.ydd",
    ])
    names = list(cat.walk_names(blob))
    assert "uppr_010_u.ydd" in names
    found = cat.count_slots(names)
    assert found["uppr"] == 10, found
    assert found["lowr"] == 7, found
    assert found["feet"] == 3, found
    print("walk/count OK")


def test_build_caps():
    found = {"uppr": 10, "lowr": 7, "feet": 3, "hair": 4, "jbib": 5}
    caps = cat.build_caps(found)
    assert len(caps) == 15
    assert caps[0] == 11      # uppr -> top slot 0
    assert caps[4] == 8       # lowr -> legs slot 4
    assert caps[5] == 4       # feet -> shoes slot 5
    assert caps[6] == 5       # hair -> slot 6
    assert caps[13] == 6      # jbib -> undershirt slot 13
    assert caps[8] == 0       # vest unresolved
    print("build_caps OK")


def test_suffix_variants():
    # _u / _r / plain suffixes all belong to the same slot range.
    names = ["uppr_003_u.ydd", "uppr_009_r.ydd", "uppr_001.ydd"]
    found = cat.count_slots(names)
    assert found["uppr"] == 9, found
    print("suffix variants OK")


def test_empty_and_garbage():
    assert cat.read_toc(b"") == []
    assert cat.read_toc(b"not an rpf at all") == []
    assert list(cat.walk_names(b"\x00" * 1024)) == []
    print("garbage tolerance OK")


def main():
    test_read_toc()
    test_walk_and_count()
    test_build_caps()
    test_suffix_variants()
    test_empty_and_garbage()
    print("catalogue reader OK")


if __name__ == "__main__":
    main()
