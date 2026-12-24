#!/usr/bin/env python3
"""Admin panel backend.

The panel is a WebView app like `phone` and `inventory`: HTML/CSS/JS on disk,
served at `/api/game-account/ui/file/admin/...`, overridable through the same
`/api/store/admin/ui/admin` route the other apps use.

Every action here is gated by `is_admin_profile` in `server.do_action`, so a
non-admin session cannot reach it even if it crafts the JSON by hand. The panel
never mutates money, jobs or items directly -- it calls the same helpers the
game already uses (DB.money_change, DB.set_job, send_notification, kick_source),
so the audit trail is identical to a console command.

Actions:
    admin.state      read-only snapshot: online players, jobs, recent flags
    admin.players    list online players with source, name, job, position
    admin.kick       kick a source
    admin.ban        ban by discord or source
    admin.unban      lift a ban
    admin.setjob     set job/grade
    admin.money      grant or deduct money (audited)
    admin.item       grant an item
    admin.tp         teleport a player
    admin.notify     notify one player or everyone
    admin.announce   broadcast announcement
    admin.weather    set weather
    admin.time       set clock hour
    admin.revive     revive a player
    admin.flags      recent anticheat flags
"""

import time

MAX_MONEY = 10_000_000
WEATHERS = ("EXTRASUNNY", "CLEAR", "CLOUDS", "OVERCAST", "RAIN", "CLEARING",
            "THUNDER", "SMOG", "FOGGY", "XMAS", "SNOWLIGHT", "BLIZZARD", "HALLOWEEN")


def _int(value, default=None, lo=None, hi=None):
    try:
        n = int(value)
    except (TypeError, ValueError):
        if default is None:
            raise ValueError("Angka tidak valid.")
        return default
    if lo is not None and n < lo:
        raise ValueError("Nilai terlalu kecil.")
    if hi is not None and n > hi:
        raise ValueError("Nilai terlalu besar.")
    return n


def _str(value, limit=200):
    return str(value or "").strip()[:limit]


def _players(ctx):
    """Online players as the panel shows them."""
    out = []
    for sess in ctx["active_sessions"](10 ** 9):
        if sess.get("state") != "active":
            continue
        ch = ctx["session_char"](sess)
        if not ch:
            continue
        pos = ctx["position"](int(sess["source"]))
        job = ch.get("job") or {}
        out.append({
            "id": int(sess["source"]),
            "name": ch.get("name") or "",
            "citizenid": ch.get("citizenid") or "",
            "job": job.get("name") or "unemployed",
            "grade": (job.get("grade") or {}).get("level", 0),
            "onduty": bool(job.get("onduty")),
            "x": round(float(pos.get("x") or 0), 1),
            "y": round(float(pos.get("y") or 0), 1),
            "z": round(float(pos.get("z") or 0), 1),
            "health": (ch.get("metadata") or {}).get("health", 100),
            "cash": (ch.get("money") or {}).get("cash", 0),
        })
    out.sort(key=lambda p: p["id"])
    return out


def state(ctx, src, ch, payload):
    players = _players(ctx)
    return {
        "ok": True,
        "you": {"id": src, "name": (ch or {}).get("name") or ""},
        "online": len(players),
        "maxPlayers": int(ctx["max_players"]()),
        "players": players,
        "jobs": ctx["jobs"](),
        "items": ctx["items"](),
        "weathers": list(WEATHERS),
        "weather": ctx["world"]().get("weather") or "CLEAR",
        "hour": int(ctx["world"]().get("time") or 0) // 60,
        "minute": int(ctx["world"]().get("time") or 0) % 60,
        "spawns": ctx["spawns"](),
        "flags": ctx["flags"](25),
        "at": int(time.time()),
    }


def players(ctx, src, ch, payload):
    return {"ok": True, "players": _players(ctx)}


def _target_char(ctx, source):
    source = _int(source, lo=1)
    sess, target = ctx["char_by_source"](source)
    if not target:
        raise ValueError("Pemain tidak ditemukan.")
    return source, sess, target


