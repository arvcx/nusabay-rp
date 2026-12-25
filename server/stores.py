#!/usr/bin/env python3
"""Minimarkets: where they are and what they sell. Pure data and geometry.

Coordinates are the counters of GTA V's own 24/7, LTD and Rob's Liquor shops, the
same spots QBCore's default shops use.
"""

import math

REACH = 12.0          # metres from the counter; positions arrive about once a second

LOCATIONS = (
    (24.5, -1346.6, 29.5, "24/7 Strawberry"),
    (-47.0, -1758.2, 29.4, "LTD Davis"),
    (-706.1, -913.9, 19.2, "LTD Little Seoul"),
    (1164.7, -322.9, 69.2, "LTD Mirror Park"),
    (372.7, 326.9, 103.6, "24/7 Vinewood"),
    (2556.7, 380.8, 108.6, "24/7 Tataviam"),
    (-3039.5, 584.4, 7.9, "24/7 Ineseno"),
    (-3242.9, 1000.0, 12.8, "24/7 Chumash"),
    (-1820.0, 794.0, 138.1, "LTD Richman Glen"),
    (1728.1, 6415.6, 35.0, "24/7 Paleto"),
    (1697.9, 4922.9, 42.1, "LTD Grapeseed"),
    (1959.8, 3740.5, 32.3, "24/7 Sandy Shores"),
    (549.1, 2670.4, 42.2, "24/7 Harmony"),
    (2677.5, 3279.8, 55.2, "24/7 Senora"),
    (-1221.6, -908.1, 12.3, "Rob's Liquor Vespucci"),
    (-1486.6, -377.7, 40.2, "Rob's Liquor Morningwood"),
    (-2966.4, 391.4, 15.0, "Rob's Liquor Banham"),
    (1165.2, 2710.8, 38.2, "Rob's Liquor Route 68"),
    (1134.3, -983.1, 46.4, "Rob's Liquor Murrieta"),
)

GOODS = ("water", "juice", "bread", "sandwich", "tosti", "meal", "bandage")


def nearest(pos):
    """(distance in metres, label, x, y) of the closest shop."""
    x, y, z = float(pos["x"]), float(pos["y"]), float(pos.get("z") or 0.0)
    return min((math.dist((x, y, z), s[:3]), s[3], s[0], s[1]) for s in LOCATIONS)


def view(pos, catalog):
    """HUD block: goods when standing in a shop, otherwise which way to walk.

    `pos` is a live position or None; without one there is nothing honest to say.
    """
    if not pos:
        return None
    dist, label, x, y = nearest(pos)
    if dist <= REACH:
        return {"near": True, "label": label, "distance": round(dist),
                "items": [{"name": n, "label": catalog[n]["label"], "price": int(catalog[n]["price"])}
                          for n in GOODS if n in catalog]}
    # Compass bearing: 0 north, 90 east (GTA's +y is north).
    bearing = math.degrees(math.atan2(x - float(pos["x"]), y - float(pos["y"]))) % 360
    return {"near": False, "label": label, "distance": round(dist), "bearing": round(bearing)}


def check_purchase(pos, name, catalog):
    if name not in GOODS or name not in catalog:
        raise ValueError("Barang itu tidak dijual di minimarket.")
    if not pos:
        raise ValueError("Posisimu belum terbaca. Coba lagi sebentar.")
    if nearest(pos)[0] > REACH:
        raise ValueError("Kamu harus berada di dalam minimarket.")
