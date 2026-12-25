#!/usr/bin/env python3
"""Minimarket self-check: python3 test_stores.py."""

import needs
import stores

CATALOG = {n: {"price": 10, "label": n} for n in stores.GOODS} | {"lockpick": {"price": 100, "label": "Lockpick"}}
x, y, z, name = stores.LOCATIONS[0]

assert stores.view(None, CATALOG) is None
inside = stores.view({"x": x + 3, "y": y, "z": z}, CATALOG)
assert inside["near"] and inside["label"] == name and len(inside["items"]) == len(stores.GOODS), inside
assert all(i["name"] != "lockpick" for i in inside["items"])
south = stores.view({"x": x, "y": y - 200, "z": z}, CATALOG)
assert not south["near"] and south["bearing"] == 0 and south["distance"] == 200, south
west = stores.view({"x": x - 60, "y": y, "z": z}, CATALOG)
assert west["bearing"] == 90, west


def refused(pos, item):
    try:
        stores.check_purchase(pos, item, CATALOG)
    except ValueError:
        return True
    return False


here = {"x": x, "y": y, "z": z}
assert not refused(here, "water")
assert refused(here, "lockpick") and refused(None, "water")
assert refused({"x": x + 40, "y": y, "z": z}, "water")
# Everything edible on the shelf must actually do something.
assert all(needs.CONSUMABLES.get(n) for n in stores.GOODS)

# Health recovers while fed, never while starving, and stops at 100.
cfg = dict(needs.DEFAULTS)
for hunger, better in ((90, True), (15, False)):
    t, md = needs.Tracker(), {"hunger": hunger, "thirst": 90, "health": 50, "stress": 0}
    for s in range(0, 121, 5):
        md.update(t.step(1, md, float(s), cfg)["patch"])
    assert (md["health"] > 50) == better, md
print("stores and recovery OK")
