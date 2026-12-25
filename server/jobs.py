#!/usr/bin/env python3
"""Timed work: start a task, wait, collect the pay once.

Same shape as rp.py: this module holds the rules and gets everything else
through `ctx`, so it can be tested without a server.

    ctx["db"]                    -> DB instance (pay_job, job_payment, job_earned, audit)
    ctx["cfg"]                   -> server settings
    ctx["now"]()                 -> float epoch seconds
    ctx["live_position"](src)    -> {x, y, z} reported moments ago, or None
    ctx["publish"](name, target, payload, source) -> None
    ctx["notify"](src, text, title, kind) -> None

Runs live in memory. A server restart drops them, exactly like a disconnect.
"""

import math
import re
import secrets
import threading

import rp

DEFAULTS = {
    "jobs_hourly_cap": 4000,   # most a character can earn from tasks in 60 minutes, 0 = no limit
    "jobs_leash": 1,           # 0 switches the distance rule off
}

ACTIONS = frozenset({"job.start", "job.cancel", "job.claim"})

# `jobs` None means everybody. `leash` is metres from where the task started.
TASKS = {
    "courier": {"label": "Antar paket", "seconds": 20, "pay": 180, "cooldown": 60,
                "jobs": None, "duty": False, "leash": 3000.0},
    "trash": {"label": "Angkut sampah", "seconds": 30, "pay": 220, "cooldown": 75,
              "jobs": None, "duty": False, "leash": 500.0},
    "fishing": {"label": "Memancing", "seconds": 45, "pay": 300, "cooldown": 90,
                "jobs": None, "duty": False, "leash": 50.0},
    "repair": {"label": "Servis kendaraan", "seconds": 40, "pay": 350, "cooldown": 90,
               "jobs": frozenset({"mechanic"}), "duty": True, "leash": 50.0},
    "checkup": {"label": "Periksa pasien klinik", "seconds": 40, "pay": 350, "cooldown": 90,
                "jobs": rp.HEAL_JOBS, "duty": True, "leash": 50.0},
    "patrol": {"label": "Patroli wilayah", "seconds": 45, "pay": 380, "cooldown": 90,
               "jobs": rp.ARREST_JOBS, "duty": True, "leash": 5000.0},
}

_LOCK = threading.RLock()
_RUNS = {}       # source -> run
_READY_AT = {}   # (character id, task id) -> epoch seconds when it may start again


def _money(amount):
    return "$" + format(int(amount), ",").replace(",", ".")


def _down(ch):
    md = (ch or {}).get("metadata") or {}
    return bool(md.get("isdead") or md.get("inlaststand"))


def _refusal(task, ch):
    """Why this character may not do this task, or ''."""
    if task["jobs"] is not None:
        if rp._job_name(ch) not in task["jobs"]:
            return "Pekerjaan ini bukan untuk profesimu."
        if task["duty"] and not rp._onduty(ch):
            return "Kamu sedang tidak bertugas."
    return ""


def _public(run, now):
    return {"id": run["id"], "label": run["label"], "startedAt": run["startedAt"],
            "endsAt": run["endsAt"], "cancellable": True, "ready": int(now * 1000) >= run["endsAt"]}


def _run_of(src, ch):
    run = _RUNS.get(src)
    if run and run["char"] != ch["id"]:   # the player switched character
        _RUNS.pop(src, None)
        return None
    return run


def progress(src, ch, now):
    """The `progress` field of the HUD: the current run or None."""
    with _LOCK:
        run = _run_of(int(src), ch)
        return _public(run, now) if run else None


def available(src, ch, now):
    """Tasks this character could start right now, for the HUD list."""
    with _LOCK:
        if _down(ch) or _run_of(int(src), ch):
            return []
        return [{"id": tid, "label": t["label"], "seconds": t["seconds"], "pay": t["pay"]}
                for tid, t in TASKS.items()
                if not _refusal(t, ch) and now >= _READY_AT.get((ch["id"], tid), 0)]


def drop(src):
    """Forget the run of a player who left. Nobody is there to be told."""
    with _LOCK:
        return _RUNS.pop(int(src), None)


def drop_missing(live_sources):
    with _LOCK:
        for src in [s for s in _RUNS if s not in live_sources]:
            _RUNS.pop(src, None)


def _strayed(src, run, ctx):
    """True when a fresh live position proves the player walked away.

    Without a fresh position there is nothing to judge, so nothing is enforced.
    """
    if not ctx["cfg"].get("jobs_leash", DEFAULTS["jobs_leash"]):
        return False
    pos = ctx["live_position"](src)
    if not pos:
        return False
    here = tuple(float(pos.get(k) or 0) for k in ("x", "y", "z"))
    if run["origin"] is None:
        run["origin"] = here
        return False
    return math.dist(run["origin"], here) > TASKS[run["task"]]["leash"]


def _abort(src, run, reason, ctx):
    _RUNS.pop(src, None)
    ctx["publish"]("nusabay:jobProgress", src, {"progress": None, "runId": run["id"], "reason": reason}, 0)
    ctx["notify"](src, "Pekerjaan dibatalkan: " + reason, run["label"], "warning")


def interrupt(src, ch, reason, ctx):
    """Cancel the running task, if any, for something that happened to the player."""
    with _LOCK:
        run = _run_of(int(src), ch)
        if run:
            _abort(int(src), run, reason, ctx)
        return bool(run)


def _stop_reason(src, run, ch, ctx):
    if _down(ch):
        return "kamu tidak sadarkan diri."
    if _strayed(src, run, ctx):
        return "kamu terlalu jauh dari lokasi kerja."
    return ""


