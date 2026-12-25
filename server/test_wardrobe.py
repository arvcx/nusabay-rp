#!/usr/bin/env python3
"""Runnable wardrobe self-check: python3 test_wardrobe.py."""
import ast
import sys
import tempfile
from pathlib import Path

import db

ROOT = Path(__file__).resolve().parent


def server_constants():
    """Read the wardrobe constants without importing the HTTP server.

    WEAR_CAPS is computed at import time (it may come from
    gamedata_catalogue.json), so it cannot be literal_eval'd from source any
    more. Parse the plain dicts statically and take caps from the loaded
    module value instead.
    """
    tree = ast.parse((ROOT / "server.py").read_text(encoding="utf-8"))
    found = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            name = node.targets[0].id
            if name in ("WEAR_SLOTS", "WEAR_PRICES"):
                found[name] = ast.literal_eval(node.value)
    found["WEAR_CAPS"] = _load_caps()
    return found


def _load_caps():
    """Mirror server._load_wear_caps without booting the server."""
    import json
    import re

    src = (ROOT / "server.py").read_text(encoding="utf-8")
    default = re.search(r"WEAR_CAPS_DEFAULT\s*=\s*(\[[^\]]*\])", src)
    default = ast.literal_eval(default.group(1)) if default else None
    path = ROOT / "gamedata_catalogue.json"
    try:
        caps = json.loads(path.read_text()).get("caps")
    except Exception:
        caps = None
    if not isinstance(caps, list) or len(caps) != 15:
        return default
    out = []
    for i, v in enumerate(caps):
        if isinstance(v, bool) or not isinstance(v, int) or v < 0:
            return default
        out.append(v if v > 0 else default[i])
    return out


consts = server_constants()
slots, prices, caps = consts["WEAR_SLOTS"], consts["WEAR_PRICES"], consts["WEAR_CAPS"]
assert len(caps) == 15, caps
assert slots["hair"] == 6, slots
assert prices["hair"] == 35, prices
# Native FIParts order must not shift: index 8 is vest and stays unsold.
assert slots.get("vest") is None, "vest must stay out of the sellable map"
assert slots["watch"] == 9 and slots["undershirt"] == 13, slots
for part, index in slots.items():
    assert part in prices, f"{part} has a slot but no server price"
    assert 0 <= index < len(caps), (part, index)
    assert caps[index] > 0, f"{part} has no drawables"
for part in prices:
    assert part in slots, f"{part} is sold but has no FIParts slot"
# Every sellable slot must be inside the 14 native clothing parts.
assert set(slots.values()) == set(range(15)) - {8, 14}, slots

# --- face validation mirrors surgery.js valid() ---
import math
import re as _re

_face_scope = {"math": math, "re": _re, "FACE_FEATURES": 19, "ValueError": ValueError}
_tree = ast.parse((ROOT / "server.py").read_text(encoding="utf-8"))
_face_fns = [n for n in _tree.body
             if isinstance(n, ast.FunctionDef) and n.name in ("_valid_face", "face_floats", "_faces_match")]
exec(compile(ast.Module(body=_face_fns, type_ignores=[]), "server.py", "exec"), _face_scope)
_valid_face, _face_floats, _faces_match = (_face_scope["_valid_face"], _face_scope["face_floats"],
                                           _face_scope["_faces_match"])

assert _valid_face([0.0] * 19)
assert not _valid_face([0.0] * 18), "18 floats must be rejected"
assert not _valid_face([0.0] * 20), "20 floats must be rejected"
assert not _valid_face([2.0] * 19), "out-of-range feature must be rejected"
assert not _valid_face([float("nan")] * 19), "NaN must be rejected"
assert not _valid_face([True] * 19), "bools must be rejected"
assert not _valid_face("junk")
assert _face_floats({}) == [0.0] * 19, "missing face must default to neutral"
assert _face_floats({"face": [0.5] * 19}) == [0.5] * 19
assert _faces_match([0.0] * 19, [0.0] * 19)
assert not _faces_match([0.0] * 19, [0.1] * 19)

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    database = db.Database(Path(tmp))
    ch = database.create_character("discord-test", {"firstname": "Budi", "lastname": "Santoso", "gender": 0})
    cid, cash0 = ch["id"], ch["money"]["cash"]

    first = database.purchase_appearance(cid, "top", 7, 65, "nonce-1234567890abcdef", texture=2, arms=3)
    assert not first["duplicate"] and first["cash"] == cash0 - 65
    assert first["character"]["appearance"]["wear"]["top"] == {
        "style": 7, "off": False, "equipped": True, "texture": 2, "arms": 3,
    }

    again = database.purchase_appearance(cid, "top", 7, 65, "nonce-1234567890abcdef", texture=2, arms=3)
    assert again["duplicate"] and again["cash"] == cash0 - 65

    for kwargs in ({"texture": 3, "arms": 3}, {"texture": 2, "arms": 4}):
        try:
            database.purchase_appearance(cid, "top", 7, 65, "nonce-1234567890abcdef", **kwargs)
        except ValueError:
            pass
        else:
            raise AssertionError(f"reused nonce accepted a different look: {kwargs}")

    hair = database.purchase_appearance(cid, "hair", 5, 35, "nonce-hair-1234567890")
    assert hair["character"]["appearance"]["wear"]["hair"]["style"] == 5
    assert hair["cash"] == cash0 - 65 - 35

    try:
        database.purchase_appearance(cid, "legs", 0, cash0 + 1, "nonce-abcdef1234567890")
    except ValueError:
        pass
    else:
        raise AssertionError("overdraft accepted")

    # --- face surgery: 19 floats, nonce-idempotent, atomic $500 ---
    base_face = [0.0] * 19
    new_face = [0.0] * 19
    new_face[0], new_face[7], new_face[18] = 0.25, -0.4, 0.9

    before = database.get_character(cid)["money"]["cash"]
    first = database.purchase_face(cid, new_face, 500, "nonce-surgery-1234567890")
    assert not first["duplicate"] and first["price"] == 500
    assert first["cash"] == before - 500
    assert first["character"]["appearance"]["face"] == [round(x, 6) for x in new_face]

    replay = database.purchase_face(cid, new_face, 500, "nonce-surgery-1234567890")
    assert replay["duplicate"] and replay["cash"] == before - 500

    other_face = [0.1] * 19
    try:
        database.purchase_face(cid, other_face, 500, "nonce-surgery-1234567890")
    except ValueError:
        pass
    else:
        raise AssertionError("reused surgery nonce accepted a different face")

    try:
        database.purchase_face(cid, [0.0] * 18, 500, "nonce-surgery-short-123")
    except (ValueError, TypeError):
        pass
    else:
        raise AssertionError("short face accepted")

print("wardrobe catalog + purchase + surgery OK")