def kick(ctx, src, ch, payload):
    source, sess, target = _target_char(ctx, payload.get("target"))
    reason = _str(payload.get("reason"), 200) or "Dikeluarkan admin"
    ok = ctx["kick"](source, reason, (ch or {}).get("name"))
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "kick", source,
                 {"reason": reason})
    return {"ok": bool(ok), "target": source, "reason": reason}


def ban(ctx, src, ch, payload):
    who = payload.get("target")
    reason = _str(payload.get("reason"), 200) or "pelanggaran"
    hours = _int(payload.get("hours"), default=0, lo=0, hi=24 * 365)
    if isinstance(who, str) and who.isdigit():
        sess = ctx["find_session"](int(who))
        if sess:
            who = sess.get("discord") or who
    who = _str(who, 64)
    if not who:
        raise ValueError("Target wajib diisi.")
    res = ctx["ban"](who, reason, hours, (ch or {}).get("name"))
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "ban", who,
                 {"reason": reason, "hours": hours})
    return {"ok": True, "ban": res}


def unban(ctx, src, ch, payload):
    who = _str(payload.get("target"), 64)
    if not who:
        raise ValueError("Target wajib diisi.")
    ok = ctx["unban"](who)
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "unban", who, {})
    return {"ok": bool(ok), "target": who}


def setjob(ctx, src, ch, payload):
    source, sess, target = _target_char(ctx, payload.get("target"))
    job = _str(payload.get("job"), 40)
    if not job:
        raise ValueError("Job wajib diisi.")
    grade = _int(payload.get("grade"), default=0, lo=0, hi=10)
    result = ctx["set_job"](target["id"], job, grade)
    if sess:
        ctx["publish"]("QBCore:Client:OnJobUpdate", int(sess["source"]), result)
        ctx["lua_emit"]("QBCore:Server:OnJobUpdate", [int(sess["source"]), result],
                        int(sess["source"]))
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "setjob", source,
                 {"job": job, "grade": grade})
    return {"ok": True, "target": source, "job": result}


def money(ctx, src, ch, payload):
    source, sess, target = _target_char(ctx, payload.get("target"))
    account = _str(payload.get("account"), 16) or "cash"
    if account not in ("cash", "bank", "crypto"):
        raise ValueError("Akun tidak dikenal.")
    amount = _int(payload.get("amount"), lo=-MAX_MONEY, hi=MAX_MONEY)
    if amount == 0:
        raise ValueError("Nominal tidak boleh nol.")
    res = ctx["money_change"](target["id"], account, amount, "admin_grant",
                              str(src), "admin")
    ctx["notify"](source, "%s %s: %s" % ("Diberi" if amount > 0 else "Ditarik", account,
                                         abs(amount)), kind="money", important=True)
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "money", source,
                 {"account": account, "amount": amount})
    return {"ok": True, "target": source, "account": account, "amount": amount, "money": res}


def item(ctx, src, ch, payload):
    source, sess, target = _target_char(ctx, payload.get("target"))
    name = _str(payload.get("item"), 60)
    if not name:
        raise ValueError("Item wajib diisi.")
    qty = _int(payload.get("qty"), default=1, lo=1, hi=999)
    res = ctx["add_item"](target["id"], name, qty)
    ctx["notify"](source, "Diterima %dx %s" % (qty, name), kind="item", important=True)
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "item", source,
                 {"item": name, "qty": qty})
    return {"ok": True, "target": source, "item": name, "qty": qty, "result": res}


def tp(ctx, src, ch, payload):
    source, sess, target = _target_char(ctx, payload.get("target"))
    dest = payload.get("spawn")
    if dest:
        point = ctx["spawn_point"](dest)
        if not point:
            raise ValueError("Titik spawn tidak dikenal.")
        x, y, z = point["x"], point["y"], point["z"]
    else:
        x = _int(payload.get("x"), lo=-10000, hi=10000)
        y = _int(payload.get("y"), lo=-10000, hi=10000)
        z = _int(payload.get("z"), lo=-1000, hi=5000)
    ctx["set_position"](source, x, y, z)
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "tp", source,
                 {"x": x, "y": y, "z": z})
    return {"ok": True, "target": source, "x": x, "y": y, "z": z}