def check(src, ch, ctx):
    """Background check: cancels the run of a player who went down or left the site."""
    src = int(src)
    with _LOCK:
        run = _run_of(src, ch)
        reason = _stop_reason(src, run, ch, ctx) if run else ""
        if reason:
            _abort(src, run, reason, ctx)
        return bool(reason)


def apply(source, ch, payload, ctx):
    """Execute job.start / job.cancel / job.claim for one character."""
    src = int(source or 0)
    action = payload.get("action")
    with _LOCK:
        if action == "job.start":
            return _start(src, ch, payload, ctx)
        if action == "job.cancel":
            return _cancel(src, ch, payload, ctx)
        if action == "job.claim":
            return _claim(src, ch, payload, ctx)
    raise ValueError("Aksi pekerjaan tidak dikenal.")


def _start(src, ch, payload, ctx):
    tid = str(payload.get("task") or "")
    task = TASKS.get(tid)
    if not task:
        raise ValueError("Pekerjaan tidak dikenal.")
    if _down(ch):
        raise ValueError("Kamu tidak bisa bekerja saat tidak sadarkan diri.")
    refusal = _refusal(task, ch)
    if refusal:
        raise PermissionError(refusal)
    if _run_of(src, ch):
        raise ValueError("Selesaikan pekerjaan yang sedang berjalan dulu.")
    now = ctx["now"]()
    wait = _READY_AT.get((ch["id"], tid), 0) - now
    if wait > 0:
        raise ValueError("Pekerjaan ini baru bisa diambil lagi dalam %d detik." % math.ceil(wait))
    cap = int(ctx["cfg"].get("jobs_hourly_cap", DEFAULTS["jobs_hourly_cap"]))
    if cap > 0 and ctx["db"].job_earned(ch["id"], int(now) - 3600) + task["pay"] > cap:
        raise ValueError("Upah kerjamu sudah mencapai batas %s per jam. Coba lagi nanti." % _money(cap))
    pos = ctx["live_position"](src)
    started = int(now * 1000)
    run = {
        "id": secrets.token_hex(8), "task": tid, "label": task["label"], "char": ch["id"], "pay": task["pay"],
        "startedAt": started, "endsAt": started + task["seconds"] * 1000,
        "origin": tuple(float(pos.get(k) or 0) for k in ("x", "y", "z")) if pos else None,
    }
    _RUNS[src] = run
    out = _public(run, now)
    ctx["publish"]("nusabay:jobProgress", src, {"progress": out, "runId": run["id"], "reason": "started"}, 0)
    return {"ok": True, "task": tid, "progress": out}


def _cancel(src, ch, payload, ctx):
    run = _run_of(src, ch)
    wanted = str(payload.get("runId") or "")
    if not run or (wanted and wanted != run["id"]):
        raise ValueError("Pekerjaan tidak ditemukan atau sudah selesai.")
    _RUNS.pop(src, None)
    ctx["publish"]("nusabay:jobProgress", src, {"progress": None, "runId": run["id"], "reason": "cancelled"}, 0)
    return {"ok": True, "runId": run["id"], "progress": None}


def _paid(run_id, task, tx):
    return {"ok": True, "runId": run_id, "task": task, "pay": tx["pay"], "account": "cash",
            "money": tx["money"], "duplicate": tx["duplicate"], "progress": None}


def _claim(src, ch, payload, ctx):
    run_id = str(payload.get("runId") or "")
    if not re.fullmatch(r"[0-9a-f]{16}", run_id):
        raise ValueError("Pekerjaan tidak ditemukan atau sudah dibatalkan.")
    run = _run_of(src, ch)
    if not run or run["id"] != run_id:
        # A retry after a lost reply gets the same answer, never a second pay.
        old = ctx["db"].job_payment(ch["id"], "job:" + run_id)
        if old:
            return _paid(run_id, old["task"], old)
        raise ValueError("Pekerjaan tidak ditemukan atau sudah dibatalkan.")
    reason = _stop_reason(src, run, ch, ctx)
    if reason:
        _abort(src, run, reason, ctx)
        raise ValueError("Pekerjaan dibatalkan: " + reason)
    now = ctx["now"]()
    left = run["endsAt"] - int(now * 1000)
    if left > 0:
        raise ValueError("Pekerjaan belum selesai. Tunggu %d detik lagi." % math.ceil(left / 1000))
    task = TASKS[run["task"]]
    refusal = _refusal(task, ch)
    if refusal:
        raise PermissionError(refusal)

    tx = ctx["db"].pay_job(ch["id"], run["task"], run["pay"], "job:" + run_id)
    _RUNS.pop(src, None)
    _READY_AT[(ch["id"], run["task"])] = now + task["cooldown"]
    if not tx["duplicate"]:
        ctx["db"].audit(ch["citizenid"], "job", "claim", run["task"], {"pay": tx["pay"], "ref": "job:" + run_id})
        money = {"account": "cash", "delta": tx["pay"], "money": tx["money"]}
        ctx["publish"]("QBCore:Client:OnMoneyChange", src, money, 0)
        ctx["publish"]("nusabay:money", src, dict(money), 0)
        ctx["publish"]("nusabay:jobProgress", src, {"progress": None, "runId": run_id, "reason": "claimed"}, 0)
        ctx["notify"](src, "Upah %s sudah masuk ke dompetmu." % _money(tx["pay"]), run["label"], "money")
    return _paid(run_id, run["task"], tx)
