#!/usr/bin/env python3
"""Needs self-check: python3 test_needs.py."""

import needs

CFG = dict(needs.DEFAULTS)


def fresh(**over):
    return {"hunger": 100, "thirst": 100, "stress": 0, "health": 100,
            "isdead": False, "inlaststand": False, **over}


def run(md, seconds, tick=5.0, cfg=CFG, tracker=None, start=0.0, busy=False):
    """Drive the tracker like the server loop does; returns (steps, tracker, end time)."""
    tracker = tracker or needs.Tracker()
    steps, t, end = [], start, start + seconds
    while t <= end + 1e-6:
        step = tracker.step(1, md, t, cfg, busy)
        md.update(step["patch"])
        steps.append(step)
        t += tick
    return steps, tracker, t - tick


def test_decay_maths():
    md = fresh()
    steps, _, _ = run(md, 3600)
    assert md["hunger"] == 40, md          # 1 point per 60 s
    assert md["thirst"] == 20, md          # 1 point per 45 s
    assert md["health"] == 100, md
    writes = sum(1 for s in steps if s["patch"])
    assert writes <= 140, writes           # whole points only, not one write per tick
    # The tick length must not change the result.
    other = fresh()
    run(other, 3600, tick=7.5)
    assert (other["hunger"], other["thirst"]) == (40, 20), other
    print("decay maths OK (%d writes per hour)" % writes)


def test_configurable():
    md = fresh()
    run(md, 600, cfg={**CFG, "needs_hunger_minutes": 10.0, "needs_thirst_minutes": 0})
    assert md["hunger"] == 0 and md["thirst"] == 100, md
    print("configurable rates OK")


def test_no_catch_up_after_absence():
    md = fresh()
    _, tracker, t = run(md, 300)
    before = dict(md)
    step = tracker.step(1, md, t + 8 * 3600, CFG)
    assert step["patch"] == {} and md == before, step
    print("disconnect pause OK")


def test_dead_is_paused():
    for flag in ("isdead", "inlaststand"):
        md = fresh(hunger=0, thirst=0, health=40, **{flag: True})
        steps, tracker, t = run(md, 3600)
        assert not any(s["patch"] or s["warnings"] for s in steps), flag
        # Coming back does not charge for the time spent down.
        md[flag] = False
        assert tracker.step(1, md, t + 5, CFG)["patch"] == {}
    print("dead pause OK")


def test_single_warning_per_crossing():
    cfg = {**CFG, "needs_thirst_minutes": 0}
    md = fresh(hunger=27)
    steps, tracker, t = run(md, 25 * 60, cfg=cfg)
    texts = [w for s in steps for w in s["warnings"]]
    assert md["hunger"] == 2, md
    assert texts == [needs.WARNINGS[("hunger", 25)], needs.WARNINGS[("hunger", 10)]], texts
    # Eating and getting hungry again is a new crossing.
    md["hunger"] = 26
    steps, _, _ = run(md, 180, cfg=cfg, tracker=tracker, start=t)
    assert len([w for s in steps for w in s["warnings"]]) == 1
    # Joining while already low is not a crossing.
    steps, _, _ = run(fresh(hunger=20, thirst=20), 60)
    assert not any(s["warnings"] for s in steps)
    print("single warning per crossing OK")


def test_starvation():
    slow = fresh(hunger=0)
    run(slow, 600, cfg={**CFG, "needs_thirst_minutes": 0})
    assert slow["health"] == 60 and not slow["isdead"], slow
    both = fresh(hunger=0, thirst=0)
    steps, _, _ = run(both, 25 * 60, cfg={**CFG, "needs_health_floor": 0})
    assert both["health"] == 0 and both["isdead"] is True and both["inlaststand"] is False, both
    assert sum(s["down"] for s in steps) == 1
    floor = fresh(hunger=0, thirst=0)
    steps, _, _ = run(floor, 3600)
    assert floor["health"] == 10 and not floor["isdead"] and not any(s["down"] for s in steps), floor
    print("starvation OK")


def test_stress():
    md = fresh(stress=10)
    run(md, 120)
    assert md["stress"] == 6, md
    run(md, 600, busy=True)
    assert md["stress"] == 6, md
    tracker = needs.Tracker()
    assert tracker.add_stress(1, {"stress": 95}, 8, 100.0) == {"stress": 100}
    assert tracker.add_stress(1, {"stress": 10}, 8, 101.0) == {}
    assert tracker.add_stress(1, {"stress": 10}, 8, 200.0) == {"stress": 18}
    print("stress OK")


def test_items_and_publish():
    assert needs.use_item({"thirst": 50}, "water") == {"thirst": 85}
    assert needs.use_item({"thirst": 90}, "water") == {"thirst": 100}
    assert needs.use_item({"hunger": 10}, "meal") == {"hunger": 60}
    assert needs.use_item({"health": 180}, "bandage") == {"health": 180}
    assert needs.use_item({}, "phone") == {}
    tracker = needs.Tracker()
    assert tracker.changed(1, {"hunger": 80}) == {}
    assert tracker.changed(1, {"hunger": 80.9}) == {}
    assert tracker.changed(1, {"hunger": 79}) == {"hunger": 79}
    assert tracker.changed(1, {"hunger": 79}) == {}
    assert needs.snapshot({"health": 200, "hunger": -3, "thirst": None}) == {
        "health": 100, "hunger": 0, "thirst": 100, "stress": 0}
    print("items and change detection OK")


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
    print("needs OK")
