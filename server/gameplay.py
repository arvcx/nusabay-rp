#!/usr/bin/env python3
"""Event bus, voice/radio routing, fuel helpers and anti-cheat checks."""
from __future__ import annotations

import math
import threading
import time
from collections import deque

VOICE_RANGES = {
    "whisper": 3.0,
    "normal": 10.0,
    "shout": 25.0,
}
RADIO_BASE_MHZ = 462.5625
RADIO_STEP_MHZ = 0.025
RADIO_MAX_MONITOR = 4


def now():
    return int(time.time())


def channel_to_mhz(channel):
    try:
        ch = int(channel)
    except Exception:
        return None
    if ch < 1 or ch > 999:
        return None
    return round(RADIO_BASE_MHZ + (ch - 1) * RADIO_STEP_MHZ, 4)


def mhz_to_channel(mhz):
    try:
        m = float(mhz)
    except Exception:
        return None
    if m < 1 or m > 1000:
        return None
    if abs(m - RADIO_BASE_MHZ) <= 999 * RADIO_STEP_MHZ + 0.001:
        return max(1, min(999, int(round((m - RADIO_BASE_MHZ) / RADIO_STEP_MHZ)) + 1))
    # Treat values in 1..999 as channel numbers for the traditional HT UI.
    if 1 <= m <= 999 and abs(m - round(m)) < 1e-6:
        return int(round(m))
    return max(1, min(999, int(round((m - RADIO_BASE_MHZ) / RADIO_STEP_MHZ)) + 1))


class EventBus:
    """Queued server -> client events with cursor polling, ack and retry."""

    def __init__(self, max_events=5000):
        self.lock = threading.RLock()
        self.cond = threading.Condition(self.lock)
        self.next_id = 1
        self.events = deque(maxlen=max_events)
        self.by_source = {}
        self.acks = {}
        self.sent_at = {}
        self.max_events = max_events

    def publish(self, name, target, payload=None, source=0, important=False, ts=None):
        now_s = now()
        with self.cond:
            ev = {
                "id": self.next_id,
                "name": str(name),
                "source": int(source or 0),
                "target": int(target) if isinstance(target, target_types) else int(target) if str(target).lstrip("-").isdigit() else -1,
                "payload": payload if payload is not None else {},
                "ts": int(ts or now_s * 1000),
                "important": bool(important),
            }
            self.next_id += 1
            self.events.append(ev)
            if ev["target"] != -1:
                self.by_source.setdefault(ev["target"], deque(maxlen=500)).append(ev)
                self.sent_at.setdefault(ev["target"], {})[ev["id"]] = 0
            self.cond.notify_all()
            return ev

    def broadcast(self, name, payload=None, source=0, important=False):
        """Publish one event every active source can read.

        A broadcast is stored once in the global ring with target -1, not copied
        into each source's queue. `_visible` merges the ring into every poll, so
        one entry serves all players and a late joiner does not replay old
        broadcasts (their cursor is past them).
        """
        return [self.publish(name, -1, payload, source, important)]

    def _visible(self, source, after):
        with self.lock:
            out = []
            # targeted queue
            for ev in self.by_source.get(int(source), ()):
                if ev["id"] > after and ev["id"] not in self.acks.get(int(source), set()):
                    out.append(ev)
            # broadcasts in global ring
            for ev in self.events:
                if ev["target"] == -1 and ev["id"] > after:
                    out.append(ev)
            out.sort(key=lambda e: e["id"])
            # retry unacked important events older than retry window
            now_ms = int(time.time() * 1000)
            for ev in self.events:
                if not ev.get("important"):
                    continue
                tgt = int(source)
                if ev["target"] not in (-1, tgt):
                    continue
                if ev["id"] in self.acks.get(tgt, set()):
                    continue
                if ev["id"] <= after:
                    continue
                sent = self.sent_at.get(tgt, {}).get(ev["id"])
                if sent and now_ms - sent > 8000 and ev["id"] not in [e["id"] for e in out]:
                    out.append(ev)
            return out

    def poll(self, source, after=0, timeout=0.0):
        deadline = time.monotonic() + max(0.0, min(float(timeout or 0), 25.0))
        source = int(source)
        with self.cond:
            while True:
                out = self._visible(source, int(after or 0))
                if out or time.monotonic() >= deadline:
                    now_ms = int(time.time() * 1000)
                    for ev in out:
                        if ev["target"] != -1:
                            self.sent_at.setdefault(source, {})[ev["id"]] = now_ms
                    # Cursor is the last event id included (not next_id), so the
                    # very next published event (id == previous next_id) is visible.
                    return out, self.next_id - 1
                remain = max(0.01, deadline - time.monotonic())
                self.cond.wait(min(remain, 0.5))

    def ack(self, source, ids):
        with self.lock:
            s = self.acks.setdefault(int(source), set())
            for i in ids or []:
                try:
                    s.add(int(i))
                except Exception:
                    pass

    def reset_source(self, source):
        with self.lock:
            self.by_source.pop(int(source), None)
            self.acks.pop(int(source), None)
            self.sent_at.pop(int(source), None)


