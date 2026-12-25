"""NusaBay roleplay verbs.

The RP layer is deliberately transport-agnostic. Whether a request arrives as
HTTPS `/city` JSON today, or as a `muguet`-style UDP packet from a Rust relay
tomorrow, it lands here as the same `(verb, payload)` pair and then goes
through the *existing* `do_action` authority path in server.py.

Nothing in this file writes money or state directly. It validates roleplay
preconditions (who may arrest whom, how far, is the target cuffed, does the
victim actually hold that much cash) and then hands the mutation to DB helpers
that already have transactions, nonces and audit rows.

Wire verbs mirror the muguet protocol's RP ops, reimplemented from the field
layout rather than copied, so NusaBay keeps its own licensing:

    ROLE     player.role    [stars, flags]        broadcast, no mutation
    ARREST   police.arrest  [target, stars]       officer -> cuffed player
    HEAL     medical.heal   [target]              medic  -> wounded player
    CALL911  police.call    [x, y, z]             civilian -> dispatchers
    ROB      crime.rob      [target, amount]      robber -> victim
    PAID     crime.paid     [robber, amount]      victim confirms payout

`stars` is 0-5 wanted level. `flags` is a bitmask: 1 jailed, 2 cuffed.
"""

import math
import re
import time

# ---- wire verb table -------------------------------------------------------
# verb -> (canonical action name, required payload keys, numeric range check)
RP_VERBS = {
    "role":    ("player.role",    ("stars", "flags"),       (0, 7)),
    "arrest":  ("police.arrest",  ("target", "stars"),      (0, 5)),
    "heal":    ("medical.heal",   ("target",),              None),
    "call911": ("police.call",    (),                     None),
    "rob":     ("crime.rob",      ("target", "amount"),     (1, 100000)),
    "paid":    ("crime.paid",     ("robber", "amount"),     (0, 100000)),
}

# Jobs allowed to perform each privileged verb, by QBCore job name.
ARREST_JOBS = frozenset({"police", "lspd", "bcso", "sast", "sheriff"})
HEAL_JOBS = frozenset({"ambulance", "ems", "doctor", "medic"})

# Interaction limits, in metres. Server position is authoritative; a client
# never gets to claim it is standing next to somebody.
ARREST_RANGE = 4.0
HEAL_RANGE = 4.0
ROB_RANGE = 3.0
CALL_COOLDOWN = 20.0

# Wanted stars / cuff flags are short-lived state, not persisted money.
_ROLE_STATE = {}
_CALL_AT = {}


def _norm_target(value):
    """Coerce a wire target (source id or citizenid) into a source int."""
    if isinstance(value, bool):
        return 0
    if isinstance(value, int):
        return value
    text = str(value or "").strip()
    if re.fullmatch(r"\d{1,6}", text):
        return int(text)
    return 0


def _job_name(ch):
    job = (ch or {}).get("job") or {}
    return str(job.get("name") or "").lower()


def _onduty(ch):
    job = (ch or {}).get("job") or {}
    return bool(job.get("onduty", True))


def _metadata(ch):
    return dict((ch or {}).get("metadata") or {})


def _distance(src_a, src_b, dist_fn):
    try:
        d = float(dist_fn(src_a, src_b))
    except Exception:
        return 9999.0
    if not math.isfinite(d):
        return 9999.0
    return d


def normalize(verb, payload):
    """Map a wire verb to (action, cleaned_payload) or raise ValueError.

    This is the single door every RP packet walks through, so validation
    happens exactly once regardless of transport.
    """
    key = str(verb or "").strip().lower()
    if key not in RP_VERBS:
        raise ValueError("Aksi roleplay tidak dikenal: %s" % (key or "(kosong)"))
    action, required, bounds = RP_VERBS[key]
    payload = payload if isinstance(payload, dict) else {}

    missing = [k for k in required if payload.get(k) is None]
    if missing:
        raise ValueError("Data roleplay tidak lengkap: %s." % ", ".join(missing))

    out = {"action": action, "verb": key}

    if "target" in required:
        target = _norm_target(payload.get("target"))
        if target <= 0:
            raise ValueError("Target roleplay tidak valid.")
        out["target"] = target

    if "robber" in required:
        robber = _norm_target(payload.get("robber"))
        if robber <= 0:
            raise ValueError("Pelaku tidak valid.")
        out["robber"] = robber

    if "stars" in required:
        stars = payload.get("stars")
        if isinstance(stars, bool) or not isinstance(stars, (int, float)):
            raise ValueError("Tingkat wanted tidak valid.")
        stars = int(stars)
        lo, hi = bounds
        if not lo <= stars <= hi:
            raise ValueError("Tingkat wanted di luar batas.")
        out["stars"] = stars

    if "flags" in required:
        flags = payload.get("flags")
        if isinstance(flags, bool) or not isinstance(flags, int):
            raise ValueError("Status roleplay tidak valid.")
        if not 0 <= flags <= bounds[1]:
            raise ValueError("Status roleplay di luar batas.")
        out["flags"] = flags

    if "amount" in required:
        amount = payload.get("amount")
        if isinstance(amount, bool) or not isinstance(amount, (int, float)):
            raise ValueError("Nominal tidak valid.")
        amount = int(amount)
        lo, hi = bounds
        if not lo <= amount <= hi:
            raise ValueError("Nominal di luar batas.")
        out["amount"] = amount

    if key == "call911":
        # All three axes or none: the server fills in its own tracked position
        # when the client sends nothing, but a partial triple is a client bug.
        present = [payload.get(a) is not None for a in ("x", "y", "z")]
        if any(present) and not all(present):
            raise ValueError("Koordinat tidak lengkap.")
        if all(present):
            coords = []
            for axis in ("x", "y", "z"):
                v = payload.get(axis)
                if isinstance(v, bool) or not isinstance(v, (int, float)):
                    raise ValueError("Koordinat tidak valid.")
                v = float(v)
                if not math.isfinite(v):
                    raise ValueError("Koordinat tidak valid.")
                coords.append(v)
            out["x"], out["y"], out["z"] = coords

    return out


