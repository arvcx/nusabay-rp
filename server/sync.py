"""Server-owned player sync on the voice UDP port (stdlib only).

Every phone hosts a GTA room of its own (p2p_wire.P2PRooms), so GTA's netcode never
shares players. Instead each phone sends its own state here about ten times a second.
The server checks every sample, keeps the last good one, and sends each phone the
players near it. The phone draws them as peds of its own.

Client -> server, 46 bytes, big endian:
  "NVS1" u8 type(1 state, 2 bye) u8 version(1) u16 seq u64 token
  f32 x y z  f32 heading(deg)  f32 speed(m/s)  u16 state  u32 vehicle model  i8 seat
  u8 health(0-100)  u8 armor(0-100)  u8 0
Server -> client:
  snapshot  "NVS1" 0x21 1 u16 tick u32 server ms u8 count u8 0 (14 bytes), then per player 32 bytes:
            u16 source  f32 x y z  i16 heading*100  u16 speed cm/s  u16 state
            u32 ped model  u32 vehicle model  i8 seat  u8 health  u16 0
  correct   "NVS1" 0x22 1 u16 seq f32 x y z f32 heading   (move back to the last good spot)

State bits: STATE_* below. Positions are GTA world metres.
"""

import math
import struct
import time

MAGIC = b"NVS1"
VERSION = 1
TYPE_STATE, TYPE_BYE = 1, 2
TYPE_SNAPSHOT, TYPE_CORRECT = 0x21, 0x22

IN = struct.Struct(">4sBBHQfffffHIbBBx")
SNAP_HEAD = struct.Struct(">4sBBHIBx")
SNAP_ITEM = struct.Struct(">HfffhHHIIbBxx")
CORRECT = struct.Struct(">4sBBHffff")

STATE_VEHICLE, STATE_SPRINT, STATE_CROUCH, STATE_AIM = 0x1, 0x2, 0x4, 0x8
STATE_DEAD, STATE_SWIM, STATE_FALL, STATE_TALK, STATE_JUMP = 0x10, 0x20, 0x40, 0x80, 0x100
STATE_KNOWN = 0x1FF

# Highest believable speed, metres per second, and the jitter allowed on top.
SPEED_FOOT, SPEED_SWIM, SPEED_VEHICLE = 14.0, 8.0, 115.0
SPEED_FALL = 70.0               # straight down
SLACK = 6.0
MIN_GAP = 0.025                 # at most 40 samples a second count
STALE = 3.0                     # a player silent this long is not shown
STRIKES_TO_FLAG = 5
BOUNDS_XY, Z_LOW, Z_HIGH = 9000.0, -300.0, 2800.0


def _seq_newer(a, b):
    return 0 < ((a - b) & 0xFFFF) < 0x8000


class _Player:
    __slots__ = ("source", "token", "addr", "model", "seq", "at", "x", "y", "z", "heading",
                 "speed", "state", "vehicle", "seat", "health", "armor", "cell", "jump_until",
                 "jump_to", "strikes", "known", "hidden", "last_in")

    def __init__(self, source, token, model):
        self.source, self.token, self.model = source, token, model
        self.addr = None
        self.seq, self.at, self.last_in = None, 0.0, 0.0
        self.x = self.y = self.z = self.heading = self.speed = 0.0
        self.state = self.vehicle = self.seat = 0
        self.health, self.armor = 100, 0
        self.cell = None
        self.jump_until, self.jump_to = 0.0, None
        self.strikes = 0
        self.known = False          # no accepted sample yet
        self.hidden = True


