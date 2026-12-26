"""World interaction points: where a held button appears and what it opens.

The server owns the list. A phone is told the points near it, draws a floating
button over each, and asks to open one after the player holds it; the server
checks the distance again before it opens anything, and again before money moves.

Coordinates are GTA's own shops (the same buildings FiveM servers use). Each
clothing shop has a point at its racks; the radius is forgiving because the
position the server knows arrives about once a second.
"""

import math

HOLD_MS = 600
NEAR = 30.0          # points sent to a phone within this many metres
REACH = 4.0          # how close the player stands when the button can be held
SERVER_REACH = 15.0  # what the server accepts (position lags a little)

# (id, kind, label, x, y, z)
_POINTS = (
    # Clothing shops (Binco, Suburban, Ponsonbys, Discount Store)
    ("clothes-strawberry", "clothing", "Toko baju", 72.3, -1399.1, 29.4),
    ("clothes-textile", "clothing", "Toko baju", 428.7, -800.1, 29.5),
    ("clothes-vespucci", "clothing", "Toko baju", -829.4, -1073.7, 11.3),
    ("clothes-rockford", "clothing", "Toko baju", -703.8, -152.3, 37.4),
    ("clothes-burton", "clothing", "Toko baju", -167.9, -299.0, 39.7),
    ("clothes-morningwood", "clothing", "Toko baju", -1447.8, -242.5, 49.8),
    ("clothes-hawick", "clothing", "Toko baju", 123.6, -219.4, 54.6),
    ("clothes-delperro", "clothing", "Toko baju", -1193.4, -772.3, 17.3),
    ("clothes-chumash", "clothing", "Toko baju", -3172.5, 1048.1, 20.9),
    ("clothes-zancudo", "clothing", "Toko baju", -1108.4, 2708.9, 19.1),
    ("clothes-route68", "clothing", "Toko baju", 1190.6, 2713.4, 38.2),
    ("clothes-harmony", "clothing", "Toko baju", 618.1, 2759.6, 42.1),
    ("clothes-grapeseed", "clothing", "Toko baju", 1696.3, 4829.3, 42.1),
    ("clothes-paleto", "clothing", "Toko baju", 11.6, 6514.2, 31.9),
    # Barbers
    ("barber-davis", "barber", "Barber", 136.8, -1708.4, 29.3),
    ("barber-mirrorpark", "barber", "Barber", 1212.8, -472.9, 66.2),
    ("barber-hawick", "barber", "Barber", -32.9, -152.3, 57.1),
    ("barber-rockford", "barber", "Barber", -814.3, -183.8, 37.6),
    ("barber-vespucci", "barber", "Barber", -1282.6, -1116.8, 7.0),
    ("barber-sandy", "barber", "Barber", 1931.5, 3729.7, 32.8),
    ("barber-paleto", "barber", "Barber", -278.1, 6228.5, 31.7),
    # Plastic surgery
    ("surgeon-pillbox", "surgeon", "Klinik operasi wajah", 298.6, -584.5, 43.3),
    ("surgeon-zonah", "surgeon", "Klinik operasi wajah", -449.7, -340.7, 34.5),
)

# What holding the button opens, per kind. The editor tabs a place may use.
OPENS = {
    "clothing": {"open": "editor", "tabs": ["clothes", "props"], "title": "Toko baju"},
    "barber": {"open": "editor", "tabs": ["hair"], "title": "Barber"},
    "surgeon": {"open": "editor", "tabs": ["parents", "face"], "title": "Operasi wajah"},
}

ICONS = {"clothing": "shirt", "barber": "scissors", "surgeon": "face"}


def points():
    return [{"id": p[0], "kind": p[1], "label": p[2], "at": [p[3], p[4], p[5]],
             "reach": REACH, "holdMs": HOLD_MS, "icon": ICONS.get(p[1], "dot")} for p in _POINTS]


_BY_ID = {p[0]: p for p in _POINTS}


def _dist(a, b):
    return math.sqrt(sum((a[i] - b[i]) ** 2 for i in range(3)))


def _pos(pos):
    if not pos:
        return None
    try:
        out = (float(pos.get("x")), float(pos.get("y")), float(pos.get("z") or 0))
    except (TypeError, ValueError, AttributeError):
        return None
    return out if all(math.isfinite(v) for v in out) else None


def nearby(pos, radius=NEAR):
    """Points within `radius` of a {x,y,z} position, nearest first."""
    at = _pos(pos)
    if at is None:
        return []
    out = []
    for p in points():
        d = _dist(at, p["at"])
        if d <= radius:
            out.append(dict(p, distance=round(d, 1)))
    out.sort(key=lambda p: p["distance"])
    return out


def get(point_id):
    p = _BY_ID.get(str(point_id or ""))
    return points()[[q[0] for q in _POINTS].index(p[0])] if p else None


def check(point_id, pos, kind=None):
    """The point, if the player is close enough to use it. Raises ValueError."""
    p = get(point_id)
    if not p:
        raise ValueError("Tempat tidak dikenal.")
    if kind and p["kind"] != kind:
        raise ValueError("Tempat ini tidak melayani itu.")
    at = _pos(pos)
    if at is None:
        raise ValueError("Posisi belum diketahui server. Coba lagi sebentar.")
    if _dist(at, p["at"]) > SERVER_REACH:
        raise ValueError("Terlalu jauh dari %s." % p["label"].lower())
    return p
