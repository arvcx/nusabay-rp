"""Character-creator appearance validation.

The native engine (libgtacompat, the GTA Online freemode creator) keeps the
ped's looks in ``Documents/Rockstar Games/GTA V/Online/character.json``.  The
file holds heritage (``mother``/``father``/``resemblance``/``skinTone``), the
20 face ``features``, ``eyeColour``, ``hairColour``/``hairHighlight`` and the
head ``overlays``.  The server stores a sanitised copy per character so the
looks follow the character across devices, and the client writes it back to
that file before the engine boots.

Nothing here trusts the client: every field is range-checked, unknown keys are
dropped and the total size is capped.
"""

import json
import math

MAX_JSON_BYTES = 16 * 1024
MAX_FEATURES = 20
MAX_OVERLAYS = 16
MAX_KEY_LEN = 24
MAX_DEPTH = 3
FREEMODE_MODELS = ("mp_m_freemode_01", "mp_f_freemode_01")

# key -> (kind, lo, hi); ints are clamped, floats are clamped.
_SCALARS = {
    "mother": ("int", 0, 45),
    "father": ("int", 0, 45),
    "resemblance": ("float", 0.0, 1.0),
    "skinTone": ("float", 0.0, 1.0),
    "eyeColour": ("int", 0, 31),
    "hairColour": ("int", 0, 63),
    "hairHighlight": ("int", 0, 63),
}


class CreatorError(ValueError):
    pass


def _number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise CreatorError("Nilai creator harus angka.")
    value = float(value)
    if not math.isfinite(value):
        raise CreatorError("Nilai creator tidak valid.")
    return value


def _clamp(value, lo, hi):
    return max(lo, min(hi, value))


def _clean_tree(value, depth=0):
    """Bounded copy of an overlay entry: dicts/lists of numbers and bools."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return _clamp(_number(value), -1000.0, 1000.0)
    if depth >= MAX_DEPTH:
        raise CreatorError("Struktur overlay terlalu dalam.")
    if isinstance(value, list):
        if len(value) > MAX_FEATURES:
            raise CreatorError("List overlay terlalu panjang.")
        return [_clean_tree(v, depth + 1) for v in value]
    if isinstance(value, dict):
        if len(value) > MAX_OVERLAYS:
            raise CreatorError("Objek overlay terlalu besar.")
        out = {}
        for k, v in value.items():
            key = str(k)
            if not key or len(key) > MAX_KEY_LEN or not key.replace("_", "").isalnum():
                raise CreatorError("Kunci overlay tidak valid.")
            out[key] = _clean_tree(v, depth + 1)
        return out
    raise CreatorError("Tipe overlay tidak didukung.")


def sanitize_creator(raw):
    """Return a safe creator dict, or raise ``CreatorError``."""
    if isinstance(raw, str):
        if len(raw.encode("utf-8")) > MAX_JSON_BYTES:
            raise CreatorError("Data creator terlalu besar.")
        try:
            raw = json.loads(raw)
        except ValueError:
            raise CreatorError("JSON creator rusak.")
    if not isinstance(raw, dict):
        raise CreatorError("Data creator harus berupa objek.")

    out = {}
    for key, (kind, lo, hi) in _SCALARS.items():
        if key not in raw:
            continue
        num = _clamp(_number(raw[key]), lo, hi)
        out[key] = int(round(num)) if kind == "int" else num

    if "features" in raw:
        feats = raw["features"]
        if not isinstance(feats, list) or len(feats) > MAX_FEATURES:
            raise CreatorError("Fitur wajah harus list maksimal 20.")
        out["features"] = [_clamp(_number(v), -1.0, 1.0) for v in feats]

    if "overlays" in raw:
        ov = raw["overlays"]
        if not isinstance(ov, (list, dict)):
            raise CreatorError("Overlay harus list atau objek.")
        if len(ov) > MAX_OVERLAYS:
            raise CreatorError("Overlay terlalu banyak.")
        out["overlays"] = _clean_tree(ov)

    model = raw.get("model")
    if model is not None:
        if model not in FREEMODE_MODELS:
            raise CreatorError("Model ped tidak didukung.")
        out["model"] = model
    elif "female" in raw:
        out["model"] = FREEMODE_MODELS[1] if bool(raw["female"]) else FREEMODE_MODELS[0]

    if not out:
        raise CreatorError("Data creator kosong.")
    if len(json.dumps(out, separators=(",", ":")).encode("utf-8")) > MAX_JSON_BYTES:
        raise CreatorError("Data creator terlalu besar.")
    return out
