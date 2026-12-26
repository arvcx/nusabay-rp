#!/usr/bin/env python3
"""Load test for server-owned sync. Starts nothing: point it at a running server that
allows local login (NUSABAY_ALLOW_LOCAL_LOGIN=1). Never run it against production.

  python3 tools/sync_load.py --api http://127.0.0.1:9131 --players 300 --seconds 30 [--pid N]

Each fake player logs in, makes a character, presses play, registers for sync, then
walks around one of a few town centres sending 10 samples a second over UDP. It
reports what the players received and, with --pid, the server's CPU and memory.
"""

import argparse
import json
import math
import random
import socket
import struct
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import sync  # noqa: E402

TOWNS = [(215.0, -810.0, 30.7), (-379.0, 6043.5, 31.5), (1960.0, 3740.0, 32.3), (-1037.0, -2738.0, 20.2)]


def call(api, path, body=None, headers=None):
    req = urllib.request.Request(api + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=30) as f:
        return json.loads(f.read())


def letters(i):
    """Character names may hold letters only."""
    out = ""
    for _ in range(4):
        out, i = out + "abcdefghijklmnopqrstuvwxyz"[i % 26], i // 26
    return out


def join(api, i):
    tok = call(api, "/api/game-account/exchange", {"name": f"Beban{i}"})["token"]
    h = {"Authorization": "Bearer " + tok}
    c = call(api, "/api/game-account/characters", {"firstname": "Beban", "lastname": "Uji" + letters(i), "birthdate": "2000-01-01",
             "gender": "male", "height": 175, "nationality": "Indonesia", "spawn": "legion", "slot": 1}, h)
    cid = (c.get("character") or c)["id"]
    call(api, f"/api/game-account/characters/{cid}/select", {}, h)
    play = call(api, "/api/game-account/play", {"characterId": cid}, h)
    h["X-Session-Lease"] = play["lease"]
    reg = call(api, "/api/game-account/sync/register", {"lease": play["lease"]}, h)
    return int(reg["token"]), int(reg["port"]), reg


class Player:
    def __init__(self, token, host, port, town):
        self.token, self.addr = token, (host, port)
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.setblocking(False)
        cx, cy, cz = town
        a = random.random() * math.tau
        r = random.random() * 250
        self.x, self.y, self.z = cx + r * math.cos(a), cy + r * math.sin(a), cz
        self.heading = random.random() * 360
        self.seq = self.sent = 0
        self.snaps = self.seen = self.corrections = 0
        self.lag = []

    def step(self, dt):
        self.heading = (self.heading + random.uniform(-20, 20)) % 360
        speed = 1.6
        self.x += math.sin(math.radians(-self.heading)) * speed * dt
        self.y += math.cos(math.radians(-self.heading)) * speed * dt
        self.seq = (self.seq + 1) & 0xFFFF
        self.sent += 1
        self.sock.sendto(sync.pack_state(self.token, self.seq, self.x, self.y, self.z, self.heading, speed), self.addr)

    def drain(self):
        while True:
            try:
                data, _ = self.sock.recvfrom(4096)
            except (socket.timeout, BlockingIOError, OSError):
                return
            if data[4] == sync.TYPE_SNAPSHOT:
                snap = sync.unpack_snapshot(data)
                self.snaps += 1
                self.seen = max(self.seen, len(snap["players"]))
                self.lag.append((int(time.time() * 1000) & 0xFFFFFFFF) - snap["ms"])
            elif data[4] == sync.TYPE_CORRECT:
                self.corrections += 1


def worker(args):
    """One process drives a share of the players, so the test is not held back by one core."""
    tokens, host, seconds, hz, seed = args
    random.seed(seed)
    players = [Player(tok, host, port, town) for tok, port, town in tokens]
    stop = time.time() + seconds
    nxt = time.time()
    while time.time() < stop:
        for p in players:
            p.step(1.0 / hz)
        for p in players:
            p.drain()
        nxt += 1.0 / hz
        time.sleep(max(0, nxt - time.time()))
    time.sleep(0.2)
    for p in players:
        p.drain()
    lags = [x for p in players for x in p.lag if 0 <= x < 60000]
    return (sum(p.sent for p in players), sum(p.snaps for p in players), max((p.seen for p in players), default=0),
            sum(p.corrections for p in players), lags)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", required=True)
    ap.add_argument("--players", type=int, default=300)
    ap.add_argument("--seconds", type=float, default=30)
    ap.add_argument("--hz", type=float, default=10)
    ap.add_argument("--procs", type=int, default=4)
    ap.add_argument("--pid", type=int)
    a = ap.parse_args()
    if not a.api.startswith(("http://127.0.0.1", "http://localhost")):
        raise SystemExit("only against a local test server")
    host = a.api.split("//")[1].split(":")[0]
    t0 = time.time()
    with ThreadPoolExecutor(16) as pool:
        joined = list(pool.map(lambda i: join(a.api, i), range(a.players)))
    print(f"joined {len(joined)} players in {time.time() - t0:.1f}s")
    spec = [(tok, port, TOWNS[i % len(TOWNS)]) for i, (tok, port, _) in enumerate(joined)]
    proc = None
    if a.pid:
        import psutil
        proc = psutil.Process(a.pid)
        proc.cpu_percent(None)
    cpu = []
    import multiprocessing
    with multiprocessing.Pool(a.procs) as pool:
        job = pool.map_async(worker, [(spec[i::a.procs], host, a.seconds, a.hz, i) for i in range(a.procs)])
        while not job.ready():
            job.wait(2)
            if proc and not job.ready():
                cpu.append(proc.cpu_percent(None))
        results = job.get()
    sent = sum(r[0] for r in results)
    snaps = sum(r[1] for r in results)
    lags = sorted(x for r in results for x in r[4])
    health = call(a.api, "/healthz")
    n = len(spec)
    print(f"samples sent per player per second: {sent / a.seconds / n:.1f} (target {a.hz:g})")
    print(f"snapshots received per player per second: {snaps / a.seconds / n:.1f}")
    print(f"most players seen at once: {max(r[2] for r in results)}  corrections: {sum(r[3] for r in results)}")
    if lags:
        print(f"snapshot age ms (send to read, includes this tool's own delay): median {lags[len(lags) // 2]}  "
              f"p95 {lags[int(len(lags) * 0.95)]}  max {lags[-1]}")
    print("server sync:", health.get("sync"))
    if proc and cpu:
        mem = proc.memory_info().rss / 1e6
        print(f"server CPU %: median {sorted(cpu)[len(cpu) // 2]:.0f}  max {max(cpu):.0f}  (100 = one core)  RSS {mem:.0f} MB")


if __name__ == "__main__":
    main()
