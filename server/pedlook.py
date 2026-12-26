"""Ped look: a character's appearance in GTA's own numbers.

Every phone dresses every ped with the same natives FiveM uses
(SET_PED_HEAD_BLEND_DATA, SET_PED_FACE_FEATURE, SET_PED_HEAD_OVERLAY,
SET_PED_COMPONENT_VARIATION, SET_PED_PROP_INDEX), so the server keeps the look
in exactly those terms and other players see the same clothes.

Shape (version 1):

    {"v": 1, "model": "mp_m_freemode_01",
     "headBlend": {"mother": 0..45, "father": 0..45, "mix": 0..1, "skin": 0..1},
     "face": [20 numbers -1..1],
     "hair": {"style": n, "color": 0..63, "highlight": 0..63},
     "eyes": 0..31,
     "overlays": {"0".."12": {"index": -1..n, "opacity": 0..1, "color": 0..63}},
     "components": {"1","3".."11": [drawable, texture]},
     "props": {"0","1","2","6","7": [drawable, texture]}}   # drawable -1 = none

Drawable numbers are only bounded loosely here (the phone knows how many the
model really has, including add-on packs); a number past the end just shows
nothing. What matters for fairness is enforced: what a shop may change, what it
costs, and items reserved for a job.
"""

import json
import math

VERSION = 1
MODELS = ("mp_m_freemode_01", "mp_f_freemode_01")
# 0 is the head (head blend) and 2 is hair (the hair field).
COMPONENTS = (1, 3, 4, 5, 6, 7, 8, 9, 10, 11)
PROPS = (0, 1, 2, 6, 7)
OVERLAYS = tuple(range(13))
FEATURES = 20
MAX_DRAWABLE = 1023
MAX_TEXTURE = 63
MAX_OVERLAY_INDEX = 254
MAX_JSON_BYTES = 8 * 1024

# Body armour (9) and decals (10) belong to jobs and admins, never to a shop.
LOCKED_COMPONENTS = (9, 10)

# What each place may change.
SCOPES = {
    "clothing": {"components", "props"},
    "barber": {"hair", "overlays:hair"},
    "surgeon": {"headBlend", "face", "eyes", "overlays:skin"},
}
# Overlays a barber does (facial hair, brows, make-up, chest hair); the rest are skin.
HAIR_OVERLAYS = (1, 2, 4, 5, 8, 10)
SKIN_OVERLAYS = tuple(i for i in OVERLAYS if i not in HAIR_OVERLAYS)

COMPONENT_PRICES = {1: 30, 3: 0, 4: 65, 5: 30, 6: 30, 7: 30, 8: 30, 11: 65}
PROP_PRICES = {0: 30, 1: 30, 2: 30, 6: 30, 7: 30}
HAIR_STYLE_PRICE = 35
HAIR_COLOUR_PRICE = 15
OVERLAY_PRICE = 15
SURGERY_PRICE = 500

# Readable names for receipts and errors.
COMPONENT_NAMES = {1: "Masker", 3: "Lengan", 4: "Celana", 5: "Tas", 6: "Sepatu", 7: "Aksesoris",
                   8: "Kaos dalam", 9: "Rompi", 10: "Stiker", 11: "Atasan"}
PROP_NAMES = {0: "Topi", 1: "Kacamata", 2: "Anting", 6: "Jam", 7: "Gelang"}


class LookError(ValueError):
    pass


def _num(value, what):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise LookError("%s harus angka." % what)
    value = float(value)
    if not math.isfinite(value):
        raise LookError("%s tidak valid." % what)
    return value


def _int(value, lo, hi, what):
    v = _num(value, what)
    if v != int(v):
        raise LookError("%s harus bilangan bulat." % what)
    v = int(v)
    if v < lo or v > hi:
        raise LookError("%s di luar batas." % what)
    return v


def _unit(value, lo, hi, what):
    return round(max(lo, min(hi, _num(value, what))), 4)


def default_look(model="mp_m_freemode_01"):
    """A plain starting look. Undershirt 15 (male) / 14 (female) is the empty one."""
    male = model != "mp_f_freemode_01"
    comps = {str(c): [0, 0] for c in COMPONENTS}
    comps["8"] = [15 if male else 14, 0]
    comps["6"] = [1 if male else 3, 0]
    comps["3"] = [15, 0]   # bare arms, which fit the default top
    return {
        "v": VERSION,
        "model": "mp_m_freemode_01" if male else "mp_f_freemode_01",
        "headBlend": {"mother": 0, "father": 0, "mix": 0.5, "skin": 0.5},
        "face": [0.0] * FEATURES,
        "hair": {"style": 0, "color": 0, "highlight": 0},
        "eyes": 0,
        "overlays": {str(i): {"index": -1, "opacity": 1.0, "color": 0} for i in OVERLAYS},
        "components": comps,
        "props": {str(p): [-1, 0] for p in PROPS},
    }