class World:
    """All players and their last accepted state. Not thread safe: hold a lock."""

    def __init__(self, cell=200.0, radius=400.0, cap=32, hidden=None, on_accept=None, on_flag=None, log=None):
        self.cell, self.radius, self.cap = float(cell), float(radius), int(cap)
        self.hidden = hidden or (lambda x, y, z: False)
        self.on_accept = on_accept or (lambda player: None)
        self.on_flag = on_flag or (lambda source, data: None)
        self.log = log or (lambda message: None)
        self.by_token, self.by_source, self.grid = {}, {}, {}
        self.tick_no = 0
        self.stats = {"in": 0, "accepted": 0, "rejected": 0, "out": 0}

    # ---- membership ----
    def register(self, source, token, model=0, at=None):
        """A new or returning player. `at` (x, y, z) is where the server put them."""
        self.unregister(source)
        p = _Player(int(source), int(token), int(model) & 0xFFFFFFFF)
        self.by_token[p.token], self.by_source[p.source] = p, p
        # The game picks the arrival spot and may park the ped in a waiting room first.
        self.allow_jump(p.source, at, seconds=120.0)
        return p

    def unregister(self, source):
        p = self.by_source.pop(int(source), None)
        if p:
            self.by_token.pop(p.token, None)
            self._move(p, None)

    def allow_jump(self, source, at=None, seconds=8.0, now=None):
        """The server moved this player (spawn, respawn, admin), so the next jump is fine."""
        p = self.by_source.get(int(source))
        if p:
            p.jump_until = (now if now is not None else time.monotonic()) + seconds
            p.jump_to = tuple(at) if at else None

    def set_model(self, source, model):
        p = self.by_source.get(int(source))
        if p:
            p.model = int(model) & 0xFFFFFFFF

    # ---- receive ----
    def handle(self, data, addr, now):
        """One datagram. Returns (player or None, [(packet, addr)])."""
        if len(data) < IN.size or data[:4] != MAGIC:
            return None, []
        (_, typ, ver, seq, token, x, y, z, heading, speed, state, vehicle, seat, health, armor) = IN.unpack_from(data)
        p = self.by_token.get(token)
        if not p or ver != VERSION:
            return None, []
        self.stats["in"] += 1
        p.addr = addr
        if typ == TYPE_BYE:
            p.hidden = True
            self._move(p, None)
            return p, []
        if typ != TYPE_STATE:
            return p, []
        if p.seq is not None and not _seq_newer(seq, p.seq):
            return p, []
        if now - p.last_in < MIN_GAP:
            return p, []
        p.last_in = now
        reason = self._check(p, x, y, z, speed, state, now)
        if reason:
            p.seq = seq
            self.stats["rejected"] += 1
            p.strikes += 1
            if p.strikes % STRIKES_TO_FLAG == 0:
                self.on_flag(p.source, {"reason": reason, "x": round(x, 1), "y": round(y, 1), "z": round(z, 1)})
            if not p.known:
                return p, []
            return p, [(CORRECT.pack(MAGIC, TYPE_CORRECT, VERSION, seq, p.x, p.y, p.z, p.heading), addr)]
        p.seq, p.at = seq, now
        p.x, p.y, p.z = x, y, z
        p.heading = heading % 360.0
        p.speed = max(0.0, min(speed, 200.0)) if math.isfinite(speed) else 0.0
        p.state, p.vehicle, p.seat = state & STATE_KNOWN, vehicle, max(-2, min(seat, 16))
        p.health, p.armor = min(health, 100), min(armor, 100)
        p.hidden = bool(self.hidden(x, y, z))
        if not p.hidden and not p.known:
            p.known = True                                 # the arrival is done
            p.jump_until = min(p.jump_until, now + 2.0)
        if state & STATE_DEAD and health == 0:
            # The game respawns a dead ped at a hospital by itself.
            p.jump_until, p.jump_to = max(p.jump_until, now + 30.0), None
        p.strikes = max(0, p.strikes - 1) if p.strikes else 0
        self._move(p, None if p.hidden else self._cell_of(x, y))
        self.stats["accepted"] += 1
        self.on_accept(p)
        return p, []

    def _check(self, p, x, y, z, speed, state, now):
        if not all(math.isfinite(v) for v in (x, y, z)):
            return "not a number"
        if abs(x) > BOUNDS_XY or abs(y) > BOUNDS_XY or not Z_LOW <= z <= Z_HIGH:
            return "outside the map"
        if now < p.jump_until:
            if p.jump_to and p.known and math.dist(p.jump_to, (x, y, z)) > 500 and math.dist((p.x, p.y, p.z), (x, y, z)) > 50:
                return "jump to the wrong place"
            return ""
        if not p.known:
            return "" if self.hidden(x, y, z) else "first sample after the arrival window"
        dt = max(now - p.at, 0.05)
        flat = math.hypot(x - p.x, y - p.y)
        drop = p.z - z
        top = SPEED_VEHICLE if (state | p.state) & STATE_VEHICLE else SPEED_SWIM if state & STATE_SWIM else SPEED_FOOT
        if flat > top * dt + SLACK:
            return f"too fast {flat / dt:.0f} m/s"
        if -drop > top * dt + SLACK:
            return "rose too fast"
        if drop > SPEED_FALL * dt + SLACK:
            return "fell too fast"
        return ""

    # ---- interest ----
    def _cell_of(self, x, y):
        return (int(math.floor(x / self.cell)), int(math.floor(y / self.cell)))

    def _move(self, p, cell):
        if p.cell == cell:
            return
        if p.cell is not None:
            members = self.grid.get(p.cell)
            if members:
                members.discard(p)
                if not members:
                    del self.grid[p.cell]
        p.cell = cell
        if cell is not None:
            self.grid.setdefault(cell, set()).add(p)

    def near(self, p, now):
        """Up to `cap` players nearest to p within `radius`, nearest first."""
        if p.cell is None:
            return []
        reach = int(math.ceil(self.radius / self.cell))
        r2 = self.radius * self.radius
        cx, cy = p.cell
        found = []
        for gx in range(cx - reach, cx + reach + 1):
            for gy in range(cy - reach, cy + reach + 1):
                for o in self.grid.get((gx, gy), ()):
                    if o is p or now - o.at > STALE:
                        continue
                    d2 = (o.x - p.x) ** 2 + (o.y - p.y) ** 2 + (o.z - p.z) ** 2
                    if d2 <= r2:
                        found.append((d2, o.source, o))
        found.sort(key=lambda t: (t[0], t[1]))
        return [o for _, _, o in found[:self.cap]]

    def snapshot(self, p, now, server_ms=None):
        others = self.near(p, now)
        ms = int(time.time() * 1000) & 0xFFFFFFFF if server_ms is None else server_ms & 0xFFFFFFFF
        out = [SNAP_HEAD.pack(MAGIC, TYPE_SNAPSHOT, VERSION, self.tick_no & 0xFFFF, ms, len(others))]
        for o in others:
            heading = int(round(((o.heading + 180.0) % 360.0 - 180.0) * 100))
            out.append(SNAP_ITEM.pack(o.source & 0xFFFF, o.x, o.y, o.z, max(-18000, min(17999, heading)),
                                      min(int(o.speed * 100), 0xFFFF), o.state, o.model, o.vehicle & 0xFFFFFFFF,
                                      o.seat, o.health))
        return b"".join(out)

    def tick(self, now):
        """Snapshots for everyone with a known address and a recent sample."""
        self.tick_no += 1
        packets = []
        for p in self.by_source.values():
            if p.addr is None or now - p.last_in > STALE * 4:
                continue
            packets.append((self.snapshot(p, now), p.addr))
        self.stats["out"] += len(packets)
        return packets

    def online(self):
        return sum(1 for p in self.by_source.values() if p.known)


def pack_state(token, seq, x, y, z, heading=0.0, speed=0.0, state=0, vehicle=0, seat=-1, health=100, armor=0, typ=TYPE_STATE):
    """The client's datagram; used by tests and the load tool."""
    return IN.pack(MAGIC, typ, VERSION, seq & 0xFFFF, token, x, y, z, heading, speed, state, vehicle, seat, health, armor)


def unpack_snapshot(data):
    _, typ, _, tick, ms, count = SNAP_HEAD.unpack_from(data)
    if typ != TYPE_SNAPSHOT:
        raise ValueError("not a snapshot")
    items = []
    for i in range(count):
        s, x, y, z, h, sp, st, model, veh, seat, hp = SNAP_ITEM.unpack_from(data, SNAP_HEAD.size + i * SNAP_ITEM.size)
        items.append({"source": s, "x": x, "y": y, "z": z, "heading": h / 100.0, "speed": sp / 100.0,
                      "state": st, "model": model, "vehicle": veh, "seat": seat, "health": hp})
    return {"tick": tick, "ms": ms, "players": items}
