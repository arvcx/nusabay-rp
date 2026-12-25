#!/usr/bin/env python3
"""Creator appearance sanitiser self-check: python3 test_creator.py."""

import json

from creator import CreatorError, sanitize_creator

good = {
    "mother": 21, "father": 3, "resemblance": 0.4, "skinTone": 0.6,
    "features": [0.0] * 20, "eyeColour": 5, "hairColour": 12, "hairHighlight": 3,
    "overlays": [{"texture": 2, "colour2": 1, "palette": 0}] * 13,
    "female": True, "evil": "dropped",
}
out = sanitize_creator(good)
assert out["mother"] == 21 and out["father"] == 3, out
assert out["model"] == "mp_f_freemode_01", out
assert "evil" not in out and "female" not in out, out
assert len(out["features"]) == 20 and len(out["overlays"]) == 13

# Strings (the on-disk character.json) parse the same way.
assert sanitize_creator(json.dumps(good)) == out

# Out-of-range numbers are clamped, never trusted.
clamped = sanitize_creator({"mother": 999, "skinTone": 5, "features": [9, -9], "eyeColour": -4})
assert clamped["mother"] == 45 and clamped["skinTone"] == 1.0, clamped
assert clamped["features"] == [1.0, -1.0] and clamped["eyeColour"] == 0, clamped


def rejects(value):
    try:
        sanitize_creator(value)
    except CreatorError:
        return True
    return False


assert rejects(None) and rejects([]) and rejects("not json") and rejects({})
assert rejects({"mother": float("nan")}) and rejects({"mother": float("inf")})
assert rejects({"mother": True}) and rejects({"mother": "3"})
assert rejects({"features": [0.0] * 21})
assert rejects({"features": "x"})
assert rejects({"overlays": "x"}) and rejects({"overlays": [{}] * 17})
assert rejects({"overlays": [{"bad key!": 1}]})
assert rejects({"overlays": [[[[1]]]]})
assert rejects({"model": "player_zero"})
assert rejects("x" * 20000)

print("creator sanitiser ok")
