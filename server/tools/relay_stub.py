#!/usr/bin/env python3
"""NusaBay RP relay stub.

Speaks the muguet-style UDP framing so a client (or a test harness) can send
roleplay verbs over the wire today, while the real transport is still HTTP.
When the Rust relay lands, it replaces this file and the Lua/Python RP core
above it does not change: the same `MAGIC`, the same verb bytes, the same
`rp.normalize()` door.

Framing (reimplemented from the field layout, not copied):

    [0]      MAGIC 0x47
    [1]      verb id (1..N)
    [2..]    payload

Payloads are little-endian and fixed width per verb:

    HELLO     session lease, ASCII, NUL terminated
    ROLE      <u8 stars><u8 flags>
    ARREST    <u16 target source><u8 stars>
    HEAL      <u16 target source>
    CALL911   <f32 x><f32 y><f32 z>
    ROB       <u16 target source><u32 amount>
    PAID      <u16 robber source><u32 amount>

This module is deliberately standalone: it imports the server's authority
layer lazily so it can be unit tested without booting the HTTP stack.

Usage:
    python3 tools/relay_stub.py --port 47520 [--selftest]
"""

import argparse
import socket
import struct
import sys
from pathlib import Path

MAGIC = 0x47

VERB_IDS = {
    "role": 1,
    "arrest": 2,
    "heal": 3,
    "call911": 4,
    "rob": 5,
    "paid": 6,
}
ID_VERBS = {v: k for k, v in VERB_IDS.items()}

HEADER = 2  # magic + verb


def decode(verb, body):
    """Turn a wire body into the dict rp.normalize expects."""
    if verb == "role":
        if len(body) < 2:
            raise ValueError("payload ROLE terlalu pendek")
        stars, flags = struct.unpack("<BB", body[:2])
        return {"stars": stars, "flags": flags}

    if verb == "arrest":
        if len(body) < 3:
            raise ValueError("payload ARREST terlalu pendek")
        target, stars = struct.unpack("<HB", body[:3])
        return {"target": target, "stars": stars}

    if verb == "heal":
        if len(body) < 2:
            raise ValueError("payload HEAL terlalu pendek")
        (target,) = struct.unpack("<H", body[:2])
        return {"target": target}

    if verb == "call911":
        if len(body) < 12:
            raise ValueError("payload CALL911 terlalu pendek")
        x, y, z = struct.unpack("<fff", body[:12])
        return {"x": x, "y": y, "z": z}

    if verb == "rob":
        if len(body) < 6:
            raise ValueError("payload ROB terlalu pendek")
        target, amount = struct.unpack("<HI", body[:6])
        return {"target": target, "amount": amount}

    if verb == "paid":
        if len(body) < 6:
            raise ValueError("payload PAID terlalu pendek")
        robber, amount = struct.unpack("<HI", body[:6])
        return {"robber": robber, "amount": amount}

    raise ValueError("verb tidak dikenal: %s" % verb)


def encode(verb, fields):
    """Inverse of decode, used by tests and any future client shim."""
    if verb == "role":
        return struct.pack("<BB", int(fields["stars"]), int(fields["flags"]))
    if verb == "arrest":
        return struct.pack("<HB", int(fields["target"]), int(fields["stars"]))
    if verb == "heal":
        return struct.pack("<H", int(fields["target"]))
    if verb == "call911":
        return struct.pack("<fff", float(fields["x"]), float(fields["y"]), float(fields["z"]))
    if verb == "rob":
        return struct.pack("<HI", int(fields["target"]), int(fields["amount"]))
    if verb == "paid":
        return struct.pack("<HI", int(fields["robber"]), int(fields["amount"]))
    raise ValueError("verb tidak dikenal: %s" % verb)


def frame(verb, fields):
    """Full datagram for one verb."""
    return bytes([MAGIC, VERB_IDS[verb]]) + encode(verb, fields)


def parse(datagram):
    """Split a datagram into (verb_name, raw_body). Raises on bad frames."""
    if len(datagram) < HEADER:
        raise ValueError("paket terlalu pendek")
    if datagram[0] != MAGIC:
        raise ValueError("magic salah: 0x%02x" % datagram[0])
    vid = datagram[1]
    verb = ID_VERBS.get(vid)
    if not verb:
        raise ValueError("verb id tidak dikenal: %d" % vid)
    return verb, datagram[HEADER:]


def handle(datagram, apply_fn):
    """Parse a datagram and hand it to the authority layer.

    `apply_fn(source, verb, fields)` must return the action result dict.
    Transport errors and authority errors are returned, never raised, so one
    malformed packet cannot take the listener down.
    """
    try:
        verb, body = parse(datagram)
        fields = decode(verb, body)
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}
    try:
        return {"ok": True, "verb": verb, "result": apply_fn(verb, fields)}
    except (ValueError, PermissionError) as exc:
        return {"ok": False, "verb": verb, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001 - never kill the loop
        return {"ok": False, "verb": verb, "error": "internal: %s" % exc}


def serve(host, port, apply_fn, stop=None):
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, port))
    print("[relay] RP relay stub listening on %s:%d/udp" % (host, port), flush=True)
    while True:
        try:
            data, addr = sock.recvfrom(1500)
        except OSError:
            break
        out = handle(data, apply_fn)
        print("[relay] %s -> %s" % (addr[0], out), flush=True)
        if stop is not None and stop.is_set():
            break
    sock.close()


def _selftest():
    """Round-trip every verb through frame -> parse -> decode."""
    cases = {
        "role": {"stars": 3, "flags": 2},
        "arrest": {"target": 7, "stars": 4},
        "heal": {"target": 12},
        "call911": {"x": 123.5, "y": -456.25, "z": 30.0},
        "rob": {"target": 9, "amount": 250},
        "paid": {"robber": 9, "amount": 250},
    }
    for verb, fields in cases.items():
        got = decode(*parse(frame(verb, fields)))
        assert got == fields, "%s round-trip: %r != %r" % (verb, got, fields)
    # Bad magic and unknown id must be rejected, not crash.
    for bad in (b"", b"\x00\x01", b"\x47\xff"):
        assert handle(bad, lambda *a: None)["ok"] is False
    print("[relay] selftest OK: %d verbs" % len(cases))


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=47520)
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args(argv)

    if args.selftest:
        _selftest()
        return 0

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    import rp as rpmod  # noqa: E402

    def apply_fn(verb, fields):
        # Standalone mode has no session store; normalize only, so the wire
        # path is provable before it is wired into a live server.
        return rpmod.normalize(verb, fields)

    serve(args.host, args.port, apply_fn)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
