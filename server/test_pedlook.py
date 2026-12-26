#!/usr/bin/env python3
"""Ped look self-check: python3 test_pedlook.py.

Checks the pure rules (pedlook.py, interact.py) and then drives the real
`server.do_action` on a throwaway database: free first look, shop prices, reach,
retries and job-only items."""

import sys
import tempfile
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import db as dbmod  # noqa: E402
import interact  # noqa: E402
import pedlook  # noqa: E402
import server  # noqa: E402


def refused(fn, *args, **kw):
    try:
        fn(*args, **kw)
    except ValueError as e:
        return str(e)
    return ""


# ---------------- pure rules ----------------

def test_sanitize():
    base = pedlook.default_look("mp_f_freemode_01")
    assert pedlook.sanitize({"model": "mp_f_freemode_01"}) == base
    look = pedlook.sanitize({"model": "mp_m_freemode_01", "face": [2] * 20, "headBlend": {"mix": 3},
                             "components": {"11": [55, 2]}, "props": {"0": [-1, 9]}})
    assert look["face"] == [1.0] * 20 and look["headBlend"]["mix"] == 1.0
    assert look["components"]["11"] == [55, 2] and look["props"]["0"] == [-1, 0]
    for bad in ({"model": "a_c_chop"}, {"model": "mp_m_freemode_01", "components": {"2": [1, 0]}},
                {"model": "mp_m_freemode_01", "components": {"11": [5000, 0]}},
                {"model": "mp_m_freemode_01", "components": {"11": [1.5, 0]}},
                {"model": "mp_m_freemode_01", "face": [0] * 3},
                {"model": "mp_m_freemode_01", "eyes": True},
                {"model": "mp_m_freemode_01", "overlays": {"99": {"index": 1}}},
                {"model": "mp_m_freemode_01", "hair": {"style": float("nan")}},
                {"model": "mp_m_freemode_01", "x": "y" * 9000}, "nope", None):
        assert refused(pedlook.sanitize, bad), bad
    print("sanitize OK")


def test_quote():
    old = pedlook.default_look()
    new = pedlook.sanitize({**old, "components": {**old["components"], "11": [4, 1], "4": [10, 0]},
                            "props": {**old["props"], "0": [2, 0]}})
    price, lines = pedlook.quote("clothing", old, new)
    assert price == 65 + 65 + 30 and len(lines) == 3, (price, lines)
    # A shop may only change its own part.
    assert refused(pedlook.quote, "barber", old, new)
    hair = pedlook.sanitize({**old, "hair": {"style": 4, "color": 3, "highlight": 3},
                             "overlays": {**old["overlays"], "1": {"index": 2, "opacity": 0.8, "color": 1}}})
    assert pedlook.quote("barber", old, hair)[0] == 35 + 15 + 15
    assert refused(pedlook.quote, "clothing", old, hair)
    face = pedlook.sanitize({**old, "face": [0.3] + [0.0] * 19, "eyes": 4})
    assert pedlook.quote("surgeon", old, face)[0] == pedlook.SURGERY_PRICE
    assert refused(pedlook.quote, "clothing", old, old)                      # nothing changed
    armour = pedlook.sanitize({**old, "components": {**old["components"], "9": [1, 0]}})
    assert refused(pedlook.quote, "clothing", old, armour)                   # job gear
    assert refused(pedlook.creator_scope_ok, armour)
    female = pedlook.sanitize({**old, "model": "mp_f_freemode_01"})
    assert refused(pedlook.quote, "clothing", old, female)                   # model is fixed
    assert refused(pedlook.quote, "bank", old, new)
    print("quote OK")


def test_job_rules():
    rules = pedlook.parse_rules({"m:c11:55": ["Police"], "f:p0:46": "ambulance", "bad": ["x"], "m:c11:x": ["y"]})
    assert rules == {"m:c11:55": ["police"], "f:p0:46": ["ambulance"]}, rules
    old = pedlook.default_look()
    cop = pedlook.sanitize({**old, "components": {**old["components"], "11": [55, 0]}})
    assert refused(pedlook.job_check, cop, "unemployed", rules)
    pedlook.job_check(cop, "police", rules)
    pedlook.job_check(cop, "unemployed", rules, old=cop)                     # already worn
    print("job rules OK")


def test_interact():
    p = interact.points()[0]
    at = {"x": p["at"][0] + 2, "y": p["at"][1], "z": p["at"][2]}
    near = interact.nearby(at)
    assert near and near[0]["id"] == p["id"] and near[0]["distance"] == 2.0, near
    assert interact.nearby(None) == [] and interact.nearby({"x": "a"}) == []
    assert interact.check(p["id"], at)["id"] == p["id"]
    assert refused(interact.check, p["id"], {"x": p["at"][0] + 40, "y": p["at"][1], "z": p["at"][2]})
    assert refused(interact.check, "nope", at) and refused(interact.check, p["id"], None)
    assert refused(interact.check, p["id"], at, kind="barber")
    ids = [q["id"] for q in interact.points()]
    assert len(ids) == len(set(ids))
    assert {q["kind"] for q in interact.points()} <= set(interact.OPENS)
    print("interaction points OK")