target_types = (int,)


class RateLimiter:
    def __init__(self, limit=60, window=10.0):
        self.limit = limit
        self.window = window
        self.lock = threading.Lock()
        self.buckets = {}

    def allow(self, key, cost=1):
        t = time.monotonic()
        with self.lock:
            q = self.buckets.setdefault(str(key), deque())
            cutoff = t - self.window
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) + cost > self.limit:
                return False
            for _ in range(cost):
                q.append(t)
            return True

    def reset(self, key):
        with self.lock:
            self.buckets.pop(str(key), None)


class NonceCache:
    def __init__(self, ttl=300):
        self.ttl = ttl
        self.lock = threading.Lock()
        self.seen = {}

    def use(self, key, nonce):
        if not nonce:
            return True
        key = str(key) + ":" + str(nonce)
        t = time.monotonic()
        with self.lock:
            if len(self.seen) > 20000:
                cutoff = t - self.ttl
                self.seen = {k: v for k, v in self.seen.items() if v >= cutoff}
            if key in self.seen and t - self.seen[key] <= self.ttl:
                return False
            self.seen[key] = t
            return True


class VoiceSystem:
    """Server-authoritative voice proximity + isolated radio channels."""

    def __init__(self):
        self.lock = threading.RLock()
        self.players = {}   # source(int) -> state dict
        self.positions = {}

    def ensure(self, source):
        source = int(source)
        p = self.players.get(source)
        if not p:
            p = {
                "source": source, "name": "Warga", "callsign": "", "mode": "normal",
                "talking": False, "ptt": False, "radio": {
                    "powered": False, "channel": 0, "mhz": 0.0, "listen": [],
                    "favorites": [], "transmitting": False, "settings": {},
                    "range": 0, "panic": None,
                },
                "position": {"x": 0.0, "y": 0.0, "z": 0.0},
                "heading": 0.0,
                "updated": now(),
            }
            self.players[source] = p
        return p

    def register(self, source, name, callsign="", position=None):
        with self.lock:
            p = self.ensure(source)
            p["name"] = name or p["name"]
            if callsign is not None:
                p["callsign"] = str(callsign)[:10]
            if position:
                p["position"] = position
            p["updated"] = now()
            return p

    def remove(self, source):
        with self.lock:
            self.players.pop(int(source), None)

    def set_position(self, source, pos):
        with self.lock:
            p = self.ensure(source)
            p["position"] = pos

    def set_voice(self, source, mode=None, talking=None, ptt=None):
        with self.lock:
            p = self.ensure(source)
            if mode in VOICE_RANGES:
                p["mode"] = mode
            if talking is not None:
                p["talking"] = bool(talking)
            if ptt is not None:
                p["ptt"] = bool(ptt)
                if ptt:
                    p["talking"] = True
                elif talking is None:
                    p["talking"] = False
            p["updated"] = now()
            return self._mode_state(p)

    def _mode_state(self, p):
        return {"mode": p["mode"], "range": VOICE_RANGES.get(p["mode"], 10.0),
                "talking": bool(p["talking"]), "ptt": bool(p["ptt"])}

    def radio_join(self, source, channel=None, mhz=None):
        with self.lock:
            p = self.ensure(source)
            ch = None
            if channel is not None:
                try:
                    ch = int(channel)
                except Exception:
                    ch = None
                if ch is not None and (ch < 1 or ch > 999):
                    ch = None
            if mhz is not None:
                m = None
                try:
                    m = float(mhz)
                except Exception:
                    m = None
                if m is not None and 1 <= m <= 1000:
                    if channel is None:
                        # direct MHz or channel number (both accepted)
                        ch = mhz_to_channel(m)
                    # A plain integer 1..999 is a classic channel number, not 12 MHz.
                    if abs(m - round(m)) < 1e-6 and 1 <= round(m) <= 999 and not (m >= RADIO_BASE_MHZ - 0.001):
                        mhz_val = channel_to_mhz(int(round(m)))
                    else:
                        mhz_val = round(m, 4)
                else:
                    mhz_val = channel_to_mhz(ch) if ch else None
            else:
                mhz_val = channel_to_mhz(ch) if ch else None
            if ch is None or mhz_val is None:
                raise ValueError("Channel 1-999 atau MHz 1-1000 wajib diisi.")
            r = p["radio"]
            r["powered"] = True
            r["channel"] = ch
            r["mhz"] = mhz_val
            r["transmitting"] = False
            p["updated"] = now()
            return ch, mhz_val

    def radio_leave(self, source):
        with self.lock:
            p = self.ensure(source)
            r = p["radio"]
            r["channel"] = 0
            r["mhz"] = 0.0
            r["transmitting"] = False
            r["listen"] = []
            p["updated"] = now()

    def radio_set(self, source, **kw):
        with self.lock:
            p = self.ensure(source)
            r = p["radio"]
            if "powered" in kw:
                r["powered"] = bool(kw["powered"])
                if not r["powered"]:
                    r["transmitting"] = False
            if "transmitting" in kw:
                r["transmitting"] = bool(kw["transmitting"]) and r["powered"] and r["channel"] > 0
            if "callsign" in kw:
                p["callsign"] = str(kw["callsign"] or "")[:10]
            if "listen" in kw:
                raw = kw["listen"] if isinstance(kw["listen"], list) else []
                out = []
                for v in raw:
                    try:
                        c = int(v)
                    except Exception:
                        continue
                    if 1 <= c <= 999 and c not in out and c != r["channel"] and len(out) < RADIO_MAX_MONITOR:
                        out.append(c)
                r["listen"] = out
            if "unlisten" in kw:
                try:
                    c = int(kw["unlisten"])
                    r["listen"] = [x for x in r["listen"] if x != c]
                except Exception:
                    pass
            if "favorites" in kw:
                fav = []
                for f in (kw["favorites"] if isinstance(kw["favorites"], list) else [])[:12]:
                    if isinstance(f, dict):
                        try:
                            ch = int(f.get("channel"))
                        except Exception:
                            continue
                        if 1 <= ch <= 999:
                            fav.append({"channel": ch, "label": str(f.get("label") or "")[:32]})
                r["favorites"] = fav
            if "settings" in kw and isinstance(kw["settings"], dict):
                r["settings"].update({str(k): v for k, v in kw["settings"].items() if isinstance(v, (str, int, float, bool))})
            if "panic" in kw:
                r["panic"] = {"name": p["name"], "at": now()} if kw["panic"] else None
            p["updated"] = now()
            return p

    def radio_state(self, source):
        with self.lock:
            p = self.ensure(source)
            r = p["radio"]
            members = []
            for src, other in self.players.items():
                orad = other["radio"]
                if orad["powered"] and (orad["channel"] == r["channel"] and r["channel"] > 0 or orad["channel"] in r["listen"]):
                    members.append({
                        "id": src, "name": other["name"], "channel": orad["channel"],
                        "mhz": orad["mhz"], "callsign": other["callsign"] or ("%03d" % orad["channel"]),
                        "talking": bool(orad["transmitting"]),
                    })
            return {
                "id": int(source), "name": p["name"], "callsign": p["callsign"],
                "revision": int(time.time() * 1000),
                "powered": bool(r["powered"]), "channel": int(r["channel"]),
                "mhz": float(r["mhz"]), "frequency": (f"{r['mhz']:.4f} MHz" if r["mhz"] else ""),
                "transmitting": bool(r["transmitting"]), "held": False,
                "members": members, "listen": list(r["listen"]),
                "favorites": list(r["favorites"]), "settings": dict(r["settings"]),
                "panic": r["panic"],
            }

    def _radio_peers(self, source):
        p = self.players[source]
        r = p["radio"]
        out = []
        if not r["powered"] or r["channel"] <= 0:
            return out
        for src, other in self.players.items():
            if src == source:
                continue
            orad = other["radio"]
            if not orad["transmitting"]:
                continue
            # A radio receiving a transmission must be powered and tuned to the
            # sender's exact channel, or have it in its monitor list.
            if orad["powered"] and (r["channel"] == orad["channel"] or orad["channel"] in r["listen"]):
                out.append({
                    "id": src, "name": other["name"], "channel": orad["channel"],
                    "mhz": orad["mhz"], "kind": "radio", "transmitting": True, "gain": 1.0,
                })
        return out

    def routes_for(self, source):
        with self.lock:
            p = self.ensure(source)
            pos = p["position"]
            prox = []
            mode_range = VOICE_RANGES.get(p["mode"], 10.0)
            # proximity: I hear speakers whose range covers me
            for src, other in self.players.items():
                if src == source or not other["talking"]:
                    continue
                op = other["position"]
                dist = math.dist((pos.get("x", 0), pos.get("y", 0), pos.get("z", 0)),
                                 (op.get("x", 0), op.get("y", 0), op.get("z", 0)))
                rng = VOICE_RANGES.get(other["mode"], 10.0)
                if dist <= rng:
                    gain = max(0.15, min(1.0, 1.0 - (dist / max(rng, 0.1)) * 0.65))
                    prox.append({
                        "id": src, "name": other["name"], "mode": other["mode"],
                        "distance": round(dist, 2), "gain": round(gain, 3),
                        "channel": "proximity", "kind": "proximity",
                    })
            radio_peers = self._radio_peers(source)
            return {
                "proximity": prox,
                "radio": radio_peers,
                "voice": self._mode_state(p),
                "radioState": self.radio_state(source),
                "ranges": VOICE_RANGES,
                "isolated": True,
            }

    def all_routes(self):
        with self.lock:
            return {src: self.routes_for(src) for src in list(self.players.keys())}


