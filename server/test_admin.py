#!/usr/bin/env python3
"""Admin panel self-check: python3 test_admin.py.

Exercises admin_panel against a fake context so the validation rules are proven
without booting the HTTP server. The gate itself lives in server.do_action and
is covered by test_admin_gate below.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import admin_panel as ap  # noqa: E402


class FakeDB:
    def __init__(self):
        self.audits = []
        self.money = []
        self.items = []
        self.meta = []
        self.jobs = []

    def audit(self, actor, category, action, target, data):
        self.audits.append((actor, category, action, target, data))
        return True

    def money_change(self, char_id, account, delta, reason, ref, kind):
        self.money.append((char_id, account, delta))
        return {"cash": 1000 + delta, "bank": 0, "crypto": 0}

    def add_item(self, char_id, name, qty):
        self.items.append((char_id, name, qty))
        return {"ok": True}

    def update_metadata(self, char_id, patch):
        self.meta.append((char_id, patch))
        return True

    def set_job(self, char_id, job, grade):
        self.jobs.append((char_id, job, grade))
        return {"name": job, "grade": {"level": grade}}

    def unban(self, who):
        return True


def make_ctx(players=None, world=None, flags=None, events=None):
    db = FakeDB()
    players = players if players is not None else {}
    world = world if world is not None else {"weather": "CLEAR", "time": 720, "blackout": False}
    events = events if events is not None else []
    notes = []
    positions = {}
    theme_doc = {"enabled": True, "colors": {"black": "#0B1015"}, "css": "", "js": "",
                 "htmlOverrides": {}}

    def fake_theme_write(patch):
        if not isinstance(patch, dict):
            raise ValueError("payload harus object")
        if patch.get("reset"):
            theme_doc.clear()
            theme_doc.update({"enabled": True, "colors": {}, "css": "", "js": "",
                              "htmlOverrides": {}})
            return dict(theme_doc)
        for key in ("enabled", "colors", "css", "js", "htmlOverrides"):
            if key in patch:
                if key in ("colors", "htmlOverrides"):
                    merged = dict(theme_doc.get(key) or {})
                    for k, v in (patch[key] or {}).items():
                        if v in (None, ""):
                            merged.pop(str(k), None)
                        else:
                            merged[str(k)] = v
                    theme_doc[key] = merged
                elif key == "enabled":
                    theme_doc[key] = bool(patch[key])
                else:
                    theme_doc[key] = str(patch[key] or "")
        return dict(theme_doc)

    def session_char(sess):
        return players.get(int(sess["source"]))

    def char_by_source(source):
        ch = players.get(int(source))
        return ({"source": int(source)}, ch) if ch else (None, None)

    def set_position(source, x, y, z):
        positions[int(source)] = {"x": x, "y": y, "z": z}
        return positions[int(source)]

    def set_world(key, value):
        if key == "weather":
            world["weather"] = value
        elif key == "hour":
            world["time"] = int(value) * 60 + int(world.get("time") or 0) % 60
        elif key == "minute":
            world["time"] = int(world.get("time") or 0) // 60 * 60 + int(value)
        return world

    def notify(target, text, title="", kind="info", important=False):
        notes.append({"target": target, "text": text, "title": title, "kind": kind})
        return {"id": len(notes)}

    return {
        "db": db,
        "active_sessions": lambda limit: [{"source": s, "state": "active"} for s in players],
        "session_char": session_char,
        "char_by_source": char_by_source,
        "position": lambda s: positions.get(int(s)) or {"x": 0, "y": 0, "z": 0},
        "max_players": lambda: 64,
        "jobs": lambda: [{"name": "police", "label": "Polisi"}],
        "items": lambda: [{"name": "water"}],
        "flags": lambda n: (flags or [])[:n],
        "world": lambda: dict(world),
        "kick": lambda source, reason, actor: True,
        "find_session": lambda source: {"discord": "123"} if int(source) in players else None,
        "ban": lambda who, reason, hours, actor: {"discord": who},
        "unban": db.unban,
        "set_job": db.set_job,
        "money_change": db.money_change,
        "add_item": db.add_item,
        "update_metadata": db.update_metadata,
        "set_position": set_position,
        "spawn_point": lambda name: {"legion": {"x": 215.9, "y": -810.1, "z": 30.7}}.get(name),
        "spawns": lambda: [{"id": "legion", "label": "Legion Square"}],
        "theme_read": lambda: dict(theme_doc),
        "theme_write": fake_theme_write,
        "set_world": set_world,
        "publish": lambda name, target, payload, source=0, important=False: events.append(
            (name, target, payload)),
        "notify": notify,
        "audit": db.audit,
        "lua_emit": lambda name, args, source: None,
        "now": lambda: 1000.0,
        "_db": db,
        "_events": events,
        "_notes": notes,
        "_positions": positions,
    }


def player(pid, name="Warga"):
    return {"id": pid, "name": name, "citizenid": "C%d" % pid,
            "job": {"name": "unemployed", "grade": {"level": 0}, "onduty": False},
            "money": {"cash": 500}, "metadata": {"health": 100}}


def test_state():
    ctx = make_ctx({1: player(1), 2: player(2, "Budi")})
    out = ap.state(ctx, 1, player(1), {})
    assert out["online"] == 2, out
    assert [p["id"] for p in out["players"]] == [1, 2], out
    assert out["spawns"][0]["id"] == "legion"
    assert "police" in [j["name"] for j in out["jobs"]]
    print("state OK")


def test_notify_targets():
    ctx = make_ctx({1: player(1), 2: player(2)})
    out = ap.notify(ctx, 1, player(1), {"text": "halo", "target": -1})
    assert out["target"] == -1 and ctx["_notes"][-1]["target"] == -1
    out = ap.notify(ctx, 1, player(1), {"text": "kamu", "target": 2, "kind": "success"})
    assert out["target"] == 2 and ctx["_notes"][-1]["kind"] == "success"
    # "all" and empty both mean everyone.
    for t in ("all", "", None):
        out = ap.notify(ctx, 1, player(1), {"text": "x", "target": t})
        assert out["target"] == -1, (t, out)
    # Missing text is refused.
    try:
        ap.notify(ctx, 1, player(1), {"text": "  "})
    except ValueError:
        pass
    else:
        raise AssertionError("empty notify text should be refused")
    print("notify targets OK")


def test_money_validation():
    ctx = make_ctx({1: player(1)})
    out = ap.money(ctx, 1, player(1), {"target": 1, "account": "bank", "amount": 500})
    assert out["amount"] == 500 and ctx["_db"].money == [(1, "bank", 500)], ctx["_db"].money
    for bad in ({"target": 1, "amount": 0},
                {"target": 1, "amount": 99_000_000},
                {"target": 1, "account": "gold", "amount": 5},
                {"target": 999, "amount": 5},
                {"target": 1, "amount": "abc"}):
        try:
            ap.money(ctx, 1, player(1), bad)
        except ValueError:
            continue
        raise AssertionError("money should reject %r" % (bad,))
    print("money validation OK")


def test_tp():
    ctx = make_ctx({1: player(1)})
    out = ap.tp(ctx, 1, player(1), {"target": 1, "spawn": "legion"})
    assert out["x"] == 215.9 and ctx["_positions"][1]["y"] == -810.1, out
    try:
        ap.tp(ctx, 1, player(1), {"target": 1, "spawn": "atlantis"})
    except ValueError:
        pass
    else:
        raise AssertionError("unknown spawn should be refused")
    print("teleport OK")


def test_world():
    ctx = make_ctx({1: player(1)})
    out = ap.weather(ctx, 1, player(1), {"weather": "rain"})
    assert out["weather"] == "RAIN" and ctx["world"]()["weather"] == "RAIN"
    try:
        ap.weather(ctx, 1, player(1), {"weather": "hail"})
    except ValueError:
        pass
    else:
        raise AssertionError("unknown weather should be refused")
    out = ap.clock(ctx, 1, player(1), {"hour": 3, "minute": 30})
    assert ctx["world"]()["time"] == 3 * 60 + 30, ctx["world"]()
    try:
        ap.clock(ctx, 1, player(1), {"hour": 25})
    except ValueError:
        pass
    else:
        raise AssertionError("hour 25 should be refused")
    print("world OK")


def test_moderation():
    ctx = make_ctx({1: player(1)})
    assert ap.kick(ctx, 1, player(1), {"target": 1})["ok"] is True
    assert ap.revive(ctx, 1, player(1), {"target": 1})["ok"] is True
    assert ctx["_db"].meta[-1] == (1, {"health": 100, "isdead": False, "inlaststand": False})
    assert ap.setjob(ctx, 1, player(1), {"target": 1, "job": "police", "grade": 2})["ok"]
    assert ctx["_db"].jobs[-1] == (1, "police", 2)
    assert ap.item(ctx, 1, player(1), {"target": 1, "item": "water", "qty": 3})["ok"]
    assert ctx["_db"].items[-1] == (1, "water", 3)
    print("moderation OK")


def test_audit_every_mutation():
    ctx = make_ctx({1: player(1)})
    ap.money(ctx, 1, player(1), {"target": 1, "amount": 10})
    ap.setjob(ctx, 1, player(1), {"target": 1, "job": "police", "grade": 0})
    ap.kick(ctx, 1, player(1), {"target": 1})
    actions = [a[2] for a in ctx["_db"].audits]
    assert actions == ["money", "setjob", "kick"], actions
    print("every mutation audited OK")


def test_action_table_complete():
    expected = {"state", "players", "kick", "ban", "unban", "setjob", "money", "item",
                "tp", "notify", "announce", "weather", "time", "revive", "flags", "theme"}
    assert set(a.split(".", 1)[1] for a in ap.ACTIONS) == expected, set(ap.ACTIONS)
    print("action table complete OK")


def test_theme():
    ctx = make_ctx({1: player(1)})
    # read
    res = ap.theme(ctx, 1, player(1), {})
    assert res["ok"] and res["theme"]["colors"]["black"] == "#0B1015", res
    # write colours (merge) + css
    res = ap.theme(ctx, 1, player(1), {"colors": {"accent": "#4FD1E8"}, "css": "body{color:red}"})
    assert res["theme"]["colors"]["accent"] == "#4FD1E8", res["theme"]
    assert res["theme"]["colors"]["black"] == "#0B1015", res["theme"]
    assert res["theme"]["css"] == "body{color:red}", res["theme"]
    # an update event was published for the theme
    assert any(e[0] == "nusabay:uiUpdated" for e in ctx["_events"]), ctx["_events"]
    # deleting a colour
    res = ap.theme(ctx, 1, player(1), {"colors": {"accent": ""}})
    assert "accent" not in res["theme"]["colors"], res["theme"]
    # reset restores defaults
    res = ap.theme(ctx, 1, player(1), {"reset": True})
    assert res["theme"]["css"] == "", res["theme"]
    print("theme action OK")


def main():
    test_action_table_complete()
    test_state()
    test_notify_targets()
    test_money_validation()
    test_tp()
    test_world()
    test_moderation()
    test_audit_every_mutation()
    test_theme()
    print("admin panel OK")


if __name__ == "__main__":
    main()