# ---------------- through server.do_action ----------------

class Player:
    def __init__(self, database, name):
        self.db = database
        self.char_id = database.create_character(name, {"firstname": "Sari", "lastname": "Dewi"})["id"]
        self.sess = {"source": 41, "state": "active", "lease": "L", "citizenid": self.ch["citizenid"]}
        self.prof = {"discord": self.ch["discord"], "roles": ["warga"]}

    @property
    def ch(self):
        return self.db.get_character(self.char_id)

    def do(self, action, **payload):
        return server.do_action(self.sess, self.prof, self.ch, action, payload)


def run_server_flow(database):
    shop = next(p for p in interact.points() if p["kind"] == "clothing")
    barber = next(p for p in interact.points() if p["kind"] == "barber")
    where = {"pos": None}
    server.live_position = lambda src: where["pos"]
    server.DB = database
    server._LOOK_RULES.update(at=0.0, rules={})
    events = []
    real_publish = server.publish_event
    server.publish_event = lambda name, target, payload=None, source=0, important=False: events.append(name)
    try:
        pl = Player(database, "look_flow")
        got = pl.do("look.get")
        assert got["saved"] is False and got["look"]["model"] in pedlook.MODELS
        assert refused(pl.do, "look.shop", kind="clothing", point=shop["id"], look=got["look"], nonce="n" * 20)

        first = dict(got["look"], hair={"style": 3, "color": 2, "highlight": 1})
        assert refused(pl.do, "look.create", look=dict(first, components={**first["components"], "9": [2, 0]}))
        made = pl.do("look.create", look=first)
        assert made["price"] == 0 and server.character_look(pl.ch) == made["look"]
        assert "nusabay:look" in events
        assert refused(pl.do, "look.create", look=first)                     # free only once
        assert server.ped_model_of(pl.ch) == server.zonesmod.model_hash(first["model"])

        saved = made["look"]
        coat = dict(saved, components={**saved["components"], "11": [7, 0]})
        nonce = uuid.uuid4().hex
        assert "jauh" in refused(pl.do, "look.shop", kind="clothing", point=shop["id"], look=coat, nonce=nonce) \
            or refused(pl.do, "look.shop", kind="clothing", point=shop["id"], look=coat, nonce=nonce)
        where["pos"] = {"x": shop["at"][0] + 1, "y": shop["at"][1], "z": shop["at"][2]}
        opened = pl.do("interact.open", point=shop["id"])
        assert opened["open"] == "editor" and "clothes" in opened["tabs"], opened
        assert refused(pl.do, "look.shop", kind="barber", point=shop["id"], look=coat, nonce=nonce)
        assert refused(pl.do, "look.shop", kind="clothing", point=shop["id"], look=coat, nonce=nonce, price=1)

        cash = pl.ch["money"]["cash"]
        paid = pl.do("look.shop", kind="clothing", point=shop["id"], look=coat, nonce=nonce, price=65)
        assert paid["price"] == 65 and pl.ch["money"]["cash"] == cash - 65, paid
        again = pl.do("look.shop", kind="clothing", point=shop["id"], look=coat, nonce=nonce, price=65)
        assert pl.ch["money"]["cash"] == cash - 65 and again["look"] == coat     # retry is free
        other = dict(coat, components={**coat["components"], "4": [3, 0]})
        assert refused(pl.do, "look.shop", kind="clothing", point=shop["id"], look=other, nonce=nonce)

        # A barber cannot sell trousers; a job item needs the job.
        where["pos"] = {"x": barber["at"][0], "y": barber["at"][1], "z": barber["at"][2]}
        assert refused(pl.do, "look.shop", kind="barber", point=barber["id"], look=other, nonce=uuid.uuid4().hex)
        where["pos"] = {"x": shop["at"][0], "y": shop["at"][1], "z": shop["at"][2]}
        server._LOOK_RULES.update(at=1e18, rules={"m:c11:55": ["police"], "f:c11:55": ["police"]})
        uniform = dict(coat, components={**coat["components"], "11": [55, 0]})
        assert "pekerjaan" in refused(pl.do, "look.shop", kind="clothing", point=shop["id"], look=uniform,
                                      nonce=uuid.uuid4().hex)

        # Not enough cash leaves the look alone.
        database.update_character(pl.char_id, money={**pl.ch["money"], "cash": 10})
        assert refused(pl.do, "look.shop", kind="clothing", point=shop["id"], look=other, nonce=uuid.uuid4().hex)
        assert server.character_look(pl.ch) == coat
    finally:
        server.publish_event = real_publish
        server._LOOK_RULES.update(at=0.0, rules={})
    print("server look flow OK")


def main():
    test_sanitize()
    test_quote()
    test_job_rules()
    test_interact()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        database = dbmod.Database(Path(tmp))
        real_db, real_live = server.DB, server.live_position
        try:
            run_server_flow(database)
        finally:
            server.DB, server.live_position = real_db, real_live
            database.conn.close()
    print("ped look OK")


if __name__ == "__main__":
    main()