def _pair(value, allow_none, what):
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        raise LookError("%s harus [model, warna]." % what)
    drawable = _int(value[0], -1 if allow_none else 0, MAX_DRAWABLE, what)
    texture = _int(value[1], 0, MAX_TEXTURE, what)
    if drawable < 0:
        texture = 0
    return [drawable, texture]


def sanitize(raw):
    """A complete, bounded look. Missing parts take the default for the model."""
    if not isinstance(raw, dict):
        raise LookError("Data penampilan tidak valid.")
    try:
        size = len(json.dumps(raw, separators=(",", ":")))
    except (TypeError, ValueError):
        raise LookError("Data penampilan tidak valid.")
    if size > MAX_JSON_BYTES:
        raise LookError("Data penampilan terlalu besar.")
    model = raw.get("model")
    if model not in MODELS:
        raise LookError("Model karakter tidak dikenal.")
    look = default_look(model)

    hb = raw.get("headBlend")
    if hb is not None:
        if not isinstance(hb, dict):
            raise LookError("Orang tua tidak valid.")
        for key in ("mother", "father"):
            if key in hb:
                look["headBlend"][key] = _int(hb[key], 0, 45, "Orang tua")
        for key in ("mix", "skin"):
            if key in hb:
                look["headBlend"][key] = _unit(hb[key], 0.0, 1.0, "Campuran")

    face = raw.get("face")
    if face is not None:
        if not isinstance(face, (list, tuple)) or len(face) != FEATURES:
            raise LookError("Bentuk wajah harus 20 angka.")
        look["face"] = [_unit(v, -1.0, 1.0, "Bentuk wajah") for v in face]

    hair = raw.get("hair")
    if hair is not None:
        if not isinstance(hair, dict):
            raise LookError("Rambut tidak valid.")
        if "style" in hair:
            look["hair"]["style"] = _int(hair["style"], 0, MAX_DRAWABLE, "Gaya rambut")
        for key in ("color", "highlight"):
            if key in hair:
                look["hair"][key] = _int(hair[key], 0, 63, "Warna rambut")

    if "eyes" in raw:
        look["eyes"] = _int(raw["eyes"], 0, 31, "Warna mata")

    overlays = raw.get("overlays")
    if overlays is not None:
        if not isinstance(overlays, dict):
            raise LookError("Detail wajah tidak valid.")
        for key, item in overlays.items():
            if str(key) not in look["overlays"]:
                raise LookError("Detail wajah tidak dikenal.")
            if not isinstance(item, dict):
                raise LookError("Detail wajah tidak valid.")
            slot = look["overlays"][str(key)]
            if "index" in item:
                slot["index"] = _int(item["index"], -1, MAX_OVERLAY_INDEX, "Detail wajah")
            if "opacity" in item:
                slot["opacity"] = _unit(item["opacity"], 0.0, 1.0, "Ketebalan")
            if "color" in item:
                slot["color"] = _int(item["color"], 0, 63, "Warna detail")

    comps = raw.get("components")
    if comps is not None:
        if not isinstance(comps, dict):
            raise LookError("Pakaian tidak valid.")
        for key, value in comps.items():
            if str(key) not in look["components"]:
                raise LookError("Bagian pakaian tidak dikenal.")
            look["components"][str(key)] = _pair(value, False, COMPONENT_NAMES.get(int(key), "Pakaian"))

    props = raw.get("props")
    if props is not None:
        if not isinstance(props, dict):
            raise LookError("Aksesoris tidak valid.")
        for key, value in props.items():
            if str(key) not in look["props"]:
                raise LookError("Aksesoris tidak dikenal.")
            look["props"][str(key)] = _pair(value, True, PROP_NAMES.get(int(key), "Aksesoris"))
    return look


def _overlay_changed(a, b, i):
    x, y = a["overlays"][str(i)], b["overlays"][str(i)]
    return x != y


