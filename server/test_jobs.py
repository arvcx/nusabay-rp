#!/usr/bin/env python3
"""Timed work self-check on a real throwaway database: python3 test_jobs.py."""

import tempfile
import threading
import time
from pathlib import Path

import db as dbmod
import jobs

SRC = 7


class World:
    """One player, a movable clock and everything the module published."""

    def __init__(self, database, name):
        self.db = database
        self.char_id = database.create_character(name, {"firstname": "Budi", "lastname": "Santoso"})["id"]
        self.t = time.time()
        self.pos = None
        self.events, self.notes = [], []
        self.cfg = dict(jobs.DEFAULTS)
        self.ctx = {
            "db": database, "cfg": self.cfg, "now": lambda: self.t, "live_position": lambda src: self.pos,
            "publish": lambda name, target, payload, source: self.events.append((name, target, payload)),
            "notify": lambda src, text, title, kind: self.notes.append((src, text, title, kind)),
        }

    @property
    def ch(self):
        return self.db.get_character(self.char_id)

    @property
    def cash(self):
        return self.ch["money"]["cash"]

    def do(self, action, **payload):
        return jobs.apply(SRC, self.ch, {"action": action, **payload}, self.ctx)

    def refused(self, kind, action, **payload):
        try:
            self.do(action, **payload)
        except kind as e:
            return str(e)
        raise AssertionError("%s should be refused: %r" % (action, payload))


def reset():
    jobs._RUNS.clear()
    jobs._READY_AT.clear()


def test_start_wait_claim(w):
    start = w.cash
    p = w.do("job.start", task="courier")["progress"]
    assert p["endsAt"] - p["startedAt"] == 20000 and p["cancellable"] and not p["ready"], p
    assert set(p) == {"id", "label", "startedAt", "endsAt", "cancellable", "ready"}, p
    assert jobs.available(SRC, w.ch, w.t) == [], "nothing to start while working"

    w.t += 19.9
    assert "Tunggu 1 detik" in w.refused(ValueError, "job.claim", runId=p["id"])
    assert w.cash == start
    w.t += 0.2
    assert jobs.progress(SRC, w.ch, w.t)["ready"] is True

    out = w.do("job.claim", runId=p["id"])
    assert out["ok"] and out["pay"] == 180 and not out["duplicate"] and out["progress"] is None, out
    assert w.cash == start + 180 == out["money"]["cash"]
    assert [e[0] for e in w.events] == ["nusabay:jobProgress", "QBCore:Client:OnMoneyChange",
                                       "nusabay:money", "nusabay:jobProgress"], w.events
    assert len(w.notes) == 1 and w.notes[0][3] == "money"
    assert w.db.list_audit(5, "job")[0]["action"] == "claim"

    again = w.do("job.claim", runId=p["id"])
    assert again["ok"] and again["duplicate"] and w.cash == start + 180, again
    assert len(w.notes) == 1, "a repeated claim must stay silent"
    print("start, early claim, claim, double claim OK")