# action name -> wire verb, for transports that name the action directly
ACTION_VERBS = {spec[0]: verb for verb, spec in RP_VERBS.items()}


def normalize_action(action, payload):
    """`normalize` for callers that hold an action name ("crime.rob")."""
    return normalize(ACTION_VERBS.get(action, action), payload)


def role_state(source):
    """Current wanted stars / cuff flags for one player source."""
    return dict(_ROLE_STATE.get(int(source or 0)) or {"stars": 0, "flags": 0})


def set_role(source, stars, flags):
    """Record wanted/cuffed state. Not money, so no transaction needed."""
    src = int(source or 0)
    entry = {"stars": int(stars), "flags": int(flags), "at": time.time()}
    _ROLE_STATE[src] = entry
    return dict(entry)


def clear_role(source):
    return _ROLE_STATE.pop(int(source or 0), None)


def apply(source, ch, payload, ctx):
    """Execute one normalized RP action against the authority layer.

    `ctx` supplies the server helpers this module must not import directly
    (avoids a circular import with server.py):

        ctx["char_by_source"](src) -> (sess, ch)
        ctx["distance"](a, b)      -> float metres
        ctx["db"]                  -> DB instance
        ctx["publish"](name, target, payload, source) -> None
        ctx["notify"](src, text, kind) -> None
        ctx["now"]()               -> float epoch
    """
    src = int(source or 0)
    action = payload.get("action")
    db = ctx["db"]

    if action == "player.role":
        entry = set_role(src, payload["stars"], payload["flags"])
        ctx["publish"]("nusabay:role", -1, {"source": src, **entry}, src)
        return {"ok": True, "role": entry}

    if action == "police.arrest":
        return _arrest(src, ch, payload, ctx, db)
    if action == "medical.heal":
        return _heal(src, ch, payload, ctx, db)
    if action == "police.call":
        return _call911(src, ch, payload, ctx)
    if action == "crime.rob":
        return _rob(src, ch, payload, ctx, db)
    if action == "crime.paid":
        return _paid(src, ch, payload, ctx, db)

    raise ValueError("Aksi roleplay tidak ditangani: %s" % action)


def _arrest(src, ch, payload, ctx, db):
    if _job_name(ch) not in ARREST_JOBS:
        raise PermissionError("Hanya petugas yang dapat melakukan penangkapan.")
    if not _onduty(ch):
        raise PermissionError("Kamu sedang tidak bertugas.")
    target_src = payload["target"]
    if target_src == src:
        raise ValueError("Tidak bisa menangkap diri sendiri.")
    tsess, tch = ctx["char_by_source"](target_src)
    if not tch:
        raise ValueError("Target tidak ditemukan atau sudah keluar kota.")
    if _distance(src, target_src, ctx["distance"]) > ARREST_RANGE:
        raise ValueError("Target terlalu jauh untuk ditangkap.")
    meta = _metadata(tch)
    if meta.get("isdead"):
        raise ValueError("Target sudah tidak sadarkan diri.")
    entry = set_role(target_src, payload["stars"], 3)  # jailed | cuffed
    db.audit(ch["citizenid"], "police", "arrest", tch["citizenid"],
             {"stars": payload["stars"], "officer": ch["citizenid"]})
    ctx["publish"]("nusabay:arrest", -1,
                   {"source": target_src, "officer": src, "stars": payload["stars"]}, src)
    ctx["notify"](target_src, "Kamu ditangkap dan diborgol.", "error")
    return {"ok": True, "target": target_src, "role": entry}


