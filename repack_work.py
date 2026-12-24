#!/usr/bin/env python3
"""Repack edited /root/5iveind/work into an unsigned IPA."""
import sys, zipfile
from pathlib import Path

src = Path(__file__).resolve().parent / "work"
dst = Path(sys.argv[1] if len(sys.argv) > 1 else "/root/5iveind/NusaBay-RP.ipa")
with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for p in sorted(src.rglob("*")):
        if p.is_file():
            z.write(p, p.relative_to(src).as_posix())
print("packed", dst)