def changes(old, new):
    """[(field, key)] that differ between two sanitised looks."""
    out = []
    if old["model"] != new["model"]:
        out.append(("model", ""))
    for c in COMPONENTS:
        if old["components"][str(c)] != new["components"][str(c)]:
            out.append(("component", c))
    for p in PROPS:
        if old["props"][str(p)] != new["props"][str(p)]:
            out.append(("prop", p))
    if old["hair"]["style"] != new["hair"]["style"]:
        out.append(("hairStyle", ""))
    if (old["hair"]["color"], old["hair"]["highlight"]) != (new["hair"]["color"], new["hair"]["highlight"]):
        out.append(("hairColour", ""))
    for i in OVERLAYS:
        if _overlay_changed(old, new, i):
            out.append(("overlay", i))
    if old["headBlend"] != new["headBlend"]:
        out.append(("headBlend", ""))
    if old["face"] != new["face"]:
        out.append(("face", ""))
    if old["eyes"] != new["eyes"]:
        out.append(("eyes", ""))
    return out


def _allowed(kind, field, key):
    scope = SCOPES.get(kind) or set()
    if field == "component":
        return "components" in scope and key not in LOCKED_COMPONENTS
    if field == "prop":
        return "props" in scope
    if field in ("hairStyle", "hairColour"):
        return "hair" in scope
    if field == "overlay":
        return ("overlays:hair" in scope and key in HAIR_OVERLAYS) or ("overlays:skin" in scope and key in SKIN_OVERLAYS)
    if field in ("headBlend", "face", "eyes"):
        return field in scope
    return False  # the model never changes in a shop


def quote(kind, old, new):
    """Price and receipt lines for changing `old` into `new` at a `kind` place.

    Raises LookError when the place may not change one of the differences."""
    if kind not in SCOPES:
        raise LookError("Tempat ini tidak menjual penampilan.")
    diff = changes(old, new)
    if not diff:
        raise LookError("Belum ada yang diubah.")
    lines = []
    for field, key in diff:
        if not _allowed(kind, field, key):
            raise LookError("Bagian ini tidak bisa diubah di sini.")
    if kind == "surgeon":
        return SURGERY_PRICE, [{"label": "Operasi wajah", "price": SURGERY_PRICE}]
    for field, key in diff:
        if field == "component":
            price, label = COMPONENT_PRICES.get(key, 30), COMPONENT_NAMES.get(key, "Pakaian")
        elif field == "prop":
            price, label = PROP_PRICES.get(key, 30), PROP_NAMES.get(key, "Aksesoris")
        elif field == "hairStyle":
            price, label = HAIR_STYLE_PRICE, "Potong rambut"
        elif field == "hairColour":
            price, label = HAIR_COLOUR_PRICE, "Warna rambut"
        else:
            price, label = OVERLAY_PRICE, "Detail wajah"
        lines.append({"label": label, "price": price})
    return sum(line["price"] for line in lines), lines


def creator_scope_ok(look):
    """The free first look may not put on job-only gear (armour, decals)."""
    for c in LOCKED_COMPONENTS:
        if look["components"][str(c)][0] != 0:
            raise LookError("%s hanya dari pekerjaan." % COMPONENT_NAMES[c])


def item_keys(look):
    """Keys like 'm:c11:55' / 'f:p0:12' for each worn item, used by job rules."""
    sex = "f" if look["model"] == "mp_f_freemode_01" else "m"
    keys = ["%s:c%d:%d" % (sex, c, look["components"][str(c)][0]) for c in COMPONENTS]
    keys += ["%s:p%d:%d" % (sex, p, look["props"][str(p)][0]) for p in PROPS if look["props"][str(p)][0] >= 0]
    return keys


def job_check(look, job, rules, old=None):
    """Refuse items reserved for another job. An item already worn stays allowed
    (a player who changed job keeps the uniform until they take it off)."""
    if not rules:
        return
    kept = set(item_keys(old)) if old else set()
    for key in item_keys(look):
        allowed = rules.get(key)
        if allowed and job not in allowed and key not in kept:
            raise LookError("Item ini khusus untuk pekerjaan tertentu.")


def parse_rules(value):
    """Job rules from mod metadata or a config file: {"m:c11:55": ["police"]}."""
    out = {}
    if not isinstance(value, dict):
        return out
    for key, jobs in value.items():
        key = str(key).strip().lower()
        parts = key.split(":")
        if len(parts) != 3 or parts[0] not in ("m", "f") or parts[1][:1] not in ("c", "p"):
            continue
        if not parts[1][1:].isdigit() or not parts[2].lstrip("-").isdigit():
            continue
        if isinstance(jobs, str):
            jobs = [jobs]
        if not isinstance(jobs, (list, tuple)):
            continue
        names = sorted({str(j).strip().lower()[:32] for j in jobs if str(j).strip()})
        if names:
            out[key] = names
    return out
