#!/usr/bin/env python3
"""Show the city's name as the pause menu title instead of "Grand Theft Auto V".

The engine looks the title up by text key and hands it to SET_HEADER_TITLE
(GTA5Engine.dylib +0x7e324c). When a menu has no key it uses a constant string.
Always take that second path and point it at our own text, which sits in the zero
padding between __eh_frame and the end of __TEXT.
"""

import struct
import sys
from pathlib import Path

BRANCH, NO_KEY, TEXT = 0x7E330C, 0x7E332C, 0x2752000
EXPECTED = {
    BRANCH: 0x34000101,      # cbz w1, NO_KEY
    NO_KEY: 0x9000E2A8,      # adrp x8, <page of "">
    NO_KEY + 4: 0x91103D08,  # add x8, x8, #0x40f
}
ROOM = 64


def patches(title: bytes) -> dict:
    pages = (TEXT >> 12) - (NO_KEY >> 12)
    return {
        BRANCH: 0x14000000 | ((NO_KEY - BRANCH) >> 2),                               # b NO_KEY
        NO_KEY: 0x90000008 | (pages & 3) << 29 | (pages >> 2 & 0x7FFFF) << 5,       # adrp x8, TEXT
        NO_KEY + 4: 0x91000108 | (TEXT & 0xFFF) << 10,                               # add x8, x8, #TEXT
    }


def main() -> None:
    if len(sys.argv) not in (2, 3):
        raise SystemExit("usage: patch-title.py GTA5Engine.dylib [title]")
    path = Path(sys.argv[1])
    title = (sys.argv[2] if len(sys.argv) == 3 else "NusaBay Roleplay").encode("utf-8")
    if not 0 < len(title) < ROOM:
        raise SystemExit(f"title must be 1 to {ROOM - 1} bytes")
    image = bytearray(path.read_bytes())
    for offset, expected in EXPECTED.items():
        actual = struct.unpack_from("<I", image, offset)[0]
        if actual != expected:
            raise SystemExit(f"unexpected instruction at {offset:#x}: {actual:#010x}")
    if any(image[TEXT:TEXT + ROOM]):
        raise SystemExit(f"no free space at {TEXT:#x}")
    for offset, word in patches(title).items():
        struct.pack_into("<I", image, offset, word)
    image[TEXT:TEXT + len(title)] = title
    path.write_bytes(image)
    print(f"pause menu title: {title.decode()}")


if __name__ == "__main__":
    main()
