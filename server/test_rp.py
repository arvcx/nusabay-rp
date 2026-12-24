#!/usr/bin/env python3
"""Roleplay verb tests: wire framing, validation, and authority rules."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent / "tools"))

import rp
import relay_stub as relay


def test_wire_roundtrip():
    cases = {
        "role": {"stars": 3, "flags": 2},
        "arrest": {"target": 7, "stars": 4},
        "heal": {"target": 12},
        "call911": {"x": 123.5, "y": -456.25, "z": 30.0},
        "rob": {"target": 9, "amount": 250},
        "paid": {"robber": 9, "amount": 250},
    }
    for verb, fields in cases.items():
        got = relay.decode(*relay.parse(relay.frame(verb, fields)))
        assert got == fields, "%s round-trip: %r != %r" % (verb, got, fields)
    print("wire roundtrip OK (%d verbs)" % len(cases))


def test_wire_rejects():
    for bad in (b"", b"\x00\x01", b"\x47\xff", b"\x47\x01"):
        out = relay.handle(bad, lambda *a: None)
        assert out["ok"] is False, "should reject %r" % bad
    print("wire rejection OK")


def test_normalize_requires_fields():
    for verb, missing in (
        ("arrest", {"stars": 2}),
        ("rob", {"target": 3}),
        ("paid", {"amount": 10}),
    ):
        try:
            rp.normalize(verb, missing)
        except ValueError:
            continue
        raise AssertionError("%s should reject %r" % (verb, missing))
    print("required-field rejection OK")


def test_call911_optional_coords():
    # Coordinates are optional: the server owns the caller's position.
    c = rp.normalize("call911", {})
    assert c["action"] == "police.call" and "x" not in c
    c = rp.normalize("call911", {"x": 1.0, "y": 2.0, "z": 3.0})
    assert (c["x"], c["y"], c["z"]) == (1.0, 2.0, 3.0)
    # Partial coordinates are still invalid.
    for partial in ({"x": 1.0}, {"x": 1.0, "y": 2.0}, {"y": 2.0, "z": 3.0}):
        try:
            rp.normalize("call911", partial)
        except ValueError:
            continue
        raise AssertionError("partial coords should reject %r" % partial)
    print("call911 optional coords OK")


def test_normalize_ranges():
    bad = [
        ("role", {"stars": 0, "flags": 99}),
        ("arrest", {"target": 4, "stars": 9}),
        ("rob", {"target": 4, "amount": 0}),
        ("rob", {"target": 4, "amount": 10 ** 7}),
        ("paid", {"robber": 4, "amount": -5}),
    ]
    for verb, fields in bad:
        try:
            rp.normalize(verb, fields)
        except ValueError:
            continue
        raise AssertionError("%s should reject %r" % (verb, fields))
    # Bools must not masquerade as ints.
    for verb, fields in (
        ("arrest", {"target": 4, "stars": True}),
        ("role", {"stars": 1, "flags": True}),
    ):
        try:
            rp.normalize(verb, fields)
        except ValueError:
            continue
        raise AssertionError("%s should reject bool %r" % (verb, fields))
    # Non-finite coordinates.
    try:
        rp.normalize("call911", {"x": float("nan"), "y": 0.0, "z": 0.0})
    except ValueError:
        pass
    else:
        raise AssertionError("call911 should reject NaN")
    print("range/bool/NaN rejection OK")


def test_normalize_accepts_valid():
    a = rp.normalize("arrest", {"target": 7, "stars": 3})
    assert a["action"] == "police.arrest" and a["target"] == 7 and a["stars"] == 3
    c = rp.normalize("call911", {"x": 1.0, "y": 2.0, "z": 3.0})
    assert c["action"] == "police.call"
    r = rp.normalize("role", {"stars": 2, "flags": 3})
    assert r["action"] == "player.role"
    print("valid normalize OK")


# ---- authority rules -------------------------------------------------------

class FakeDB:
    def __init__(self):
        self.audits = []
        self.meta = {}
        self.transfers = []

    def audit(self, actor, category, action, target="", data=None):
        self.audits.append((actor, category, action, target, data))

    def update_metadata(self, char_id, patch):
        self.meta.setdefault(char_id, {}).update(patch)
        return self.meta[char_id]

    def transfer_money(self, frm, to, account, amount, reason="transfer"):
        self.transfers.append((frm, to, account, amount, reason))
        return {"ref": "deadbeef", "amount": amount}


def ctx(db, chars, distance=1.0, events=None, position=None):
    events = events if events is not None else []
    return {
        "db": db,
        "char_by_source": lambda s: (None, chars.get(int(s))),
        "distance": lambda a, b: distance,
        "publish": lambda name, target, payload, source: events.append((name, target, payload)),
        "notify": lambda target, text, kind: None,
        "position": position or (lambda s: {"x": 10.0, "y": 20.0, "z": 30.0}),
        "now": lambda: 1000.0,
    }


def char(cid, job="unemployed", cash=0, onduty=True, name="Warga", dead=False):
    return {
        "id": cid, "citizenid": "C%d" % cid, "name": name,
        "job": {"name": job, "onduty": onduty},
        "money": {"cash": cash, "bank": 0},
        "metadata": {"isdead": dead},
    }


def test_arrest_rules():
    db = FakeDB()
    officer = char(1, job="police")
    civ = char(2)
    c = ctx(db, {2: civ}, distance=1.0)

    out = rp.apply(1, officer, {"action": "police.arrest", "target": 2, "stars": 3}, c)
    assert out["ok"] and out["role"]["flags"] & 3
    assert db.audits and db.audits[-1][1] == "police"

    # Wrong job.
    try:
        rp.apply(1, char(1, job="taxi"), {"action": "police.arrest", "target": 2, "stars": 3}, c)
    except PermissionError:
        pass
    else:
        raise AssertionError("taxi should not arrest")

    # Off duty.
    try:
        rp.apply(1, char(1, job="police", onduty=False), {"action": "police.arrest", "target": 2, "stars": 3}, c)
    except PermissionError:
        pass
    else:
        raise AssertionError("off-duty should not arrest")

    # Out of range.
    far = ctx(db, {2: civ}, distance=50.0)
    try:
        rp.apply(1, officer, {"action": "police.arrest", "target": 2, "stars": 3}, far)
    except ValueError:
        pass
    else:
        raise AssertionError("distant target should not arrest")

    # Self arrest.
    try:
        rp.apply(1, officer, {"action": "police.arrest", "target": 1, "stars": 3}, c)
    except ValueError:
        pass
    else:
        raise AssertionError("self-arrest should fail")

    # Missing target.
    try:
        rp.apply(1, officer, {"action": "police.arrest", "target": 99, "stars": 3}, c)
    except ValueError:
        pass
    else:
        raise AssertionError("missing target should fail")
    print("arrest rules OK")


def test_heal_rules():
    db = FakeDB()
    medic = char(1, job="ambulance")
    patient = char(2, dead=True)
    c = ctx(db, {2: patient}, distance=2.0)
    out = rp.apply(1, medic, {"action": "medical.heal", "target": 2}, c)
    assert out["ok"] and out["health"] == 100
    assert db.meta[2]["isdead"] is False

    try:
        rp.apply(1, char(1, job="police"), {"action": "medical.heal", "target": 2}, c)
    except PermissionError:
        pass
    else:
        raise AssertionError("police should not heal")

    far = ctx(db, {2: patient}, distance=40.0)
    try:
        rp.apply(1, medic, {"action": "medical.heal", "target": 2}, far)
    except ValueError:
        pass
    else:
        raise AssertionError("distant patient should not heal")
    print("heal rules OK")


def test_call911_cooldown():
    db = FakeDB()
    c = ctx(db, {})
    rp._CALL_AT.clear()
    out = rp.apply(1, char(1), {"action": "police.call", "x": 1.0, "y": 2.0, "z": 3.0}, c)
    assert out["ok"] and out["call"]["x"] == 1.0
    try:
        rp.apply(1, char(1), {"action": "police.call", "x": 1.0, "y": 2.0, "z": 3.0}, c)
    except ValueError:
        pass
    else:
        raise AssertionError("911 cooldown should block a second call")
    rp._CALL_AT.clear()

    # Without coordinates the server's own tracked position is used.
    out = rp.apply(1, char(1), {"action": "police.call"}, c)
    assert out["call"]["x"] == 10.0 and out["call"]["y"] == 20.0 and out["call"]["z"] == 30.0, out
    rp._CALL_AT.clear()
    print("call911 cooldown OK")


def test_rob_and_paid():
    db = FakeDB()
    robber = char(1)
    victim = char(2, cash=500)
    c = ctx(db, {2: victim}, distance=1.5)

    # Demand more than held: clamps to the real wallet.
    out = rp.apply(1, robber, {"action": "crime.rob", "target": 2, "amount": 5000}, c)
    assert out["rob"]["amount"] == 500, out
    assert db.audits[-1][1] == "crime"

    # Victim confirms; only the real amount moves.
    both = ctx(db, {1: robber, 2: victim}, distance=1.5)
    out = rp.apply(2, victim, {"action": "crime.paid", "robber": 1, "amount": 9999}, both)
    assert out["amount"] == 500
    assert db.transfers[-1][:4] == (2, 1, "cash", 500)

    # Empty wallet: no transfer, no crash.
    broke = ctx(db, {3: char(3, cash=0)}, distance=1.0)
    try:
        rp.apply(1, robber, {"action": "crime.rob", "target": 3, "amount": 100}, broke)
    except ValueError:
        pass
    else:
        raise AssertionError("robbing an empty wallet should fail")

    # Out of range.
    far = ctx(db, {2: victim}, distance=20.0)
    try:
        rp.apply(1, robber, {"action": "crime.rob", "target": 2, "amount": 100}, far)
    except ValueError:
        pass
    else:
        raise AssertionError("distant victim should not be robbed")

    # Cannot rob yourself.
    try:
        rp.apply(1, robber, {"action": "crime.rob", "target": 1, "amount": 100}, c)
    except ValueError:
        pass
    else:
        raise AssertionError("self-rob should fail")
    print("rob/paid rules OK")


def test_role_state():
    rp._ROLE_STATE.clear()
    rp.set_role(5, 4, 1)
    assert rp.role_state(5)["stars"] == 4
    assert rp.role_state(6) == {"stars": 0, "flags": 0}
    rp.clear_role(5)
    assert rp.role_state(5)["stars"] == 0
    print("role state OK")


def main():
    test_wire_roundtrip()
    test_wire_rejects()
    test_normalize_requires_fields()
    test_call911_optional_coords()
    test_normalize_ranges()
    test_normalize_accepts_valid()
    test_arrest_rules()
    test_heal_rules()
    test_call911_cooldown()
    test_rob_and_paid()
    test_role_state()
    print("roleplay verbs OK")


if __name__ == "__main__":
    main()