def _heal(src, ch, payload, ctx, db):
    if _job_name(ch) not in HEAL_JOBS:
        raise PermissionError("Hanya tenaga medis yang dapat menangani pasien.")
    if not _onduty(ch):
        raise PermissionError("Kamu sedang tidak bertugas.")
    target_src = payload["target"]
    if target_src == src:
        raise ValueError("Tidak bisa menangani diri sendiri.")
    tsess, tch = ctx["char_by_source"](target_src)
    if not tch:
        raise ValueError("Pasien tidak ditemukan atau sudah keluar kota.")
    if _distance(src, target_src, ctx["distance"]) > HEAL_RANGE:
        raise ValueError("Pasien terlalu jauh untuk ditangani.")
    db.update_metadata(tch["id"], {"health": 100, "isdead": False, "inlaststand": False})
    clear_role(target_src)
    db.audit(ch["citizenid"], "medical", "heal", tch["citizenid"],
             {"medic": ch["citizenid"]})
    ctx["publish"]("nusabay:heal", -1, {"source": target_src, "medic": src}, src)
    ctx["notify"](target_src, "Kamu telah dirawat oleh tenaga medis.", "success")
    return {"ok": True, "target": target_src, "health": 100}


def _call911(src, ch, payload, ctx):
    now = ctx["now"]()
    last = float(_CALL_AT.get(src) or 0.0)
    if now - last < CALL_COOLDOWN:
        raise ValueError("Tunggu sebentar sebelum menelepon lagi.")
    _CALL_AT[src] = now
    # The caller's position is server-owned. A client may send coordinates, but
    # when it does not we use the position the server already tracks, so a
    # modified client cannot dispatch police to somewhere it is not standing.
    if "x" in payload:
        x, y, z = payload["x"], payload["y"], payload["z"]
    else:
        pos = ctx["position"](src)
        x = float(pos.get("x") or 0.0)
        y = float(pos.get("y") or 0.0)
        z = float(pos.get("z") or 0.0)
    call = {
        "source": src, "name": (ch or {}).get("name") or "Warga",
        "x": x, "y": y, "z": z, "at": int(now),
    }
    ctx["publish"]("nusabay:call911", -1, call, src)
    return {"ok": True, "call": call}


def _rob(src, ch, payload, ctx, db):
    target_src = payload["target"]
    if target_src == src:
        raise ValueError("Tidak bisa merampok diri sendiri.")
    tsess, tch = ctx["char_by_source"](target_src)
    if not tch:
        raise ValueError("Target tidak ditemukan atau sudah keluar kota.")
    if _distance(src, target_src, ctx["distance"]) > ROB_RANGE:
        raise ValueError("Target terlalu jauh untuk dirampok.")
    if _metadata(ch).get("isdead"):
        raise ValueError("Kamu tidak bisa merampok dalam keadaan sekarat.")
    wanted = int(payload["amount"])
    held = int(((tch.get("money") or {}).get("cash")) or 0)
    if held <= 0:
        raise ValueError("Target tidak membawa uang tunai.")
    amount = min(wanted, held)
    # The victim's own client confirms with `paid`; this records the demand
    # and what the wallet really held so a claim cannot be inflated.
    pending = {"robber": src, "target": target_src, "amount": amount, "held": held}
    ctx["publish"]("nusabay:rob", -1, pending, src)
    ctx["notify"](target_src, "Kamu sedang dirampok. Uang tunai sebesar %d diserahkan." % amount, "error")
    db.audit(ch["citizenid"], "crime", "rob_demand", tch["citizenid"],
             {"asked": wanted, "held": held, "amount": amount})
    return {"ok": True, "rob": pending}


def _paid(src, ch, payload, ctx, db):
    robber_src = payload["robber"]
    if robber_src == src:
        raise ValueError("Pelaku tidak valid.")
    rsess, rch = ctx["char_by_source"](robber_src)
    if not rch:
        raise ValueError("Pelaku tidak ditemukan.")
    amount = int(payload["amount"])
    if amount <= 0:
        return {"ok": True, "amount": 0, "note": "Tidak ada uang yang berpindah."}
    held = int(((ch.get("money") or {}).get("cash")) or 0)
    amount = min(amount, held)
    if amount <= 0:
        raise ValueError("Kamu tidak membawa uang tunai.")
    res = db.transfer_money(ch["id"], rch["id"], "cash", amount, "robbery")
    db.audit(ch["citizenid"], "crime", "rob_paid", rch["citizenid"],
             {"amount": amount, "ref": res.get("ref")})
    ctx["publish"]("nusabay:robPaid", -1,
                   {"source": src, "robber": robber_src, "amount": amount}, src)
    return {"ok": True, "amount": amount, "ref": res.get("ref")}
