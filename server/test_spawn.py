#!/usr/bin/env python3
"""Server-owned spawn self-check: python3 test_spawn.py.

Proves two things without booting the HTTP server:

1. ``resolve_spawn`` only ever accepts a name from ``SPAWN_POINTS``; unknown or
   missing names fall back to ``DEFAULT_SPAWN``. The client can never inject
   coordinates because it only ever supplies a name.
2. ``DB.create_character`` honours the server-resolved ``spawn_pos`` and never
   falls back to the out-of-world origin ``(0,0,0)``.
"""

import ast
import tempfile
from pathlib import Path

import db

HERE = Path(__file__).resolve().parent
source = (HERE / "server.py").read_text(encoding="utf-8")
tree = ast.parse(source)

# Pull SPAWN_POINTS / DEFAULT_SPAWN / resolve_spawn out of server.py without
# executing the module (importing it would start the HTTP server).
wanted = {"SPAWN_POINTS", "DEFAULT_SPAWN", "SPAWN_PICKER_MAP", "resolve_spawn"}
body = []
for node in tree.body:
    if isinstance(node, ast.Assign) and any(
        isinstance(t, ast.Name) and t.id in wanted for t in node.targets
    ):
        body.append(node)
    elif isinstance(node, ast.FunctionDef) and node.name in wanted:
        body.append(node)

scope = {}
exec(compile(ast.Module(body=body, type_ignores=[]), "server.py", "exec"), scope)

SPAWN_POINTS = scope["SPAWN_POINTS"]
DEFAULT_SPAWN = scope["DEFAULT_SPAWN"]
SPAWN_PICKER_MAP = scope["SPAWN_PICKER_MAP"]
resolve_spawn = scope["resolve_spawn"]

# --- 1. name resolution -------------------------------------------------------
assert DEFAULT_SPAWN in SPAWN_POINTS, "DEFAULT_SPAWN must be a real spawn point"

for name in SPAWN_POINTS:
    got_name, got_pt = resolve_spawn({"spawn": name})
    assert got_name == name, (name, got_name)
    assert got_pt is SPAWN_POINTS[name], (name, got_pt)
    assert {"x", "y", "z"} <= set(got_pt), (name, got_pt)

# casing / whitespace tolerated
got_name, _ = resolve_spawn({"spawn": "  LEGION "})
assert got_name == "legion", got_name

# spawnName alias works
got_name, _ = resolve_spawn({"spawnName": "sandy"})
assert got_name == "sandy", got_name

# unknown / missing / hostile input falls back, never raises
for body_in in ({}, {"spawn": ""}, {"spawn": None}, {"spawn": "atlantis"},
                {"spawn": "../../etc/passwd"}, {"spawn": "legion; rm -rf /"}):
    got_name, got_pt = resolve_spawn(body_in)
    assert got_name == DEFAULT_SPAWN, (body_in, got_name)
    assert got_pt is SPAWN_POINTS[DEFAULT_SPAWN], (body_in, got_pt)

# a client-supplied coordinate triple is ignored outright
got_name, got_pt = resolve_spawn({"spawn": "alta", "x": 9999, "y": 9999, "z": 9999})
assert got_name == "alta"
assert got_pt["x"] != 9999 and got_pt["y"] != 9999, got_pt

print("resolve_spawn OK")

# --- 2. create_character honours spawn_pos -----------------------------------
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    database = db.Database(Path(tmp))
    pt = SPAWN_POINTS["paleto"]
    ch = database.create_character("spawn-check", {
        "firstname": "Siti", "lastname": "Rahma",
        "spawn": "paleto", "spawn_pos": pt,
    })
    assert ch["position"] == {"x": pt["x"], "y": pt["y"], "z": pt["z"]}, ch["position"]
    assert (ch.get("metadata") or {}).get("spawn") == "paleto", ch.get("metadata")

    # no spawn supplied -> canonical Legion fallback, never the origin
    ch2 = database.create_character("spawn-check", {
        "firstname": "Budi", "lastname": "Santoso", "slot": 2,
    })
    pos = ch2["position"]
    assert (pos["x"], pos["y"], pos["z"]) != (0.0, 0.0, 0.0), pos
    assert pos == {"x": 215.9, "y": -810.1, "z": 30.7}, pos

    # garbage spawn_pos is rejected in favour of the fallback
    ch3 = database.create_character("spawn-check", {
        "firstname": "Ayu", "lastname": "Lestari", "slot": 3,
        "spawn_pos": {"x": "not-a-number"},
    })
    assert ch3["position"] == {"x": 215.9, "y": -810.1, "z": 30.7}, ch3["position"]

print("create_character spawn OK")

# --- 3. native picker map -----------------------------------------------------
# The engine's picker writes a SpawnChoice enum (1...4) that never reaches us as a
# name. Every slot must point at a real spawn point, and the same name must not be
# reachable from two slots (that would make the panel ambiguous).
assert SPAWN_PICKER_MAP, "SPAWN_PICKER_MAP must not be empty"
assert set(SPAWN_PICKER_MAP) == {1, 2, 3, 4}, sorted(SPAWN_PICKER_MAP)
for slot, name in SPAWN_PICKER_MAP.items():
    assert isinstance(slot, int), slot
    assert name in SPAWN_POINTS, (slot, name)
    # the mapped name must survive resolve_spawn unchanged
    got_name, got_pt = resolve_spawn({"spawn": name})
    assert got_name == name, (slot, name, got_name)
    assert got_pt is SPAWN_POINTS[name], (slot, name)
assert len(set(SPAWN_PICKER_MAP.values())) == len(SPAWN_PICKER_MAP), SPAWN_PICKER_MAP

print("spawn picker map OK")

print("server-owned spawn OK")