def test_parallel_claim(w):
    start = w.cash
    run_id = w.do("job.start", task="trash")["progress"]["id"]
    w.t += 31
    results = []
    threads = [threading.Thread(target=lambda: results.append(w.do("job.claim", runId=run_id))) for _ in range(12)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(results) == 12 and sum(not r["duplicate"] for r in results) == 1, results
    assert w.cash == start + 220
    # The database refuses a second pay on its own, whoever calls it.
    assert w.db.pay_job(w.char_id, "trash", 220, "job:" + run_id)["duplicate"] is True
    assert w.cash == start + 220
    print("parallel claim OK")


def test_one_run_cooldown_cancel(w):
    p = w.do("job.start", task="courier")["progress"]
    assert "sedang berjalan" in w.refused(ValueError, "job.start", task="trash")
    w.refused(ValueError, "job.cancel", runId="0" * 16)
    assert w.do("job.cancel", runId=p["id"])["progress"] is None
    w.t += 60
    w.refused(ValueError, "job.claim", runId=p["id"])          # cancelled work is never paid
    p = w.do("job.start", task="courier")["progress"]          # cancelling costs no cooldown
    w.t += 20.01
    w.do("job.claim", runId=p["id"])
    assert "60 detik" in w.refused(ValueError, "job.start", task="courier")
    assert "courier" not in [t["id"] for t in jobs.available(SRC, w.ch, w.t)]
    w.t += 60.01
    w.do("job.start", task="courier")
    print("one run, cancel, cooldown OK")


def test_disconnect_and_death(w):
    start = w.cash
    p = w.do("job.start", task="courier")["progress"]
    jobs.drop(SRC)
    w.t += 30
    w.refused(ValueError, "job.claim", runId=p["id"])

    w.do("job.start", task="courier")
    jobs.drop_missing({SRC})
    assert jobs.progress(SRC, w.ch, w.t)
    jobs.drop_missing(set())
    assert jobs.progress(SRC, w.ch, w.t) is None

    p = w.do("job.start", task="courier")["progress"]
    w.t += 30
    w.db.update_metadata(w.char_id, {"isdead": True})
    assert "tidak sadarkan diri" in w.refused(ValueError, "job.claim", runId=p["id"])
    w.refused(ValueError, "job.start", task="courier")
    w.db.update_metadata(w.char_id, {"isdead": False})
    w.refused(ValueError, "job.claim", runId=p["id"])

    w.do("job.start", task="courier")
    w.db.update_metadata(w.char_id, {"inlaststand": True})
    assert jobs.check(SRC, w.ch, w.ctx) is True
    assert w.events[-1][2]["progress"] is None and w.notes[-1][3] == "warning"
    w.db.update_metadata(w.char_id, {"inlaststand": False})
    assert w.cash == start
    print("disconnect and death OK")


def test_leash_needs_live_position(w):
    # No live position at all: never enforced.
    w.do("job.start", task="fishing")
    assert jobs.check(SRC, w.ch, w.ctx) is False
    # The first live sample becomes the work site, then distance counts.
    w.pos = {"x": 100.0, "y": 0.0, "z": 0.0}
    assert jobs.check(SRC, w.ch, w.ctx) is False
    w.pos = {"x": 149.0, "y": 0.0, "z": 0.0}
    assert jobs.check(SRC, w.ch, w.ctx) is False
    w.pos = None
    assert jobs.check(SRC, w.ch, w.ctx) is False
    w.pos = {"x": 151.0, "y": 0.0, "z": 0.0}
    assert jobs.check(SRC, w.ch, w.ctx) is True
    w.cfg["jobs_leash"] = 0
    p = w.do("job.start", task="fishing")["progress"]
    w.pos = {"x": 9000.0, "y": 0.0, "z": 0.0}
    w.t += 45.01
    assert w.do("job.claim", runId=p["id"])["pay"] == 300
    print("leash OK")


def test_job_requirements(w):
    def ids():
        return [t["id"] for t in jobs.available(SRC, w.ch, w.t)]

    assert ids() == ["courier", "trash", "fishing"], ids()
    w.refused(PermissionError, "job.start", task="patrol")
    for job, task in (("police", "patrol"), ("mechanic", "repair"), ("ambulance", "checkup")):
        w.db.set_job(w.char_id, job, 0, onduty=False)
        assert task not in ids()
        assert "tidak bertugas" in w.refused(PermissionError, "job.start", task=task)
        w.db.set_job(w.char_id, job, 0, onduty=True)
        assert ids() == ["courier", "trash", "fishing", task], ids()
    w.refused(ValueError, "job.start", task="unknown")
    print("job requirements OK")


def test_hourly_cap(w):
    w.cfg["jobs_hourly_cap"] = 400
    p = w.do("job.start", task="courier")["progress"]
    w.t += 20.01
    w.do("job.claim", runId=p["id"])
    assert "$400 per jam" in w.refused(ValueError, "job.start", task="fishing")
    p = w.do("job.start", task="trash")["progress"]
    w.t += 30.01
    w.do("job.claim", runId=p["id"])
    w.t += 200
    w.refused(ValueError, "job.start", task="courier")
    w.t += 3600
    w.do("job.start", task="courier")
    print("hourly cap OK")


def main():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        database = dbmod.Database(Path(tmp))
        for name, test in list(globals().items()):
            if name.startswith("test_"):
                reset()
                test(World(database, name))
        reset()
        database.conn.close()
    print("jobs OK")


if __name__ == "__main__":
    main()