class AntiCheat:
    """Server-side validation and flagging; never trusts client values directly."""

    MAX_PAYLOAD = 16384
    EVENT_LIMIT = 120
    EVENT_WINDOW = 10.0

    def __init__(self, db, cfg):
        self.db = db
        self.cfg = cfg
        self.events = RateLimiter(self.EVENT_LIMIT, self.EVENT_WINDOW)
        self.actions = RateLimiter(90, 10.0)
        self.nonces = NonceCache(300)
        self.lock = threading.RLock()
        self.last_pos = {}  # source -> {x,y,z,t,vehicle}
        self.flags = []

    def reset(self, source):
        """Clear movement history when a source id is reused by a new player."""
        try:
            with self.lock:
                self.last_pos.pop(int(source), None)
        except Exception:
            pass

    def seed_position(self, source, pos, vehicle=None):
        """Seed movement validation from a server-owned spawn/teleport location."""
        try:
            x, y, z = (float(pos[k]) for k in ("x", "y", "z"))
            if not all(math.isfinite(v) for v in (x, y, z)):
                return False
            with self.lock:
                self.last_pos[int(source)] = {
                    "x": x, "y": y, "z": z, "t": time.monotonic(), "vehicle": vehicle,
                }
            return True
        except (KeyError, TypeError, ValueError):
            return False

    def allow_event(self, key):
        return self.events.allow(key)

    def allow_action(self, key):
        return self.actions.allow(key)

    def use_nonce(self, key, nonce):
        return self.nonces.use(key, nonce)

    def validate_position(self, source, pos, vehicle=None, speed=None):
        if not isinstance(pos, dict):
            raise ValueError("posisi tidak valid")
        try:
            x, y, z = float(pos.get("x")), float(pos.get("y")), float(pos.get("z"))
        except Exception:
            raise ValueError("koordinat tidak valid")
        if not all(math.isfinite(v) for v in (x, y, z)):
            raise ValueError("koordinat tidak finite")
        if abs(x) > 20000 or abs(y) > 20000 or abs(z) > 5000:
            raise ValueError("koordinat di luar peta")
        t = time.monotonic()
        now_ms = int(time.time() * 1000)
        flagged = []
        with self.lock:
            prev = self.last_pos.get(int(source))
        if prev:
            dt = max(0.001, t - prev["t"])
            dist = math.dist((x, y, z), (prev["x"], prev["y"], prev["z"]))
            speed_calc = dist / dt
            max_speed = 18.0 if not vehicle else 95.0
            if dist >= 5.0 and speed_calc > max_speed * 1.8 + 5:
                flagged.append("speed")
            if not vehicle and dist > 40 and dt < 2.0:
                flagged.append("teleport")
            if vehicle and dist > 300 and dt < 2.0:
                flagged.append("vehicle_teleport")
            if flagged:
                self.flag(source, "movement", {"flags": flagged, "dist": round(dist, 2), "dt": round(dt, 2),
                                               "speed": round(speed_calc, 2), "pos": {"x": x, "y": y, "z": z}})
            # Server-authoritative rejection: impossible jumps/speeds are refused,
            # and the previous validated position stays current until a plausible move.
            if "speed" in flagged or "teleport" in flagged or "vehicle_teleport" in flagged:
                with self.lock:
                    self.last_pos[int(source)] = prev
                return {"x": prev["x"], "y": prev["y"], "z": prev["z"]}, flagged
        with self.lock:
            self.last_pos[int(source)] = {"x": x, "y": y, "z": z, "t": t, "vehicle": vehicle}
        return {"x": x, "y": y, "z": z}, flagged

    def flag(self, source, category, data=None):
        rec = {"source": int(source), "category": category, "at": now(), "data": data or {}}
        with self.lock:
            self.flags.append(rec)
            if len(self.flags) > 1000:
                self.flags = self.flags[-1000:]
        try:
            self.db.audit("anticheat", "anticheat", category, str(source), data or {})
            self.db.set_state(f"anticheat:{source}:{category}", rec)
        except Exception:
            pass
        return rec

    def recent_flags(self, limit=100):
        with self.lock:
            return list(self.flags[-int(limit):])
