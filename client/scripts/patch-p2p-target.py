#!/usr/bin/env python3
"""Route non-default P2P server targets through libgtacompat's generic HELLO path."""

import struct
import sys
from pathlib import Path


PATCHES = {
    0x19BFEC: (0x54006461, 0x19C15C),  # non-default target length
    0x19C054: (0x54006121, 0x19C15C),  # non-default target content
}


def branch_ne(pc: int, target: int) -> int:
    delta = target - pc
    if delta & 3 or not -(1 << 20) <= delta < (1 << 20):
        raise ValueError(f"branch target out of range: {pc:#x} -> {target:#x}")
    return 0x54000001 | (((delta >> 2) & 0x7FFFF) << 5)


def branch_target(pc: int, instruction: int) -> int:
    immediate = (instruction >> 5) & 0x7FFFF
    if immediate & (1 << 18):
        immediate -= 1 << 19
    return pc + (immediate << 2)


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: patch-p2p-target.py libgtacompat.dylib")
    path = Path(sys.argv[1])
    image = bytearray(path.read_bytes())
    for offset, (expected, target) in PATCHES.items():
        actual = struct.unpack_from("<I", image, offset)[0]
        if actual != expected:
            raise SystemExit(f"unexpected instruction at {offset:#x}: {actual:#010x}")
        patched = branch_ne(offset, target)
        struct.pack_into("<I", image, offset, patched)
        if branch_target(offset, patched) != target or (patched & 0xF) != 1:
            raise SystemExit(f"invalid B.NE patch at {offset:#x}")
    path.write_bytes(image)
    print("P2P custom-target branches patched and verified")


if __name__ == "__main__":
    main()
