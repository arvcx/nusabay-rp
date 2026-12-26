"""Custom objects per district (server/zones/).

Drop a file in the folder and it is a zone, no restart needed:

* `<id>.json`  {"label", "center": [x, y], "radius", "objects": [{"model", "pos", "rot",
  "type": "prop" | "ped" | "vehicle", "dynamic"}], "hide": [{"model", "pos"}]}
* `<id>.xml`   saved by Menyoo (SpoonerPlacements) or Map Editor (Map/Objects).

A phone asks for a zone only when its player comes near, and the engine draws each
object only within about 300 m. Models must be ones the game already has.
"""

import hashlib
import json
import math
import re
import xml.etree.ElementTree as ET
from pathlib import Path

FOLDER = Path(__file__).resolve().parent / "zones"
ID = re.compile(r"^[a-z0-9_-]{1,40}$")
MAX_BYTES = 512 * 1024          # same limit as NusaZones.swift
MAX_LINE = 510                  # the engine reads lines into 512 bytes
KINDS = {"prop": 0, "ped": 1, "vehicle": 2}
DYNAMIC, QUATERNION = 1, 8
MARGIN = 50.0

_cache = {}


def joaat(name):
    h = 0
    for c in str(name).lower().encode("utf-8"):
        h = (h + c) & 0xFFFFFFFF
        h = (h + (h << 10)) & 0xFFFFFFFF
        h ^= h >> 6
    h = (h + (h << 3)) & 0xFFFFFFFF
    h ^= h >> 11
    return (h + (h << 15)) & 0xFFFFFFFF


def model_hash(value):
    """A model name, a hash (also negative) or "0x..."."""
    text = str(value).strip()
    if re.fullmatch(r"0[xX][0-9a-fA-F]{1,8}", text):
        out = int(text, 16)
    elif re.fullmatch(r"-?\d{1,10}", text):
        out = int(text) & 0xFFFFFFFF
    else:
        out = joaat(text) if text else 0
    if not out:
        raise ValueError("model kosong")
    return out


def _numbers(values, count):
    out = [float(v) for v in values]
    if len(out) != count or not all(math.isfinite(v) and abs(v) < 20000 for v in out):
        raise ValueError(f"butuh {count} angka: {values}")
    return out


def _object(model, pos, rot=(0, 0, 0), quat=None, kind="prop", dynamic=False):
    flags = (DYNAMIC if dynamic else 0) | (QUATERNION if quat else 0)
    return {"kind": KINDS[kind], "hash": model_hash(model), "pos": _numbers(pos, 3), "rot": _numbers(rot, 3),
            "quat": _numbers(quat or (0, 0, 0, 1), 4), "flags": flags}


def _hidden(model, pos):
    return {"hash": model_hash(model), "pos": _numbers(pos, 3)}


def _from_json(text):
    data = json.loads(text)
    objects = [_object(o["model"], o["pos"], o.get("rot") or (0, 0, 0), o.get("quat"), o.get("type") or "prop", bool(o.get("dynamic")))
               for o in data.get("objects") or []]
    return data, objects, [_hidden(o["model"], o["pos"]) for o in data.get("hide") or []]


def _axes(node, names):
    return [node.findtext(n) or 0 for n in names]


def _from_xml(text):
    root = ET.fromstring(text)
    objects, hide = [], []
    for p in root.iter("Placement"):                        # Menyoo
        at = p.find("PositionRotation")
        kind = {"1": "ped", "2": "vehicle", "3": "prop"}.get((p.findtext("Type") or "3").strip(), "prop")
        dynamic = (p.findtext("Dynamic") or "").strip().lower() == "true" and (p.findtext("FrozenPos") or "").strip().lower() != "true"
        objects.append(_object(p.findtext("ModelHash") or p.findtext("HashName") or "", _axes(at, "XYZ"),
                               _axes(at, ("Pitch", "Roll", "Yaw")), None, kind, dynamic))
    removed = {id(m) for r in root.iter("RemoveFromWorld") for m in r.iter("MapObject")}
    for m in root.iter("MapObject"):                        # Map Editor
        pos, quat = _axes(m.find("Position"), "XYZ"), m.find("Quaternion")
        if id(m) in removed:
            hide.append(_hidden(m.findtext("Hash") or "", pos))
            continue
        kind = (m.findtext("Type") or "Prop").strip().lower()
        turn = m.find("Rotation")
        objects.append(_object(m.findtext("Hash") or "", pos, _axes(turn, "XYZ") if turn is not None else (0, 0, 0),
                               _axes(quat, "XYZW") if quat is not None else None, kind if kind in KINDS else "prop",
                               (m.findtext("Dynamic") or "").strip().lower() == "true"))
    return {}, objects, hide


def _line(o):
    n = "\t".join
    out = n(["O", str(o["kind"]), str(o["hash"]), *(f"{v:.4f}" for v in o["pos"]), *(f"{v:.3f}" for v in o["rot"]),
             *(f"{v:.6f}" for v in o["quat"]), str(o["flags"]), "0", "0", "None", "None", "Unarmed", ""])
    assert len(out) <= MAX_LINE
    return out


def build(zone_id, text, xml=False):
    """One zone as the phone receives it: listing fields plus the engine's own text."""
    meta, objects, hide = (_from_xml if xml else _from_json)(text)
    if not objects and not hide:
        raise ValueError("tidak ada objek")
    spots = [o["pos"] for o in objects + hide]
    center = meta.get("center")
    if center:
        cx, cy = _numbers(center, 2)
    else:
        cx, cy = ((min(p[i] for p in spots) + max(p[i] for p in spots)) / 2 for i in (0, 1))
    # Every object is inside the circle, whatever radius the file asks for.
    radius = max(float(meta.get("radius") or 0), max(math.dist((cx, cy), p[:2]) for p in spots) + MARGIN)
    body = "".join(line + "\n" for line in [
        *("\t".join(["H", str(o["hash"]), *(f"{v:.4f}" for v in o["pos"])]) for o in hide), *map(_line, objects)]).encode("ascii")
    if len(body) > MAX_BYTES:
        raise ValueError(f"terlalu besar ({len(body)} byte, maksimal {MAX_BYTES}); bagi jadi beberapa zona")
    return {"id": zone_id, "label": str(meta.get("label") or zone_id.replace("-", " ").replace("_", " ").title())[:40],
            "x": round(cx, 1), "y": round(cy, 1), "radius": round(radius, 1), "objects": len(objects),
            "bytes": len(body), "rev": hashlib.sha256(body).hexdigest(), "body": body}


def load(folder=None, log=print):
    """Every valid zone by id. A broken file is skipped and named once in the log."""
    out = {}
    folder = Path(folder or FOLDER)
    for f in sorted(folder.glob("*")) if folder.is_dir() else ():
        if f.suffix not in (".json", ".xml") or not ID.match(f.stem):
            continue
        st = f.stat()
        key = (st.st_mtime_ns, st.st_size)
        if _cache.get(str(f), (None,))[0] != key:
            try:
                zone = build(f.stem, f.read_text(encoding="utf-8-sig"), f.suffix == ".xml")
            except (ValueError, KeyError, TypeError, AttributeError, ET.ParseError) as e:
                log(f"[zones] {f.name} dilewati: {type(e).__name__}: {e}")
                zone = None
            _cache[str(f)] = (key, zone)
        zone = _cache[str(f)][1]
        if zone:
            out[zone["id"]] = zone
    return out


def public(zone):
    return {k: v for k, v in zone.items() if k != "body"}
