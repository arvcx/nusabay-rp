#!/usr/bin/env python3
"""Give the app a way onto GTA's own game thread.

The engine calls compat_MapPlacements (libgtacompat.dylib +0x1a63a4) from its per-frame
update whenever its "placements read" byte is 0, and draws the objects in the text the
function returns. In roleplay mode the original always returns nothing, so its code is
free. The new body calls the function pointer the app stores at +0x447958, or returns
nothing while that is empty. NusaGame.swift is the other half.
"""

import struct
import sys
from pathlib import Path

ENTRY, SLOT = 0x1A63A4, 0x447958
EXPECTED = [0x6DB82BEB, 0x6D0123E9, 0xA9026FFC, 0xA90367FA, 0xA9045FF8, 0xA90557F6,
            0xA9064FF4, 0xA9077BFD, 0x9101C3FD, 0xD12303FF]


def body() -> list:
    pages = (SLOT >> 12) - (ENTRY >> 12)
    return [
        0x90000008 | (pages & 3) << 29 | (pages >> 2 & 0x7FFFF) << 5,  # adrp x8, SLOT
        0xF9400108 | (SLOT & 0xFFF) >> 3 << 10,                        # ldr  x8, [x8, #SLOT]
        0xB4000048,                                                    # cbz  x8, +8
        0xD61F0100,                                                    # br   x8
        0xD2800000,                                                    # mov  x0, #0
        0xD65F03C0,                                                    # ret
        # +0x18: call x0(x1) with x2 as the place for a returned struct (AArch64 x8),
        # which Swift cannot express for a C++ struct.
        0xAA0003E9,                                                    # mov  x9, x0
        0xAA0103E0,                                                    # mov  x0, x1
        0xAA0203E8,                                                    # mov  x8, x2
        0xD61F0120,                                                    # br   x9
    ]


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: patch-game-thread.py libgtacompat.dylib")
    path = Path(sys.argv[1])
    image = bytearray(path.read_bytes())
    actual = list(struct.unpack_from("<10I", image, ENTRY))
    if actual != EXPECTED:
        raise SystemExit(f"unexpected code at {ENTRY:#x}: {[hex(w) for w in actual]}")
    struct.pack_into("<10I", image, ENTRY, *body())
    path.write_bytes(image)
    print("game thread hook: installed")


if __name__ == "__main__":
    main()