def notify(ctx, src, ch, payload):
    text = _str(payload.get("text") or payload.get("message"), 300)
    if not text:
        raise ValueError("Teks wajib diisi.")
    target = payload.get("target", -1)
    if target in (None, "", "all", -1):
        target = -1
    else:
        target = _int(target, lo=1)
    kind = _str(payload.get("kind"), 16) or "info"
    title = _str(payload.get("title"), 60)
    ev = ctx["notify"](target, text, title=title, kind=kind,
                       important=bool(payload.get("important")))
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "notify", target,
                 {"text": text, "kind": kind})
    return {"ok": True, "target": target, "id": (ev or {}).get("id") if isinstance(ev, dict) else None}


def announce(ctx, src, ch, payload):
    text = _str(payload.get("text") or payload.get("message"), 300)
    if not text:
        raise ValueError("Teks wajib diisi.")
    ctx["publish"]("nusabay:announce", -1, {"text": text, "kind": "announce"}, important=True)
    ev = ctx["notify"](-1, text, title="Pengumuman", kind="announce", important=True)
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "announce", -1,
                 {"text": text})
    return {"ok": True, "id": (ev or {}).get("id") if isinstance(ev, dict) else None}


def weather(ctx, src, ch, payload):
    name = _str(payload.get("weather"), 24).upper()
    if name not in WEATHERS:
        raise ValueError("Cuaca tidak dikenal.")
    ctx["set_world"]("weather", name)
    ctx["publish"]("nusabay:world", -1, {"weather": name}, important=True)
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "weather", -1,
                 {"weather": name})
    return {"ok": True, "weather": name}


def clock(ctx, src, ch, payload):
    hour = _int(payload.get("hour"), lo=0, hi=23)
    minute = _int(payload.get("minute"), default=0, lo=0, hi=59)
    ctx["set_world"]("hour", hour)
    ctx["set_world"]("minute", minute)
    ctx["publish"]("nusabay:world", -1, {"hour": hour, "minute": minute}, important=True)
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "time", -1,
                 {"hour": hour, "minute": minute})
    return {"ok": True, "hour": hour, "minute": minute}


def revive(ctx, src, ch, payload):
    source, sess, target = _target_char(ctx, payload.get("target"))
    ctx["update_metadata"](target["id"], {"health": 100, "isdead": False,
                                          "inlaststand": False})
    ctx["publish"]("nusabay:revive", source, {"source": source}, important=True)
    ctx["audit"]((ch or {}).get("citizenid") or str(src), "admin", "revive", source, {})
    return {"ok": True, "target": source}


def flags(ctx, src, ch, payload):
    return {"ok": True, "flags": ctx["flags"](50)}


def theme(ctx, src, ch, payload):
    """Read or patch the global UI theme document.

    No payload keys (or `{}`) is a read. Any of `enabled`, `colors`, `css`, `js`,
    `htmlOverrides` is merged into the stored document; `reset: true` restores
    the default. The write itself is audited by `theme_write`.
    """
    payload = payload if isinstance(payload, dict) else {}
    keys = [k for k in ("enabled", "colors", "css", "js", "htmlOverrides", "reset") if k in payload]
    if not keys:
        return {"ok": True, "theme": ctx["theme_read"]()}
    doc = ctx["theme_write"]({k: payload[k] for k in keys})
    ctx["publish"]("nusabay:uiUpdated", -1, {"revision": "", "app": "theme"}, important=True)
    return {"ok": True, "theme": doc}


ACTIONS = {
    "admin.state": state,
    "admin.players": players,
    "admin.kick": kick,
    "admin.ban": ban,
    "admin.unban": unban,
    "admin.setjob": setjob,
    "admin.money": money,
    "admin.item": item,
    "admin.tp": tp,
    "admin.notify": notify,
    "admin.announce": announce,
    "admin.weather": weather,
    "admin.time": clock,
    "admin.revive": revive,
    "admin.flags": flags,
    "admin.theme": theme,
}
