#!/usr/bin/env python3
"""Zones, map points and the arrival check: python3 test_zones.py."""

import ast
import hashlib
import json
import math
import tempfile
from pathlib import Path

import zones

assert zones.joaat("prop_roadcone01a") == zones.model_hash("prop_roadcone01a") == zones.model_hash("PROP_ROADCONE01A")
assert zones.joaat("adder") == 0xB779A091, hex(zones.joaat("adder"))
assert zones.model_hash("-1216765807") == zones.model_hash("0xB779A091") == 0xB779A091

z = zones.build("paleto", json.dumps({"label": "Paleto", "center": [0, 0], "radius": 10, "objects": [
    {"model": "adder", "pos": [300, 0, 5], "rot": [0, 0, 90], "type": "vehicle"},
    {"model": "prop_roadcone01a", "pos": [0, 0, 5], "dynamic": True}], "hide": [{"model": "prop_roadcone01a", "pos": [1, 2, 3]}]}))
lines = z["body"].decode().splitlines()
assert z["rev"] == hashlib.sha256(z["body"]).hexdigest() and z["bytes"] == len(z["body"])
assert z["radius"] == 350, "an object outside the asked radius must still be reachable"
assert lines[0].split("\t")[0] == "H" and len(lines[0].split("\t")) == 5
car, cone = (l.split("\t") for l in lines[1:])
# The engine needs 19 fields and keeps at most 20.
assert len(car) == len(cone) == 20
assert car[:4] == ["O", "2", str(0xB779A091), "300.0000"] and car[8] == "90.000" and car[13] == "0"
assert cone[13] == "1"

menyoo = """<SpoonerPlacements><Placement><ModelHash>0xb779a091</ModelHash><Type>2</Type><Dynamic>true</Dynamic><FrozenPos>false</FrozenPos>
<PositionRotation><X>10</X><Y>20</Y><Z>30</Z><Pitch>1</Pitch><Roll>2</Roll><Yaw>3</Yaw></PositionRotation></Placement></SpoonerPlacements>"""
m = zones.build("test_zone", menyoo, xml=True)
f = m["body"].decode().split("\t")
assert m["label"] == "Test Zone" and (m["x"], m["y"], m["radius"]) == (10, 20, 50)
assert f[1:9] == ["2", str(0xB779A091), "10.0000", "20.0000", "30.0000", "1.000", "2.000", "3.000"] and f[13] == "1"

editor = """<Map><Objects><MapObject><Type>Prop</Type><Position><X>1</X><Y>2</Y><Z>3</Z></Position><Rotation><X>0</X><Y>0</Y><Z>9</Z></Rotation>
<Hash>-1216765807</Hash><Dynamic>false</Dynamic><Quaternion><X>0</X><Y>0</Y><Z>0.5</Z><W>0.8</W></Quaternion></MapObject></Objects>
<RemoveFromWorld><MapObject><Position><X>4</X><Y>5</Y><Z>6</Z></Position><Hash>77</Hash></MapObject></RemoveFromWorld></Map>"""
e = zones.build("e", editor, xml=True)["body"].decode().splitlines()
assert e[0].startswith("H\t77\t4.0000") and e[1].split("\t")[9:14] == ["0.000000", "0.000000", "0.500000", "0.800000", "8"]

with tempfile.TemporaryDirectory() as d:
    (Path(d) / "good.json").write_text(json.dumps({"objects": [{"model": "adder", "pos": [1, 2, 3]}]}), encoding="utf-8")
    (Path(d) / "broken.json").write_text("{", encoding="utf-8")
    (Path(d) / "nan.json").write_text('{"objects": [{"model": "adder", "pos": [NaN, 2, 3]}]}', encoding="utf-8")
    (Path(d) / "Bad Name.json").write_text("{}", encoding="utf-8")
    said = []
    assert list(zones.load(d, said.append)) == ["good"] and len(said) == 2, said
    zones.load(d, said.append)
    assert len(said) == 2, "a broken file is named once"
shipped = []
assert zones.load(log=shipped.append) and not shipped, shipped
assert "body" not in zones.public(z)

# The engine's waiting room must never count as the first real position.
tree = ast.parse((Path(__file__).resolve().parent / "server.py").read_text(encoding="utf-8"))
wanted = {"WAITING_ROOM", "in_waiting_room"}
body = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in wanted
        or isinstance(n, ast.Assign) and any(isinstance(x, ast.Name) and x.id in wanted for t in n.targets for x in ast.walk(t))]
scope = {"math": math}
exec(compile(ast.Module(body=body, type_ignores=[]), "server.py", "exec"), scope)
assert scope["in_waiting_room"]({"x": 3428.4, "y": 5174.5, "z": 35.8})
assert not scope["in_waiting_room"]({"x": -379.0, "y": 6043.5, "z": 31.5})
print("zones OK")
