#!/usr/bin/env python3
"""End-to-end UDP test for the RP relay stub."""

import socket
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

import relay_stub as relay  # noqa: E402
import rp  # noqa: E402

got = []


def apply_fn(verb, fields):
    out = rp.normalize(verb, fields)
    got.append(out)
    return out


def main():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()

    stop = threading.Event()
    threading.Thread(target=relay.serve, args=("127.0.0.1", port, apply_fn, stop), daemon=True).start()
    time.sleep(0.3)

    c = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    c.settimeout(2)

    valid = [
        ("arrest", {"target": 7, "stars": 3}),
        ("heal", {"target": 12}),
        ("call911", {"x": 1.5, "y": -2.25, "z": 30.0}),
        ("role", {"stars": 2, "flags": 1}),
        ("rob", {"target": 9, "amount": 250}),
    ]
    for verb, fields in valid:
        c.sendto(relay.frame(verb, fields), ("127.0.0.1", port))

    time.sleep(0.5)
    print("received over UDP:", len(got))
    for g in got:
        print("  ", g)
    assert len(got) == 5, got
    assert {g["action"] for g in got} == {
        "police.arrest", "medical.heal", "police.call", "player.role", "crime.rob"
    }

    # Garbage must not kill the loop.
    c.sendto(b"\x00\x00junk", ("127.0.0.1", port))
    c.sendto(relay.frame("arrest", {"target": 7, "stars": 3}), ("127.0.0.1", port))
    time.sleep(0.4)
    assert len(got) == 6, "loop survived garbage and kept working: %d" % len(got)
    print("garbage tolerated, loop alive, total:", len(got))

    stop.set()
    c.close()
    print("UDP END-TO-END OK")


if __name__ == "__main__":
    main()
