#!/usr/bin/env python3
"""Hunger, thirst, stress and starvation, decided by the server.

Pure module: it never touches the database or the event bus. server.py feeds it
the stored metadata once per background tick and writes back the patch it
returns. Only whole points are ever written, so a player costs about two small
database writes per minute, and a value changed elsewhere (food, a medic, an
admin) is never overwritten by a stale copy.
"""

# Every key can be changed in nusabay.cfg with `set <key> <number>`.
# A duration of 0 switches that part off.
DEFAULTS = {
    "needs_hunger_minutes": 100.0,   # 100 -> 0
    "needs_thirst_minutes": 75.0,    # 100 -> 0
    "needs_stress_minutes": 50.0,    # 100 -> 0 while the player is not working
    "needs_starve_minutes": 25.0,    # health 100 -> 0 with one need at 0; both at 0 is twice as fast
    # Starvation stops here. 0 makes it lethal (isdead); keep it above 0 until
    # every client can buy food and ask for a revive.
    "needs_health_floor": 10,
    "needs_rob_stress": 8,           # added to robber and victim
    "needs_regen_minutes": 10.0,     # health 0 -> 100 while hunger and thirst are both above 20
}

# item name -> points restored
CONSUMABLES = {
    "water": {"thirst": 35},
    "juice": {"thirst": 25},
    "used_bottle": {"thirst": 25},
    "sandwich": {"hunger": 30},
    "tosti": {"hunger": 30},
    "bread": {"hunger": 30},
    "meal": {"hunger": 50},
    "bandage": {"health": 15},
}

WARNINGS = {
    ("hunger", 25): "Kamu mulai lapar. Cari makan.",
    ("hunger", 10): "Kamu kelaparan. Segera makan sebelum kesehatanmu turun.",
    ("thirst", 25): "Kamu mulai haus. Cari minum.",
    ("thirst", 10): "Kamu dehidrasi. Segera minum sebelum kesehatanmu turun.",
}
THRESHOLDS = (10, 25)
DOWN_TEXT = "Kamu pingsan karena kelaparan atau kehausan. Tunggu bantuan medis."

# A longer silence between two ticks means the player was away: no catch-up.
MAX_GAP = 30.0
STRESS_GAP = 30.0
REGEN_ABOVE = 20


def _value(md, key, default):
    try:
        return int(md.get(key, default))
    except (TypeError, ValueError, OverflowError):
        return default


def snapshot(md):
    """The four public values, always whole numbers from 0 to 100."""
    md = md or {}
    return {k: max(0, min(100, _value(md, k, d)))
            for k, d in (("hunger", 100), ("thirst", 100), ("stress", 0), ("health", 100))}


def is_down(md):
    md = md or {}
    return bool(md.get("isdead") or md.get("inlaststand"))


def use_item(md, name):
    """Metadata patch for eating, drinking or bandaging; {} for any other item."""
    out = {}
    for key, points in CONSUMABLES.get(name, {}).items():
        current = _value(md or {}, key, 100)
        # Health may be stored on the engine's 0..200 scale; never lower it.
        out[key] = max(current, min(100, current + points))
    return out


class Tracker:
    """Fractions of a point per character, plus the last published values."""

    def __init__(self):
        self._chars = {}

    def _entry(self, char_id):
        return self._chars.setdefault(int(char_id), {"at": None, "seen": None, "stress_at": None, "acc": {}})

    def _whole(self, entry, key, points):
        total = entry["acc"].get(key, 0.0) + points
        whole = int(total + 1e-9)
        entry["acc"][key] = max(0.0, total - whole)
        return whole

    def step(self, char_id, md, now, cfg, busy=False):
        """Advance one living, connected character to `now`.

        Returns {"patch", "warnings": [text], "down"}. The first call after a
        connect, a death or a long gap only starts the clock.
        """
        entry = self._entry(char_id)
        last, entry["at"] = entry["at"], now
        out = {"patch": {}, "warnings": [], "down": False}
        if is_down(md):
            entry["at"] = None
            return out
        gap = now - last if last is not None else 0.0
        if gap <= 0 or gap > MAX_GAP:
            return out

        def spent(key, setting):
            minutes = float(cfg.get(setting, DEFAULTS[setting]))
            return self._whole(entry, key, gap * 100.0 / (minutes * 60.0)) if minutes > 0 else 0

        patch, empty = out["patch"], 0
        for key in ("hunger", "thirst"):
            old = max(0, min(100, _value(md, key, 100)))
            new = max(0, old - spent(key, "needs_%s_minutes" % key))
            if new != old:
                patch[key] = new
                crossed = [t for t in THRESHOLDS if new <= t < old]
                if crossed:
                    out["warnings"].append(WARNINGS[(key, crossed[0])])
            empty += new == 0

        stress = max(0, min(100, _value(md, "stress", 0)))
        if stress and not busy:
            new = max(0, stress - spent("stress", "needs_stress_minutes"))
            if new != stress:
                patch["stress"] = new

        health = _value(md, "health", 100)
        if not empty:
            fed = all(patch.get(k, _value(md, k, 100)) > REGEN_ABOVE for k in ("hunger", "thirst"))
            if fed and health < 100:
                gained = spent("regen", "needs_regen_minutes")
                if gained:
                    patch["health"] = min(100, health + gained)
            entry["acc"]["health"] = 0.0
            return out
        floor = int(cfg.get("needs_health_floor", DEFAULTS["needs_health_floor"]))
        lost = sum(spent("health", "needs_starve_minutes") for _ in range(empty))
        if lost and health > floor:
            patch["health"] = max(floor, health - lost)
            if patch["health"] <= 0:
                # Same shape the life endpoint stores for a dead player.
                patch.update({"health": 0, "isdead": True, "inlaststand": False})
                out["down"] = True
        return out

    def add_stress(self, char_id, md, points, now):
        """Patch for a stressful event, at most one per STRESS_GAP seconds."""
        entry = self._entry(char_id)
        if points <= 0 or (entry["stress_at"] is not None and now - entry["stress_at"] < STRESS_GAP):
            return {}
        entry["stress_at"] = now
        return {"stress": max(0, min(100, _value(md, "stress", 0) + int(points)))}

    def changed(self, char_id, md):
        """Values that differ from the last ones published, and remember them.

        The first look at a character is the baseline and reports nothing.
        """
        entry = self._entry(char_id)
        seen, entry["seen"] = entry["seen"], snapshot(md)
        if seen is None:
            return {}
        return {k: v for k, v in entry["seen"].items() if seen[k] != v}
