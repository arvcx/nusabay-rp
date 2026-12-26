#!/usr/bin/env python3
"""NusaBay Roleplay server (FiveM-style core, stdlib + SQLite + Lua 5.4).

HTTP API + Discord OAuth + hidden resource/mod/UI distribution + event gateway
+ UDP P2P protocol + server-authoritative QBCore/economy/vehicle/voice/fuel.
"""
import argparse
import base64
import glob
import hashlib
import io
import json
import math
import os
import re
import secrets
import shutil
import socket
import struct
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote

ROOT = Path(__file__).resolve().parent
import store_api
import db as dbmod
import gameplay
import rp as rpmod
import needs as needsmod
import jobs as jobsmod
import stores as storesmod
import zones as zonesmod
import sync as syncmod
import p2p_wire
import admin_panel
import creator as creatormod
import pedlook
import interact as interactmod

STORE = store_api.Store(ROOT)
DB = dbmod.Database(ROOT)
CFG = {
    "host": "127.0.0.1", "resource_host": "127.0.0.1", "port": 80, "max_players": 64,
    "udp_port": 49625, "voice_port": 0, "voice_host": "", "voice_sample_rate": 16000, "voice_frame_ms": 20,
    "fuel_price": 20.0, "fuel_consumption_per_km": 0.08,
    "voice_whisper": 3.0, "voice_normal": 10.0, "voice_shout": 25.0,
    "minute_seconds": 2.0,      # real seconds per game minute, 2 like GTA Online
    # 1: phones join the shared room on UDP 49625. With 0 a phone hosts its own room,
    # where the engine keeps every control except pause disabled.
    "p2p_join": 1.0,
    # 1: every phone hosts a GTA room of its own and the server shares players (sync.py),
    # which is what lets one server hold hundreds. 0: one GTA room for everyone, which
    # GTA itself caps at 32 and puts on one phone.
    "p2p_solo": 1.0,
    "sync_hz": 10.0, "sync_radius": 400.0, "sync_cap": 32.0,
    # Ambient life GTA spawns by itself, 0..1 (0 = none, like a FiveM city). Phones
    # apply it every game frame and read changes from /hud, so `set` works live.
    "npc_peds": 0.0, "npc_cars": 0.0, "npc_cops": 0.0,
    **needsmod.DEFAULTS, **jobsmod.DEFAULTS,
}
# Numbers nusabay.cfg may change with `set <key> <value>`.
CFG_TUNABLE = frozenset(needsmod.DEFAULTS) | frozenset(jobsmod.DEFAULTS) | {"minute_seconds", "p2p_join", "p2p_solo", "sync_hz", "sync_radius", "sync_cap",
                                                                                        "npc_peds", "npc_cars", "npc_cops"}
NEEDS = needsmod.Tracker()
CDN_BASE = os.environ.get("NUSABAY_CDN_BASE", "https://cdn.growtopia.loc.cc").rstrip("/")
PENDING = {}
LOCK = threading.Lock()
QB_LOCK = DB.lock
LOG_LOCK = threading.Lock()
LOG_FILE = ROOT / "nusabay.log"
STARTED_AT = int(time.time())

REVISION = hashlib.sha256(b"5iveind-local-revision-v2").hexdigest()
PACK_ID = hashlib.sha256(b"5iveind-local-pack-v1").hexdigest()
PACK_KEY = "resource-pack.zip"
HOOK_KEY = "GTAV-ScriptHook-Pack.zip"
HOOK_PACK_ID = hashlib.sha256(b"nusabay-scripthook-ios-8.0.33").hexdigest()
SHADER_KEY = "metal-shaders.zip"
SHADER_PACK_ID = hashlib.sha256(b"nusabay-metal-shaders-ios-v1").hexdigest()
SHADER_FILE = ROOT / SHADER_KEY
PACK_PARTS_DIR = ROOT / ".pack_parts"
PACK_SPLIT_VERSION = "split-v4"
PACK_PARTS_LOCK = threading.RLock()
PACK_PARTS_INDEX = {"sig": None, "map": {}}
_FILE_META = {}
_FILE_META_LOCK = threading.Lock()
UA = "NusaBay/2.0"
SERVER_CODE = "NVSABAYRP001"
SERVER_NAME = "NusaBay Roleplay"
MAGIC = 0x32C7148F

EVENT_BUS = gameplay.EventBus()
VOICE = gameplay.VoiceSystem()
VOICE._ranges = gameplay.VOICE_RANGES
ANTICHEAT = gameplay.AntiCheat(DB, CFG)
LUA = None
DROPS = {}
DROPS_LOCK = threading.Lock()
WORLD = {"weather": "CLEAR", "time": 12 * 60, "blackout": False, "bucket_default": 0}
SERVER_LOCK = threading.RLock()
STATS = {"events_in": 0, "events_out": 0, "actions": 0, "errors": 0, "lua_errors": 0,
         "voice_rx": 0, "voice_tx": 0, "voice_drop": 0}
UI_APPS = ("phone", "inventory", "radio", "speedometer", "admin")
UI_DEFAULT_DIRS = {
    "phone": ROOT / "resources" / "roleplay-loading" / "city" / "phone",
    "inventory": ROOT / "resources" / "roleplay-loading" / "city" / "inventory",
    "radio": ROOT / "resources" / "roleplay-loading" / "city" / "radio",
    "speedometer": ROOT / "resources" / "roleplay-loading" / "city" / "speedometer",
    "admin": ROOT / "resources" / "roleplay-loading" / "city" / "admin",
}
UI_OVERRIDE_DIR = ROOT / "ui-overrides"
MODS_STORE_DIR = ROOT / "mods_store"

QB_JOBS = DB.list_jobs()
QB_ITEMS = DB.list_item_defs()
SHOP_CATALOG = {
    "water": {"price": 10, "label": "Air Mineral"},
    "juice": {"price": 15, "label": "Jus"},
    "bread": {"price": 20, "label": "Roti"},
    "sandwich": {"price": 25, "label": "Sandwich"},
    "tosti": {"price": 30, "label": "Tosti"},
    "meal": {"price": 45, "label": "Makanan"},
    "bandage": {"price": 50, "label": "Perban"},
    "lockpick": {"price": 100, "label": "Lockpick"},
    "phone": {"price": 500, "label": "Ponsel"},
    "radio": {"price": 350, "label": "HT"},
    "driver_license": {"price": 250, "label": "SIM"},
}
# FIParts order used by libgtacompat (indices 0..13 plus arms at 14).
# Index 8 (vest) must stay present even while unsellable so the native slot
# numbering never shifts; it is simply absent from WEAR_SLOTS/WEAR_PRICES.
# This is the fallback. `gamedata_catalogue.json`, when present, carries caps
# derived from the game data actually shipped (tools/gamedata_catalogue.py),
# so a data tree with more or fewer drawables does not silently desync the
# native slot bounds.
WEAR_CAPS_DEFAULT = [256, 32, 32, 32, 256, 64, 32, 32, 32, 32, 32, 32, 32, 64, 256]


def _load_wear_caps():
    path = ROOT / "gamedata_catalogue.json"
    try:
        data = json.loads(path.read_text())
    except Exception:
        return list(WEAR_CAPS_DEFAULT)
    caps = data.get("caps")
    if not isinstance(caps, list) or len(caps) != 15:
        return list(WEAR_CAPS_DEFAULT)
    out = []
    for i, value in enumerate(caps):
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            return list(WEAR_CAPS_DEFAULT)
        # A slot the catalogue could not resolve keeps the known-good bound
        # rather than 0, which would make the part unsellable.
        out.append(value if value > 0 else WEAR_CAPS_DEFAULT[i])
    return out


WEAR_CAPS = _load_wear_caps()
WEAR_SLOTS = {"top": 0, "mask": 1, "hat": 2, "glasses": 3, "legs": 4, "shoes": 5,
              "hair": 6, "bag": 7, "watch": 9, "bracelet": 10, "ears": 11, "neck": 12, "undershirt": 13}
WEAR_PRICES = {"top": 65, "undershirt": 30, "legs": 65, "shoes": 30, "hat": 30,
               "glasses": 30, "mask": 30, "ears": 30, "neck": 30, "watch": 30,
               "bracelet": 30, "bag": 30, "hair": 35}
# -1 means "the original slot": the native creator's own drawable, not model 0.
WEAR_BASE_STYLES = [-1] * 15
# -1 means "keep the creator's own colour" for that original drawable.
WEAR_BASE_TEXTURES = [-1] * 15
ADMIN_ROLES = {"admin", "owner", "superadmin", "developer", "dev", "staff"}
# Server-owned spawn points. The client may only name one of these; it never
# supplies coordinates, so a modified client cannot teleport by inventing x/y/z.
# Values are the ground-level positions used by the base GTA V map.
SPAWN_POINTS = {
    "legion":  {"x": 215.9,   "y": -810.1,  "z": 30.7,  "h": 0.0,   "label": "Legion Square"},
    "alta":    {"x": -545.0,  "y": -204.0,  "z": 38.2,  "h": 0.0,   "label": "Alta Street"},
    "sandy":   {"x": 1848.4,  "y": 3693.6,  "z": 34.3,  "h": 0.0,   "label": "Sandy Shores"},
    "paleto":  {"x": -379.0,  "y": 6043.5,  "z": 31.5,  "h": 0.0,   "label": "Paleto Bay"},
    "airport": {"x": -1037.7, "y": -2737.7, "z": 20.2,  "h": 0.0,   "label": "Bandara LS"},
    "garage":  {"x": 213.9,   "y": -793.2,  "z": 30.7,  "h": 0.0,   "label": "Garasi Kota"},
}
DEFAULT_SPAWN = "legion"

# The engine's native picker writes a `SpawnChoice` enum (1...4, 2x2 grid order) to
# the latch at libgtacompat `0x4108a0`; it never sends us a spawn name. This maps
# each enum slot to one of `SPAWN_POINTS` so a pick in the native panel becomes a
# server-validated spawn. Edit freely — the client reads it from the /play payload,
# so changing the order needs no new IPA.
SPAWN_PICKER_MAP = {
    1: "legion",
    2: "alta",
    3: "sandy",
    4: "paleto",
}


def resolve_spawn(body):
    """Resolve a client-supplied spawn *name* to server-owned coordinates.

    The client may only name one of ``SPAWN_POINTS``. It never supplies x/y/z, so a
    modified client cannot teleport by inventing coordinates. Unknown or missing names
    fall back to ``DEFAULT_SPAWN``. Returns ``(name, point)``.
    """
    raw = body.get("spawn") or body.get("spawnName") or ""
    name = str(raw).strip().lower()
    if name not in SPAWN_POINTS:
        name = DEFAULT_SPAWN
    return name, SPAWN_POINTS[name]
VEHICLE_CATALOG = {
    "blista": 18000, "futo": 25000, "sultan": 35000, "sultanrs": 55000,
    "comet2": 120000, "banshee": 150000, "buffalo3": 175000, "adder": 1000000,
    "zentorno": 950000, "kuruma": 90000, "elegy2": 110000, "bf400": 15000,
    "sanchez": 12000, "faggio": 8000, "bmx": 3500, "cruiser": 4500,
    "ambulance": 80000, "police": 75000, "taxi": 40000, "towtruck": 45000,
}


def logline(text):
    try:
        with LOG_LOCK:
            with open(LOG_FILE, "a", encoding="utf-8") as f:
                f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {text}\n")
    except Exception:
        pass


def now():
    return int(time.time())


def _jsonable(v):
    try:
        json.dumps(v)
        return v
    except Exception:
        return str(v)


def format_duration_label(sec):
    sec = int(sec or 0)
    if sec <= 0:
        return "permanen"
    d, rem = divmod(sec, 86400)
    h, rem = divmod(rem, 3600)
    m = rem // 60
    return (f"{d}h " if d else "") + (f"{h}j " if h else "") + f"{m}m"


# ---- Discord OAuth2 ----
DISCORD_FILE = ROOT / "discord.json"
DISCORD_INVITE_URL = "https://discord.gg/hkQ7gGzcyA"
DISCORD_GUILD_ID = "1561291084942942280"
DISCORD_ROLE_ID = "1585375188378329283"
DISCORD_ROLE_NAME = "warga"
DISCORD_REDIRECT_URI = "https://nusabayrp.growtopia.loc.cc/cb"
_DISCORD_INVITE_CACHE = {}


def discord_cfg():
    cfg = {"client_id": "", "client_secret": "", "guild_id": "", "invite_url": "",
           "role_id": "", "role_name": "", "redirect_uri": ""}
    try:
        if DISCORD_FILE.exists():
            cfg.update(json.loads(DISCORD_FILE.read_text() or "{}"))
    except Exception:
        pass
    cfg["client_id"] = os.environ.get("DISCORD_CLIENT_ID") or cfg.get("client_id") or ""
    cfg["client_secret"] = os.environ.get("DISCORD_CLIENT_SECRET") or cfg.get("client_secret") or ""
    cfg["guild_id"] = os.environ.get("DISCORD_GUILD_ID") or cfg.get("guild_id") or DISCORD_GUILD_ID
    cfg["invite_url"] = os.environ.get("DISCORD_INVITE_URL") or cfg.get("invite_url") or DISCORD_INVITE_URL
    cfg["role_id"] = os.environ.get("DISCORD_ROLE_ID") or cfg.get("role_id") or DISCORD_ROLE_ID
    cfg["role_name"] = os.environ.get("DISCORD_ROLE_NAME") or cfg.get("role_name") or DISCORD_ROLE_NAME
    cfg["redirect_uri"] = os.environ.get("DISCORD_REDIRECT_URI") or cfg.get("redirect_uri") or DISCORD_REDIRECT_URI
    return cfg


def _discord_invite_code(invite_url):
    raw = str(invite_url or "").strip().rstrip("/")
    if not raw:
        return ""
    return raw.rsplit("/", 1)[-1].split("?")[0]


def discord_guild_id(cfg=None):
    """Resolve the required Discord guild, falling back to the invite code."""
    cfg = cfg or discord_cfg()
    gid = str(cfg.get("guild_id") or "").strip()
    if gid:
        return gid
    code = _discord_invite_code(cfg.get("invite_url"))
    if not code:
        return ""
    if code in _DISCORD_INVITE_CACHE:
        return _DISCORD_INVITE_CACHE[code]
    try:
        data = _http_json(
            f"https://discord.com/api/v10/invites/{urllib.parse.quote(code)}?with_counts=false",
            headers={"Accept": "application/json", "User-Agent": UA},
        )
        gid = str((data.get("guild") or {}).get("id") or "")
        if gid:
            _DISCORD_INVITE_CACHE[code] = gid
        return gid
    except Exception:
        return ""


def _http_json(url, data=None, headers=None, timeout=15):
    h = {"Accept": "application/json", "User-Agent": UA}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, data=data, headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        return json.loads(raw.decode("utf-8") or "{}")


def discord_token(code, redirect_uri, code_verifier, client_id):
    cfg = discord_cfg()
    cid = cfg["client_id"] or client_id
    if not cid:
        raise RuntimeError("Discord Client ID belum diatur.")
    form = {"client_id": cid, "grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri}
    if cfg["client_secret"]:
        form["client_secret"] = cfg["client_secret"]
    if code_verifier:
        # Discord requires code_verifier whenever authorize sent code_challenge,
        # even when the app also has a client_secret (PKCE + secret).
        form["code_verifier"] = code_verifier
    body = urllib.parse.urlencode(form).encode()
    return _http_json(
        "https://discord.com/api/v10/oauth2/token", data=body,
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json", "User-Agent": UA},
    )


def discord_me(access_token):
    auth = {"Authorization": "Bearer " + access_token, "Accept": "application/json", "User-Agent": UA}
    me = _http_json("https://discord.com/api/users/@me", headers=auth)
    guilds = []
    try:
        guilds = _http_json("https://discord.com/api/users/@me/guilds", headers=auth)
        if not isinstance(guilds, list):
            guilds = []
    except Exception:
        guilds = []
    member = None
    gid = discord_guild_id()
    if gid and any(str(g.get("id")) == gid for g in guilds):
        try:
            raw = _http_json(f"https://discord.com/api/users/@me/guilds/{gid}/member", headers=auth)
            member = raw if isinstance(raw, dict) else None
        except Exception:
            member = None
    return me, guilds, member


def profile_for_discord(me, guilds=None, member=None):
    did = str(me.get("id") or "")
    username = me.get("username") or "Player"
    display = me.get("global_name") or username
    avatar = me.get("avatar")
    avatar_url = f"https://cdn.discordapp.com/avatars/{did}/{avatar}.png?size=128" if did and avatar else None
    cfg = discord_cfg()
    gid = discord_guild_id(cfg)
    role_id = str(cfg.get("role_id") or "").strip()
    role_name = str(cfg.get("role_name") or DISCORD_ROLE_NAME)
    invite = str(cfg.get("invite_url") or DISCORD_INVITE_URL)
    in_guild = bool(member) or (bool(gid) and any(str(g.get("id")) == gid for g in (guilds or [])))
    if gid and not in_guild:
        raise PermissionError(f"Kamu wajib join Discord NusaBay dulu: {invite}")
    member_roles = [str(r) for r in ((member or {}).get("roles") or [])]
    if role_id and role_id not in member_roles:
        if member is None:
            raise PermissionError(
                f"Role {role_name} belum bisa diverifikasi. Login ulang dengan Discord agar izin baca role aktif, "
                f"lalu pastikan kamu sudah punya role {role_name} di {invite}."
            )
        raise PermissionError(
            f"Kamu wajib punya role {role_name} di Discord NusaBay. Join {invite}, ambil role {role_name}, lalu login ulang."
        )
    roles = ["discord"]
    if role_id and role_id in member_roles:
        roles.insert(0, role_name)
    return {
        "discord": did or hashlib.sha256(("discord:" + username.lower()).encode()).hexdigest()[:17],
        "username": username, "displayName": display, "name": display[:24],
        "roles": roles, "membership": "active", "avatar": avatar_url,
        "email": me.get("email"),
        "discordTag": (display + ("#" + me.get("discriminator", "0") if me.get("discriminator") not in (None, "0") else "")) if display else username,
        "guildId": gid, "roleId": role_id, "roleVerified": bool(not role_id or role_id in member_roles),
        "guilds": [{"id": str(g.get("id")), "name": g.get("name"), "icon": g.get("icon")} for g in (guilds or [])[:40]],
    }


def discord_account(me, guilds=None, member=None):
    prof = profile_for_discord(me, guilds, member)
    tok = "tok_" + secrets.token_hex(24)
    DB.save_account(str(prof["discord"]), prof, tok)
    return {"token": tok, "profile": prof, "membership": "active"}


def discord_public_cfg():
    cfg = discord_cfg()
    return {
        "clientId": cfg["client_id"], "guildId": discord_guild_id(cfg),
        "inviteUrl": cfg["invite_url"], "redirectUri": cfg["redirect_uri"],
        "roleId": cfg["role_id"], "roleName": cfg["role_name"],
        "configured": bool(cfg["client_id"]),
    }


def profile_for(name):
    name = (name or "Player").strip()[:24] or "Player"
    did = hashlib.sha256(("discord:" + name.lower()).encode()).hexdigest()[:17]
    return {"discord": did, "username": name, "displayName": name, "name": name,
            "roles": ["warga"], "membership": "active"}


def ensure_item_def(name):
    name = str(name or "").strip()
    if not name:
        return None
    row = DB.get_item_def(name)
    if not row:
        label = name.replace("_", " ").title()
        DB.query("INSERT OR IGNORE INTO items(name,label,weight,data) VALUES(?,?,?,?)", [name, label, 100, "{}"])
        row = DB.get_item_def(name)
    return row


def char_to_qb(ch):
    if not ch:
        return {}
    q = dict(ch)
    q["items"] = DB.get_inventory(ch["id"])
    q.setdefault("money", {"cash": 5000, "bank": 25000, "crypto": 0})
    q.setdefault("job", DB.default_job())
    q.setdefault("gang", {"name": "none", "label": "None", "grade": {"level": 0, "name": "None"}})
    q.setdefault("metadata", {})
    q.setdefault("phone", ch.get("phone") or ch.get("metadata", {}).get("phone") or "")
    q["metadata"] = dict(q["metadata"])
    q["metadata"]["phone"] = q.get("phone") or q["metadata"].get("phone") or ""
    q["level"] = q.get("level") or 1
    return q


def session_char(sess):
    if not sess:
        return None
    cid = sess.get("character_id")
    return DB.get_character(cid) if cid else None


def session_player_snapshot(sess):
    ch = session_char(sess)
    if not ch:
        return None
    qb = char_to_qb(ch)
    prof = DB.account_by_token(sess.get("token") or "") or {"discord": sess.get("discord"), "name": qb.get("name"), "roles": []}
    src = int(sess.get("source") or 0)
    return {
        "source": src, "name": qb.get("name") or "Warga", "citizenid": qb.get("citizenid"),
        "characterId": ch["id"], "discord": sess.get("discord") or "",
        "job": (qb.get("job") or {}).get("name"), "jobLabel": (qb.get("job") or {}).get("label"),
        "identifiers": [
            "license:" + str(qb.get("license") or ("nusabay:" + str(sess.get("discord")))),
            "discord:" + str(sess.get("discord") or ""),
            "citizenid:" + str(qb.get("citizenid") or ""),
        ],
        "byType": {
            "license": "license:" + str(qb.get("license") or ("nusabay:" + str(sess.get("discord")))),
            "discord": "discord:" + str(sess.get("discord") or ""),
            "citizenid": "citizenid:" + str(qb.get("citizenid") or ""),
        },
        "ping": 0, "ped": src,
        "aces": list(prof.get("roles") or []),
        "admin": bool(set(str(r).lower() for r in (prof.get("roles") or [])) & ADMIN_ROLES),
        "endpoint": "127.0.0.1",
        "position": qb.get("position") or {"x": 0, "y": 0, "z": 0},
        "qb": qb,
    }


def lua_players_snapshot():
    out = []
    for sess in active_sessions():
        p = session_player_snapshot(sess)
        if p:
            out.append(p)
    return out


def active_sessions(max_age=60):
    try:
        return DB.active_sessions(max_age=max_age)
    except Exception:
        return []


def find_session_by_lease(lease):
    return DB.get_session(lease) if lease else None


def find_session_by_source(source):
    try:
        return DB.session_by_source(int(source))
    except Exception:
        return None


def publish_event(name, target, payload=None, source=0, important=False):
    STATS["events_out"] += 1
    return EVENT_BUS.publish(name, target, payload, source=source, important=important)


NOTIFY_KINDS = {"primary", "info", "success", "warning", "error", "announce",
                "money", "item", "phone", "job"}


def send_notification(target=-1, text="", title="", kind="primary", duration=0,
                      icon="", sound=False, source=0, extra=None, important=False):
    """Canonical server -> iOS notification.

    The server only supplies content and metadata; the iOS overlay decides how
    to render it. Use this instead of hardcoding notification text in the client.
    """
    body = str(text or "").strip()
    heading = str(title or "").strip()
    if not body and not heading:
        return None
    k = str(kind or "primary").strip().lower()
    if k not in NOTIFY_KINDS:
        k = "primary"
    try:
        ms = int(duration or 0)
    except (TypeError, ValueError):
        ms = 0
    payload = {
        "text": body, "message": body, "title": heading, "kind": k,
        "duration": max(0, min(ms, 30000)), "icon": str(icon or "")[:64],
        "sound": bool(sound), "at": now(), "ts": int(time.time() * 1000),
        "source": int(source or 0),
    }
    if isinstance(extra, dict):
        payload.update(extra)
    return publish_event("nusabay:notification", target, payload,
                         source=source, important=important)


def publish_client_event(name, target, args, source=0):
    payload = None
    if isinstance(args, list) and len(args) == 1:
        a0 = args[0]
        if isinstance(a0, dict):
            payload = dict(a0)
            payload["args"] = args
        else:
            payload = {"args": args, "value": a0}
    elif isinstance(args, list):
        payload = {"args": args}
        if name in ("chatMessage", "chat:addMessage", "nusabay:chat"):
            payload.update({"text": str(args[0] if args else ""), "authorId": args[1] if len(args) > 1 else 0,
                            "color": args[2] if len(args) > 2 else [255, 255, 255]})
        if name in ("QBCore:Notify",) and args:
            payload.update({"text": str(args[0]) if args else "", "kind": str(args[1]) if len(args) > 1 else "primary",
                            "length": args[2] if len(args) > 2 else 4000})
    else:
        payload = {"value": args}
    return publish_event(str(name), target, payload, source=source)


VOICE_ROUTE_LOCK = threading.Lock()
VOICE_ROUTE_STATE = {"last": 0.0, "timer": None}


def _broadcast_voice_routes_now():
    with VOICE.lock:
        sources = list(VOICE.players.keys())
    for src in sources:
        sess = find_session_by_source(src)
        if not sess or sess.get("state") != "active":
            continue
        routes = VOICE.routes_for(src)
        publish_event("nusabay:voiceRouting", src, routes, source=0)


def broadcast_voice_routes(force=True):
    """Broadcast voice/radio routing. Movement updates are coalesced (~5 Hz)
    so 64 players moving does not flood every event gateway."""
    nowm = time.monotonic()
    with VOICE_ROUTE_LOCK:
        if not force and nowm - VOICE_ROUTE_STATE["last"] < 0.2:
            if VOICE_ROUTE_STATE["timer"] is None:
                delay = max(0.05, 0.2 - (nowm - VOICE_ROUTE_STATE["last"]))
                def _later():
                    with VOICE_ROUTE_LOCK:
                        VOICE_ROUTE_STATE["timer"] = None
                    broadcast_voice_routes(force=True)
                t = threading.Timer(delay, _later)
                t.daemon = True
                VOICE_ROUTE_STATE["timer"] = t
                t.start()
            return
        VOICE_ROUTE_STATE["last"] = nowm
        if VOICE_ROUTE_STATE["timer"]:
            try:
                VOICE_ROUTE_STATE["timer"].cancel()
            except Exception:
                pass
            VOICE_ROUTE_STATE["timer"] = None
    _broadcast_voice_routes_now()

# ---- resource distribution ----
def _resources_stamp():
    r = ROOT / "resources"
    if not r.exists():
        return ()
    return tuple((str(f.relative_to(r)), f.stat().st_size, f.stat().st_mtime_ns)
                 for f in sorted(r.rglob("*")) if f.is_file())


def pack_path():
    # Distinct filenames prevent cached CDN part files shadowing an existing revision.
    p = ROOT / "resource-pack-current.zip"
    stamp = _resources_stamp()
    stamp_file = ROOT / ".resource-current.stamp"
    old = stamp_file.read_text() if stamp_file.exists() else ""
    if not p.exists() or old != repr(stamp):
        with zipfile.ZipFile(p, "w", zipfile.ZIP_DEFLATED) as z:
            for f in sorted((ROOT / "resources").rglob("*")):
                if f.is_file() and f.name != "resource.lua":
                    z.write(f, f.relative_to(ROOT / "resources"))
            z.writestr("resource.lua", 'print("[NusaBay] hidden resource pack loaded")\n')
        stamp_file.write_text(repr(stamp))
    return p


def pack_bytes():
    return pack_path().read_bytes()


def _file_meta(path):
    p = Path(path)
    st = p.stat()
    sig = (st.st_size, st.st_mtime_ns)
    key = str(p)
    with _FILE_META_LOCK:
        hit = _FILE_META.get(key)
        if hit and hit[0] == sig:
            return hit[1], hit[2], hit[3]
    data = p.read_bytes()
    md5 = hashlib.md5(data).hexdigest()
    sha = hashlib.sha256(data).hexdigest()
    out = (st.st_size, md5, sha)
    with _FILE_META_LOCK:
        _FILE_META[key] = (sig, out[0], out[1], out[2])
    return out


def _split_zip_parts(path, key, kind, max_parts=4, target_bytes=8 * 1024 * 1024):
    """Split a large ZIP into <=4 valid balanced ZIP parts.

    Existing clients (no IPA rebuild needed) already download every pack in
    `manifest.packs` in parallel with up to 6 native connections. Splitting
    resource/shaders lets a phone use several connections instead of one slow
    single-stream download, and each part resumes via HTTP Range.
    """
    path = Path(path)
    st = path.stat()
    cache_dir = PACK_PARTS_DIR / f"{path.stem}-{st.st_size}-{st.st_mtime_ns}-{PACK_SPLIT_VERSION}"
    index_path = cache_dir / "index.json"
    with PACK_PARTS_LOCK:
        if index_path.exists():
            try:
                raw = json.loads(index_path.read_text(encoding="utf-8"))
                out = []
                for e in raw:
                    fp = cache_dir / e["file"]
                    if not fp.exists():
                        raise FileNotFoundError(str(fp))
                    out.append({**e, "path": str(fp)})
                if out:
                    return out
            except Exception:
                shutil.rmtree(cache_dir, ignore_errors=True)
        with zipfile.ZipFile(path) as zin:
            infos = [i for i in zin.infolist() if not i.is_dir() and i.filename != "resource.lua"]
            weights = [max(1, int(i.compress_size or 0), int(i.file_size or 0) // 3) for i in infos]
            total = sum(weights)
            n = 1
            if len(infos) >= 2 and total > int(target_bytes * 1.15):
                n = min(max_parts, max(2, int(math.ceil(total / float(target_bytes)))))
            if n == 1:
                size, md5, sha = _file_meta(path)
                return [{"key": key, "kind": kind, "path": str(path), "bytes": size,
                         "sha256": sha, "md5": md5, "parts": 1, "part": 1, "file": path.name}]
            # Largest-first greedy bin packing keeps each parallel part balanced
            # (~total/n compressed bytes) and preserves original file order.
            bins = [[] for _ in range(n)]
            loads = [0] * n
            indexed = list(enumerate(zip(infos, weights)))
            for idx, (info, w) in sorted(indexed, key=lambda it: -it[1][1]):
                target = min(range(n), key=lambda k: loads[k])
                bins[target].append((idx, info))
                loads[target] += w
            groups = []
            for b in bins:
                b_sorted = sorted(b, key=lambda it: it[0])
                if b_sorted:
                    groups.append([info for _, info in b_sorted])
            n = len(groups)
            shutil.rmtree(cache_dir, ignore_errors=True)
            cache_dir.mkdir(parents=True, exist_ok=True)
            entries = []
            base_key = key[:-4] if key.lower().endswith(".zip") else key
            for idx, group in enumerate(groups):
                part_key = f"{base_key}-{idx + 1}.zip" if n > 1 else key
                out_path = cache_dir / part_key
                with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zout:
                    for info in group:
                        zi = zipfile.ZipInfo(info.filename, date_time=info.date_time)
                        zi.compress_type = zipfile.ZIP_DEFLATED
                        zi.external_attr = info.external_attr
                        zi.internal_attr = info.internal_attr
                        zi.create_system = info.create_system
                        zout.writestr(zi, zin.read(info))
                    if idx == 0:
                        zout.writestr("resource.lua", 'print("[NusaBay] hidden resource pack loaded")\n')
                size, md5, sha = _file_meta(out_path)
                entries.append({"key": part_key, "kind": kind, "file": part_key,
                                "bytes": size, "sha256": sha, "md5": md5,
                                "parts": n, "part": idx + 1})
            (cache_dir / "index.json").write_text(json.dumps(entries), encoding="utf-8")
            return [{**e, "path": str(cache_dir / e["file"])} for e in entries]


def manifest_pack_entries():
    out = []
    rp = pack_path()
    out.extend(_split_zip_parts(rp, PACK_KEY, "resource", max_parts=4, target_bytes=8 * 1024 * 1024))
    if SHADER_FILE.exists():
        out.extend(_split_zip_parts(SHADER_FILE, SHADER_KEY, "engine", max_parts=4, target_bytes=8 * 1024 * 1024))
    if (ROOT / HOOK_KEY).exists():
        hsize, hmd5, hsha = _file_meta(ROOT / HOOK_KEY)
        out.append({"key": HOOK_KEY, "kind": "scripthook", "path": str(ROOT / HOOK_KEY),
                    "bytes": hsize, "sha256": hsha, "md5": hmd5, "parts": 1, "part": 1})
    return out


def pack_parts_map():
    try:
        sig_parts = []
        for path in (pack_path(), ROOT / HOOK_KEY, SHADER_FILE):
            if path.exists():
                st = path.stat()
                sig_parts.append((path.name, st.st_size, st.st_mtime_ns))
        sig = repr(sig_parts) + PACK_SPLIT_VERSION
        with PACK_PARTS_LOCK:
            if PACK_PARTS_INDEX.get("sig") == sig and PACK_PARTS_INDEX.get("map"):
                return dict(PACK_PARTS_INDEX["map"])
        mp = {}
        for e in manifest_pack_entries():
            mp[e["key"]] = e
        # Legacy whole-file names remain available for direct download/tools.
        for key, path in ((PACK_KEY, pack_path()), (SHADER_KEY, SHADER_FILE), (HOOK_KEY, ROOT / HOOK_KEY)):
            if path.exists():
                size, md5, sha = _file_meta(path)
                mp.setdefault(key, {"key": key, "kind": "", "path": str(path),
                                    "bytes": size, "sha256": sha, "md5": md5, "parts": 1, "part": 1})
        with PACK_PARTS_LOCK:
            PACK_PARTS_INDEX["sig"] = sig
            PACK_PARTS_INDEX["map"] = mp
        return dict(mp)
    except Exception as e:
        logline(f"[packs] map error {e}")
        return {}


def current_revision():
    h = hashlib.sha256()
    h.update(PACK_SPLIT_VERSION.encode())
    h.update(_file_meta(pack_path())[2].encode())
    if (ROOT / HOOK_KEY).exists():
        h.update(_file_meta(ROOT / HOOK_KEY)[2].encode())
    if SHADER_FILE.exists():
        h.update(_file_meta(SHADER_FILE)[2].encode())
    h.update(ui_revision().encode())
    h.update(mods_revision().encode())
    return h.hexdigest()


def hook_bytes():
    return (ROOT / HOOK_KEY).read_bytes()


def shader_bytes():
    return SHADER_FILE.read_bytes() if SHADER_FILE.exists() else b""


def manifest():
    # Serve mutable per-revision pack keys from this origin, not the long-cache CDN.
    base = CDN_BASE if str(CFG.get("host") or "").startswith(("127.", "localhost")) else \
        f"https://{CFG['host']}/bkt-897391c7bde8bc4f"
    packs = []
    id_by_key = {PACK_KEY: PACK_ID, SHADER_KEY: SHADER_PACK_ID, HOOK_KEY: HOOK_PACK_ID}
    for e in manifest_pack_entries():
        key = e["key"]
        pid = id_by_key.get(key) or f"{PACK_ID[:16]}-{e.get('part', 1)}"
        packs.append({"id": pid, "kind": e["kind"], "bytes": int(e["bytes"]),
                      "url": f"{base}/{key}?v={e['md5'][:12]}", "key": key, "etag": e["md5"],
                      "sha256": e["sha256"], "hidden": True})
    return {
        "urlTTLSeconds": 300, "schema": 4, "revision": current_revision(),
        "hidden": True, "hiddenRoot": "5rp3/hidden", "packs": packs,
        "uiRevision": ui_revision(), "modsRevision": mods_revision(),
    }


def mods_revision():
    rows = DB.query("SELECT id,version,enabled,sha256,updated_at FROM mods ORDER BY id")
    if not isinstance(rows, list):
        rows = []
    h = hashlib.sha256()
    for r in rows:
        h.update(json.dumps([r.get("id"), r.get("version"), r.get("enabled"), r.get("sha256"), r.get("updated_at")], sort_keys=True).encode())
    return h.hexdigest()[:32]


def list_mod_files(mod_id):
    rows = DB.query("SELECT relpath,sha256,bytes FROM mod_files WHERE mod_id=? ORDER BY relpath", [str(mod_id)])
    return rows if isinstance(rows, list) else []


def mods_manifest():
    rows = DB.query("SELECT * FROM mods ORDER BY kind,name")
    if not isinstance(rows, list):
        rows = []
    mods = []
    for r in rows:
        if not r.get("enabled"):
            continue
        meta = dbmod._loads(r.get("meta"), {})
        files = []
        for f in list_mod_files(r["id"]):
            files.append({
                "path": f["relpath"], "sha256": f["sha256"], "bytes": int(f["bytes"] or 0),
                "url": f"/api/game-account/mods/file/{urllib.parse.quote(r['id'])}/{urllib.parse.quote(f['relpath'])}",
            })
        mods.append({
            "id": r["id"], "name": r["name"], "kind": r["kind"], "version": r["version"],
            "enabled": bool(r["enabled"]), "sha256": r.get("sha256") or "", "bytes": int(r.get("bytes") or 0),
            "url": r.get("url") or "", "meta": meta, "files": files,
            "updatedAt": int(r.get("updated_at") or 0), "installedAt": int(r.get("installed_at") or 0),
        })
    return {"ok": True, "revision": mods_revision(), "count": len(mods), "mods": mods}


def _look_changed(src, ch, look):
    """Tell everyone a player's look changed; phones refetch and redress the ped."""
    payload = {"source": int(src or 0), "citizenid": ch.get("citizenid"), "look": look}
    publish_event("nusabay:look", -1, payload, source=src, important=True)
    with VOICE.lock:
        VOICE.ensure(int(src))["appearance"] = ch.get("appearance")


def world_settings():
    """What the phone should do with GTA's own ambient life, each 0..1."""
    def unit(key):
        try:
            v = float(CFG.get(key) or 0)
        except (TypeError, ValueError):
            v = 0.0
        return round(max(0.0, min(1.0, v)), 3) if math.isfinite(v) else 0.0
    return {"npcPeds": unit("npc_peds"), "npcCars": unit("npc_cars"), "npcCops": unit("npc_cops") > 0}


# Server-hosted copies of in-game web apps, loaded straight from the server so an
# edit shows the next time the app opens (no pack download, no new IPA).
LIVE_UI_APPS = ("admin",)


def live_ui_file(rel):
    """Resolve /api/game-account/ui/<rel> to a file, or None."""
    rel = str(rel or "").strip("/")
    if rel == "theme.css":
        ov = UI_OVERRIDE_DIR / "theme.css"
        return ov if ov.is_file() else ROOT / "resources" / "roleplay-loading" / "city" / "theme.css"
    app, _, inner = rel.partition("/")
    if app not in LIVE_UI_APPS:
        return None
    safe = _safe_rel(inner or "index.html")
    if not safe:
        return None
    base, _ = ui_app_dir(app)
    f = base / safe
    if not f.is_file() and base != UI_DEFAULT_DIRS.get(app):
        f = UI_DEFAULT_DIRS.get(app, base) / safe
    return f if f.is_file() else None


def ui_app_dir(app):
    ov = UI_OVERRIDE_DIR / app
    if ov.exists() and ov.is_dir():
        return ov, True
    return UI_DEFAULT_DIRS.get(app, ROOT / "resources" / "roleplay-loading" / "city" / app), False


def _list_files_rel(base: Path, max_files=500):
    out = []
    if not base.exists():
        return out
    for f in sorted(base.rglob("*")):
        if not f.is_file() or f.name.startswith("."):
            continue
        rel = str(f.relative_to(base)).replace("\\", "/")
        out.append((rel, f))
        if len(out) >= max_files:
            break
    return out


def _ui_effective_files(app):
    """Merge default UI files with server override files.

    A dev may override only phone.js / style.css; the manifest must still
    include default index.html and other assets so the client can render a
    complete app (and partial overrides never leave a broken folder).
    """
    base, overridden = ui_app_dir(app)
    merged = {}
    default = UI_DEFAULT_DIRS.get(app)
    if default and default.exists():
        for rel, f in _list_files_rel(default):
            merged[rel] = f
    if base and base.exists():
        for rel, f in _list_files_rel(base):
            merged[rel] = f
    return overridden, [(rel, merged[rel]) for rel in sorted(merged)]


def ui_revision():
    h = hashlib.sha256()
    for app in UI_APPS:
        h.update(app.encode())
        _, files = _ui_effective_files(app)
        for rel, f in files:
            st = f.stat()
            h.update(f"{rel}:{st.st_size}:{st.st_mtime_ns}".encode())
    return h.hexdigest()[:32]


def ui_manifest():
    apps = {}
    for app in UI_APPS:
        overridden, eff = _ui_effective_files(app)
        files = []
        for rel, f in eff:
            data = f.read_bytes()
            files.append({
                "path": rel, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                "url": f"/api/game-account/ui/file/{app}/{urllib.parse.quote(rel)}",
            })
        apps[app] = {"entry": "index.html", "overridden": overridden, "files": files}
    return {"ok": True, "revision": ui_revision(), "apps": apps}


def ui_file_path(app, rel):
    if app not in UI_APPS:
        return None
    rel = unquote(rel).lstrip("/")
    if not rel or ".." in Path(rel).parts:
        return None
    base, _ = ui_app_dir(app)
    target = (base / rel)
    if target.exists() and target.is_file():
        return target
    # fallback to default if app is overridden but file is unchanged/missing
    default = UI_DEFAULT_DIRS.get(app)
    if default and overridden_check(app):
        alt = default / rel
        if alt.exists() and alt.is_file():
            return alt
    return None


def overridden_check(app):
    ov = UI_OVERRIDE_DIR / app
    return ov.exists() and ov.is_dir()

# ---- mods install helpers ----
def _safe_rel(rel):
    rel = str(rel or "").replace("\\", "/").lstrip("/")
    if not rel or ".." in Path(rel).parts:
        return None
    return rel


def _write_mod_file(mod_id, rel, data: bytes):
    rel = _safe_rel(rel)
    if not rel:
        return None
    base = MODS_STORE_DIR / mod_id
    target = base / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    sha = hashlib.sha256(data).hexdigest()
    DB.query(
        "INSERT OR REPLACE INTO mod_files(mod_id,relpath,sha256,bytes) VALUES(?,?,?,?)",
        [str(mod_id), rel, sha, len(data)],
    )
    return {"path": rel, "sha256": sha, "bytes": len(data)}


def install_mod(payload):
    """Install/update a server mod record from admin JSON (files or zipBase64)."""
    if not isinstance(payload, dict):
        raise ValueError("mod payload harus object")
    name = str(payload.get("name") or payload.get("id") or "Mod").strip()
    mod_id = re.sub(r"[^a-zA-Z0-9_.-]+", "-", str(payload.get("id") or name).strip().lower()).strip("-")[:48]
    if not mod_id:
        mod_id = "mod-" + secrets.token_hex(4)
    kind = str(payload.get("kind") or "other").lower()[:32]
    version = str(payload.get("version") or "1.0.0")[:32]
    enabled = 1 if payload.get("enabled", True) else 0
    meta = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
    url = str(payload.get("url") or "")
    ts = now()
    old = DB.query("SELECT * FROM mods WHERE id=?", [mod_id])
    old = old[0] if isinstance(old, list) and old else None
    DB.query(
        """INSERT INTO mods(id,name,kind,version,enabled,url,path,sha256,bytes,meta,installed_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET name=excluded.name, kind=excluded.kind, version=excluded.version,
           enabled=excluded.enabled, url=excluded.url, meta=excluded.meta, updated_at=excluded.updated_at""",
        [mod_id, name, kind, version, enabled, url, f"mods/{mod_id}", "", 0, json.dumps(meta, ensure_ascii=False), ts, ts],
    )
    files = payload.get("files")
    if isinstance(files, dict):
        for rel, content in files.items():
            item = content
            encoding = "text"
            if isinstance(content, dict):
                encoding = str(content.get("encoding") or "text")
                item = content.get("content", content.get("data", ""))
            raw = base64.b64decode(str(item)) if encoding == "base64" else str(item).encode("utf-8")
            _write_mod_file(mod_id, rel, raw)
    elif isinstance(files, list):
        for entry in files:
            if not isinstance(entry, dict):
                continue
            raw = base64.b64decode(str(entry.get("base64") or "")) if entry.get("base64") is not None else str(entry.get("content") or "").encode()
            _write_mod_file(mod_id, entry.get("path") or entry.get("name") or "file", raw)
    zip_b64 = payload.get("zipBase64") or payload.get("zip_base64")
    if zip_b64:
        raw = base64.b64decode(str(zip_b64))
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            for info in z.infolist():
                if info.is_dir():
                    continue
                rel = _safe_rel(info.filename)
                if rel and not rel.startswith("__MACOSX/"):
                    _write_mod_file(mod_id, rel, z.read(info))
    rows = list_mod_files(mod_id)
    total = sum(int(f.get("bytes") or 0) for f in rows)
    h = hashlib.sha256()
    for f in rows:
        h.update(f"{f['relpath']}:{f['sha256']}".encode())
    sha = h.hexdigest() if rows else ""
    DB.query("UPDATE mods SET sha256=?, bytes=?, updated_at=? WHERE id=?", [sha, total, now(), mod_id])
    # update in-memory item defs for item mod manifests if given
    if kind in ("item", "weapon", "clothing", "hair", "vehicle") and isinstance(meta.get("items"), dict):
        for nm, defn in meta["items"].items():
            if isinstance(defn, dict):
                DB.query(
                    "INSERT OR IGNORE INTO items(name,label,weight,data) VALUES(?,?,?,?)",
                    [str(nm), str(defn.get("label") or nm), int(defn.get("weight") or 100), json.dumps(defn, ensure_ascii=False)],
                )
    DB.audit("admin", "mods", "install", mod_id, {"kind": kind, "version": version, "files": len(rows)})
    return {"ok": True, "id": mod_id, "revision": mods_revision()}


def delete_mod(mod_id):
    mod_id = str(mod_id)
    DB.query("DELETE FROM mods WHERE id=?", [mod_id])
    DB.query("DELETE FROM mod_files WHERE mod_id=?", [mod_id])
    shutil.rmtree(MODS_STORE_DIR / mod_id, ignore_errors=True)
    DB.audit("admin", "mods", "delete", mod_id, {})
    return {"ok": True, "deleted": True, "revision": mods_revision()}


def toggle_mod(mod_id, enabled=None):
    rows = DB.query("SELECT enabled FROM mods WHERE id=?", [str(mod_id)])
    if not rows:
        raise ValueError("mod_not_found")
    new = (not bool(rows[0].get("enabled"))) if enabled is None else bool(enabled)
    DB.query("UPDATE mods SET enabled=?, updated_at=? WHERE id=?", [1 if new else 0, now(), str(mod_id)])
    DB.audit("admin", "mods", "toggle", str(mod_id), {"enabled": new})
    return {"ok": True, "id": str(mod_id), "enabled": new, "revision": mods_revision()}


def broadcast_mods_updated():
    manifest_obj = mods_manifest()
    publish_event("nusabay:modsUpdated", -1, {"revision": manifest_obj["revision"], "count": manifest_obj["count"], "mods": [
        {"id": m["id"], "name": m["name"], "kind": m["kind"], "version": m["version"], "meta": m["meta"], "files": m["files"]}
        for m in manifest_obj["mods"]
    ]}, important=True)
    if LUA:
        try:
            LUA.emit_event("nusabay:modsUpdated", [manifest_obj["revision"], manifest_obj["mods"]], 0)
        except Exception:
            pass


def set_ui_override(app, payload):
    if app not in UI_APPS:
        raise ValueError("app UI tidak dikenal")
    if not isinstance(payload, dict):
        raise ValueError("payload harus object")
    base = UI_OVERRIDE_DIR / app
    base.mkdir(parents=True, exist_ok=True)
    files = payload.get("files") if isinstance(payload.get("files"), dict) else {}
    for rel, content in files.items():
        rel = _safe_rel(rel)
        if not rel:
            continue
        encoding = "text"
        data = content
        if isinstance(content, dict):
            encoding = str(content.get("encoding") or "text")
            data = content.get("content", content.get("data", ""))
        raw = base64.b64decode(str(data)) if encoding == "base64" else str(data).encode("utf-8")
        target = base / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
    for rel in (payload.get("delete") or []):
        rel = _safe_rel(rel)
        if rel:
            target = base / rel
            if target.exists() and target.is_file():
                target.unlink()
    DB.query(
        "INSERT OR REPLACE INTO ui_state(app,revision,files,updated_at) VALUES(?,?,?,?)",
        [app, ui_revision(), json.dumps(sorted(str(p) for p in files.keys()), ensure_ascii=False), now()],
    )
    DB.audit("admin", "ui", "override", app, {"files": list(files.keys())})
    return {"ok": True, "app": app, "revision": ui_revision()}


def reset_ui_override(app):
    if app not in UI_APPS:
        raise ValueError("app UI tidak dikenal")
    shutil.rmtree(UI_OVERRIDE_DIR / app, ignore_errors=True)
    DB.query("DELETE FROM ui_state WHERE app=?", [app])
    DB.audit("admin", "ui", "reset", app, {})
    return {"ok": True, "app": app, "revision": ui_revision()}


def broadcast_ui_updated(app):
    publish_event("nusabay:uiUpdated", -1, {"revision": ui_revision(), "app": app}, important=True)


# ---- global UI theme (native UIKit + WebView CSS/JS + HTML overrides) ----
THEME_FILE = UI_OVERRIDE_DIR / "theme.json"
THEME_DEFAULT = {
    "enabled": True,
    "colors": {
        "black": "#0B1015",
        "systembackground": "#0F151C",
        "secondarysystembackground": "#151D26",
        "label": "#E8F1F8",
        "#000000": "#0B1015",
        "#1c1c1e": "#141B23",
        "#2c2c2e": "#1B242E",
        # Spawn picker / trainer buttons paint with -[UIColor colorWithWhite:alpha:],
        # which lands on these greys. Remapping them is what recolours the 2x2
        # spawn-button grid without touching the dylib.
        "#333333": "#18212B",
        "#666666": "#243040",
        "#999999": "#8FA6B8",
    },
    "css": (
        ":root{--nb-ink:#0B1015;--nb-panel:#141B23;--nb-edge:#243040;"
        "--nb-text:#E8F1F8;--nb-sub:#8FA6B8;--nb-accent:#4FD1E8;}\n"
        # Do not paint html/body here: every engine web view (HUD, radio, hotbar,
        # loading) is an overlay on the game, and an opaque root hides the whole world.
    ),
    "js": "",
    "htmlOverrides": {},
}


def theme_read():
    """Return the active theme document (server-owned, admin-editable)."""
    if THEME_FILE.exists():
        try:
            data = json.loads(THEME_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return dict(THEME_DEFAULT)


def theme_write(patch):
    """Merge a partial theme document and persist it."""
    if not isinstance(patch, dict):
        raise ValueError("payload harus object")
    theme = theme_read()
    for key in ("enabled", "colors", "css", "js", "htmlOverrides"):
        if key in patch:
            if key == "enabled":
                theme["enabled"] = bool(patch["enabled"])
            elif key == "colors":
                colors = dict(theme.get("colors") or {})
                for k, v in (patch.get("colors") or {}).items():
                    if v in (None, ""):
                        colors.pop(str(k).lower(), None)
                    else:
                        colors[str(k).lower()] = str(v)
                theme["colors"] = colors
            elif key == "htmlOverrides":
                overrides = dict(theme.get("htmlOverrides") or {})
                for k, v in (patch.get("htmlOverrides") or {}).items():
                    if v in (None, ""):
                        overrides.pop(str(k), None)
                    else:
                        overrides[str(k)] = str(v)
                theme["htmlOverrides"] = overrides
            else:
                theme[key] = str(patch[key] or "")
    if patch.get("reset"):
        theme = dict(THEME_DEFAULT)
    THEME_FILE.parent.mkdir(parents=True, exist_ok=True)
    THEME_FILE.write_text(json.dumps(theme, ensure_ascii=False, indent=1), encoding="utf-8")
    DB.audit("admin", "theme", "write", "global", {"keys": sorted(patch.keys())})
    return theme



# ---- city / inventory NUI bridge (HTML/CSS/JS -> server authoritative) ----
def _city_session(prof, b):
    """Find the active session/character for a native city request."""
    lease = (b.get("lease") or b.get("session") or "").strip() if isinstance(b, dict) else ""
    sess = find_session_by_lease(lease) if lease else None
    if sess and (sess.get("state") != "active" or
                 (prof and str(sess.get("discord") or "") != str(prof.get("discord") or ""))):
        return None, None
    if not sess and prof:
        for s in active_sessions(10**9):
            if str(s.get("discord")) == str(prof.get("discord")) and s.get("state") == "active":
                sess = s
                break
    if not sess:
        return None, None
    ch = session_char(sess)
    if not ch and prof:
        ch = DB.selected_character(str(prof.get("discord") or ""))
    return sess, ch

def _require_active_session(sess):
    if not sess or sess.get("state") != "active":
        raise ApiError(409, "Sesi kota aktif diperlukan untuk tindakan game.")


# surgery.js: 19 facial features in creator_ios.mm order, each in [-1, 1].
FACE_FEATURES = 19


def _valid_face(value):
    """True when value is exactly 19 finite numbers inside [-1, 1]."""
    if not isinstance(value, (list, tuple)) or len(value) != FACE_FEATURES:
        return False
    for x in value:
        if isinstance(x, bool) or not isinstance(x, (int, float)):
            return False
        if not math.isfinite(float(x)) or abs(float(x)) > 1.0:
            return False
    return True


def face_floats(appearance):
    """Return the stored face as 19 clamped floats, defaulting to a neutral face.

    A character that never visited the clinic still needs a valid array: the
    native clinic refuses to open on anything else.
    """
    face = appearance.get("face") if isinstance(appearance, dict) else None
    if _valid_face(face):
        return [round(float(x), 6) for x in face]
    return [0.0] * FACE_FEATURES


def _faces_match(a, b):
    if not _valid_face(a) or not _valid_face(b):
        return False
    return all(abs(float(x) - float(y)) <= 1e-6 for x, y in zip(a, b))


def city_public_state(ch, sess=None, b=None):
    b = b if isinstance(b, dict) else {}
    qb = char_to_qb(ch)
    md = qb.get("metadata") or {}
    cid = qb.get("citizenid") or ""
    slots = []
    for it in DB.get_inventory(ch["id"]):
        if it["name"] == "phone":
            # phone is exposed as a usable app slot like the NUI expects
            pass
        slots.append({"slot": int(it["slot"]), "item": it["name"], "qty": int(it["amount"] or 1), "info": it.get("info") or {}})
    veh = DB.list_vehicles(cid)
    keys = []
    for v in veh:
        phase = "out" if (v.get("state") or "garage") in ("out", "active", "spawned") else "stored"
        keys.append({"plate": v["plate"], "model": v["model"], "lotName": "Kota" if phase == "out" else "Garasi",
                     "phase": phase, "breached": False, "lent": False, "borrowed": False,
                     "adminSerial": None, "vehicleClass": int((v.get("meta") or {}).get("class") or 0)})
    catalog = {}
    defs = DB.list_item_defs() or {}
    items_iter = defs.items() if isinstance(defs, dict) else [(r.get("name"), r) for r in defs if isinstance(r, dict)]
    for nm, row in items_iter:
        catalog[nm] = [row.get("label") or nm, int(row.get("weight") or 100), int(row.get("weight") or 100)]
    # ensure shop items have catalog defs
    for nm, defn in SHOP_CATALOG.items():
        catalog.setdefault(nm, [defn["label"], 100, 100])
    appearance = qb.get("appearance") or {}
    wear = appearance.get("wear") if isinstance(appearance.get("wear"), dict) else {}
    # No housing table yet; the inventory UI still expects the key to exist.
    home_keys = []
    fuel = None
    plate_in = str(b.get("plate") or b.get("tank") or b.get("vehicle") or "").strip().upper()
    if "/" in plate_in:
        plate_in = plate_in.rsplit("/", 1)[-1]
    if not plate_in:
        # Pump UI fallback: newest owned vehicle currently out in the city.
        for vv in veh:
            if (vv.get("state") or "") in ("out", "active", "spawned"):
                plate_in = str(vv.get("plate") or "").upper()
                break
        if not plate_in and veh:
            plate_in = str(veh[0].get("plate") or "").upper()
    if plate_in:
        v = DB.get_vehicle_by_plate(plate_in)
        if v and DB.has_vehicle_key(v["id"], cid):
            pub = vehicle_public(v)
            fl = dict(pub["fuel"])
            fl.update({
                "vehicle": f"{v['model']}/{v['plate']}",
                "rate": int(CFG.get("fuel_price", 20)),
                "type": "Listrik" if fl.get("electric") else "Bensin",
            })
            fuel = fl
    place_in = str(b.get("place") or "")
    if not place_in and sess and sess.get("source"):
        # Native-owned `state` reads arrive without a place. Fall back to the
        # counter this source last reported so the shop still resolves.
        place_in = str(VOICE.ensure(int(sess["source"])).get("place") or "")
    shop_in = b.get("shop")
    if not shop_in and place_in:
        lowp = place_in.lower()
        if lowp.startswith("fuel"):
            shop_in = "fuel"
        elif lowp.startswith(("bank", "atm")):
            shop_in = "bank"
        elif lowp.startswith(("arms", "ammu")):
            shop_in = "arms"
        elif lowp.startswith(("clothes", "barber")):
            shop_in = "clothes"
        elif lowp.startswith("surgery"):
            shop_in = "surgery"
    job = qb.get("job") or {}
    return {
        "ok": True, "id": int(sess["source"]) if sess and sess.get("source") else 0,
        "owner": cid, "name": qb.get("name") or "Warga", "citizenid": cid,
        "revision": int(time.time() * 1000),
        "cash": int((qb.get("money") or {}).get("cash") or 0),
        "bank": int((qb.get("money") or {}).get("bank") or 0),
        "crypto": int((qb.get("money") or {}).get("crypto") or 0),
        "food": int(md.get("hunger", 100)), "water": int(md.get("thirst", 100)),
        "health": int(md.get("health", 100)), "armor": int(md.get("armor", 0)),
        "slots": slots, "catalog": catalog, "wear": wear,
        "appearance": appearance, "keys": keys, "homeKeys": home_keys,
        # surgery.js validates this as exactly 19 finite floats inside [-1, 1]
        # and refuses to open the clinic when it does not match.
        "face": face_floats(appearance),
        "stock": [{"item": k, "price": v["price"], "stock": 99, "held": 0} for k, v in SHOP_CATALOG.items()],
        "drops": [dict(d) for d in DROPS.values()],
        "shop": shop_in, "place": place_in,
        "job": job.get("name"), "jobLabel": job.get("label"),
        "role": job.get("label") or "Warga",
        # Set by do_action from the authenticated profile, never by the client.
        # city_public_state has no profile handle, so it leaves this False and
        # the action handler overwrites it before the payload is returned.
        "isAdmin": False,
        "fuel": fuel, "vehicle": (fuel or {}).get("vehicle"),
        "phone": qb.get("phone") or "",
        "maxweight": 120000,
        "gifts": 0,
        "actions": [], "waitingForShop": b.get("waitingForShop"),
        "pumpNet": int(b.get("pumpNet") or (int(time.time() * 1000) % 100000)),
        "pumpToken": int(b.get("pumpToken") or (secrets.randbelow(900000) + 100000)),
        "pumpOffline": False, "pumpSyncing": False,
        "starterModels": 1,
        # Native FICityWear/FIFillStyles expects indexed arrays, not objects.
        "caps": list(WEAR_CAPS),
        "baseStyles": list(WEAR_BASE_STYLES),
        "baseTextures": list(WEAR_BASE_TEXTURES),
        "wearPrices": dict(WEAR_PRICES),
        "garage": ({"id": str(b.get("place") or "garage1"), "name": "Garasi NusaBay", "bikes": str(b.get("place") or "").startswith("bike"),
                    "vehicles": [], "elsewhere": [], "rates": {"hour": 50, "day": 500}, "rental": None, "now": now()}
                   if str(b.get("place") or "").startswith(("garage", "bike")) else None),
    }


def phone_state(ch):
    msgs = DB.query("SELECT peer,direction,body,at,read FROM phone_messages WHERE character_id=? ORDER BY id ASC LIMIT 200", [ch["id"]]) or []
    contacts = DB.query("SELECT number,name FROM phone_contacts WHERE character_id=? ORDER BY name", [ch["id"]]) or []
    threads_map = {}
    for m in msgs:
        peer = m.get("peer") or ""
        th = threads_map.setdefault(peer, {"peer": peer, "messages": [], "lastAt": 0, "preview": "", "dir": m.get("direction")})
        th["messages"].append(m)
        if int(m.get("at") or 0) >= int(th["lastAt"] or 0):
            th["lastAt"] = int(m.get("at") or 0); th["preview"] = m.get("body") or ""; th["dir"] = m.get("direction")
    return {"number": ch.get("phone") or "", "name": ch.get("name") or "Warga",
            "messages": msgs, "contacts": contacts, "threads": list(threads_map.values()), "online": True}


NATIVE_SKIP_EVENTS = {"nusabay:playerMoved", "nusabay:playerJoined", "nusabay:playerLeft"}


def _native_event(ev):
    """Adapt NusaBay EventBus event -> libgtacompat /presence event schema."""
    name = str(ev.get("name") or "event")
    p = ev.get("payload")
    text = ""
    actor = int(ev.get("source") or 0)
    position = None
    if isinstance(p, dict):
        text = str(p.get("text") or p.get("message") or p.get("reason") or "")
        if p.get("authorId") is not None:
            try:
                actor = int(p.get("authorId") or 0)
            except Exception:
                pass
        pos = p.get("position")
        if isinstance(pos, dict) and pos.get("x") is not None:
            try:
                position = [float(pos.get("x") or 0), float(pos.get("y") or 0), float(pos.get("z") or 0)]
            except Exception:
                position = None
    op_map = {
        "nusabay:notify": "notify", "nusabay:notification": "notify", "QBCore:Notify": "notify",
        "nusabay:announce": "announce", "chat:addMessage": "chat", "nusabay:chat": "chat",
        "nusabay:phoneCall": "phone", "nusabay:phoneMessage": "phone",
        "nusabay:teleport": "teleport", "nusabay:life": "life",
        "nusabay:appearance": "appearance", "nusabay:world": "world",
        "nusabay:vehicleState": "vehicle", "nusabay:fuelUpdate": "vehicle",
        "nusabay:phoneThread": "phone",
    }
    op = op_map.get(name, name)
    return {"id": int(ev.get("id") or 0), "op": op, "name": name, "text": text,
            "actor": actor, "position": position, "payload": p, "ts": int(ev.get("ts") or 0)}


def _life_bucket(ch):
    try:
        b = DB.get_state("life:" + str(ch.get("citizenid") or ch.get("id")), {})
        return b if isinstance(b, dict) else {}
    except Exception:
        return {}


def _life_save(ch, bucket):
    try:
        DB.set_state("life:" + str(ch.get("citizenid") or ch.get("id")), bucket or {})
    except Exception:
        pass

def _require_life_session(action, sess, ch, mutating=False):
    if mutating and (not sess or sess.get("state") != "active" or not ch):
        raise ApiError(409, "Sesi kota aktif diperlukan untuk tindakan life.")


def _life_payload(ch, sess, extra=None):
    md = ch.get("metadata") or {}
    bucket = _life_bucket(ch)
    down = bool(md.get("isdead") or md.get("inlaststand") or bucket.get("down"))
    t = now()
    out = {
        "ok": True, "id": int(sess.get("source") or 0) if sess else 0,
        "down": down, "alive": not down,
        "health": int(md.get("health", 100)), "armor": int(md.get("armor", 0)),
        "hunger": int(md.get("hunger", 100)), "thirst": int(md.get("thirst", 100)),
        "revive": False, "incident": bucket.get("incident"),
        "fieldRecovered": bool(bucket.get("fieldRecovered")),
        "carrying": bool(bucket.get("carrying")), "carrierSlot": bucket.get("carrierSlot"),
        "readyAt": int(bucket.get("readyAt") or 0), "serverTime": t, "clock": t,
        "patients": bucket.get("patients") or [], "held": bucket.get("held") or [],
        "transport": bucket.get("transport") or [], "treatment": bucket.get("treatment"),
        "ems": bucket.get("ems"), "token": (sess or {}).get("lease") or (sess or {}).get("ticket") or "",
        "expiresAt": int(bucket.get("expiresAt") or (t + 300)),
        "helping": bucket.get("helping"), "patient": bucket.get("patient"),
        "ends": int(bucket.get("ends") or 0), "version": int(t),
        "money": ch.get("money") or {}, "weapons": md.get("weapons") if isinstance(md.get("weapons"), list) else [],
        "inventory": DB.get_inventory(ch["id"]), "qb": char_to_qb(ch),
    }
    if extra:
        out.update(extra)
    return out


CITY_ACTION_ALIASES = {
    "use": "item.use", "buy": "item.buy", "drop": "item.drop", "pickup": "item.pickup",
    "give": "item.give", "giveCash": "money.transfer", "deposit": "money.deposit",
    "withdraw": "money.withdraw", "refuel": "vehicle.refuel", "appearance": "character.appearance",
    "equip": "item.use",
}


def handle_city_request(prof, b):
    b = b if isinstance(b, dict) else {}
    action = str(b.get("action") or "state")
    sess, ch = _city_session(prof, b)
    if not sess or not ch:
        raise ApiError(409, "Sesi kota belum aktif. Tekan MAIN dulu.")
    src = int(sess.get("source") or 0)
    if action in ("state", "refresh", "open", "close", "near", "layout"):
        place_seen = str(b.get("place") or "").strip().lower()
        if place_seen:
            # Remember the last place the client reported for read-only city
            # requests. Purchase/preview actions use this remembered location,
            # so a request body cannot pick a shop it is not standing in.
            with VOICE.lock:
                VOICE.ensure(src)["place"] = place_seen
        if action == "state":
            return city_public_state(ch, sess, b)
        if action == "near":
            me = VOICE.ensure(src).get("position") or ch.get("position") or {}
            nearby = []
            for s in active_sessions(10**9):
                if s.get("state") != "active" or int(s.get("source") or 0) == src:
                    continue
                other_ch = session_char(s)
                if not other_ch:
                    continue
                pos = VOICE.ensure(int(s["source"])).get("position") or other_ch.get("position") or {}
                try:
                    if math.dist((me.get("x", 0), me.get("y", 0), me.get("z", 0)),
                                 (pos.get("x", 0), pos.get("y", 0), pos.get("z", 0))) <= 3.5:
                        nearby.append({"id": int(s["source"]), "name": other_ch.get("name"), "give": True})
                except Exception:
                    pass
            st = dict(city_public_state(ch, sess, b))
            st["nearby"] = nearby
            if st.get("fuel"):
                st["vehicle"] = st["fuel"].get("vehicle")
            return st
        if action == "layout":
            return {"ok": True, "revision": int(time.time() * 1000),
                    "slots": city_public_state(ch, sess, b)["slots"]}
        if action == "close":
            return {"ok": True}
        return city_public_state(ch, sess, b)

    # --- native city NUI actions (inventory/barber/clothes/surgery/garage/remote) ---
    if action in ("toggle", "appearance"):
        part = str(b.get("part") or "")
        if part not in WEAR_SLOTS:
            raise ValueError("Slot pakaian tidak valid.")
        # The remembered place is authoritative: a purchase body may not pick
        # a shop the character is not standing in.
        place = str(VOICE.ensure(src).get("place") or "").lower()
        if not place.startswith(("clothes", "barber")):
            raise ValueError("Kamu harus berada di toko pakaian.")
        pos = _server_position_of(src)
        try:
            x, y, z = (float(pos[k]) for k in ("x", "y", "z"))
        except (KeyError, TypeError, ValueError):
            raise ValueError("Posisi toko belum tervalidasi.")
        if not all(math.isfinite(v) for v in (x, y, z)) or math.sqrt(x*x+y*y) > 20000:
            raise ValueError("Posisi toko tidak valid.")
        if action == "toggle":
            app = dict(ch.get("appearance") or {})
            wear = dict(app.get("wear") or {}) if isinstance(app.get("wear"), dict) else {}
            cur = dict(wear.get(part) or {})
            cur["off"] = not bool(cur.get("off"))
            wear[part] = cur
            app["wear"] = wear
            ch = DB.update_character(ch["id"], appearance=app)
            with VOICE.lock:
                VOICE.ensure(src)["appearance"] = app
            publish_event("nusabay:appearance", -1, {"appearance": app, "citizenid": ch.get("citizenid")},
                          source=src, important=True)
            broadcast_player_state(src, force=True)
            return {"ok": True, "appearance": app, "wear": wear,
                    "cash": int((ch.get("money") or {}).get("cash") or 0),
                    "revision": int(time.time() * 1000)}
        if part not in WEAR_PRICES:
            raise ValueError("Slot pakaian belum tersedia di katalog server.")
        try:
            style = int(b.get("style"))
        except (TypeError, ValueError):
            raise ValueError("Model pakaian tidak valid.")
        if style < 0:
            raise ValueError("Model pakaian di luar batas.")
        slot = WEAR_SLOTS[part]
        slot_limit = WEAR_CAPS[slot]
        if slot_limit < 1 or style >= slot_limit:
            raise ValueError("Model tidak tersedia untuk karakter ini.")
        texture = b.get("texture", 0)
        try:
            texture = int(texture)
        except (TypeError, ValueError):
            raise ValueError("Warna pakaian tidak valid.")
        if texture < 0 or texture > 25:
            raise ValueError("Warna pakaian di luar batas.")
        arms = b.get("arms")
        if part == "top" and arms is not None:
            try:
                arms = int(arms)
            except (TypeError, ValueError):
                raise ValueError("Lengan pakaian tidak valid.")
            if arms < 0 or arms >= WEAR_CAPS[14]:
                raise ValueError("Lengan pakaian di luar batas.")
        else:
            arms = None
        nonce = str(b.get("nonce") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,128}", nonce):
            raise ValueError("Nonce transaksi tidak valid.")
        price = WEAR_PRICES[part]
        tx = DB.purchase_appearance(ch["id"], part, style, price, nonce,
                                    texture=texture, arms=arms)
        ch = tx["character"]
        app = ch.get("appearance") or {}
        wear = app.get("wear") or {}
        money = ch.get("money") or {}
        payload = {"appearance": app, "citizenid": ch.get("citizenid")}
        publish_event("nusabay:appearance", -1, payload, source=src, important=True)
        with VOICE.lock:
            VOICE.ensure(src)["appearance"] = app
        broadcast_player_state(src, force=True)
        if not tx["duplicate"]:
            DB.audit(ch["citizenid"], "appearance", "purchase", part,
                     {"style": style, "price": price, "ref": nonce})
        return {"ok": True, "appearance": app, "wear": wear, "price": tx["price"],
                "cash": int(money.get("cash") or 0), "revision": int(time.time() * 1000)}

    if action in ("tryStyle", "stopPreview"):
        # These are local-only native ped operations. The native bridge owns the
        # loadout mutation; a server acknowledgement must never fake completion.
        return {"ok": False, "error": "Aksi preview harus ditangani bridge native."}
    if action in ("preview", "previewFace", "shopLook", "style", "keyboard", "store"):
        return {"ok": False, "error": "Aksi belum didukung."}

    if action in ("surgery",):
        return do_face_surgery(ch, src, b)

    if action == "bandage":
        if not DB.has_item(ch["id"], "bandage", 1):
            raise ValueError("Perban tidak ada di tas.")
        DB.remove_item(ch["id"], "bandage", 1)
        with DB.lock:
            md = DB.update_metadata(ch["id"], needsmod.use_item(DB.get_metadata(ch["id"]), "bandage"))
        health = md["health"]
        publish_needs(src, ch["id"], md, force=True)
        publish_event("QBCore:Client:OnItemUpdate", src, {"items": DB.get_inventory(ch["id"]), "item": "bandage"})
        return {"ok": True, "health": health, "revision": int(time.time() * 1000)}

    if action == "equip":
        it = str(b.get("item") or "")
        if not it:
            raise ValueError("Item wajib diisi.")
        if it in ("pistol", "pistol50", "ceramic", "weapon_pistol", "weapon_pistol50", "weapon_ceramicpistol"):
            md = DB.get_metadata(ch["id"])
            DB.update_metadata(ch["id"], {"weapon": it, "armed": True})
            publish_event("nusabay:weapon", src, {"weapon": it})
            return {"ok": True, "equipped": it, "metadata": dict(md, weapon=it, armed=True)}
        return do_action(sess, prof or DB.account_by_token(sess.get("token") or ""), ch, "item.use", b)

    if action in ("lockpickStart", "lockpickProbe", "lockpickFinish", "lockpickCancel"):
        st = dict(((sess.get("data") or {}).get("lockpick") or {}))
        if action == "lockpickStart":
            if not DB.has_item(ch["id"], "lockpick", 1):
                raise ValueError("Lockpick tidak ada di tas.")
            DB.remove_item(ch["id"], "lockpick", 1)
            st = {"nonce": str(b.get("nonce") or secrets.token_hex(4)), "at": now(), "mode": str(b.get("mode") or "ignition")}
            data = dict(sess.get("data") or {}); data["lockpick"] = st
            DB.update_session(sess["lease"], data=data)
            return {"ok": True, "mode": st["mode"], "taps": 3, "duration": 8000, "success": True}
        if action == "lockpickProbe":
            return {"ok": True, "near": 3.0, "revision": int(time.time() * 1000)}
        if action == "lockpickFinish":
            ok = bool(st.get("nonce")) and str(b.get("nonce") or st.get("nonce")) == str(st.get("nonce"))
            data = dict(sess.get("data") or {}); data.pop("lockpick", None)
            DB.update_session(sess["lease"], data=data)
            return {"ok": True, "success": ok, "mode": st.get("mode", "ignition"),
                    "level": int(ch.get("level") or 1), "xp": int(ch.get("xp") or 0)}
        data = dict(sess.get("data") or {}); data.pop("lockpick", None)
        DB.update_session(sess["lease"], data=data)
        return {"ok": True}

    if action == "civic":
        cid_num = 0
        try:
            cid_num = abs(hash(str(ch.get("citizenid") or ch["id"]))) % 90000000 + 10000000
        except Exception:
            cid_num = int(ch["id"]) * 1000
        operation = str(b.get("operation") or "status")
        target = b.get("target")
        row = {"id": cid_num, "name": ch.get("name") or "Warga", "issued": int(ch.get("created_at") or now()),
               "nearby": True, "duty": None, "queue": []}
        if operation == "duty":
            row["duty"] = "duty"
            row["queue"] = [{"id": int(s["source"])} for s in active_sessions(10**9)
                            if s.get("state") == "active" and int(s.get("source") or 0) != src][:8]
        elif operation == "issue" and target is not None:
            row["id"] = target
        return row

    if action == "starterClaim":
        plate = str(b.get("plate") or "").strip().upper()
        model = re.sub(r"[^a-zA-Z0-9_]", "", str(b.get("model") or "bmx"))[:32].lower() or "bmx"
        v = DB.get_vehicle_by_plate(plate) if plate else None
        if v and (v.get("owner") != ch["citizenid"] or str(v.get("model") or "").lower() != model):
            raise PermissionError("Kendaraan ini bukan milikmu.")
        if not v:
            if model != "bmx":
                raise ValueError("Klaim kendaraan baru hanya berlaku untuk BMX.")
            v = next((owned for owned in DB.list_vehicles(ch["citizenid"])
                      if str(owned.get("model") or "").lower() == model), None)
        if not v:
            for _ in range(20):
                cand = "NB" + "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ0123456789") for _ in range(5))
                if not DB.get_vehicle_by_plate(cand):
                    plate = cand
                    break
            v = DB.create_vehicle(ch["citizenid"], model, plate, {}, {}, {})
        return {"ok": True, "vehicle": vehicle_public(v)}

    if action in ("starterKey", "store", "lockHome", "adminKey", "remoteRecall", "remoteOpen",
                  "remoteCommand", "remotePeople", "remoteClose", "remote"):
        plate = str(b.get("plate") or "").strip().upper()
        if action == "remoteRecall" and plate:
            v = DB.get_vehicle_by_plate(plate)
            if v and v.get("owner") != ch["citizenid"]:
                raise PermissionError("Bukan pemilik kendaraan.")
        if action == "store" and plate and not b.get("confirm"):
            return {"ok": True, "confirm": True, "name": "Garasi NusaBay", "plate": plate,
                    "revision": int(time.time() * 1000)}
        return {"ok": True, "plate": plate, "revision": int(time.time() * 1000)}

    if action in ("openTablet", "openRadio", "remoteView", "closeUI"):
        return {"ok": True, "action": action}

    if action == "phone":
        sub = str(b.get("op") or b.get("sub") or "state")
        if sub == "send":
            do_action(sess, prof or DB.account_by_token(sess.get("token") or ""), ch, "phone.send",
                      {"to": b.get("to"), "body": b.get("body") or b.get("text")})
        elif sub == "addContact":
            num = str(b.get("number") or "").strip()[:32]
            nm = str(b.get("name") or num).strip()[:48] or num
            if num:
                DB.query("INSERT OR REPLACE INTO phone_contacts(character_id,number,name) VALUES(?,?,?)",
                         [ch["id"], num, nm])
        elif sub == "thread":
            peer = str(b.get("peer") or "")
            DB.query("UPDATE phone_messages SET read=1 WHERE character_id=? AND peer=?", [ch["id"], peer])
        elif sub == "call":
            publish_event("nusabay:phoneCall", src, {"from": ch.get("phone") or "", "to": str(b.get("number") or ""),
                                                     "name": ch.get("name") or "", "at": now()})
        return {"ok": True, "phone": phone_state(DB.get_character(ch["id"]))}
    # Map bare NUI action names to server-authoritative do_action.
    act = CITY_ACTION_ALIASES.get(action, action)
    body = dict(b)
    if action == "giveCash":
        body["toSource"] = b.get("target")
        body["amount"] = b.get("qty") or b.get("amount")
        body["account"] = "cash"
        body["_action"] = "money.transfer"
        act = "money.transfer"
    if act == "money.deposit" or act == "money.withdraw":
        body["amount"] = b.get("qty") or b.get("amount")
    if act == "vehicle.refuel":
        body["plate"] = b.get("plate") or b.get("tank")
        if b.get("qty") is not None and b.get("litres") is None:
            body["litres"] = b.get("qty")
    res = do_action(sess, prof or DB.account_by_token(sess.get("token") or ""), ch, act, body)
    if action in ("deposit", "withdraw") and isinstance(res, dict) and res.get("money"):
        res.update({"cash": res["money"].get("cash"), "bank": res["money"].get("bank"),
                    "id": src, "revision": int(time.time() * 1000)})
    if action == "refuel" and isinstance(res, dict) and res.get("fuel"):
        plate_r = str(res.get("plate") or b.get("plate") or b.get("tank") or "").upper()
        vr = DB.get_vehicle_by_plate(plate_r) if plate_r else None
        veh_label = f"{vr['model']}/{vr['plate']}" if vr else plate_r
        fl = dict(res["fuel"])
        fl.update({"vehicle": veh_label, "rate": int(CFG.get("fuel_price", 20)),
                   "type": "Listrik" if fl.get("electric") else "Bensin"})
        res["fuel"] = fl
        res["vehicle"] = veh_label
        res["id"] = src
        res["cash"] = int((DB.get_character(ch["id"]).get("money") or {}).get("cash") or 0)
        res["revision"] = int(time.time() * 1000)
        if res.get("qty") is not None:
            res["qty"] = res.get("qty")
        if res.get("price") is not None:
            res["price"] = res.get("price")
    if action == "use" and isinstance(res, dict):
        st = city_public_state(DB.get_character(ch["id"]), sess, b)
        res["food"] = st["food"]; res["water"] = st["water"]; res["health"] = st["health"]
        res["slots"] = st["slots"]; res["id"] = src; res["revision"] = st["revision"]
        if st.get("fuel"):
            res["fuel"] = st["fuel"]; res["vehicle"] = st["fuel"].get("vehicle")
    if isinstance(res, dict) and action in ("state", "near", "layout", "buy", "drop", "pickup", "give", "use"):
        if "revision" not in res:
            res["revision"] = int(time.time() * 1000)
        if "id" not in res:
            res["id"] = src
        # The admin panel button is driven by this flag. It is derived from the
        # authenticated profile here, so a client that edits the JSON cannot
        # make the button appear for a non-admin (the actions stay gated anyway).
        if "isAdmin" in res:
            res["isAdmin"] = bool(is_admin_profile(prof))
    return res


# ---- Lua bridge glue ----
def _session_from_source(source):
    sess = find_session_by_source(source)
    if not sess:
        return None, None
    ch = session_char(sess)
    return sess, ch


def lua_bridge_handler(op, payload):
    if op == "money_change":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        if not ch:
            raise ValueError("player_not_found")
        return DB.money_change(ch["id"], payload.get("account") or "cash", int(payload.get("delta") or 0),
                               payload.get("reason") or "lua", payload.get("ref") or "", payload.get("kind") or "lua")
    if op == "money_set":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        if not ch:
            raise ValueError("player_not_found")
        account = payload.get("account") or "cash"
        before = int((ch.get("money") or {}).get(account) or 0)
        delta = int(payload.get("amount") or 0) - before
        return DB.money_change(ch["id"], account, delta, payload.get("reason") or "set_money")
    if op == "set_job":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        if not ch:
            raise ValueError("player_not_found")
        return DB.set_job(ch["id"], payload.get("job") or "unemployed", int(payload.get("grade") or 0),
                          payload.get("onduty"), payload.get("isboss"))
    if op == "add_item":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        if not ch:
            raise ValueError("player_not_found")
        item = str(payload.get("item") or "")
        ensure_item_def(item)
        res = DB.add_item(ch["id"], item, int(payload.get("amount") or 1), payload.get("info") or {})
        DB.audit("lua", "inventory", "add_item", ch["citizenid"], {"item": item, "amount": res["amount"]})
        return {"ok": True, "slot": res["slot"], "items": DB.get_inventory(ch["id"])}
    if op == "remove_item":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        if not ch:
            raise ValueError("player_not_found")
        try:
            DB.remove_item(ch["id"], str(payload.get("item") or ""), int(payload.get("amount") or 1), payload.get("slot"))
        except ValueError as e:
            return {"ok": False, "error": str(e), "items": DB.get_inventory(ch["id"])}
        return {"ok": True, "items": DB.get_inventory(ch["id"])}
    if op == "refresh_items":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        return {"ok": True, "items": DB.get_inventory(ch["id"])} if ch else {"ok": False, "items": []}
    if op == "clear_inventory":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        if ch:
            DB.query("DELETE FROM inventories WHERE character_id=?", [ch["id"]])
        return {"ok": True}
    if op == "set_metadata":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        if not ch:
            raise ValueError("player_not_found")
        md = DB.update_metadata(ch["id"], {str(payload.get("key") or "value"): payload.get("value")})
        return {"ok": True, "metadata": md}
    if op == "rp":
        # Lua -> roleplay verb. Same validation and DB path as the HTTP and
        # UDP transports: rp.normalize is the only door.
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        if not ch:
            raise ValueError("player_not_found")
        verb = str(payload.get("verb") or "")
        fields = payload.get("fields") if isinstance(payload.get("fields"), dict) else {}
        return run_rp(src, ch, rpmod.normalize(verb, fields))
    if op == "save_player":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        if not ch:
            return {"ok": False}
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        patch = {}
        for k in ("position", "heading", "appearance", "gang", "xp", "level"):
            if k in data:
                patch[k] = data[k]
        if isinstance(data.get("metadata"), dict):
            # Lua holds a copy from login; these keys change on the server since
            # then and only move through set_metadata.
            DB.update_metadata(ch["id"], {k: v for k, v in data["metadata"].items() if k not in LIVE_METADATA})
        DB.update_character(ch["id"], **patch)
        return {"ok": True}
    if op == "get_player":
        src = int(payload.get("source") or 0)
        sess, ch = _session_from_source(src)
        return char_to_qb(ch) if ch else None
    if op == "emit_client":
        publish_client_event(str(payload.get("name") or ""), int(payload.get("target") if payload.get("target") is not None else -1),
                             payload.get("args") or [], source=int(payload.get("source") or 0))
        return {"ok": True}
    if op == "state_set":
        key = str(payload.get("key") or "global")
        cur = DB.get_state(key, {})
        if not isinstance(cur, dict):
            cur = {}
        cur[str(payload.get("field") or "")] = payload.get("value")
        DB.set_state(key, cur)
        return {"ok": True}
    return None


def lua_action_handler(action):
    typ = action.get("type")
    if typ == "client_event":
        name = str(action.get("name") or "")
        target = int(action.get("target") if action.get("target") is not None else -1)
        args = action.get("args")
        if not isinstance(args, list):
            args = [args] if args is not None else []
        publish_client_event(name, target, args)
    elif typ == "notify":
        src = int(action.get("src") or -1)
        send_notification(src, action.get("text") or "",
                          title=action.get("title") or "",
                          kind=action.get("kind") or "info",
                          duration=action.get("length") or 4000,
                          icon=action.get("icon") or "",
                          sound=bool(action.get("sound")))
        if src > 0:
            publish_event("QBCore:Notify", src, {"text": action.get("text") or "", "kind": action.get("kind") or "primary",
                                                 "length": action.get("length") or 4000})
    elif typ == "drop_player":
        kick_source(int(action.get("src") or 0), action.get("reason") or "Dropped", "lua")
    elif typ == "console_command":
        execute_console(str(action.get("command") or ""), actor="lua")
    elif typ == "convar":
        DB.kv_set("convar:" + str(action.get("name")), action.get("value"))
    elif typ == "state_set":
        key = str(action.get("key") or "global")
        cur = DB.get_state(key, {})
        if isinstance(cur, dict) and action.get("field") is not None:
            cur[str(action.get("field"))] = action.get("value")
            DB.set_state(key, cur)
        publish_event("nusabay:stateBag", -1, {"key": key, "field": action.get("field"), "value": action.get("value")})
    elif typ == "eval_result":
        logline(f"[lua:eval] ok={action.get('ok')} {action.get('result') or ''}")


def init_lua():
    global LUA
    try:
        import lua_bridge
    except Exception as e:
        logline(f"[lua] import error {e}")
        return None
    handlers = {}
    for op in ("money_change", "money_set", "set_job", "add_item", "remove_item", "refresh_items",
               "clear_inventory", "set_metadata", "save_player", "get_player", "emit_client", "state_set", "rp"):
        handlers[op] = (lambda o: (lambda payload: lua_bridge_handler(o, payload)))(op)
    LUA = lua_bridge.LuaWorker(
        ROOT, db=DB,
        resources_getter=lambda: ROOT / "resources",
        players_getter=lua_players_snapshot,
        resources_list_getter=lambda: [{"name": r["name"], "state": r["state"]} for r in DB.resource_list()],
        handlers=handlers,
        log_fn=lambda s: (print(s, flush=True), logline(s)),
        on_actions=lua_action_handler,
    )
    if LUA.start():
        for r in (LUA.resources or []):
            try:
                DB.resource_set(r.get("name"), r.get("state") or "started")
            except Exception:
                pass
        tick_thread = threading.Thread(target=lua_tick_loop, daemon=True)
        tick_thread.start()
    return LUA


def lua_tick_loop():
    while True:
        time.sleep(0.08)
        if LUA:
            try:
                LUA.tick()
            except Exception:
                pass


def lua_emit(name, args=None, source=0):
    if not LUA:
        return
    try:
        LUA.emit_event(name, list(args or []), source)
    except Exception as e:
        STATS["lua_errors"] += 1
        logline(f"[lua] emit {name} error {e}")


def detach_lua_player(source):
    if LUA:
        try:
            LUA.emit_event("nusabay:playerUnloaded", [int(source)], 0)
        except Exception:
            pass


def attach_lua_player(sess):
    ch = session_char(sess)
    if not ch or not LUA:
        return
    try:
        LUA.emit_event("nusabay:playerLoaded", [int(sess["source"]), char_to_qb(ch)], 0)
    except Exception as e:
        logline(f"[lua] attach error {e}")


# ---- session helpers ----
def is_admin_profile(prof):
    if not prof:
        return False
    roles = set(str(r).lower() for r in (prof.get("roles") or []))
    return bool(roles & ADMIN_ROLES)


def is_admin_request(prof, headers=None):
    headers = headers or {}
    low = {str(k).lower(): v for k, v in dict(headers).items()}
    tok = low.get("x-admin-token") or low.get("x-store-token") or ""
    return STORE.check_admin(tok) or is_admin_profile(prof)


def alloc_source():
    used = set()
    for s in DB.active_sessions(max_age=10**9):
        try:
            used.add(int(s.get("source") or 0))
        except Exception:
            pass
    for _ in range(200):
        n = secrets.randbelow(89999) + 10001
        if n not in used:
            return n
    return secrets.randbelow(899999) + 100001


def session_public(sess, include_private=False):
    if not sess:
        return None
    out = {
        "lease": sess["lease"], "source": int(sess["source"]) if sess.get("source") else None,
        "state": sess.get("state"), "characterId": sess.get("character_id"),
        "citizenid": sess.get("citizenid"), "ticket": sess.get("ticket") if include_private else None,
        "createdAt": sess.get("created_at"), "lastSeen": sess.get("last_seen"),
        "discord": sess.get("discord"),
    }
    if not include_private:
        out.pop("ticket", None)
    return out


def terminate_session(sess, reason="Dikonfirmasi keluar", notify=True):
    if not sess:
        return
    lease = sess["lease"]
    src = int(sess.get("source") or 0)
    DB.update_session(lease, state="disconnected")
    if src:
        if notify:
            publish_event("nusabay:terminated", src, {"reason": reason, "at": now()}, important=True)
            publish_event("QBCore:Client:OnPlayerUnload", src, {"reason": reason})
            _publish_nearby_player_event("nusabay:playerLeft", {"id": src, "citizenid": sess.get("citizenid")}, src)
        detach_lua_player(src)
        jobsmod.drop(src)
        VOICE.remove(src)
        voice_udp_unregister(src)
        with SYNC_LOCK:
            SYNC.unregister(src)
        EVENT_BUS.reset_source(src)
        ANTICHEAT.reset(src)
        with PLAYER_SYNC_LOCK:
            PLAYER_SYNC["last_broadcast"].pop(src, None)
            PLAYER_SYNC["pending"].pop(src, None)
    logline(f"[session] disconnect source={src} lease={lease[:10]} reason={reason}")
    DB.audit("session", "session", "disconnect", str(src), {"reason": reason})


def kick_source(source, reason="Dikeluarkan admin", actor="admin"):
    sess = find_session_by_source(int(source))
    if not sess:
        return False
    terminate_session(sess, reason, notify=True)
    p2p_drop(sess.get("discord"), reason)
    DB.audit(actor, "admin", "kick", str(source), {"reason": reason})
    return True


def kick_discord(discord, reason="Dikeluarkan admin", actor="admin"):
    count = 0
    for sess in active_sessions(10**9):
        if str(sess.get("discord")) == str(discord) and sess.get("state") == "active":
            terminate_session(sess, reason, notify=True)
            count += 1
    if count:
        p2p_drop(discord, reason)
    DB.audit(actor, "admin", "kick_discord", str(discord), {"reason": reason, "count": count})
    return count > 0


def ban_target(target, reason="", seconds=0, actor="admin"):
    until = int(time.time() + int(seconds)) if int(seconds or 0) > 0 else 0
    DB.add_ban(str(target), reason, until, actor)
    kick_discord(str(target), "Banned: " + str(reason or "pelanggaran"), actor)
    DB.audit(actor, "admin", "ban", str(target), {"reason": reason, "until": until})
    return {"target": str(target), "reason": reason, "until": until}


def get_ban_for(prof, source_ip=""):
    if not prof:
        return None
    for target in (str(prof.get("discord") or ""), str(prof.get("license") or ""), str(prof.get("username") or "")):
        if not target:
            continue
        b = DB.get_ban(target)
        if b:
            return b
    return None


def build_play_payload(prof, sess, ch):
    qb = char_to_qb(ch)
    md = qb.get("metadata") or {}
    down = bool(md.get("isdead") or md.get("inlaststand"))
    life = {"down": down, "alive": not down, "revive": False,
            "health": md.get("health", 100), "armor": md.get("armor", 0),
            "food": md.get("hunger", 100), "water": md.get("thirst", 100)}
    vip = STORE.get_vip(str(prof.get("discord") or ""))
    charinfo = qb.get("charinfo") or {}
    character = {
        "id": ch["id"], "name": qb.get("name") or prof.get("name"), "citizenid": qb.get("citizenid"),
        "identity": {"first": charinfo.get("firstname", prof.get("name")), "last": charinfo.get("lastname", "Citizen")},
        "roleplayName": qb.get("name") or prof.get("name"),
        "cash": qb["money"]["cash"], "bank": qb["money"]["bank"],
        "job": qb.get("job"), "appearance": qb.get("appearance"),
        "position": qb.get("position"), "heading": qb.get("heading", 0),
        # Native creator state: the client writes `creator` back to the engine's
        # Online/character.json before boot; `creatorDone=false` means the engine
        # should start in the character creator (first spawn only).
        "creator": (qb.get("appearance") or {}).get("creator") if isinstance(qb.get("appearance"), dict) else None,
        "creatorDone": bool(md.get("creator_done")),
        # The look in GTA's own numbers (pedlook.py). Without it the phone opens the
        # appearance editor; with it the phone dresses the ped before play.
        "look": character_look(ch),
        "lookDone": bool(md.get("look_done")) and character_look(ch) is not None,
    }
    # Server-owned spawn identity: the client forwards this to native, which resolves
    # the position itself. The name is the contract, never raw coordinates.
    spawn_name = (md.get("spawn") or DEFAULT_SPAWN)
    if spawn_name not in SPAWN_POINTS:
        spawn_name = DEFAULT_SPAWN
    spawn_pt = SPAWN_POINTS[spawn_name]
    return {
        "id": str(sess["source"]), "player": str(sess["source"]), "ticket": sess["ticket"], "lease": sess["lease"],
        "token": sess.get("token") or "", "version": 2, "resourceRevision": (sess.get("data") or {}).get("resourceRevision") or current_revision(),
        "sessionCode": room_code_for(prof.get("discord")), "profile": prof, "life": life, "vip": vip,
        "progress": {"character": character, "money": qb["money"], "job": qb["job"]["name"],
                     "jobLabel": qb["job"]["label"], "xp": qb.get("xp", 0), "level": qb.get("level", 1), "qb": qb},
        "character": character, "qb": qb, "phone": qb.get("phone") or "", "phoneNumber": qb.get("phone") or "",
        "membership": "vip" if vip.get("active") else "active",
        "welcome": "Selamat datang di NusaBay Roleplay.", "world": dict(WORLD),
        "uiRevision": ui_revision(), "modsRevision": mods_revision(),
        "spawn": spawn_name,
        "world": world_settings(),
        "spawnPoint": {"x": spawn_pt["x"], "y": spawn_pt["y"], "z": spawn_pt["z"], "h": spawn_pt.get("h", 0.0)},
        "spawnLabel": spawn_pt.get("label") or spawn_name,
        "spawnPickerMap": {str(k): v for k, v in SPAWN_PICKER_MAP.items()},
        "theme": theme_read(),
        **p2p_launch_info(prof.get("discord"), sess["ticket"]),
    }


def create_play_session(prof, body, account_token=""):
    discord = str(prof.get("discord") or "")
    if not discord:
        raise ValueError("Profil Discord tidak valid.")
    ban = get_ban_for(prof)
    if ban:
        raise PermissionError("Banned: " + (ban.get("reason") or "pelanggaran") + (f" ({format_duration_label(int(ban.get('until') or 0) - now())})" if int(ban.get("until") or 0) else ""))
    # duplicate login policy: disconnect older active session for same discord
    lease_in = str(body.get("lease") or "")
    for old in active_sessions(10**9):
        if str(old.get("discord")) == discord and old.get("state") == "active" and old.get("lease") != lease_in:
            terminate_session(old, "Login dari perangkat lain", notify=True)
            p2p_drop(discord, "Login dari perangkat lain")
    active_now = [s for s in active_sessions() if s.get("state") == "active"]
    if len(active_now) >= int(CFG["max_players"]) and not lease_in:
        raise RuntimeError("Server penuh (max %d pemain)." % int(CFG["max_players"]))
    # character selection
    ch = None
    if body.get("characterId") is not None:
        try:
            ch = DB.get_character(int(body["characterId"]), discord)
        except Exception:
            ch = None
        if not ch:
            raise ValueError("Karakter tidak ditemukan.")
        DB.select_character(discord, ch["id"])
    else:
        ch = DB.selected_character(discord)
        if not ch:
            chars = DB.list_characters(discord)
            ch = chars[0] if chars else None
        if not ch:
            raw_first = (prof.get("name") or prof.get("username") or "Warga").split()[0]
            clean_first = re.sub(r"[^A-Za-z' -]", "", raw_first).strip()[:20] or "Warga"
            ch = DB.create_character(discord, {
                "firstname": clean_first,
                "lastname": "Citizen",
                "birthdate": "1990-01-01", "gender": 0, "height": 175, "nationality": "Indonesia",
                "spawn": DEFAULT_SPAWN, "spawn_pos": SPAWN_POINTS[DEFAULT_SPAWN],
            }, prof)
    if not ch:
        raise RuntimeError("Gagal memuat karakter.")
    lease = lease_in or ("ls_" + secrets.token_hex(12))
    source = alloc_source()
    ticket = "tk_" + secrets.token_hex(16)
    data = {
        "resourceRevision": body.get("resourceRevision") or current_revision(),
        "phone": ch.get("phone") or (ch.get("metadata") or {}).get("phone") or "",
        "voiceChat": bool(body.get("voiceChat", True)),
        "serverHost": body.get("serverHost") or "",
        "clientVersion": body.get("clientVersion") or 1,
        "lastPos": None, "lastVehicle": None,
    }
    sess = DB.create_session(lease, discord, ch["id"], ch["citizenid"], source, ticket,
                             account_token or ("pt_" + secrets.token_hex(16)), "active", data)
    # attach voice + world + lua
    VOICE.register(source, ch["name"], position={"x": float((ch.get("position") or {}).get("x") or 0),
                                                  "y": float((ch.get("position") or {}).get("y") or 0),
                                                  "z": float((ch.get("position") or {}).get("z") or 0)})
    with VOICE.lock:
        state = VOICE.ensure(source)
        state["heading"] = _validated_heading(ch.get("heading"))
        state["appearance"] = ch.get("appearance") or {}
        state["place"] = ""
    # Seed movement validation from the server-owned spawn point so a reused
    # source id cannot inherit another player's last position and reject the
    # first real movement samples as teleports.
    ANTICHEAT.seed_position(source, state.get("position") or ch.get("position") or {"x": 0, "y": 0, "z": 0})
    attach_lua_player(sess)
    lua_emit("QBCore:Server:PlayerLoaded", [source, char_to_qb(ch)], source)
    # tell the new client about world, mods, ui, own player
    publish_event("QBCore:Client:OnPlayerLoaded", source, {"qb": char_to_qb(ch), "character": ch, "source": source}, important=True)
    _publish_nearby_player_event("nusabay:playerJoined", _player_world_snapshot(sess), source)
    publish_event("nusabay:world", source, dict(WORLD), important=True)
    publish_event("nusabay:modsUpdated", source, mods_manifest(), important=True)
    publish_event("nusabay:uiUpdated", source, {"revision": ui_revision()}, important=True)
    publish_event("nusabay:voiceRouting", source, VOICE.routes_for(source))
    DB.audit("session", "session", "login", str(source), {"discord": discord, "citizenid": ch["citizenid"], "lease": lease})
    return sess, ch


# ---- world / console / commands ----
def set_world(weather=None, t=None, blackout=None):
    if weather:
        WORLD["weather"] = str(weather).upper()[:24]
    if t is not None:
        try:
            WORLD["time"] = int(t) % 1440
        except Exception:
            pass
    if blackout is not None:
        WORLD["blackout"] = bool(blackout)
    DB.kv_set("world", WORLD)
    publish_event("nusabay:world", -1, dict(WORLD), important=True)
    lua_emit("nusabay:worldUpdated", [dict(WORLD)], 0)


def _arg_list(raw):
    parts = []
    cur = ""
    quote = None
    for ch in str(raw or ""):
        if quote:
            if ch == quote:
                quote = None
            else:
                cur += ch
        elif ch in "\"'":
            quote = ch
        elif ch.isspace():
            if cur:
                parts.append(cur); cur = ""
        else:
            cur += ch
    if cur:
        parts.append(cur)
    return parts


def execute_console(command, actor="console", source=0):
    raw = str(command or "").strip()
    if not raw:
        return {"ok": False, "error": "empty"}
    if raw.lower().startswith("say "):
        msg = raw[4:].strip()
        publish_event("nusabay:announce", -1, {"text": msg, "kind": "announce"}, important=True)
        publish_client_event("chat:addMessage", -1, [{"template": "<b>[SERVER]</b> " + msg}])
        return {"ok": True, "message": "broadcast"}
    parts = _arg_list(raw)
    cmd = parts[0].lstrip("/").lower()
    args = parts[1:]
    if cmd in ("ensure", "start", "restart", "stop", "refresh") and args:
        name = args[0]
        action = command if cmd in ("ensure", "start", "restart", "stop", "refresh") else cmd
        if cmd == "ensure":
            action = "start"
        if LUA:
            res = LUA.resource(action, name)
            DB.resource_set(name, "started" if action in ("start", "restart", "refresh") and res.get("ok") else ("stopped" if action == "stop" else "error"),
                            error=(res.get("error") or "")[:500])
        publish_event("nusabay:resource", -1, {"name": name, "action": action, "by": actor})
        return {"ok": True, "resource": name, "action": action}
    if cmd == "set":
        if len(args) >= 2:
            val = " ".join(args[1:])
            if args[0] in CFG_TUNABLE:
                try:
                    number = float(val)
                except ValueError:
                    number = -1.0
                if not math.isfinite(number) or number < 0:
                    raise ValueError(args[0] + " harus berupa angka 0 atau lebih.")
                CFG[args[0]] = number
            DB.kv_set("convar:" + args[0], val)
            if args[0] == "sv_maxclients":
                try:
                    CFG["max_players"] = max(1, min(512, int(val)))
                except Exception:
                    pass
            return {"ok": True, "set": args[0], "value": val}
        return {"ok": True}
    if cmd in ("add_ace", "add_principal", "add_principal", "sv_maxclients"):
        return {"ok": True, "command": cmd, "args": args}
    if cmd == "exec":
        if args and (ROOT / args[0]).exists():
            count = 0
            for line in (ROOT / args[0]).read_text(errors="replace").splitlines():
                line = line.strip()
                if line and not line.startswith("#"):
                    execute_console(line, actor=actor)
                    count += 1
            return {"ok": True, "executed": count}
        return {"ok": False, "error": "cfg_not_found"}
    if cmd == "eval" and LUA:
        code = raw[5:].strip() if raw.lower().startswith("eval ") else " ".join(args)
        res = LUA.eval(code)
        return {"ok": True, "result": [a.get("result") for a in res.get("actions", []) if a.get("type") == "eval_result"]}
    # Lua command dispatch
    if LUA:
        LUA.console(cmd, args, raw)
    return {"ok": True, "command": cmd, "args": args}


def parse_cfg_file():
    for name in ("nusabay.cfg", "server.cfg"):
        p = ROOT / name
        if not p.exists():
            continue
        for line in p.read_text(errors="replace").splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            try:
                execute_console(line, actor="cfg")
            except Exception as e:
                logline(f"[cfg] {name}: {line[:80]} -> {e}")
        break

# ---- gameplay actions (server-authoritative) ----
VEHICLE_LIVE = {}
VEHICLE_LOCK = threading.RLock()


def vehicle_public(v):
    if not v:
        return None
    fuel = v.get("fuel") or {}
    litres = max(0.0, float(fuel.get("litres") or 0))
    cap = max(1.0, float(fuel.get("capacity") or 60))
    with VEHICLE_LOCK:
        live = dict(VEHICLE_LIVE.get(str(v["plate"]), {}))
    return {
        "id": v["id"], "plate": v["plate"], "model": v["model"], "owner": v["owner"],
        "color": v.get("color") or {}, "mods": v.get("mods") or {},
        "fuel": {"litres": round(litres, 2), "capacity": cap, "percent": round(litres / cap * 100, 1),
                 "electric": bool(v.get("meta", {}).get("electric"))},
        "damage": v.get("damage") or {}, "insurance": v.get("insurance") or {},
        "state": v.get("state") or "garage", "position": v.get("position") or {},
        "heading": v.get("heading") or 0, "meta": v.get("meta") or {},
        "engine": bool(live.get("engine", True)), "lights": bool(live.get("lights", False)),
        "locked": bool(live.get("locked", True)), "speed": float(live.get("speed", 0)),
        "speedKmh": round(abs(float(live.get("speed", 0))) * 3.6, 1),
        "keys": v.get("keys") or [],
    }


def vehicle_by_plate_for(plate, char):
    v = DB.get_vehicle_by_plate(str(plate or "").upper())
    if not v:
        raise ValueError("Kendaraan tidak ditemukan.")
    if not DB.has_vehicle_key(v["id"], char["citizenid"]):
        raise PermissionError("Tidak punya kunci kendaraan ini.")
    return v


def broadcast_vehicle_state(v, target=-1):
    pub = vehicle_public(v)
    publish_event("nusabay:vehicleState", target, pub, important=False)
    publish_event("nusabay:fuelUpdate", target, {"plate": v["plate"], "fuel": pub["fuel"], "vehicle": pub})
    return pub


def _get_char_by_source(source):
    sess = find_session_by_source(int(source or 0))
    if not sess:
        return None, None
    return sess, session_char(sess)


def _server_position_of(source):
    src = int(source or 0)
    try:
        pos = VOICE.ensure(src).get("position") or {}
        if pos and pos.get("x") is not None:
            return pos
    except Exception:
        pass
    sess = find_session_by_source(src)
    ch = session_char(sess) if sess else None
    return (ch or {}).get("position") or {}


def _validated_heading(value, fallback=0.0):
    try:
        heading = float(fallback if value is None else value)
    except (TypeError, ValueError):
        raise ValueError("heading tidak valid")
    if not math.isfinite(heading):
        raise ValueError("heading tidak valid")
    return heading % 360.0


def _player_world_snapshot(sess):
    ch = session_char(sess)
    if not ch:
        return None
    src = int(sess.get("source") or 0)
    state = VOICE.ensure(src)
    pos = state.get("position") or ch.get("position") or {}
    appearance = ch.get("appearance") if isinstance(ch.get("appearance"), dict) else {}
    return {
        "id": src, "citizenid": ch.get("citizenid"), "name": ch.get("name") or "Warga",
        "job": (ch.get("job") or {}).get("label") or "Warga",
        "model": "mp_f_freemode_01" if int(ch.get("gender") or 0) == 1 else "mp_m_freemode_01",
        "position": {k: float(pos.get(k) or 0) for k in ("x", "y", "z")},
        "heading": float(state.get("heading") or ch.get("heading") or 0),
        "appearance": appearance,
    }


def _nearby_player_snapshots(source, radius=250.0):
    src = int(source)
    me = VOICE.ensure(src).get("position") or {}
    players = []
    for sess in active_sessions(10**9):
        other = int(sess.get("source") or 0)
        if sess.get("state") != "active" or other == src:
            continue
        snapshot = _player_world_snapshot(sess)
        if not snapshot:
            continue
        pos = snapshot["position"]
        try:
            if math.dist(tuple(float(me.get(k) or 0) for k in ("x", "y", "z")),
                         tuple(pos[k] for k in ("x", "y", "z"))) <= radius:
                players.append(snapshot)
        except (TypeError, ValueError):
            continue
    return players


def _publish_nearby_player_event(name, snapshot, source):
    src = int(source)
    pos = snapshot.get("position") or {}
    for sess in active_sessions(10**9):
        target = int(sess.get("source") or 0)
        if target == src or sess.get("state") != "active":
            continue
        other_pos = VOICE.ensure(target).get("position") or {}
        try:
            distance = math.dist(tuple(float(pos.get(k) or 0) for k in ("x", "y", "z")),
                                 tuple(float(other_pos.get(k) or 0) for k in ("x", "y", "z")))
        except (TypeError, ValueError):
            continue
        if distance <= 250.0:
            publish_event(name, target, snapshot, source=src, important=name.endswith("Joined"))


PLAYER_SYNC_LOCK = threading.RLock()
PLAYER_SYNC = {"last_broadcast": {}, "pending": {}, "timer": None}


def broadcast_player_state(source, state=None, force=False):
    """Coalesce validated ped positions to <=5 Hz per player."""
    src = int(source)
    snapshot = _player_world_snapshot(find_session_by_source(src))
    if not snapshot:
        return
    move = {k: snapshot[k] for k in ("id", "citizenid", "position", "heading")}
    nowm = time.monotonic()
    with PLAYER_SYNC_LOCK:
        last = float(PLAYER_SYNC["last_broadcast"].get(src, 0.0))
        if not force and nowm - last < 0.2:
            PLAYER_SYNC["pending"][src] = move
            if PLAYER_SYNC["timer"] is None:
                timer = threading.Timer(max(0.01, 0.2 - (nowm - last)), _flush_player_states)
                timer.daemon = True
                PLAYER_SYNC["timer"] = timer
                timer.start()
            return
        PLAYER_SYNC["last_broadcast"][src] = nowm
    _publish_nearby_player_event("nusabay:playerMoved", move, src)


def _flush_player_states():
    with PLAYER_SYNC_LOCK:
        PLAYER_SYNC["timer"] = None
        pending = list(PLAYER_SYNC["pending"].items())
        PLAYER_SYNC["pending"].clear()
        nowm = time.monotonic()
        for src, move in pending:
            PLAYER_SYNC["last_broadcast"][src] = nowm
    for src, move in pending:
        _publish_nearby_player_event("nusabay:playerMoved", move, src)


def _distance_sources(a_src, b_src):
    """Metres between two players; far when either has no live position.

    Two players who chose the same spawn point share a stored position, so using
    it would let them rob or arrest each other from anywhere in the city.
    """
    a, b = live_position(a_src), live_position(b_src)
    if not a or not b:
        return 9999.0
    try:
        return math.dist((float(a.get("x") or 0), float(a.get("y") or 0), float(a.get("z") or 0)),
                         (float(b.get("x") or 0), float(b.get("y") or 0), float(b.get("z") or 0)))
    except Exception:
        return 9999.0


SURGERY_PRICE = 500


def do_face_surgery(ch, src, b):
    """Charge and persist a face like surgery.js: 19 floats, nonce-idempotent.

    The client sends the face it started from so a replay cannot silently
    overwrite a face somebody else already paid for.
    """
    place = str(VOICE.ensure(src).get("place") or "").lower()
    if not place.startswith("surgery"):
        raise ValueError("Kamu harus berada di klinik operasi wajah.")
    pos = _server_position_of(src)
    try:
        px, py, pz = (float(pos[k]) for k in ("x", "y", "z"))
    except (KeyError, TypeError, ValueError):
        raise ValueError("Posisi klinik belum tervalidasi.")
    if not all(math.isfinite(v) for v in (px, py, pz)) or math.sqrt(px*px+py*py) > 20000:
        raise ValueError("Posisi klinik tidak valid.")
    base_face = b.get("baseFace")
    face = b.get("face")
    nonce = str(b.get("nonce") or "")
    if not _valid_face(base_face) or not _valid_face(face):
        raise ValueError("Data wajah tidak valid.")
    if not re.fullmatch(r"[A-Za-z0-9_-]{16,128}", nonce):
        raise ValueError("Nonce transaksi tidak valid.")
    if _faces_match(base_face, face):
        raise ValueError("Wajah belum diubah.")
    current = face_floats(ch.get("appearance") or {})
    if not _faces_match(base_face, current):
        raise ValueError("Wajah sudah berubah. Muat ulang sebelum membayar.")
    tx = DB.purchase_face(ch["id"], [round(float(x), 6) for x in face], SURGERY_PRICE, nonce)
    updated = tx["character"]
    app = updated.get("appearance") or {}
    with VOICE.lock:
        VOICE.ensure(src)["appearance"] = app
    publish_event("nusabay:appearance", -1, {"appearance": app, "citizenid": updated.get("citizenid")},
                  source=src, important=True)
    broadcast_player_state(src, force=True)
    if not tx["duplicate"]:
        DB.audit(updated.get("citizenid"), "appearance", "surgery", "face",
                 {"price": SURGERY_PRICE, "ref": nonce})
    return {"ok": True, "face": face_floats(app), "price": int(tx["price"]),
            "cash": int((updated.get("money") or {}).get("cash") or 0),
            "id": src, "revision": int(time.time() * 1000)}


# Every roleplay verb that routes through rp.py. Keeping the list explicit
# means a typo in a wire verb can never silently fall through to "unknown
# action" and look like a transport bug.
RP_ACTIONS = frozenset({
    "player.role", "police.arrest", "medical.heal",
    "police.call", "crime.rob", "crime.paid",
})


def rp_context():
    """Dependency bundle handed to rp.apply so it never imports server.py."""
    def _notify(target, text, kind="info"):
        send_notification(target, text, kind=kind if kind in NOTIFY_KINDS else "info",
                          source=0, important=True)
    return {
        "db": DB,
        "char_by_source": _get_char_by_source,
        "distance": _distance_sources,
        "publish": publish_event,
        "notify": _notify,
        "position": _server_position_of,
        "now": time.time,
    }


def run_rp(src, ch, clean):
    """Run one normalized roleplay verb, whichever transport brought it."""
    out = rpmod.apply(src, ch, clean, rp_context())
    if clean["action"] == "crime.rob":
        # Only stored here: this may run inside a Lua call, so the next needs
        # tick is what publishes it.
        for person in (ch, _get_char_by_source(clean["target"])[1]):
            if person:
                with DB.lock:
                    patch = NEEDS.add_stress(person["id"], DB.get_metadata(person["id"]),
                                             CFG["needs_rob_stress"], time.monotonic())
                    if patch:
                        DB.update_metadata(person["id"], patch)
    return out


# ---- needs, timed work and the HUD state ----
LIVE_METADATA = frozenset({"hunger", "thirst", "stress", "health", "isdead", "inlaststand"})
LIVE_MAX_AGE = 15.0   # seconds a reported position counts as live
HUD_ONLINE = {"at": 0.0, "count": 0}


def publish_needs(src, char_id, md, force=False):
    """Tell one player their vitals, only when a whole number moved."""
    changed = NEEDS.changed(char_id, md)
    if changed or force:
        publish_event("nusabay:needs", src, needsmod.snapshot(md))
        for key, value in changed.items():
            lua_emit("nusabay:playerMetadata", [src, key, value], src)


def live_position(src):
    """The position this player reported moments ago, or None.

    The stored position may be nothing but the spawn point, so a rule that could
    refuse a player must ask here instead of `_server_position_of`.
    """
    with VOICE.lock:
        state = VOICE.players.get(int(src)) or {}
        if time.time() - float(state.get("live_at") or 0) > LIVE_MAX_AGE:
            return None
        return dict(state.get("position") or {}) or None


def job_context():
    def _notify(target, text, title="", kind="job"):
        send_notification(target, text, title=title, kind=kind, icon="money" if kind == "money" else "job")
    return {"db": DB, "cfg": CFG, "now": time.time, "live_position": live_position,
            "publish": publish_event, "notify": _notify}


def needs_tick(sessions):
    """Advance hunger, thirst, stress and running tasks of every connected player."""
    for sess in sessions:
        src, char_id = int(sess.get("source") or 0), sess.get("character_id")
        if not src or not char_id:
            continue
        try:
            # Asked before taking DB.lock: a claim holds the jobs lock while it pays.
            busy = jobsmod.progress(src, {"id": char_id}, time.time()) is not None
            with DB.lock:
                md = DB.get_metadata(char_id)
                if not md:
                    continue
                step = NEEDS.step(char_id, md, time.monotonic(), CFG, busy)
                if step["patch"]:
                    md = DB.update_metadata(char_id, step["patch"])
            publish_needs(src, char_id, md)
            for text in step["warnings"]:
                send_notification(src, text, title="Kondisi tubuh", kind="warning")
            if step["down"]:
                publish_event("nusabay:life", src, {"metadata": md})
                send_notification(src, needsmod.DOWN_TEXT, title="Kondisi tubuh", kind="error", important=True)
            jobsmod.check(src, {"id": char_id, "metadata": md}, job_context())
        except Exception as e:
            STATS["errors"] += 1
            logline(f"[needs] source={src} error {e}")


def _hud_vehicle(state, ch):
    plate = str(state.get("vehicle_plate") or "")
    if not plate or time.time() - float(state.get("live_at") or 0) > LIVE_MAX_AGE:
        return None
    out = {"kmh": round(abs(float(state.get("speed") or 0)) * 3.6, 1), "fuel": None,
           "plate": plate, "label": plate, "locked": False}
    v = DB.get_vehicle_by_plate(plate)
    if v and DB.has_vehicle_key(v["id"], ch["citizenid"]):
        pub = vehicle_public(v)
        out.update(fuel=pub["fuel"]["percent"], label=str(v["model"]).title(), locked=pub["locked"])
    return out


_WORLD_CLOCK = {"at": time.time()}


def world_minute(t=None):
    """City time in minutes. One game minute passes every `minute_seconds` (GTA: 2 s)."""
    t = time.time() if t is None else t
    step = float(CFG.get("minute_seconds") or 2.0)
    passed = int((t - _WORLD_CLOCK["at"]) / step)
    if passed > 0:
        _WORLD_CLOCK["at"] += passed * step
        WORLD["time"] = (int(WORLD.get("time") or 0) + passed) % 1440
    return int(WORLD.get("time") or 0) % 1440


def hud_state(sess, ch):
    """GET /api/game-account/hud (reports/HUD-CONTRACT.md). Reads only."""
    src, t = int(sess["source"]), time.time()
    md, money, job = ch.get("metadata") or {}, ch.get("money") or {}, ch.get("job") or {}
    with VOICE.lock:
        voice = dict(VOICE.ensure(src))
        radio = dict(voice["radio"])
    if t - HUD_ONLINE["at"] > 2.0:
        HUD_ONLINE.update(at=t, count=DB.count_active_sessions())
    items = {}
    for it in ch.get("items") or []:
        if it["name"] in needsmod.CONSUMABLES:
            row = items.setdefault(it["name"], {
                "name": it["name"], "label": (SHOP_CATALOG.get(it["name"]) or {}).get("label") or it["label"], "amount": 0})
            row["amount"] += it["amount"]
    minute = world_minute(t)
    return {
        "ok": True, "serverNow": int(t * 1000),
        "id": src, "name": ch.get("name") or "Warga",
        "online": HUD_ONLINE["count"], "maxPlayers": int(CFG["max_players"]),
        "money": {"cash": int(money.get("cash") or 0), "bank": int(money.get("bank") or 0)},
        "job": {"name": job.get("name") or "unemployed", "label": job.get("label") or "Warga",
                "grade": (job.get("grade") or {}).get("name") or "", "onduty": bool(job.get("onduty", True))},
        "vitals": {**needsmod.snapshot(md), "armor": max(0, min(100, int(md.get("armor") or 0))),
                   "dead": bool(md.get("isdead")), "laststand": bool(md.get("inlaststand"))},
        "voice": {"mode": voice["mode"], "range": int(gameplay.VOICE_RANGES.get(voice["mode"], 10.0)),
                  "talking": bool(voice["talking"])},
        "radio": {"powered": bool(radio["powered"]),
                  "channel": int(radio["channel"]) if radio["powered"] and radio["channel"] else None},
        "vehicle": _hud_vehicle(voice, ch),
        "clock": {"h": minute // 60, "m": minute % 60}, "weather": WORLD.get("weather") or "CLEAR",
        "progress": jobsmod.progress(src, ch, t),
        "tasks": jobsmod.available(src, ch, t),
        "quickItems": list(items.values()),
        "shop": storesmod.view(live_position(src), SHOP_CATALOG),
        "place": live_place(src),
        "world": world_settings(),
        "interact": interactmod.nearby(live_position(src)),
    }


def live_place(src):
    """Where the HUD's compass and map put the player, or None without a fresh report."""
    pos = live_position(src)
    if not pos:
        return None
    with VOICE.lock:
        heading = (VOICE.players.get(int(src)) or {}).get("heading")
    return {"x": pos["x"], "y": pos["y"], "heading": float(heading or 0)}


def map_places():
    """Points on the menu's city map."""
    return ([{"kind": "shop", "label": name, "x": x, "y": y} for x, y, _, name in storesmod.LOCATIONS]
            + [{"kind": "spawn", "label": p["label"], "x": p["x"], "y": p["y"]} for p in SPAWN_POINTS.values()]
            + [{"kind": "zone", "label": z["label"], "x": z["x"], "y": z["y"]} for z in zonesmod.load(log=logline).values()])


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


HP_AFTER_DEATH = 10
# The engine parks the ped here while the player picks an arrival point.
WAITING_ROOM, WAITING_ROOM_RADIUS = (3428.36, 5174.53, 35.81), 40.0


def in_waiting_room(b):
    return math.dist([b[k] for k in ("x", "y", "z")], WAITING_ROOM) <= WAITING_ROOM_RADIUS


def hud_live_report(sess, prof, ch, b):
    """Optional live state in POST /hud. A bad sample never costs the player their HUD."""
    out = {"position": False, "error": ""}
    src, t = int(sess["source"]), time.time()
    with VOICE.lock:
        state = VOICE.ensure(src)
        arrived = bool(state.get("live_at"))
        # The game picks where a ped appears (arrival picker, hospital), so the
        # first sample of a session and the ones after a death set the baseline.
        appeared = not arrived or t < float(state.get("respawn_until") or 0)
    # Taking the waiting room as that first sample would make the real arrival look
    # like a teleport and freeze the stored position there.
    if all(_is_number(b.get(k)) for k in ("x", "y", "z")) and (arrived or not in_waiting_room(b)):
        pos = {"position": {k: b[k] for k in ("x", "y", "z")}}
        plate = b.get("vehicle")
        plate = plate.get("plate") if isinstance(plate, dict) else plate
        if isinstance(plate, str) and plate.strip():
            pos["vehicle"] = plate.rsplit("/", 1)[-1].strip().upper()[:16]
        for key in ("heading", "speed"):
            if _is_number(b.get(key)):
                pos[key] = b[key]
        pos["onVehicle"] = b.get("inVehicle") is True
        if appeared:
            ANTICHEAT.seed_position(src, pos["position"])
        try:
            do_action(sess, prof, ch, "position.update", pos)
            out["position"] = True
        except (ValueError, PermissionError) as e:
            out["error"] = str(e)
    if _is_number(b.get("hp")):
        top = b["maxHp"] if _is_number(b.get("maxHp")) and b["maxHp"] > 0 else 100
        hp = max(0, min(100, int(b["hp"] * 100 / top)))
        if hp == 0:
            # The game respawns the ped by itself. Drop the task and leave the player
            # weak instead of storing a death nobody may be online to revive.
            jobsmod.interrupt(sess["source"], ch, "kamu tumbang.", job_context())
            with VOICE.lock:
                VOICE.ensure(int(sess["source"]))["respawn_until"] = time.time() + 45
            hp = HP_AFTER_DEATH
        with DB.lock:
            md = DB.get_metadata(ch["id"])
            # The game may report damage. Healing stays a server decision.
            if md and not needsmod.is_down(md) and hp < int(md.get("health", 100)):
                DB.update_metadata(ch["id"], {"health": hp})
    return out


# Every action served by admin_panel.py. Like RP_ACTIONS, the list is explicit
# so an unknown admin verb cannot fall through to the generic handler.
ADMIN_ACTIONS = frozenset("admin." + name for name in (
    "state", "players", "kick", "ban", "unban", "setjob", "money", "item",
    "tp", "notify", "announce", "weather", "time", "revive", "flags", "theme",
))


def _set_position(source, x, y, z):
    pos = {"x": float(x), "y": float(y), "z": float(z)}
    sess, target = _get_char_by_source(source)
    if not target:
        raise ValueError("Pemain tidak ditemukan.")
    DB.update_character(target["id"], position=pos)
    DB.touch_character(target["id"])
    VOICE.set_position(source, pos)
    ANTICHEAT.seed_position(source, pos)
    with SYNC_LOCK:
        SYNC.allow_jump(source, (pos["x"], pos["y"], pos["z"]))
    broadcast_player_state(source)
    return pos


def admin_context():
    """Dependency bundle handed to admin_panel so it never imports server.py.

    Every mutation goes through the same helper a console command uses, so the
    audit trail and the money/item paths are identical whichever surface an
    admin used.
    """
    def _notify(target, text, title="", kind="info", important=False):
        return send_notification(target, text, title=title,
                                 kind=kind if kind in NOTIFY_KINDS else "info",
                                 source=0, important=important)

    def _set_world(key, value):
        if key == "weather":
            set_world(weather=value)
        elif key in ("hour", "minute"):
            current = int(WORLD.get("time") or 0)
            hour = int(WORLD.get("time") or 0) // 60
            minute = int(WORLD.get("time") or 0) % 60
            if key == "hour":
                hour = int(value)
            else:
                minute = int(value)
            set_world(t=max(0, min(1439, hour * 60 + minute)))
        return dict(WORLD)

    def _spawn_point(name):
        return SPAWN_POINTS.get(str(name or "").strip().lower())

    def _add_item(char_id, name, qty):
        return DB.add_item(char_id, name, qty)

    return {
        "db": DB,
        "active_sessions": active_sessions,
        "session_char": session_char,
        "char_by_source": _get_char_by_source,
        "position": _server_position_of,
        "max_players": lambda: CFG["max_players"],
        "jobs": DB.list_jobs,
        "items": DB.list_item_defs,
        "flags": ANTICHEAT.recent_flags,
        "world": lambda: dict(WORLD),
        "kick": kick_source,
        "find_session": find_session_by_source,
        "ban": ban_target,
        "unban": DB.unban,
        "set_job": DB.set_job,
        "money_change": DB.money_change,
        "add_item": _add_item,
        "update_metadata": DB.update_metadata,
        "set_position": _set_position,
        "spawn_point": _spawn_point,
        "theme_read": theme_read,
        "theme_write": theme_write,
        "spawns": lambda: [{"id": k, "label": v.get("label") or k}
                           for k, v in SPAWN_POINTS.items()],
        "set_world": _set_world,
        "publish": publish_event,
        "notify": _notify,
        "audit": DB.audit,
        "lua_emit": lua_emit,
        "now": time.time,
    }


def do_action(sess, prof, ch, action, b):
    """Execute one validated server action for the active session/character."""
    action = str(action or "").strip()
    src = int(sess["source"])
    STATS["actions"] += 1
    raw_body = b
    b = b if isinstance(b, dict) else {}
    if not ch:
        raise ValueError("Karakter belum dipilih.")

    # ---------------- economy ----------------
    if action in ("money.transfer",):
        amount = int(b.get("amount") or 0)
        account = b.get("account") or "cash"
        target_char = None
        if b.get("toCitizenId"):
            target_char = DB.get_character_by_citizenid(str(b["toCitizenId"]))
        elif b.get("toCharacterId"):
            target_char = DB.get_character(int(b["toCharacterId"]))
        elif b.get("toSource"):
            _, target_char = _get_char_by_source(b["toSource"])
        if not target_char:
            raise ValueError("Penerima tidak ditemukan.")
        if account == "cash" and b.get("toSource"):
            if _distance_sources(src, b.get("toSource")) > 6.0:
                raise ValueError("Penerima terlalu jauh (maks 6 m).")
        res = DB.transfer_money(ch["id"], target_char["id"], account, amount, b.get("reason") or "transfer")
        DB.audit(ch["citizenid"], "economy", "transfer", target_char["citizenid"], {"amount": amount, "account": account})
        publish_event("QBCore:Client:OnMoneyChange", src, {"account": account, "delta": -amount, "money": res["from"]})
        for ss in active_sessions(10**9):
            if ss.get("character_id") == target_char["id"] and ss.get("state") == "active":
                publish_event("QBCore:Client:OnMoneyChange", int(ss["source"]), {"account": account, "delta": amount, "money": res["to"]})
                publish_event("nusabay:money", int(ss["source"]), {"money": res["to"], "account": account, "delta": amount})
        return {"ok": True, "money": res["from"], "to": target_char["citizenid"], "amount": amount, "ref": res["ref"]}

    if action in ("money.deposit", "money.withdraw"):
        amount = int(b.get("amount") or 0)
        if amount <= 0:
            raise ValueError("Nominal tidak valid.")
        if action == "money.deposit":
            DB.money_change(ch["id"], "cash", -amount, "deposit", kind="deposit")
            res = DB.money_change(ch["id"], "bank", amount, "deposit", kind="deposit")
        else:
            DB.money_change(ch["id"], "bank", -amount, "withdraw", kind="withdraw")
            res = DB.money_change(ch["id"], "cash", amount, "withdraw", kind="withdraw")
        publish_event("nusabay:money", src, {"money": res["money"]})
        return {"ok": True, "money": res["money"]}

    if action in ("money.admin", "money.set"):
        if not is_admin_request(prof, b.get("_headers")):
            raise PermissionError("Hanya admin.")
        account = b.get("account") or "cash"
        if "delta" in b:
            res = DB.money_change(ch["id"], account, int(b.get("delta") or 0), b.get("reason") or "admin", kind="admin")
        else:
            before = int((ch.get("money") or {}).get(account) or 0)
            res = DB.money_change(ch["id"], account, int(b.get("amount") or 0) - before, b.get("reason") or "admin", kind="admin")
        publish_event("nusabay:money", src, {"money": res["money"]})
        return {"ok": True, "money": res["money"]}

    # ---------------- inventory ----------------
    if action in ("item.use", "use.item"):
        name = str(b.get("item") or b.get("name") or "")
        if not name:
            raise ValueError("Item wajib diisi.")
        slot = b.get("slot")
        if not DB.has_item(ch["id"], name, 1):
            raise ValueError("Item tidak ada di inventory.")
        consume = name not in ("phone", "radio", "ipad", "id_card", "driver_license", "lockpick",
                               "weapon_pistol", "weapon_pistol50", "pistol", "pistol50", "ceramic")
        with DB.lock:
            # Take the item first: a wrong slot must not feed anybody for free.
            if consume:
                DB.remove_item(ch["id"], name, 1, slot)
            effects = needsmod.use_item(DB.get_metadata(ch["id"]), name)
            if effects:
                md = DB.update_metadata(ch["id"], effects)
        if effects:
            publish_needs(src, ch["id"], md, force=True)
        lua_emit("nusabay:useItem", [src, name, slot, b.get("info") or {}], src)
        lua_emit("QBCore:Server:UseItem", [src, name], src)
        inv = DB.get_inventory(ch["id"])
        publish_event("QBCore:Client:OnItemUpdate", src, {"items": inv, "item": name})
        return {"ok": True, "item": name, "consumed": consume, "effects": effects, "items": inv}

    if action in ("item.drop",):
        name = str(b.get("item") or "")
        amount = max(1, min(10000, int(b.get("qty") or b.get("amount") or 1)))
        DB.remove_item(ch["id"], name, amount, b.get("slot"))
        drop_id = "dr_" + secrets.token_hex(6)
        pos = DB.get_character(ch["id"]).get("position") or {"x": 0, "y": 0, "z": 0}
        pos = _server_position_of(src) or pos
        with DROPS_LOCK:
            DROPS[drop_id] = {"id": drop_id, "item": name, "amount": amount, "pos": dict(pos), "at": now(), "by": ch["citizenid"]}
        publish_event("nusabay:dropCreated", -1, DROPS[drop_id])
        return {"ok": True, "drop": DROPS[drop_id], "items": DB.get_inventory(ch["id"])}

    if action in ("item.pickup",):
        drop_id = str(b.get("drop") or b.get("id") or "")
        with DROPS_LOCK:
            d = DROPS.get(drop_id)
            if not d:
                raise ValueError("Drop tidak ditemukan.")
            me = _server_position_of(src)
            dp = d.get("pos") or {}
            try:
                if math.dist((float(me.get("x") or 0), float(me.get("y") or 0), float(me.get("z") or 0)),
                             (float(dp.get("x") or 0), float(dp.get("y") or 0), float(dp.get("z") or 0))) > 8.0:
                    raise ValueError("Terlalu jauh dari barang (maks 8 m).")
            except ValueError:
                raise
            except Exception:
                pass
            amount = max(1, min(int(d["amount"]), int(b.get("qty") or d["amount"])))
            ensure_item_def(d["item"])
            DB.add_item(ch["id"], d["item"], amount)
            d["amount"] -= amount
            if d["amount"] <= 0:
                DROPS.pop(drop_id, None)
            publish_event("nusabay:dropRemoved", -1, {"id": drop_id})
        return {"ok": True, "item": d["item"], "amount": amount, "items": DB.get_inventory(ch["id"])}

    if action in ("item.give",):
        name = str(b.get("item") or "")
        amount = max(1, min(10000, int(b.get("qty") or b.get("amount") or 1)))
        target_sess, target_ch = _get_char_by_source(b.get("target") or b.get("targetSource"))
        if not target_ch or not target_sess:
            raise ValueError("Penerima tidak ditemukan.")
        if target_ch["id"] == ch["id"]:
            raise ValueError("Tidak bisa memberi ke diri sendiri.")
        if _distance_sources(src, int(target_sess["source"])) > 6.0:
            raise ValueError("Penerima terlalu jauh (maks 6 m).")
        DB.remove_item(ch["id"], name, amount, b.get("slot"))
        ensure_item_def(name)
        try:
            DB.add_item(target_ch["id"], name, amount, b.get("info") or {})
        except Exception:
            DB.add_item(ch["id"], name, amount)
            raise
        inv = DB.get_inventory(ch["id"])
        publish_event("QBCore:Client:OnItemUpdate", src, {"items": inv, "item": name})
        publish_event("QBCore:Client:OnItemUpdate", int(target_sess["source"]), {"items": DB.get_inventory(target_ch["id"]), "item": name})
        send_notification(int(target_sess["source"]), f"Menerima {amount}x {name}", kind="success", icon="item")
        return {"ok": True, "items": inv, "to": target_ch["citizenid"]}

    if action in ("item.buy",):
        name = str(b.get("item") or b.get("name") or "")
        qty = max(1, min(100, int(b.get("qty") or b.get("amount") or 1)))
        shop = SHOP_CATALOG.get(name)
        if not shop:
            raise ValueError("Item tidak dijual di toko.")
        total = int(shop["price"]) * qty
        ensure_item_def(name)
        if not DB.has_item(ch["id"], name, 1) or True:
            pass
        res = DB.money_change(ch["id"], "cash", -total, f"buy:{name}", kind="purchase")
        try:
            DB.add_item(ch["id"], name, qty)
        except Exception:
            DB.money_change(ch["id"], "cash", total, f"refund:{name}", kind="refund")
            raise
        publish_event("nusabay:money", src, {"money": res["money"]})
        inv = DB.get_inventory(ch["id"])
        publish_event("QBCore:Client:OnItemUpdate", src, {"items": inv, "item": name})
        return {"ok": True, "money": res["money"], "items": inv, "total": total}

    if action == "shop.buy":
        # Same purchase as item.buy, but only from inside a minimarket.
        storesmod.check_purchase(live_position(src), str(b.get("item") or b.get("name") or ""), SHOP_CATALOG)
        return do_action(sess, prof, ch, "item.buy", b)

    # ---------------- jobs / character ----------------
    if action in ("job.set",):
        if not b.get("_admin") and not is_admin_request(prof, b.get("_headers")):
            raise PermissionError("Hanya admin yang dapat mengganti job.")
        job = DB.set_job(ch["id"], str(b.get("job") or "unemployed"), int(b.get("grade") or 0), b.get("onduty"), b.get("isboss"))
        publish_event("QBCore:Client:OnJobUpdate", src, job)
        lua_emit("QBCore:Server:OnJobUpdate", [src, job], src)
        return {"ok": True, "job": job}

    if action in ("job.duty",):
        job = ch.get("job") or {}
        upd = DB.set_job(ch["id"], job.get("name") or "unemployed", int((job.get("grade") or {}).get("level") or 0), bool(b.get("onduty")))
        publish_event("QBCore:Client:OnJobUpdate", src, upd)
        lua_emit("QBCore:Server:OnJobUpdate", [src, upd], src)
        return {"ok": True, "job": upd}

    if action in jobsmod.ACTIONS:
        return jobsmod.apply(src, ch, {**b, "action": action}, job_context())

    if action in ("character.appearance",):
        raise ValueError("Appearance hanya dapat diubah lewat toko tervalidasi.")

    if action in ("character.metadata",):
        md = b.get("metadata") if isinstance(b.get("metadata"), dict) else {}
        # Needs, health and death are server decisions (needs.py, medics, admins). A
        # player who could set them would never be hungry and could not die.
        keys = ("voiceRange",)
        if b.get("_admin") or is_admin_request(prof, b.get("_headers")):
            keys += ("health", "armor", "hunger", "thirst", "stress", "isdead", "inlaststand")
        allowed = {k: v for k, v in md.items() if k in keys}
        if md and not allowed:
            raise PermissionError("Kondisi karakter hanya bisa diubah oleh server.")
        for k in list(allowed):
            if isinstance(allowed[k], (int, float)):
                if k == "health":
                    allowed[k] = max(0, min(200, int(allowed[k])))
                elif k in ("armor", "hunger", "thirst", "stress"):
                    allowed[k] = max(0, min(100, int(allowed[k])))
            elif k in ("isdead", "inlaststand"):
                allowed[k] = bool(allowed[k])
        out = DB.update_metadata(ch["id"], allowed)
        lua_emit("nusabay:playerMetadata", [src, allowed], src)
        publish_event("nusabay:life", src, {"metadata": out})
        return {"ok": True, "metadata": out}

    # ---------------- position & fuel ----------------
    if action in ("position.update", "nusabay:position"):
        pos_in = b.get("position") if isinstance(b.get("position"), dict) else b
        vehicle_plate = b.get("vehicle") or b.get("vehiclePlate")
        speed = b.get("speed")
        if speed is not None:
            try:
                speed = max(0.0, min(150.0, float(speed)))
            except Exception:
                speed = 0.0
        # `onVehicle`: driving a car the server has no plate for, still car speed.
        pos, flags = ANTICHEAT.validate_position(src, pos_in, vehicle_plate or bool(b.get("onVehicle")), speed)
        if flags:
            raise ValueError("Pergerakan ditolak anti-cheat.")
        heading = b.get("heading")
        heading = _validated_heading(heading, ch.get("heading"))
        DB.update_character(ch["id"], position=pos, heading=heading)
        DB.touch_character(ch["id"])
        VOICE.set_position(src, pos)
        with VOICE.lock:
            state = VOICE.ensure(src)
            state["heading"] = heading
            state["appearance"] = ch.get("appearance") or {}
            state["updated"] = now()
            state["live_at"] = time.time()
            state["vehicle_plate"] = str(vehicle_plate or "").upper()[:16]
            state["speed"] = float(speed or 0)
        broadcast_player_state(src)
        # voice proximity changes as players move; coalesced (~5 Hz)
        broadcast_voice_routes(force=False)
        out = {"ok": True, "position": pos, "heading": heading, "flags": flags}
        if vehicle_plate:
            try:
                v = vehicle_by_plate_for(vehicle_plate, ch)
            except Exception:
                v = None
            if v:
                with VEHICLE_LOCK:
                    live = VEHICLE_LIVE.setdefault(str(v["plate"]), {})
                    live["speed"] = float(speed or 0)
                    old_pos = live.get("pos")
                    live["pos"] = pos
                    if "engine" in b:
                        live["engine"] = bool(b["engine"])
                    if "lights" in b:
                        live["lights"] = bool(b["lights"])
                    if "locked" in b:
                        live["locked"] = bool(b["locked"])
                    if isinstance(b.get("damage"), dict):
                        live["damage"] = b["damage"]
                # server-side fuel simulation from validated distance
                fuel = dict(v.get("fuel") or {})
                litres = max(0.0, float(fuel.get("litres") or 0))
                cap = max(1.0, float(fuel.get("capacity") or 60))
                old_vpos = (v.get("position") or {})
                dist = 0.0
                if old_vpos and old_vpos.get("x") is not None:
                    try:
                        dist = math.dist((pos["x"], pos["y"], pos["z"]),
                                         (float(old_vpos.get("x") or 0), float(old_vpos.get("y") or 0), float(old_vpos.get("z") or 0)))
                    except Exception:
                        dist = 0.0
                # guard teleport spike
                if dist > 250:
                    dist = 0.0
                # CFG value is litres per km (0.08 L/km = 8 L/100km)
                consumed = min(litres, (dist / 1000.0) * float(CFG["fuel_consumption_per_km"]))
                if consumed > 0:
                    litres = max(0.0, litres - consumed)
                    fuel["litres"] = litres
                    v = DB.update_vehicle(v["id"], fuel=litres, position=pos, heading=heading)
                else:
                    v = DB.update_vehicle(v["id"], position=pos, heading=heading)
                live_pub = vehicle_public(v)
                live_pub["speed"] = float(speed or 0)
                live_pub["speedKmh"] = round(abs(float(speed or 0)) * 3.6, 1)
                out["vehicle"] = live_pub
                with VEHICLE_LOCK:
                    last_bc = VEHICLE_LIVE.get("__bc_" + str(v["plate"]), 0.0)
                    do_bc = (time.monotonic() - last_bc) >= 0.15
                    if do_bc:
                        VEHICLE_LIVE["__bc_" + str(v["plate"])] = time.monotonic()
                if do_bc:
                    publish_event("nusabay:vehicleState", -1, live_pub)
                    publish_event("nusabay:fuelUpdate", -1, {"plate": v["plate"], "fuel": live_pub["fuel"], "vehicle": live_pub})
                if litres <= 0.001 and live.get("engine", True):
                    publish_event("nusabay:fuelEmpty", src if False else int(sess["source"]), {"plate": v["plate"]})
        if flags:
            publish_event("nusabay:anticheat", -1, {"source": src, "category": "movement", "flags": flags, "at": now()})
        return out

    if action in ("fuel.get", "vehicle.fuel"):
        v = vehicle_by_plate_for(b.get("plate"), ch)
        pub = vehicle_public(v)
        return {"ok": True, "plate": pub["plate"], "fuel": pub["fuel"], "vehicle": pub}

    if action in ("vehicle.refuel", "fuel.refuel"):
        v = vehicle_by_plate_for(b.get("plate"), ch)
        fuel = v.get("fuel") or {}
        cap = max(1.0, float(fuel.get("capacity") or 60))
        litres = max(0.0, float(fuel.get("litres") or 0))
        space = cap - litres
        if space <= 0.01:
            raise ValueError("Tangki sudah penuh.")
        qty = b.get("litres")
        if qty is None:
            qty = space
        qty = min(space, max(0.1, float(qty)))
        price = round(qty * float(CFG["fuel_price"]), 2)
        pay_account = b.get("account") if b.get("account") in ("bank", "cash") else "cash"
        pay = max(1, int(math.ceil(price)))
        money = dict(ch.get("money") or {})
        if int(money.get(pay_account) or 0) < pay:
            raise ValueError("Uang tidak cukup untuk isi bensin.")
        DB.money_change(ch["id"], pay_account, -pay, "refuel:" + v["plate"], kind="fuel")
        v = DB.update_vehicle(v["id"], fuel=round(min(cap, litres + qty), 3))
        pub = broadcast_vehicle_state(v)
        return {"ok": True, "plate": v["plate"], "qty": round(qty, 2), "price": pay, "account": pay_account,
                "fuel": pub["fuel"], "vehicle": pub}

    if action in ("vehicle.consume",):
        # Kept for compatibility; server clamps consumption to a small trusted delta.
        v = vehicle_by_plate_for(b.get("plate"), ch)
        try:
            qty = max(0.0, min(float(v.get("capacity") or 60) * 0.05, float(b.get("litres") or 0)))
        except Exception:
            qty = 0.0
        litres = max(0.0, float((v.get("fuel") or {}).get("litres") or 0) - qty)
        v = DB.update_vehicle(v["id"], fuel=round(litres, 3))
        return {"ok": True, "vehicle": broadcast_vehicle_state(v)}

    if action in ("spawn.set", "spawn.respawn"):
        raw = b.get("spawn") or b.get("spawnName") or b.get("name") or ""
        name = str(raw).strip().lower()
        if name not in SPAWN_POINTS:
            raise ValueError("Titik kedatangan tidak dikenal: " + str(raw)[:32])
        pt = SPAWN_POINTS[name]
        pos = {"x": float(pt["x"]), "y": float(pt["y"]), "z": float(pt["z"])}
        DB.update_metadata(ch["id"], {"spawn": name})
        if int(src or 0):
            _set_position(src, pos["x"], pos["y"], pos["z"])
        else:
            DB.update_character(ch["id"], position=pos, heading=float(pt.get("h") or 0))
        publish_event("nusabay:spawnSet", src if int(src or 0) else -1,
                      {"spawn": name, "label": pt.get("label") or name, "point": dict(pos, h=pt.get("h", 0.0))})
        DB.audit(ch["citizenid"], "spawn", "set", name, {"point": pos})
        return {"ok": True, "spawn": name, "label": pt.get("label") or name,
                "point": dict(pos, h=pt.get("h", 0.0))}

    # ---------------- ped look (pedlook.py) ----------------
    if action in ("look.get",):
        look = character_look(ch)
        model = "mp_f_freemode_01" if str((ch.get("charinfo") or {}).get("gender", "")).lower() in (
            "1", "female", "f", "perempuan") else "mp_m_freemode_01"
        return {"ok": True, "look": look or pedlook.default_look(model), "saved": look is not None,
                "prices": {"components": pedlook.COMPONENT_PRICES, "props": pedlook.PROP_PRICES,
                           "hairStyle": pedlook.HAIR_STYLE_PRICE, "hairColour": pedlook.HAIR_COLOUR_PRICE,
                           "overlay": pedlook.OVERLAY_PRICE, "surgery": pedlook.SURGERY_PRICE},
                "locked": list(pedlook.LOCKED_COMPONENTS)}

    if action in ("look.create",):
        # The first look is free, once per character, like FiveM's first skin menu.
        md_now = (ch.get("metadata") or {}) if isinstance(ch.get("metadata"), dict) else {}
        if md_now.get("look_done") and character_look(ch) is not None:
            raise ValueError("Penampilan awal sudah dibuat. Ubah lewat toko baju, barber, atau klinik.")
        try:
            look = pedlook.sanitize(b.get("look"))
            pedlook.creator_scope_ok(look)
            pedlook.job_check(look, ((ch.get("job") or {}).get("name") or ""), look_rules())
        except pedlook.LookError as e:
            raise ValueError(str(e))
        app = dict(ch.get("appearance") or {})
        app["ped"] = look
        DB.update_character(ch["id"], appearance=app)
        DB.update_metadata(ch["id"], {"look_done": True, "creator_done": True})
        DB.audit(ch["citizenid"], "appearance", "look", "create", {"model": look["model"]})
        _look_changed(src, ch, look)
        return {"ok": True, "look": look, "price": 0}

    if action in ("look.shop",):
        old = character_look(ch)
        if old is None:
            raise ValueError("Buat penampilan awal dulu.")
        kind = str(b.get("kind") or "")
        point = interactmod.check(b.get("point"), live_position(src), kind=kind)
        nonce = str(b.get("nonce") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,128}", nonce):
            raise ValueError("Nonce transaksi tidak valid.")
        try:
            look = pedlook.sanitize(b.get("look"))
        except pedlook.LookError as e:
            raise ValueError(str(e))
        # A retry of a purchase that already went through answers with its receipt.
        done = DB.find_transaction(ch["id"], nonce, "look")
        if done is not None:
            if done["reason"] != "look:" + kind or look != old:
                raise ValueError("Transaksi penampilan sudah digunakan.")
            money = ch.get("money") or {}
            return {"ok": True, "look": look, "price": -int(done["amount"]), "lines": [], "duplicate": True,
                    "money": {"cash": int(money.get("cash") or 0), "bank": int(money.get("bank") or 0)}}
        try:
            price, lines = pedlook.quote(kind, old, look)
            pedlook.job_check(look, ((ch.get("job") or {}).get("name") or ""), look_rules(), old=old)
        except pedlook.LookError as e:
            raise ValueError(str(e))
        quoted = b.get("price")
        if quoted is not None and (isinstance(quoted, bool) or not isinstance(quoted, (int, float)) or int(quoted) != price):
            raise ValueError("Harga berubah. Periksa lagi totalnya.")
        tx = DB.purchase_look(ch["id"], look, price, nonce, kind)
        ch2 = tx["character"]
        if not tx["duplicate"]:
            DB.audit(ch["citizenid"], "appearance", "look", kind,
                     {"price": price, "point": point["id"], "ref": nonce, "items": [l["label"] for l in lines]})
            _look_changed(src, ch2, look)
        money = ch2.get("money") or {}
        return {"ok": True, "look": look, "price": tx["price"], "lines": lines,
                "money": {"cash": int(money.get("cash") or 0), "bank": int(money.get("bank") or 0)}}

    if action in ("interact.open",):
        point = interactmod.check(b.get("point"), live_position(src))
        opens = dict(interactmod.OPENS.get(point["kind"]) or {})
        if not opens:
            raise ValueError("Tempat ini belum bisa dibuka.")
        if opens.get("open") == "editor" and character_look(ch) is None:
            raise ValueError("Buat penampilan awal dulu.")
        return {"ok": True, "point": point["id"], "kind": point["kind"], "label": point["label"], **opens}

    if action in ("appearance.creator", "creator.save"):
        # First-spawn character creator (heritage, face, hair, overlays). Free once
        # per character like FiveM's initial skin menu; afterwards looks change only
        # through the paid barber/surgery/clothes actions or an admin reset.
        md_now = (ch.get("metadata") or {}) if isinstance(ch.get("metadata"), dict) else {}
        if md_now.get("creator_done"):
            raise ValueError("Creator sudah dipakai. Ubah penampilan lewat barber atau klinik.")
        try:
            clean = creatormod.sanitize_creator(b.get("creator") if b.get("creator") is not None else b)
        except creatormod.CreatorError as e:
            raise ValueError(str(e))
        app = dict(ch.get("appearance") or {})
        app["creator"] = clean
        DB.update_character(ch["id"], appearance=app)
        DB.update_metadata(ch["id"], {"creator_done": True})
        DB.audit(ch["citizenid"], "appearance", "creator", "save", {"keys": sorted(clean.keys())})
        publish_event("nusabay:appearanceCreator", src if int(src or 0) else -1, {"creator": clean})
        return {"ok": True, "creator": clean, "creatorDone": True}

    if action in ("appearance.creator.reset",):
        if not is_admin_request(prof, b.get("_headers")):
            raise ValueError("Hanya admin yang bisa mereset creator.")
        target = ch
        if b.get("citizenid"):
            target = DB.get_character_by_citizenid(str(b["citizenid"]))
            if not target:
                raise ValueError("Karakter tidak ditemukan.")
        app = dict(target.get("appearance") or {})
        app.pop("creator", None)
        DB.update_character(target["id"], appearance=app)
        DB.update_metadata(target["id"], {"creator_done": False})
        DB.audit(ch["citizenid"], "appearance", "creator", "reset", {"target": target["citizenid"]})
        return {"ok": True, "creatorDone": False, "citizenid": target["citizenid"]}

    if action in ("vehicle.list",):
        return {"ok": True, "vehicles": [vehicle_public(v) for v in DB.list_vehicles(ch["citizenid"])]}

    if action in ("vehicle.create",):
        model = re.sub(r"[^a-zA-Z0-9_]", "", str(b.get("model") or "blista"))[:32].lower() or "blista"
        admin = is_admin_request(prof, b.get("_headers"))
        price = int(VEHICLE_CATALOG.get(model, 50000))
        if admin and b.get("price") is not None:
            price = max(0, int(b.get("price") or 0))
        if not admin and b.get("free"):
            price = int(VEHICLE_CATALOG.get(model, 50000))
        plate = str(b.get("plate") or "").strip().upper()
        if plate:
            plate = re.sub(r"[^A-Z0-9]", "", plate)[:8]
        if not plate:
            for _ in range(20):
                cand = "NB" + "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ0123456789") for _ in range(5))
                if not DB.get_vehicle_by_plate(cand):
                    plate = cand
                    break
        if not plate:
            raise RuntimeError("Gagal membuat plat kendaraan.")
        if price > 0:
            money = dict(ch.get("money") or {})
            if int(money.get("bank") or 0) < price:
                raise ValueError(f"Uang bank tidak cukup (butuh ${price}).")
            DB.money_change(ch["id"], "bank", -price, "buy_vehicle:" + model, kind="purchase")
        v = DB.create_vehicle(ch["citizenid"], model, plate, b.get("color") or {}, b.get("mods") or {}, b.get("meta") or {})
        DB.audit(ch["citizenid"], "vehicle", "create", v["plate"], {"model": model, "price": price})
        publish_event("nusabay:garage", src, {"vehicles": [vehicle_public(x) for x in DB.list_vehicles(ch["citizenid"])]})
        return {"ok": True, "vehicle": vehicle_public(v), "price": price, "money": DB.get_character(ch["id"]).get("money")}

    if action in ("vehicle.spawn",):
        v = vehicle_by_plate_for(b.get("plate"), ch)
        pos_in = b.get("position") if isinstance(b.get("position"), dict) else {"x": (ch.get("position") or {}).get("x", 0), "y": (ch.get("position") or {}).get("y", 0), "z": (ch.get("position") or {}).get("z", 0)}
        pos, _ = ANTICHEAT.validate_position(src, pos_in, v["plate"])
        v = DB.update_vehicle(v["id"], state="active", position=pos, heading=float(b.get("heading") or 0))
        with VEHICLE_LOCK:
            live = VEHICLE_LIVE.setdefault(v["plate"], {})
            live.update({"engine": True, "lights": False, "locked": False, "speed": 0.0, "pos": pos})
        pub = vehicle_public(v)
        publish_event("nusabay:vehicleSpawn", -1, pub)
        publish_event("nusabay:vehicleState", -1, pub)
        return {"ok": True, "vehicle": pub}

    if action in ("vehicle.despawn", "vehicle.lock", "vehicle.state"):
        v = vehicle_by_plate_for(b.get("plate"), ch)
        if action == "vehicle.despawn":
            v = DB.update_vehicle(v["id"], state="garage", position={"x": 0, "y": 0, "z": 0})
            with VEHICLE_LOCK:
                live = VEHICLE_LIVE.setdefault(v["plate"], {})
                live["speed"] = 0.0
            pub = vehicle_public(v)
            publish_event("nusabay:vehicleDespawn", -1, {"plate": v["plate"]})
            return {"ok": True, "vehicle": pub}
        with VEHICLE_LOCK:
            live = VEHICLE_LIVE.setdefault(v["plate"], {})
            if action == "vehicle.lock" and "locked" in b:
                live["locked"] = bool(b["locked"])
            if action == "vehicle.state":
                for k in ("engine", "lights", "locked"):
                    if k in b:
                        live[k] = bool(b[k])
                if "speed" in b:
                    try:
                        live["speed"] = max(0.0, min(150.0, float(b["speed"])))
                    except Exception:
                        pass
                if isinstance(b.get("damage"), dict):
                    live["damage"] = b["damage"]
        pub = broadcast_vehicle_state(v)
        return {"ok": True, "vehicle": pub}

    if action in ("vehicle.shareKey",):
        v = vehicle_by_plate_for(b.get("plate"), ch)
        _, target_ch = _get_char_by_source(b.get("target") or b.get("targetSource"))
        if not target_ch:
            raise ValueError("Penerima tidak ditemukan.")
        DB.share_vehicle_key(v["id"], target_ch["citizenid"], b.get("kind") or "shared")
        DB.audit(ch["citizenid"], "vehicle", "share_key", v["plate"], {"to": target_ch["citizenid"]})
        return {"ok": True, "plate": v["plate"], "to": target_ch["citizenid"]}

    # ---------------- voice & radio ----------------
    if action == "map.places":
        return {"ok": True, "places": map_places()}

    if action in ("voice.state", "voice.mode"):
        mode = b.get("mode")
        p = VOICE.set_voice(src, mode=mode, talking=b.get("talking"), ptt=b.get("ptt"))
        broadcast_voice_routes()
        lua_emit("nusabay:voiceUpdate", [src, p], src)
        return {"ok": True, "voice": p, "routes": VOICE.routes_for(src)}

    if action in ("radio.state", "radio.get"):
        return {"ok": True, "radio": VOICE.radio_state(src), "routes": VOICE.routes_for(src)}

    if action in ("radio.power",):
        VOICE.radio_set(src, powered=bool(b.get("powered", True)))
        st = VOICE.radio_state(src)
        publish_event("nusabay:radioState", src, st)
        broadcast_voice_routes()
        return {"ok": True, "radio": st}

    if action in ("radio.join",):
        chn, mhz = VOICE.radio_join(src, b.get("channel"), b.get("mhz") if b.get("mhz") is not None else b.get("frequency"))
        st = VOICE.radio_state(src)
        publish_event("nusabay:radioState", src, st)
        broadcast_voice_routes()
        lua_emit("nusabay:radioJoin", [src, chn, mhz], src)
        return {"ok": True, "channel": chn, "mhz": mhz, "radio": st}

    if action in ("radio.leave",):
        VOICE.radio_leave(src)
        st = VOICE.radio_state(src)
        publish_event("nusabay:radioState", src, st)
        broadcast_voice_routes()
        return {"ok": True, "radio": st}

    if action in ("radio.ptt",):
        down = bool(b.get("down") if "down" in b else b.get("transmitting"))
        # allow even if powered false? requires channel
        r = VOICE.ensure(src)["radio"]
        if not r.get("powered") or not r.get("channel"):
            raise ValueError("Nyalakan HT dan pilih kanal dulu.")
        VOICE.radio_set(src, transmitting=down)
        st = VOICE.radio_state(src)
        publish_event("nusabay:radioState", src, st)
        broadcast_voice_routes()
        return {"ok": True, "radio": st}

    if action in ("radio.settings", "radio.callsign", "radio.favorites", "radio.listen", "radio.unlisten", "radio.monitor", "radio.panic"):
        kw = {}
        if action == "radio.settings" and isinstance(b.get("settings"), dict):
            kw["settings"] = b["settings"]
        if action == "radio.callsign":
            kw["callsign"] = b.get("callsign")
        if action == "radio.favorites":
            kw["favorites"] = b.get("favorites")
        if action == "radio.listen":
            if b.get("id") is not None and not b.get("listen"):
                kw["listen"] = [b.get("id")]
            else:
                kw["listen"] = b.get("listen") or []
        if action == "radio.unlisten":
            kw["unlisten"] = b.get("id")
        if action == "radio.monitor":
            kw["listen"] = b.get("channels") or b.get("listen") or []
        if action == "radio.panic":
            kw["panic"] = True
        VOICE.radio_set(src, **kw)
        st = VOICE.radio_state(src)
        publish_event("nusabay:radioState", src, st)
        broadcast_voice_routes()
        return {"ok": True, "radio": st}

    if action in ("voice.route", "voice.get"):
        return {"ok": True, **VOICE.routes_for(src)}

    # ---------------- phone ----------------
    if action in ("phone.list",):
        rows = DB.query("SELECT peer,direction,body,at,read FROM phone_messages WHERE character_id=? ORDER BY id DESC LIMIT 100", [ch["id"]])
        contacts = DB.query("SELECT number,name FROM phone_contacts WHERE character_id=?", [ch["id"]])
        return {"ok": True, "phone": ch.get("phone"), "messages": rows if isinstance(rows, list) else [],
                "contacts": contacts if isinstance(contacts, list) else [], "threads": []}

    if action in ("phone.send",):
        to = str(b.get("to") or b.get("number") or "").strip()
        body = str(b.get("body") or b.get("text") or "").strip()[:500]
        if not to or not body:
            raise ValueError("Nomor dan pesan wajib diisi.")
        target_sess = None
        target_ch = None
        for ss in active_sessions(10**9):
            if ss.get("state") != "active":
                continue
            cc = session_char(ss)
            if cc and (cc.get("phone") == to or (cc.get("metadata") or {}).get("phone") == to):
                target_sess, target_ch = ss, cc
                break
        if not target_ch:
            for cc in DB.list_characters(ch["discord"]):
                if cc.get("phone") == to:
                    target_ch = cc
                    break
        DB.query("INSERT INTO phone_messages(character_id,peer,direction,body,at,read) VALUES(?,?,?,?,?,0)",
                 [ch["id"], to, "out", body, now()])
        if target_ch:
            DB.query("INSERT INTO phone_messages(character_id,peer,direction,body,at,read) VALUES(?,?,?,?,?,0)",
                     [target_ch["id"], ch.get("phone") or "", "in", body, now()])
            if target_sess:
                publish_event("nusabay:phoneMessage", int(target_sess["source"]), {
                    "from": ch.get("phone"), "body": body, "at": now(), "name": ch.get("name")})
        return {"ok": True, "to": to, "body": body, "delivered": bool(target_ch)}

    # ---------------- world / misc ----------------
    # In-game chat. The client only ever sends the raw line; the server owns
    # what it means (say / /me / /do / /ooc / /911 / admin verbs). One door,
    # same parser as the legacy `chat:message` event route.
    if action in ("chat:message", "chat.send", "chatMessage"):
        # Inspect the raw body: `b` has already been normalized to a dict, so
        # a list payload would look like an empty dict here.
        text = ""
        if isinstance(raw_body, dict):
            text = str(raw_body.get("text") or raw_body.get("message") or raw_body.get("command") or raw_body.get("raw") or "")
        elif isinstance(raw_body, list) and raw_body:
            head = raw_body[0]
            text = str(head.get("text") or "") if isinstance(head, dict) else str(head)
        else:
            text = str(raw_body or "")
        return execute_player_command(sess, prof, ch, text)

    if action in ("world.get",):
        return {"ok": True, "world": dict(WORLD)}

    if action in ("mods.list",):
        return mods_manifest()

    if action in ("ui.get",):
        return ui_manifest()

    if action in ("session.state",):
        return {"ok": True, "session": session_public(sess, include_private=True), "world": dict(WORLD)}

    # ---------------- admin panel ----------------
    # Gated on the profile's roles, not on anything the client claims. A
    # non-admin that crafts {"action":"admin.money"} gets refused here, before
    # admin_panel is even consulted.
    if action in ADMIN_ACTIONS:
        if not is_admin_profile(prof):
            raise ValueError("Aksi admin ditolak.")
        handler = admin_panel.ACTIONS.get(action)
        if not handler:
            raise ValueError("Aksi admin tidak dikenal: " + action)
        return handler(admin_context(), src, ch, b)

    # ---------------- roleplay verbs ----------------
    # One door for arrest/heal/911/rob/paid, whichever transport delivered
    # them (HTTPS /city today, muguet-style UDP relay later). Validation and
    # the DB mutation still happen here, never in the transport.
    if action in RP_ACTIONS:
        return run_rp(src, ch, rpmod.normalize_action(action, b))

    raise ValueError("Aksi tidak dikenal: " + action)


# ---- event gateway validation & dispatch ----
CLIENT_EVENT_PREFIXES = (
    "QBCore:Server:", "nusabay:", "voice:", "radio:", "fuel:", "vehicle:", "inventory:",
    "player:", "chat:", "phone:", "job:", "ui:", "mods:", "world:", "police:", "ems:", "mechanic:",
)
CLIENT_EVENT_EXACT = {"chatMessage", "QBCore:Server:UseItem", "qb-fuel:server:refuel", "qb-radio:server:join"}


def valid_client_event(name):
    name = str(name or "")
    if not name or len(name) > 80 or not re.match(r"^[A-Za-z0-9_:.\-]+$", name):
        return False
    return name in CLIENT_EVENT_EXACT or any(name.startswith(p) for p in CLIENT_EVENT_PREFIXES)


def dispatch_client_event(sess, prof, ch, name, payload):
    STATS["events_in"] += 1
    name = str(name or "").strip()
    if name in ("nusabay:position", "position:update"):
        return do_action(sess, prof, ch, "position.update", payload if isinstance(payload, dict) else {})
    if name in ("voice:state", "voice:mode", "nusabay:voice"):
        return do_action(sess, prof, ch, "voice.state", payload if isinstance(payload, dict) else {})
    if name in ("nusabay:radio",):
        p = payload if isinstance(payload, dict) else {}
        op = str(p.get("op") or p.get("action") or p.get("type") or "").lower()
        if op in ("join", "tune"):
            return do_action(sess, prof, ch, "radio.join", p)
        if op in ("leave", "off"):
            return do_action(sess, prof, ch, "radio.leave", {})
        if op in ("ptt", "tx", "transmit"):
            return do_action(sess, prof, ch, "radio.ptt", {"down": bool(p.get("down", p.get("on", True)))})
        if op in ("power",):
            return do_action(sess, prof, ch, "radio.power", p)
        if op:
            return do_action(sess, prof, ch, "radio." + op, p)
        return {"ok": True, "radio": VOICE.radio_state(int(sess["source"]))}
    if name in ("radio:join",):
        return do_action(sess, prof, ch, "radio.join", payload if isinstance(payload, dict) else {})
    if name in ("radio:leave",):
        return do_action(sess, prof, ch, "radio.leave", {})
    if name in ("radio:ptt",):
        return do_action(sess, prof, ch, "radio.ptt", payload if isinstance(payload, dict) else {})
    if name in ("radio:power",):
        return do_action(sess, prof, ch, "radio.power", payload if isinstance(payload, dict) else {})
    if name in ("radio:settings", "radio:callsign", "radio:favorites", "radio:listen", "radio:unlisten", "radio:monitor", "radio:panic"):
        sub = name.split(":", 1)[1]
        return do_action(sess, prof, ch, "radio." + sub, payload if isinstance(payload, dict) else {})
    if name in ("fuel:refuel", "vehicle:refuel"):
        return do_action(sess, prof, ch, "vehicle.refuel", payload if isinstance(payload, dict) else {})
    if name in ("vehicle:spawn", "vehicle:lock", "vehicle:despawn", "vehicle:state", "vehicle:consume", "vehicle:create"):
        sub = name.split(":", 1)[1]
        return do_action(sess, prof, ch, "vehicle." + sub, payload if isinstance(payload, dict) else {})
    if name in ("inventory:use", "item:use"):
        return do_action(sess, prof, ch, "item.use", payload if isinstance(payload, dict) else {})
    if name in ("phone:send", "phone:message"):
        return do_action(sess, prof, ch, "phone.send", payload if isinstance(payload, dict) else {})
    if name in ("chat:message", "chatMessage", "nusabay:chat", "nusabay:command"):
        text = ""
        if isinstance(payload, dict):
            text = str(payload.get("text") or payload.get("message") or payload.get("command") or payload.get("raw") or "")
        elif isinstance(payload, list) and payload:
            text = str(payload[0])
        else:
            text = str(payload or "")
        return execute_player_command(sess, prof, ch, text)
    if name in ("nusabay:useItem",):
        return do_action(sess, prof, ch, "item.use", payload if isinstance(payload, dict) else {})
    # forward to Lua
    args = []
    if isinstance(payload, list):
        args = payload
    elif isinstance(payload, dict):
        args = [payload]
    elif payload is not None:
        args = [payload]
    lua_emit(name, args, int(sess["source"]))
    # trigger standard server event too
    return {"ok": True, "forwarded": name}


def execute_player_command(sess, prof, ch, text):
    text = str(text or "").strip()
    if not text:
        return {"ok": False, "error": "Pesan kosong."}
    src = int(sess["source"])
    if not text.startswith("/"):
        # roleplay proximity/global chat
        payload = {"text": text, "kind": "chat", "author": ch.get("name"), "authorId": src, "source": src, "local": False}
        publish_event("nusabay:chat", -1, payload)
        publish_client_event("chat:addMessage", -1, [{"color": [114, 230, 255], "multiline": False,
                                                      "args": [f"{ch.get('name')} [{src}]", text]}])
        lua_emit("chatMessage", [src, ch.get("name"), text], src)
        lua_emit("nusabay:playerChat", [src, text], src)
        return {"ok": True, "chat": payload}
    raw = text[1:]
    parts = _arg_list(raw)
    if not parts:
        return {"ok": False, "error": "Command kosong."}
    cmd = parts[0].lower()
    args = parts[1:]
    admin = is_admin_profile(prof)
    if cmd == "admin":
        if not admin:
            return {"ok": False, "error": "Perintah ini hanya untuk admin."}
        return {"ok": True, "open": "admin"}
    # roleplay chat commands
    if cmd in ("me", "do", "try", "shout"):
        msg = " ".join(args)
        if not msg:
            return {"ok": False, "error": "Teks wajib diisi."}
        kind = cmd
        display = {
            "me": f"* {ch.get('name')} {msg}",
            "do": f"* {msg} (( {ch.get('name')} ))",
            "try": f"* {ch.get('name')} mencoba {msg}",
            "shout": f"{ch.get('name')} berteriak: {msg}",
        }[cmd]
        payload = {"kind": kind, "text": msg, "display": display, "author": ch.get("name"), "authorId": src, "source": src}
        publish_event("nusabay:chat", -1, payload)
        publish_client_event("chat:addMessage", -1, [{"color": [157, 255, 138] if cmd == "me" else [255, 192, 107],
                                                      "args": [kind.upper(), display]}])
        lua_emit("chatMessage", [src, ch.get("name"), display], src)
        return {"ok": True, "chat": payload}
    if cmd in ("ooc", "b"):
        # Out of character. Same fan-out as a say, but a distinct kind so the
        # HUD renders it muted and parentheses-wrapped instead of as a command.
        msg = " ".join(args)
        if not msg:
            return {"ok": False, "error": "Teks OOC wajib diisi."}
        payload = {"kind": "ooc", "text": msg, "display": f"(( {ch.get('name')}: {msg} ))",
                   "author": ch.get("name"), "authorId": src, "source": src}
        publish_event("nusabay:chat", -1, payload)
        publish_client_event("chat:addMessage", -1, [{"color": [157, 176, 201],
                                                      "args": ["OOC", payload["display"]]}])
        lua_emit("chatMessage", [src, ch.get("name"), payload["display"]], src)
        return {"ok": True, "chat": payload}
    if cmd in ("pm", "dm"):
        if len(args) < 2:
            return {"ok": False, "error": "Format: /pm <id> <pesan>"}
        try:
            target = int(args[0])
        except Exception:
            return {"ok": False, "error": "ID tujuan tidak valid."}
        msg = " ".join(args[1:])
        publish_event("nusabay:chat", src, {"kind": "pm_out", "text": f"PM ke #{target}: {msg}", "to": target, "author": ""})
        publish_event("nusabay:chat", target, {"kind": "pm_in", "text": f"PM dari #{src}: {msg}", "from": src, "author": ""})
        return {"ok": True}

    if not admin and cmd in ("kick", "ban", "unban", "announce", "notify", "setjob", "givemoney", "giveitem", "tp", "setweather", "settime", "ensure", "restart", "stop", "start", "engine", "reviveall"):
        # allow admin token via profile roles or env admin list
        env_admins = [x.strip() for x in (os.environ.get("NUSABAY_ADMIN_DISCORD") or "").split(",") if x.strip()]
        admin = str(prof.get("discord") or "") in env_admins or str(prof.get("discord") or "") in (DB.kv_get("admins", []) or [])
    if admin:
        if cmd == "kick":
            if not args:
                return {"ok": False, "error": "Format: /kick <id> [alasan]"}
            ok = kick_source(int(args[0]), " ".join(args[1:]) or "Dikeluarkan admin", ch.get("name"))
            return {"ok": ok}
        if cmd == "ban":
            if len(args) < 1:
                return {"ok": False, "error": "Format: /ban <discord|id> [alasan]"}
            target = args[0]
            if target.isdigit():
                ss = find_session_by_source(int(target))
                if ss:
                    target = ss.get("discord") or target
            return {"ok": True, "ban": ban_target(target, " ".join(args[1:]) or "pelanggaran", 0, ch.get("name"))}
        if cmd == "unban":
            if not args:
                return {"ok": False, "error": "Format: /unban <discord>"}
            return {"ok": DB.unban(args[0])}
        if cmd == "announce":
            msg = " ".join(args)
            publish_event("nusabay:announce", -1, {"text": msg, "kind": "announce"}, important=True)
            send_notification(-1, msg, title="Pengumuman", kind="announce", important=True)
            return {"ok": True}
        if cmd == "notify":
            if not args:
                return {"ok": False, "error": "Format: /notify [all|id] <teks>"}
            target = -1
            if args[0].isdigit():
                target = int(args[0]); args = args[1:]
            elif args[0].lower() == "all":
                args = args[1:]
            if not args:
                return {"ok": False, "error": "Format: /notify [all|id] <teks>"}
            ev = send_notification(target, " ".join(args), title="Notifikasi", kind="info")
            return {"ok": bool(ev), "id": (ev or {}).get("id"), "target": target}
        if cmd == "players":
            return {"ok": True, "players": [p for p in lua_players_snapshot()]}
        if cmd == "setjob":
            if len(args) < 2:
                return {"ok": False, "error": "Format: /setjob <id> <job> [grade]"}
            ts, tc = _get_char_by_source(int(args[0]))
            if not tc:
                return {"ok": False, "error": "Player tidak ditemukan."}
            job = DB.set_job(tc["id"], args[1], int(args[2]) if len(args) > 2 and args[2].isdigit() else 0)
            if ts:
                publish_event("QBCore:Client:OnJobUpdate", int(ts["source"]), job)
                lua_emit("QBCore:Server:OnJobUpdate", [int(ts["source"]), job], int(ts["source"]))
            return {"ok": True, "job": job}
        if cmd in ("givemoney", "giveitem", "tp", "revive"):
            if not args:
                return {"ok": False, "error": "Argumen kurang."}
            ts, tc = _get_char_by_source(int(args[0]))
            if not tc:
                return {"ok": False, "error": "Player tidak ditemukan."}
            if cmd == "givemoney":
                amt = int(args[1] or 0) if len(args) > 1 else 0
                acct = args[2] if len(args) > 2 and args[2] in ("cash", "bank", "crypto") else "cash"
                res = DB.money_change(tc["id"], acct, amt, "admin_give", kind="admin")
                publish_event("QBCore:Client:OnMoneyChange", int(ts["source"]), {"account": acct, "delta": amt, "money": res["money"]})
                return {"ok": True, "money": res["money"]}
            if cmd == "giveitem":
                if len(args) < 2:
                    return {"ok": False, "error": "Format: /giveitem <id> <item> [qty]"}
                ensure_item_def(args[1])
                amt = int(args[2]) if len(args) > 2 and args[2].isdigit() else 1
                DB.add_item(tc["id"], args[1], amt)
                inv = DB.get_inventory(tc["id"])
                publish_event("QBCore:Client:OnItemUpdate", int(ts["source"]), {"items": inv, "item": args[1]})
                return {"ok": True, "items": inv}
            if cmd == "tp":
                if len(args) < 4:
                    return {"ok": False, "error": "Format: /tp <id> <x> <y> <z>"}
                pos = {"x": float(args[1]), "y": float(args[2]), "z": float(args[3])}
                # Admin teleport is server-authorized; seed validator at the new
                # location instead of disabling movement checks for next sample.
                checked, flags = ANTICHEAT.validate_position(int(ts["source"]), pos)
                if flags:
                    ANTICHEAT.seed_position(int(ts["source"]), pos)
                    checked = pos
                DB.update_character(tc["id"], position=checked)
                VOICE.set_position(int(ts["source"]), checked)
                broadcast_player_state(int(ts["source"]), force=True)
                publish_event("nusabay:teleport", int(ts["source"]), {"position": checked})
                return {"ok": True, "position": checked}
            if cmd == "revive":
                ANTICHEAT.reset(int(ts["source"]))
                out = DB.update_metadata(tc["id"], {"isdead": False, "inlaststand": False, "health": 100})
                publish_event("nusabay:life", int(ts["source"]), {"metadata": out, "revive": True})
                return {"ok": True, "metadata": out}
        if cmd in ("setweather", "settime"):
            if cmd == "setweather":
                set_world(weather=args[0] if args else "CLEAR")
            else:
                set_world(t=int(args[0]) if args and args[0].isdigit() else 720)
            return {"ok": True, "world": dict(WORLD)}
        if cmd in ("ensure", "restart", "start", "stop", "refresh"):
            return execute_console(" ".join(parts), actor=ch.get("name"))
    # Lua registered commands (and script commands) are dispatched to Lua
    lua_res = None
    if LUA:
        lua_res = LUA.execute_command(cmd, args, text, src)
    # If no Lua command handled it and it looks like console, still allow server builtins
    return {"ok": True, "command": cmd, "args": args, "lua": bool(lua_res and lua_res.get("ok"))}

# ---- HTTP server ----
class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


class H(BaseHTTPRequestHandler):
    server_version = "NusaBay-Roleplay/2.0"

    def log_message(self, fmt, *a):
        msg = fmt % a
        try:
            with LOG_LOCK:
                with open(ROOT / "http.log", "a", encoding="utf-8") as f:
                    f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {self.client_address[0]} {msg}\n")
        except Exception:
            pass

    def _send(self, code, obj=None, raw=None, ctype="application/json", extra=None):
        if raw is None:
            raw = json.dumps(obj if obj is not None else {}, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Admin-Token, X-Store-Token, X-Session-Lease, X-Session-Ticket, X-Session-Token, X-Nonce")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(raw)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {}
        if n > 8 * 1024 * 1024:
            raise ApiError(413, "Payload terlalu besar.")
        try:
            raw = self.rfile.read(n) or b"{}"
            out = json.loads(raw.decode("utf-8"))
            return out if isinstance(out, dict) else {"value": out}
        except ApiError:
            raise
        except Exception:
            return {}

    def _token(self):
        a = self.headers.get("Authorization", "")
        return a[7:].strip() if a.lower().startswith("bearer ") else ""

    def _account(self):
        t = self._token()
        if not t:
            return None
        try:
            return DB.account_by_token(t)
        except Exception:
            return None

    def _require_account(self):
        prof = self._account()
        if not prof:
            raise ApiError(401, "Login diperlukan.")
        return prof

    def _resolve_session(self, b=None, q=None, require_active=True):
        b = b or {}
        q = q or {}
        prof = self._account()
        lease = (self.headers.get("X-Session-Lease") or b.get("lease") or q.get("lease") or "").strip()
        sess = find_session_by_lease(lease) if lease else None
        if sess and prof and str(prof.get("discord") or "") != str(sess.get("discord") or ""):
            raise ApiError(403, "Sesi milik akun lain.")
        if not sess and prof:
            for s in active_sessions(10**9):
                if str(s.get("discord")) == str(prof.get("discord")) and s.get("state") == "active":
                    sess = s
                    break
        if not sess:
            raise ApiError(401, "Sesi tidak ditemukan. Tekan MAIN dulu.")
        if prof and str(prof.get("discord") or "") != str(sess.get("discord") or ""):
            raise ApiError(403, "Sesi milik akun lain.")
        if not prof and self._token():
            raise ApiError(401, "Token akun tidak valid.")
        if require_active and sess.get("state") == "disconnected":
            raise ApiError(409, "Sesi sudah berakhir.")
        if require_active and sess.get("state") not in ("active", "loading", "char_select"):
            raise ApiError(409, "Sesi belum aktif.")
        return prof, sess

    def _hud(self, b, report=False):
        prof, sess = self._resolve_session(b=b, require_active=True)
        if not ANTICHEAT.allow_event("hud:" + str(sess["lease"])):
            raise ApiError(429, "rate_limited")
        if now() - int(sess.get("last_seen") or 0) >= 10:
            self._touch(sess)
        ch = session_char(sess)
        if not ch:
            raise ApiError(409, "Karakter sesi tidak ditemukan.")
        live = None
        if report:
            live = hud_live_report(sess, prof or DB.account_by_token(sess.get("token") or ""), ch, b)
            ch = session_char(sess)
        out = hud_state(sess, ch)
        if live:
            out["live"] = live
        return self._send(200, out)

    def _touch(self, sess):
        try:
            DB.update_session(sess["lease"], last_seen=now())
        except Exception:
            pass

    def _serve_file(self, path: Path, ctype=None, cache="no-cache"):
        if not path.exists() or not path.is_file():
            raise ApiError(404, "File tidak ditemukan.")
        ext = path.suffix.lower()
        ctype = ctype or {
            ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
            ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
            ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
            ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".mp3": "audio/mpeg",
            ".txt": "text/plain; charset=utf-8", ".png": "image/png",
        }.get(ext, "application/octet-stream")
        return self._send(200, raw=path.read_bytes(), ctype=ctype, extra={"Cache-Control": cache})

    def do_OPTIONS(self):
        self._send(204, raw=b"")

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        qs1 = {k: v[0] for k, v in q.items() if v}
        p = u.path
        try:
            if p in ("/store-admin", "/admin"):
                f = ROOT / "admin.html"
                html = f.read_text(encoding="utf-8") if f.exists() else "<h1>admin.html missing</h1>"
                return self._send(200, raw=html.encode("utf-8"), ctype="text/html; charset=utf-8")
            if p == "/healthz":
                ok = True
                return self._send(200, {
                    "ok": ok, "status": "healthy", "uptime": now() - STARTED_AT, "time": now(),
                    "players": len([s for s in active_sessions() if s.get("state") == "active"]),
                    "maxPlayers": int(CFG["max_players"]), "db": DB.stats(),
                    "lua": bool(LUA and LUA.started), "luaError": (LUA.last_error if LUA else ""),
                    "stats": dict(STATS), "resources": len(DB.resource_list()),
                    "voiceUdp": {"registered": len(VOICE_UDP["by_token"]), "rx": STATS["voice_rx"], "tx": STATS["voice_tx"]},
                    "sync": dict(SYNC.stats, online=SYNC.online(), rooms=len(P2P.rooms)),
                    "revision": current_revision(), "uiRevision": ui_revision(), "modsRevision": mods_revision(),
                })
            if p == "/metrics":
                lines = [
                    "# TYPE nusabay_online gauge", f"nusabay_online {len([s for s in active_sessions() if s.get('state') == 'active'])}",
                    f"nusabay_events_in_total {STATS['events_in']}", f"nusabay_events_out_total {STATS['events_out']}",
                    f"nusabay_actions_total {STATS['actions']}", f"nusabay_errors_total {STATS['errors']}",
                    f"nusabay_lua_errors_total {STATS['lua_errors']}",
                ]
                return self._send(200, raw=("\n".join(lines) + "\n").encode(), ctype="text/plain; charset=utf-8")
            if p.startswith("/data/"):
                return self._serve_data(p)
            if p.startswith("/api/store/") or p.startswith("/api/game-data/"):
                return self._store_route("GET", p, {}, qs1)
            if p == "/api/game-account/ui":
                return self._send(200, ui_manifest())
            if p.startswith("/api/game-account/ui/file/"):
                rest = p[len("/api/game-account/ui/file/"):]
                app, _, rel = rest.partition("/")
                f = ui_file_path(app, rel)
                if not f:
                    return self._send(404, {"error": "ui_file_not_found"})
                return self._serve_file(f)
            if p == "/api/game-account/mods":
                man = mods_manifest()
                man["resourceRevision"] = current_revision()
                man["ui"] = ui_manifest()
                return self._send(200, man)
            if p.startswith("/api/game-account/ui/"):
                f = live_ui_file(unquote(p[len("/api/game-account/ui/"):]))
                if f is None:
                    return self._send(404, {"error": "ui_file_not_found"})
                return self._serve_file(f, cache="no-store")
            if p.startswith("/api/game-account/mods/file/"):
                rest = p[len("/api/game-account/mods/file/"):]
                mod_id, _, rel = rest.partition("/")
                mod_id, rel = unquote(mod_id), unquote(rel)
                safe = _safe_rel(rel)
                if not mod_id or not safe or not re.match(r"^[a-zA-Z0-9_.-]+$", mod_id):
                    return self._send(404, {"error": "mod_file_not_found"})
                f = MODS_STORE_DIR / mod_id / safe
                if not f.exists() or not f.is_file():
                    return self._send(404, {"error": "mod_file_not_found"})
                # Streamed in chunks with Range support: add-on packs can be hundreds of MB.
                st = f.stat()
                return self._serve_pack_file(f, '"%x-%x"' % (st.st_size, int(st.st_mtime)),
                                             ctype="application/octet-stream")
            if p == "/api/game-account/characters":
                prof = self._require_account()
                chars = DB.list_characters(str(prof.get("discord") or ""))
                return self._send(200, {"ok": True, "characters": chars, "maxSlots": 5,
                                        "selectedId": next((c["id"] for c in chars if c.get("selected")), None)})
            if p == "/api/game-account/events":
                prof, sess = self._resolve_session(q=qs1, require_active=True)
                if not ANTICHEAT.allow_event("poll:" + str(sess["lease"])):
                    return self._send(429, {"error": "rate_limited"})
                after = int(qs1.get("after") or 0)
                wait = float(qs1.get("wait") or 0)
                self._touch(sess)
                events, cursor = EVENT_BUS.poll(int(sess["source"]), after, wait)
                if sess.get("state") == "disconnected":
                    return self._send(200, {"ok": True, "events": [], "cursor": cursor, "active": False,
                                            "termination": {"message": "Sesi berakhir"}})
                return self._send(200, {"ok": True, "events": events, "cursor": cursor, "active": True,
                                        "session": session_public(sess), "serverTime": int(time.time() * 1000)})
            if p == "/api/game-account/hud":
                return self._hud(qs1)
            if p.startswith("/api/game-account/sync/look/"):
                self._resolve_session(q=qs1, require_active=True)
                try:
                    src = int(p.rsplit("/", 1)[-1])
                except ValueError:
                    return self._send(404, {"error": "player_not_found"})
                with SYNC_LOCK:
                    known = src in SYNC.by_source
                sess_o, ch_o = _get_char_by_source(src) if known else (None, None)
                if not ch_o:
                    return self._send(404, {"error": "player_not_found"})
                app = ch_o.get("appearance") if isinstance(ch_o.get("appearance"), dict) else {}
                return self._send(200, {"ok": True, "source": src, "name": ch_o.get("name") or "Warga",
                                        "model": ped_model_of(ch_o), "appearance": app,
                                        "look": character_look(ch_o)})
            if p == "/api/game-account/zones" or p.startswith("/api/game-account/zones/"):
                self._resolve_session(q=qs1, require_active=True)
                zones = zonesmod.load(log=logline)
                if p == "/api/game-account/zones":
                    return self._send(200, {"ok": True, "zones": [zonesmod.public(z) for z in zones.values()]})
                zone = zones.get(p.rsplit("/", 1)[-1])
                if not zone:
                    return self._send(404, {"error": "zone_not_found"})
                return self._send(200, raw=zone["body"], ctype="text/plain; charset=us-ascii", extra={"ETag": f'"{zone["rev"]}"'})
            if p in ("/api/game-account/voice", "/api/game-account/radio"):
                prof, sess = self._resolve_session(q=qs1, require_active=True)
                src = int(sess["source"])
                return self._send(200, {"ok": True, "voice": VOICE._mode_state(VOICE.ensure(src)),
                                        "routes": VOICE.routes_for(src), "radio": VOICE.radio_state(src)})
            if p in ("/cb",):
                qs = u.query
                cb = "nusabay://oauth" + (("?" + qs) if qs else "")
                logline(f"[oauth] /cb redirect -> {cb[:160]}")
                return self._send(302, raw=b"", extra={"Location": cb})
            if p in ("/", "/api/roleplay-access"):
                code = secrets.token_hex(12)
                state = (q.get("state") or ["game.local"])[0]
                if p == "/" and "callback" not in q and "code" not in q:
                    return self._send(200, {"ok": True, "server": CFG["host"],
                                            "players": len([s for s in active_sessions() if s.get("state") == "active"]),
                                            "maxPlayers": CFG["max_players"]})
                cb = f"fiveind-account://login?code={code}&state={state}"
                return self._send(302, raw=b"", extra={"Location": cb})
            if p == "/oauth2/authorize":
                state = (q.get("state") or ["game.local"])[0]
                code = secrets.token_hex(12)
                PENDING[code] = state
                return self._send(302, raw=b"", extra={"Location": f"fiveind-account://login?code={code}&state={state}"})
            if p in ("/5IVEIND.ipa", "/download", "/downloads/5IVEIND.ipa"):
                f = ROOT / "5IVEIND.ipa"
                if f.exists():
                    return self._send(200, raw=f.read_bytes(), ctype="application/octet-stream",
                                      extra={"Content-Disposition": 'attachment; filename="5IVEIND.ipa"'})
                return self._send(404, {"error": "ipa_not_uploaded"})
            if p in ("/nusabay.log", "/logs/nusabay.log"):
                data = LOG_FILE.read_bytes() if LOG_FILE.exists() else b""
                return self._send(200, raw=data, ctype="text/plain; charset=utf-8")
            if p.startswith("/bkt-897391c7bde8bc4f/"):
                fname = p.rsplit("/", 1)[-1]
                entry = pack_parts_map().get(fname)
                if not entry:
                    return self._send(404, {"error": "pack_not_found"})
                et = '"' + str(entry.get("md5") or "") + '"'
                if self.headers.get("If-Match") and self.headers.get("If-Match") != et:
                    return self._send(412, raw=b"")
                return self._serve_pack_file(Path(entry["path"]), et)
            if p.startswith("/api/game-account/"):
                if p.endswith("/resources"):
                    return self._send(200, manifest())
                if p.endswith("/discord/config"):
                    return self._send(200, discord_public_cfg())
                ep = p[len("/api/game-account/"):].strip("/")
                if "/" in ep:
                    ep = ep.rsplit("/", 1)[-1]
                return self._api(ep, qs1, method="GET")
            if p in ("/log/v1", "/issue/v1"):
                return self._send(200, {"ok": True})
            self._send(404, {"error": "not_found"})
        except ApiError as e:
            self._send(e.status, {"error": e.message})
        except PermissionError as e:
            self._send(403, {"error": str(e)})
        except Exception as e:
            STATS["errors"] += 1
            logline(f"[http:error] GET {p} {e}")
            self._send(500, {"error": str(e)})

    def do_POST(self):
        u = urlparse(self.path)
        p = u.path
        qs1 = {k: v[0] for k, v in parse_qs(u.query).items() if v}
        try:
            b = self._json()
            if p.startswith("/api/store/") or p.startswith("/api/game-data/"):
                return self._store_route("POST", p, b, qs1)
            if p in ("/discord/exchange", "/api/game-account/discord/exchange"):
                code = str(b.get("code") or "")
                redirect_uri = str(b.get("redirectUri") or b.get("redirect_uri") or "")
                verifier = str(b.get("codeVerifier") or b.get("code_verifier") or "")
                client_id = str(b.get("clientId") or b.get("client_id") or "")
                if not code:
                    return self._send(400, {"error": "missing_code"})
                try:
                    tok = discord_token(code, redirect_uri, verifier, client_id)
                    me, guilds, member = discord_me(tok.get("access_token", ""))
                    out = discord_account(me, guilds, member)
                    logline(f"[discord] login {me.get('username')} ({me.get('id')}) role=ok guild={out['profile'].get('guildId')}")
                    out["guilds"] = out["profile"].get("guilds", [])
                    return self._send(200, out)
                except PermissionError as e:
                    logline(f"[discord] login ditolak: {e}")
                    return self._send(403, {"error": str(e)})
                except urllib.error.HTTPError as e:
                    try:
                        detail = e.read().decode("utf-8", "replace")[:500]
                    except Exception:
                        detail = ""
                    logline(f"[discord] exchange HTTP {e.code}: {detail}")
                    return self._send(400, {"error": f"Discord error {e.code}: {detail}"})
                except Exception as e:
                    logline(f"[discord] exchange error: {e}")
                    return self._send(400, {"error": str(e)})
            if p in ("/discord/verify", "/api/game-account/discord/verify"):
                access = str(b.get("accessToken") or b.get("access_token") or "")
                if not access:
                    return self._send(400, {"error": "missing_token"})
                try:
                    me, guilds, member = discord_me(access)
                    return self._send(200, discord_account(me, guilds, member))
                except PermissionError as e:
                    return self._send(403, {"error": str(e)})
                except Exception as e:
                    return self._send(400, {"error": str(e)})
            if p in ("/discord/config", "/api/game-account/discord/config"):
                return self._send(200, discord_public_cfg())
            if p in ("/start", "/api/game-account/start"):
                cfg = discord_cfg()
                state = "game." + secrets.token_hex(8)
                verifier = secrets.token_urlsafe(32)
                url = (f"https://discord.com/oauth2/authorize?client_id={urllib.parse.quote(str(cfg.get('client_id') or ''))}"
                       f"&redirect_uri={urllib.parse.quote(str(cfg.get('redirect_uri') or ''))}"
                       f"&scope=identify%20email%20guilds%20guilds.members.read&response_type=code"
                       f"&prompt=consent&state={state}")
                return self._send(200, {"url": url, "verifier": verifier, "state": state})
            if p in ("/exchange", "/api/game-account/exchange"):
                if os.environ.get("NUSABAY_ALLOW_LOCAL_LOGIN") != "1":
                    return self._send(403, {"error": "Login wajib memakai Discord NusaBay dan memiliki role warga."})
                code = b.get("code") or secrets.token_hex(8)
                name = b.get("name") or b.get("username") or "Warga"
                prof = profile_for(name or "Warga")
                tok = "tok_" + secrets.token_hex(24)
                DB.save_account(str(prof["discord"]), prof, tok)
                return self._send(200, {"token": tok, "profile": prof, "membership": "active"})
            if p in ("/logout", "/api/game-account/logout"):
                t = self._token()
                DB.delete_token(t)
                return self._send(200, {"ok": True})
            if p == "/api/game-account/events":
                prof, sess = self._resolve_session(b=b, require_active=True)
                self._touch(sess)
                src = int(sess["source"])
                if not ANTICHEAT.allow_event(sess["lease"]):
                    return self._send(429, {"error": "event_rate_limited"})
                nonce = b.get("nonce") or self.headers.get("X-Nonce") or ""
                if nonce and not ANTICHEAT.use_nonce(sess["lease"], nonce):
                    return self._send(409, {"error": "nonce_replay"})
                name = str(b.get("name") or b.get("event") or "")
                if not valid_client_event(name):
                    return self._send(400, {"error": "event_tidak_terdaftar"})
                payload = b.get("payload", b.get("data", {}))
                if len(json.dumps(payload).encode()) > gameplay.AntiCheat.MAX_PAYLOAD:
                    return self._send(413, {"error": "payload_too_large"})
                ch = session_char(sess)
                res = dispatch_client_event(sess, prof or DB.account_by_token(sess.get("token") or ""), ch, name, payload)
                return self._send(200, res if isinstance(res, dict) else {"ok": True, "result": res})
            if p == "/api/game-account/action":
                prof, sess = self._resolve_session(b=b, require_active=True)
                self._touch(sess)
                if not ANTICHEAT.allow_action(sess["lease"]):
                    return self._send(429, {"error": "action_rate_limited"})
                nonce = b.get("nonce") or self.headers.get("X-Nonce") or ""
                if nonce and not ANTICHEAT.use_nonce(sess["lease"], nonce):
                    return self._send(409, {"error": "nonce_replay"})
                ticket = b.get("ticket") or self.headers.get("X-Session-Ticket") or ""
                if ticket and sess.get("ticket") and str(ticket) != str(sess.get("ticket")):
                    return self._send(403, {"error": "ticket_tidak_valid"})
                ch = session_char(sess)
                body = dict(b)
                body["_headers"] = dict(self.headers)
                res = do_action(sess, prof or DB.account_by_token(sess.get("token") or ""), ch, b.get("action") or b.get("type"), body)
                return self._send(200, res)
            if p == "/api/game-account/hud":
                return self._hud(b, report=True)
            if p in ("/api/game-account/voice", "/api/game-account/radio", "/api/game-account/position"):
                prof, sess = self._resolve_session(b=b, require_active=True)
                self._touch(sess)
                ch = session_char(sess)
                action = b.get("action") or ({"voice": "voice.state", "radio": "radio.state", "position": "position.update"}[p.rsplit("/", 1)[-1]])
                if not b.get("action") and p.endswith("/position"):
                    action = "position.update"
                res = do_action(sess, prof or DB.account_by_token(sess.get("token") or ""), ch, action, b)
                return self._send(200, res)
            if p == "/api/game-account/command":
                prof, sess = self._resolve_session(b=b, require_active=True)
                self._touch(sess)
                ch = session_char(sess)
                res = execute_player_command(sess, prof or DB.account_by_token(sess.get("token") or ""), ch, b.get("text") or b.get("command") or "")
                return self._send(200, res)
            if p == "/api/game-account/heartbeat":
                prof, sess = self._resolve_session(b=b, require_active=True)
                self._touch(sess)
                return self._send(200, {"ok": True, "active": True, "serverTime": int(time.time() * 1000),
                                        "world": dict(WORLD), "session": session_public(sess)})
            if p == "/api/game-account/characters":
                prof = self._require_account()
                spawn_name, spawn_pt = resolve_spawn(b)
                b["spawn"] = spawn_name
                b["spawn_pos"] = spawn_pt
                ch = DB.create_character(str(prof.get("discord") or ""), b, prof)
                chars = DB.list_characters(str(prof.get("discord") or ""))
                return self._send(200, {"ok": True, "character": ch, "characters": chars})
            m = re.match(r"^/api/game-account/characters/(\d+)/(select|delete)$", p)
            if m:
                prof = self._require_account()
                cid = int(m.group(1))
                if m.group(2) == "select":
                    ch = DB.select_character(str(prof.get("discord") or ""), cid)
                    # update active session character if any and notify
                    for s in active_sessions(10**9):
                        if str(s.get("discord")) == str(prof.get("discord")) and s.get("state") == "active":
                            DB.update_session(s["lease"], character_id=ch["id"], citizenid=ch["citizenid"])
                            if int(s.get("source") or 0):
                                attach_lua_player(DB.get_session(s["lease"]))
                                publish_event("nusabay:characterSelected", int(s["source"]), {"character": ch, "qb": char_to_qb(ch)})
                    return self._send(200, {"ok": True, "character": ch})
                else:
                    DB.delete_character(str(prof.get("discord") or ""), cid, str(b.get("confirm") or ""))
                    return self._send(200, {"ok": True, "characters": DB.list_characters(str(prof.get("discord") or ""))})
            if p == "/api/game-account/sync/register":
                prof, sess = self._resolve_session(b=b, require_active=True)
                self._touch(sess)
                src = int(sess["source"])
                ch = session_char(sess)
                pos = (ch or {}).get("position") or {}
                at = tuple(float(pos.get(k) or 0) for k in ("x", "y", "z")) if pos else None
                token = secrets.randbits(63) | 1
                model = ped_model_of(ch)
                with SYNC_LOCK:
                    SYNC.register(src, token, model=model, at=at)
                hz = _sync_settings()
                host = str(CFG.get("voice_host") or CFG.get("resource_host") or CFG.get("host") or "").strip()
                if not host or host in ("0.0.0.0", "127.0.0.1") and (self.headers.get("Host", "").split(":")[0] not in ("", "127.0.0.1", "localhost")):
                    host = self.headers.get("Host", "").split(":")[0] or host
                return self._send(200, {
                    "ok": True, "token": str(token), "host": host,
                    "port": int(CFG.get("voice_port") or CFG.get("udp_port") or 49626),
                    "hz": hz, "radius": SYNC.radius, "cap": SYNC.cap, "source": src, "model": model,
                    "world": world_settings(),
                })
            if p == "/api/game-account/voice/register":
                prof, sess = self._resolve_session(b=b, require_active=True)
                self._touch(sess)
                src = int(sess["source"])
                ch = session_char(sess)
                md = (ch or {}).get("metadata") or {}
                pos = (ch or {}).get("position") or {}
                VOICE.register(src, (ch or {}).get("name") or "Warga", callsign=(md.get("callsign") or ""), position=pos)
                token = voice_udp_register(src)
                host = str(CFG.get("voice_host") or CFG.get("resource_host") or CFG.get("host") or "").strip()
                if not host or host in ("0.0.0.0", "127.0.0.1") and (self.headers.get("Host", "").split(":")[0] not in ("", "127.0.0.1", "localhost")):
                    host = self.headers.get("Host", "").split(":")[0] or host
                return self._send(200, {
                    "ok": True, "token": str(token), "host": host,
                    "port": int(CFG.get("voice_port") or CFG.get("udp_port") or 49626),
                    "sampleRate": int(CFG.get("voice_sample_rate") or 16000),
                    "frameMs": int(CFG.get("voice_frame_ms") or 20),
                    "codec": "pcmu", "source": src,
                    "proximity": dict(gameplay.VOICE_RANGES),
                    "radio": {"baseMHz": gameplay.RADIO_BASE_MHZ, "stepMHz": gameplay.RADIO_STEP_MHZ},
                })
            if p.startswith("/api/game-account/"):
                ep = p[len("/api/game-account/"):].strip("/")
                if "/" in ep:
                    ep = ep.rsplit("/", 1)[-1]
                return self._api(ep, b, method="POST")
            if p in ("/log/v1", "/issue/v1"):
                logline(f"{p} {json.dumps(b, ensure_ascii=False)[:4000]}")
                if p == "/issue/v1":
                    DB.audit(str((b.get("profile") or {}).get("discord") or "client"), "issue", "report", str(b.get("title") or "")[:80], b)
                return self._send(200, {"ok": True})
            self._send(404, {"error": "not_found"})
        except ApiError as e:
            self._send(e.status, {"error": e.message})
        except PermissionError as e:
            self._send(403, {"error": str(e)})
        except ValueError as e:
            self._send(400, {"error": str(e)})
        except Exception as e:
            STATS["errors"] += 1
            logline(f"[http:error] POST {p} {e}")
            self._send(500, {"error": str(e)})

    def do_PUT(self):
        self._mutate("PUT")

    def do_PATCH(self):
        self._mutate("PATCH")

    def do_DELETE(self):
        self._mutate("DELETE", with_body=True)

    def _mutate(self, method, with_body=False):
        u = urlparse(self.path)
        p = u.path
        qs1 = {k: v[0] for k, v in parse_qs(u.query).items() if v}
        try:
            b = self._json() if with_body or method != "DELETE" else {}
            if p.startswith("/api/store/") or p.startswith("/api/game-data/"):
                return self._store_route(method, p, b, qs1)
            m = re.match(r"^/api/game-account/characters/(\d+)$", p)
            if m and method == "DELETE":
                prof = self._require_account()
                confirm = str(b.get("confirm") or qs1.get("confirm") or "")
                DB.delete_character(str(prof.get("discord") or ""), int(m.group(1)), confirm)
                return self._send(200, {"ok": True, "characters": DB.list_characters(str(prof.get("discord") or ""))})
            self._send(404, {"error": "not_found"})
        except ApiError as e:
            self._send(e.status, {"error": e.message})
        except PermissionError as e:
            self._send(403, {"error": str(e)})
        except ValueError as e:
            self._send(400, {"error": str(e)})
        except Exception as e:
            STATS["errors"] += 1
            logline(f"[http:error] {method} {p} {e}")
            self._send(500, {"error": str(e)})

    def _serve_pack_file(self, f, etag, ctype="application/zip"):
        try:
            total = f.stat().st_size
            start, end, code = 0, total - 1, 200
            rng = self.headers.get("Range") or ""
            if rng.startswith("bytes=") and total > 0:
                spec = rng[6:].split(",")[0].strip()
                a, _, b2 = spec.partition("-")
                try:
                    if a == "":
                        start = max(0, total - int(b2))
                    else:
                        start = int(a)
                        if b2:
                            end = min(total - 1, int(b2))
                    if start > end or start >= total:
                        self.send_response(416)
                        self.send_header("Content-Range", f"bytes */{total}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    code = 206
                except Exception:
                    start, end, code = 0, total - 1, 200
            length = max(0, end - start + 1)
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
            if code == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            if self.command == "HEAD":
                return
            with open(f, "rb") as fh:
                fh.seek(start)
                remain = length
                while remain > 0:
                    chunk = fh.read(min(1024 * 256, remain))
                    if not chunk:
                        break
                    try:
                        self.wfile.write(chunk)
                    except (BrokenPipeError, ConnectionResetError):
                        break
                    remain -= len(chunk)
        except Exception as e:
            logline(f"[packs] serve error {e}")

    def _serve_data(self, p):
        try:
            rel = unquote(p[len("/data/"):]).lstrip("/")
            if not rel or ".." in Path(rel).parts:
                return self._send(404, {"error": "not_found"})
            f = ROOT / "gamedata" / rel
            if not f.exists() or not f.is_file():
                return self._send(404, {"error": "not_found"})
            total = f.stat().st_size
            start, end, code = 0, total - 1, 200
            rng = self.headers.get("Range") or ""
            if rng.startswith("bytes="):
                spec = rng[6:].split(",")[0].strip()
                a, _, b2 = spec.partition("-")
                try:
                    if a == "":
                        start = max(0, total - int(b2))
                    else:
                        start = int(a)
                        if b2:
                            end = min(total - 1, int(b2))
                    if start > end or start >= total:
                        return self._send(416, raw=b"", extra={"Content-Range": f"bytes */{total}"})
                    code = 206
                except Exception:
                    start, end, code = 0, total - 1, 200
            length = max(0, end - start + 1)
            self.send_response(code)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            if code == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            if self.command == "HEAD":
                return
            with open(f, "rb") as fh:
                fh.seek(start)
                remain = length
                while remain > 0:
                    chunk = fh.read(min(1024 * 256, remain))
                    if not chunk:
                        break
                    try:
                        self.wfile.write(chunk)
                    except (BrokenPipeError, ConnectionResetError):
                        break
                    remain -= len(chunk)
        except Exception as e:
            logline(f"[data] serve error {e}")
            try:
                self._send(500, {"error": str(e)})
            except Exception:
                pass

    def _store_route(self, method, p, b, qs):
        prof = self._account()
        discord = str((prof or {}).get("discord") or "")
        is_admin_path = p.startswith("/api/store/admin/")
        admin_tok = self.headers.get("X-Admin-Token") or self.headers.get("X-Store-Token") or ""
        if is_admin_path and not STORE.check_admin(admin_tok):
            return self._send(401, {"error": "unauthorized_admin"})
        # ----- public / user routes -----
        if p == "/api/store/products" and method == "GET":
            meta = STORE.public_config()
            meta["discordInvite"] = discord_cfg().get("invite_url") or ""
            return self._send(200, {"ok": True, "products": STORE.products(), "meta": meta})
        if p == "/api/store/me" and method == "GET":
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            return self._send(200, {"ok": True, "vip": STORE.get_vip(discord), "orders": STORE.list_orders(discord, 50), "profile": prof})
        if p == "/api/store/orders" and method == "GET":
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            return self._send(200, {"ok": True, "orders": STORE.list_orders(discord, 50)})
        if p.startswith("/api/store/orders/") and method == "GET":
            oid = p.rsplit("/", 1)[-1]
            order = STORE.get_order(oid)
            if not order:
                return self._send(404, {"error": "order_not_found"})
            if not prof and not STORE.check_admin(admin_tok):
                return self._send(401, {"error": "unauthorized"})
            if prof and str(order.get("discord")) != discord and not STORE.check_admin(admin_tok):
                return self._send(403, {"error": "forbidden"})
            return self._send(200, {"ok": True, "order": order})
        if p == "/api/store/voucher/check" and method == "POST":
            res = STORE.check_voucher(b.get("code"), b.get("productId") or b.get("product_id"), discord)
            return self._send(200, res)
        if p == "/api/store/orders" and method == "POST":
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            try:
                order = STORE.create_order(prof, b.get("productId") or b.get("product_id"), b.get("voucherCode") or b.get("voucher") or "")
                return self._send(200, {"ok": True, "order": order})
            except ValueError as e:
                return self._send(400, {"error": str(e)})
            except Exception as e:
                logline(f"[store] create order error {e}")
                return self._send(500, {"error": "Gagal membuat order"})
        if p == "/api/store/qris/callback" and method == "POST":
            res = STORE.qris_callback(b, self.headers)
            return self._send(200 if res.get("ok") else 400, res)
        if p == "/api/game-data/manifest" and method == "GET":
            return self._send(200, STORE.gamedata_manifest(prof))
        # ----- admin routes: existing store admin -----
        if p == "/api/store/admin/products" and method == "GET":
            return self._send(200, {"ok": True, "products": STORE.products(include_inactive=True)})
        if p == "/api/store/admin/products" and method in ("POST", "PUT", "PATCH"):
            try:
                if isinstance(b.get("products"), list):
                    out = [STORE.upsert_product(x) for x in b["products"]]
                    return self._send(200, {"ok": True, "products": out})
                out = STORE.upsert_product(b)
                return self._send(200, {"ok": True, "product": out, "products": STORE.products(include_inactive=True)})
            except Exception as e:
                return self._send(400, {"error": str(e)})
        if p.startswith("/api/store/admin/products/") and method == "DELETE":
            pid = p.rsplit("/", 1)[-1]
            return self._send(200, {"ok": True, "deleted": STORE.delete_product(pid), "products": STORE.products(include_inactive=True)})
        if p == "/api/store/admin/vouchers" and method == "GET":
            return self._send(200, {"ok": True, "vouchers": list(STORE.vouchers().values())})
        if p == "/api/store/admin/vouchers" and method in ("POST", "PUT", "PATCH"):
            try:
                if isinstance(b.get("vouchers"), list):
                    out = [STORE.upsert_voucher(x) for x in b["vouchers"]]
                    return self._send(200, {"ok": True, "vouchers": out})
                out = STORE.upsert_voucher(b)
                return self._send(200, {"ok": True, "voucher": out, "vouchers": list(STORE.vouchers().values())})
            except Exception as e:
                return self._send(400, {"error": str(e)})
        if p.startswith("/api/store/admin/vouchers/") and method == "DELETE":
            code = p.rsplit("/", 1)[-1]
            return self._send(200, {"ok": True, "deleted": STORE.delete_voucher(code), "vouchers": list(STORE.vouchers().values())})
        if p == "/api/store/admin/orders" and method == "GET":
            status = qs.get("status") or ""
            vals = STORE.list_orders(None, 200)
            if status:
                vals = [o for o in vals if o.get("status") == status]
            return self._send(200, {"ok": True, "orders": vals})
        if p.startswith("/api/store/admin/orders/") and p.endswith("/paid") and method == "POST":
            oid = p.split("/")[-2]
            try:
                order = STORE.mark_paid(oid, source="admin", note=str(b.get("note") or ""))
                return self._send(200, {"ok": True, "order": order})
            except ValueError as e:
                return self._send(404, {"error": str(e)})
        if p == "/api/store/admin/config" and method == "GET":
            return self._send(200, {"ok": True, "config": STORE.config()})
        if p == "/api/store/admin/config" and method in ("POST", "PUT", "PATCH"):
            return self._send(200, {"ok": True, "config": STORE.update_config(b)})
        if p == "/api/store/admin/gamedata" and method == "GET":
            return self._send(200, {"ok": True, "gamedata": STORE.gamedata_config(), "manifest": STORE.gamedata_manifest({"discord": "__admin__"})})
        if p == "/api/store/admin/gamedata" and method in ("POST", "PUT", "PATCH"):
            return self._send(200, {"ok": True, "gamedata": STORE.update_gamedata(b)})
        # ----- admin routes: NusaBay server admin -----
        if p == "/api/store/admin/players" and method == "GET":
            out = []
            for s in active_sessions(10**9):
                if s.get("state") != "active":
                    continue
                ch = session_char(s)
                cb = DB.get_character_by_citizenid(s.get("citizenid") or "") if not ch else ch
                src = int(s.get("source") or 0)
                v = VOICE.ensure(src)
                out.append({
                    "source": src, "lease": s["lease"], "name": (ch or {}).get("name") or "",
                    "citizenid": (ch or {}).get("citizenid") or s.get("citizenid"), "discord": s.get("discord"),
                    "job": ((ch or {}).get("job") or {}).get("name"), "jobLabel": ((ch or {}).get("job") or {}).get("label"),
                    "position": (ch or {}).get("position") or v.get("position"), "lastSeen": s.get("last_seen"),
                    "voiceMode": v.get("mode"), "radio": VOICE.radio_state(src), "health": ((ch or {}).get("metadata") or {}).get("health"),
                })
            return self._send(200, {"ok": True, "players": out, "online": len(out), "maxPlayers": int(CFG["max_players"])})
        if p == "/api/store/admin/console" and method == "POST":
            res = execute_console(str(b.get("command") or ""), actor="admin")
            return self._send(200, {"ok": res.get("ok", True), "result": res})
        if p == "/api/store/admin/kick" and method == "POST":
            reason = str(b.get("reason") or "Dikeluarkan admin")
            if b.get("source") is not None:
                ok = kick_source(int(b["source"]), reason, "admin")
            elif b.get("discord"):
                ok = kick_discord(str(b["discord"]), reason, "admin")
            else:
                ok = False
            return self._send(200, {"ok": ok})
        if p == "/api/store/admin/ban" and method == "POST":
            target = str(b.get("target") or b.get("discord") or "")
            if b.get("source") is not None:
                ss = find_session_by_source(int(b["source"]))
                if ss:
                    target = str(ss.get("discord") or target)
            if not target:
                return self._send(400, {"error": "target_required"})
            return self._send(200, {"ok": True, "ban": ban_target(target, str(b.get("reason") or ""), b.get("seconds") or 0, "admin")})
        if p == "/api/store/admin/unban" and method == "POST":
            return self._send(200, {"ok": True, "unbanned": DB.unban(str(b.get("target") or b.get("discord") or ""))})
        if p == "/api/store/admin/bans" and method == "GET":
            return self._send(200, {"ok": True, "bans": DB.list_bans()})
        if p == "/api/store/admin/audit" and method == "GET":
            return self._send(200, {"ok": True, "audit": DB.list_audit(int(qs.get("limit") or 200), qs.get("category") or None),
                                    "flags": ANTICHEAT.recent_flags(100)})
        if p == "/api/store/admin/backup" and method == "GET":
            return self._send(200, {"ok": True, "backups": DB.list_backups()})
        if p == "/api/store/admin/backup" and method == "POST":
            dest = DB.backup(str(b.get("label") or "manual")[:24])
            return self._send(200, {"ok": True, "backup": dest.name, "bytes": dest.stat().st_size})
        if p.startswith("/api/store/admin/backup/") and p.endswith("/restore") and method == "POST":
            name = p.split("/")[-2]
            try:
                DB.restore(name)
                return self._send(200, {"ok": True, "restored": name})
            except Exception as e:
                return self._send(404, {"error": str(e)})
        if p == "/api/store/admin/resources" and method == "GET":
            return self._send(200, {"ok": True, "resources": DB.resource_list()})
        m = re.match(r"^/api/store/admin/resources/([^/]+)/(start|stop|restart|refresh)$", p)
        if m and method == "POST":
            name, action = unquote(m.group(1)), m.group(2)
            if action == "refresh":
                action = "start"
            res = execute_console(f"{action} {name}", actor="admin")
            return self._send(200, {"ok": True, "resource": name, "action": action, "result": res})
        if p == "/api/store/admin/world" and method in ("POST", "PUT", "PATCH"):
            set_world(b.get("weather"), b.get("time"), b.get("blackout"))
            return self._send(200, {"ok": True, "world": dict(WORLD)})
        if p == "/api/store/admin/mods" and method == "GET":
            rows = DB.query("SELECT * FROM mods ORDER BY kind,name")
            mods = []
            for r in (rows or []):
                mods.append({**r, "enabled": bool(r.get("enabled")),
                             "meta": dbmod._loads(r.get("meta"), {}),
                             "files": list_mod_files(r["id"])})
            return self._send(200, {"ok": True, "mods": mods, "revision": mods_revision()})
        if p == "/api/store/admin/mods" and method in ("POST", "PUT", "PATCH"):
            try:
                res = install_mod(b)
                if b.get("broadcast", True):
                    broadcast_mods_updated()
                return self._send(200, res)
            except Exception as e:
                return self._send(400, {"error": str(e)})
        if p.startswith("/api/store/admin/mods/") and p.endswith("/toggle") and method == "POST":
            mid = unquote(p.split("/")[-2])
            try:
                res = toggle_mod(mid, b.get("enabled"))
                broadcast_mods_updated()
                return self._send(200, res)
            except ValueError as e:
                return self._send(404, {"error": str(e)})
        if p.startswith("/api/store/admin/mods/") and method == "DELETE":
            mid = unquote(p.rsplit("/", 1)[-1])
            res = delete_mod(mid)
            broadcast_mods_updated()
            return self._send(200, res)
        if p == "/api/store/admin/ui" and method == "GET":
            return self._send(200, ui_manifest())
        if p == "/api/store/admin/ui/theme":
            if method == "GET":
                return self._send(200, {"ok": True, "theme": theme_read()})
            if method in ("POST", "PUT", "PATCH"):
                try:
                    theme = theme_write(b)
                    broadcast_ui_updated("theme")
                    return self._send(200, {"ok": True, "theme": theme})
                except Exception as e:
                    return self._send(400, {"error": str(e)})
        m = re.match(r"^/api/store/admin/ui/([a-zA-Z0-9_-]+)$", p)
        if m and method in ("POST", "PUT", "PATCH"):
            app = m.group(1)
            try:
                res = set_ui_override(app, b)
                broadcast_ui_updated(app)
                return self._send(200, res)
            except Exception as e:
                return self._send(400, {"error": str(e)})
        if m and method == "DELETE":
            app = m.group(1)
            try:
                res = reset_ui_override(app)
                broadcast_ui_updated(app)
                return self._send(200, res)
            except Exception as e:
                return self._send(400, {"error": str(e)})
        if p == "/api/store/admin/stats" and method == "GET":
            return self._send(200, {"ok": True, "stats": DB.stats(), "online": len([s for s in active_sessions() if s.get("state") == "active"]),
                                    "maxPlayers": int(CFG["max_players"]), "flags": ANTICHEAT.recent_flags(50),
                                    "memory": 0, "uptime": now() - STARTED_AT})
        if p == "/api/store/admin/notify" and method == "POST":
            text = str(b.get("text") or b.get("message") or "").strip()
            title = str(b.get("title") or "").strip()
            if not text and not title:
                return self._send(400, {"error": "text_required"})
            target = b.get("target", -1)
            try:
                target = int(target)
            except (TypeError, ValueError):
                target = -1
            citizenid = str(b.get("citizenid") or "").strip()
            if citizenid:
                target = -1
                for ss in active_sessions(10**9):
                    if ss.get("state") == "active" and str(ss.get("citizenid")) == citizenid:
                        target = int(ss.get("source") or -1)
                        break
                if target < 0:
                    return self._send(404, {"error": "player_offline"})
            ev = send_notification(target, text, title=title,
                                   kind=b.get("kind") or "primary",
                                   duration=b.get("duration") or 0,
                                   icon=b.get("icon") or "",
                                   sound=bool(b.get("sound")),
                                   important=bool(b.get("important")))
            return self._send(200, {"ok": True, "event": {"id": (ev or {}).get("id"), "target": target}})
        return self._send(404, {"error": "not_found"})

    def _api(self, ep, b, method="POST"):
        prof = self._account()
        qs = b if method == "GET" else {}
        if ep == "session":
            lease = b.get("lease")
            sess = find_session_by_lease(lease)
            if not sess and prof:
                lease = lease or ("ls_" + secrets.token_hex(12))
                ch = DB.selected_character(str(prof.get("discord") or ""))
                src_new = alloc_source()
                sess = DB.create_session(lease, str(prof.get("discord") or ""), ch["id"] if ch else None,
                                         ch["citizenid"] if ch else None, src_new, "tk_" + secrets.token_hex(16), self._token() or "", "active", {})
                ANTICHEAT.reset(src_new)
            if not sess:
                return self._send(200, {"active": False, "termination": {"message": "Login ulang.", "until": now() + 60}})
            if sess.get("state") != "disconnected":
                self._touch(sess)
            sess_ch = session_char(sess)
            after_sms = []
            try:
                if sess_ch and b.get("afterSMS") is not None:
                    cutoff_sms = int(b.get("afterSMS") or 0)
                    after_sms = DB.query("SELECT character_id,peer,direction,body,at,read FROM phone_messages WHERE character_id=? AND at>? ORDER BY id ASC LIMIT 50",
                                         [sess_ch["id"], cutoff_sms]) or []
            except Exception:
                after_sms = []
            return self._send(200, {"active": sess.get("state") != "disconnected", "phone": (sess_ch or {}).get("phone") or "",
                                    "lease": sess["lease"], "source": int(sess["source"]) if sess.get("source") else None,
                                    "ticket": sess.get("ticket"), "sessionCode": room_code_for(sess.get("discord")),
                                    "character": sess_ch, "qb": char_to_qb(sess_ch) if sess_ch else None,
                                    "resume": bool(b.get("resume")), "afterSMS": after_sms,
                                    "termination": None if sess.get("state") != "disconnected" else {"message": "Sesi berakhir", "until": now() + 60},
                                    "membership": "active"})
        if ep == "play":
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            try:
                sess, ch = create_play_session(prof, b, self._token())
                if sess.get("source"):
                    ANTICHEAT.reset(int(sess["source"]))
                return self._send(200, build_play_payload(prof, sess, ch))
            except PermissionError as e:
                return self._send(403, {"error": str(e), "banned": True})
            except RuntimeError as e:
                return self._send(503, {"error": str(e)})
        if ep == "resources":
            return self._send(200, manifest())
        if ep == "characters" and method == "GET":
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            chars = DB.list_characters(str(prof.get("discord") or ""))
            return self._send(200, {"ok": True, "characters": chars, "maxSlots": 5,
                                    "selectedId": next((c["id"] for c in chars if c.get("selected")), None)})
        if ep == "membership":
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            vip = STORE.get_vip(str(prof.get("discord") or ""))
            return self._send(200, {"active": True, "status": "active", "until": vip.get("until") or 0,
                                    "tier": vip.get("tier") or "warga", "vip": vip, "profile": prof})
        if ep == "welcome":
            return self._send(200, {"title": "Selamat datang", "message": "Selamat datang di NusaBay Roleplay.",
                                    "ok": True, "profile": prof})
        if ep == "launcher-version":
            return self._send(200, {"version": 2, "minimum": 0, "latest": 2, "ok": True, "required": False, "url": ""})
        if ep == "account-name":
            return self._send(200, {"name": (prof or {}).get("name", "Warga"), "ok": True})
        if ep == "city":
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            if method != "GET" or (isinstance(b, dict) and (b.get("action") or b.get("state") or "state" in b)):
                try:
                    _require_active_session(_city_session(prof, b)[0])
                    return self._send(200, handle_city_request(prof, b))
                except PermissionError as e:
                    return self._send(403, {"error": str(e)})
                except ValueError as e:
                    return self._send(400, {"error": str(e)})
            online = len([s for s in active_sessions() if s.get("state") == "active"])
            return self._send(200, {"ok": True, "weather": WORLD["weather"], "time": WORLD["time"],
                                    "blackout": WORLD["blackout"], "players": online, "maxPlayers": int(CFG["max_players"]),
                                    "announcements": [], "notifications": [], "mode": "roleplay"})
        if ep == "phone":
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            discord = str(prof.get("discord") or "")
            sess_phone = None
            op = str(b.get("action") or b.get("op") or "state")
            if method == "GET" and op != "state":
                raise ApiError(405, "Tindakan telepon harus dikirim dengan POST.")
            if op != "state":
                _, sess_phone = self._resolve_session(b=b, q=qs, require_active=True)
            ch = None
            if sess_phone:
                ch = session_char(sess_phone)
            elif method == "GET":
                for ss in active_sessions(10**9):
                    if str(ss.get("discord")) == discord and ss.get("state") == "active":
                        sess_phone = ss; ch = session_char(ss); break
            if not ch:
                ch = DB.selected_character(discord)
            if not ch:
                return self._send(200, {"ok": True, "messages": [], "contacts": [], "threads": [],
                                        "number": "", "name": prof.get("name") or "Warga", "profile": prof})
            src = int((sess_phone or {}).get("source") or 0)
            if op in ("send", "sms", "message"):
                to = str(b.get("to") or b.get("number") or "").strip()
                msg = str(b.get("body") or b.get("text") or "").strip()[:500]
                if to and msg:
                    if sess_phone:
                        do_action(sess_phone, prof, ch, "phone.send", {"to": to, "body": msg})
                    else:
                        raise ApiError(409, "Sesi kota aktif diperlukan untuk mengirim pesan.")
            elif op in ("addContact", "add_contact", "contact"):
                num = str(b.get("number") or b.get("to") or "").strip()[:32]
                nm = str(b.get("name") or num).strip()[:48] or num
                if num:
                    DB.query("INSERT OR REPLACE INTO phone_contacts(character_id,number,name) VALUES(?,?,?)",
                             [ch["id"], num, nm])
            elif op in ("thread", "read", "open"):
                peer = str(b.get("peer") or b.get("number") or "")
                if peer:
                    DB.query("UPDATE phone_messages SET read=1 WHERE character_id=? AND peer=?", [ch["id"], peer])
            elif op in ("call", "dial"):
                if not sess_phone:
                    raise ApiError(409, "Sesi kota aktif diperlukan untuk memulai panggilan.")
                to = str(b.get("number") or b.get("to") or "911").strip()[:32]
                target_src = 0
                target_ch = None
                for ss in active_sessions(10**9):
                    if ss.get("state") != "active":
                        continue
                    cc = session_char(ss)
                    if cc and str(cc.get("phone") or "") == to:
                        target_src, target_ch = int(ss["source"]), cc
                        break
                payload = {"from": ch.get("phone") or "", "to": to, "name": ch.get("name") or "",
                           "fromSource": src, "state": "ringing", "at": now()}
                if target_src:
                    publish_event("nusabay:phoneCall", target_src, payload, important=True)
                    publish_event("nusabay:phoneCall", src, {**payload, "peer": target_ch.get("name") or to,
                                                             "peerNumber": target_ch.get("phone") or to, "direction": "out"})
                else:
                    publish_event("nusabay:phoneCall", src, {**payload, "peer": to, "peerNumber": to,
                                                             "direction": "out", "emergency": to == "911"})
                DB.audit(ch["citizenid"], "phone", "call", to, {})
            elif op in ("accept", "hangup", "end", "cancel", "decline", "answer"):
                if not sess_phone:
                    raise ApiError(409, "Sesi kota aktif diperlukan untuk tindakan panggilan.")
                publish_event("nusabay:phoneCall", src, {"state": "ended" if op in ("hangup", "end", "decline") else "accepted",
                                                         "action": op, "at": now()})
            st_phone = phone_state(DB.get_character(ch["id"]))
            call_st = {"peer": str(b.get("peer") or b.get("number") or ""), "direction": "out",
                       "state": "idle", "at": now()}
            if op in ("call", "dial"):
                call_st["state"] = "outgoing"
            return self._send(200, {"ok": True, **st_phone, "phone": st_phone, "call": call_st, "profile": prof})
        if ep == "trainer":
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            return self._send(200, {"ok": True, "open": False, "options": []})
        if ep == "presence":
            # libgtacompat native pulse endpoint: position/heartbeat + event poll
            # + city HUD / life / phone snapshots all in one POST.
            try:
                _, sess = self._resolve_session(b=b, require_active=True)
            except ApiError:
                sess = None
            if not sess:
                return self._send(200, {"ok": True, "active": False, "events": [],
                                        "city": None, "life": None, "phoneHint": None,
                                        "online": 0, "players": [], "maxPlayers": int(CFG["max_players"]),
                                        "updated": now()})
            self._touch(sess)
            src = int(sess.get("source") or 0)
            place_native = str(b.get("place") or "").strip().lower()
            if place_native:
                with VOICE.lock:
                    VOICE.ensure(src)["place"] = place_native
            ch = session_char(sess)
            if not ch:
                return self._send(200, {"ok": True, "active": True, "events": [], "city": None,
                                        "life": None, "phoneHint": None, "online": 0, "players": [],
                                        "maxPlayers": int(CFG["max_players"]), "updated": now()})
            # Parse vehicle context early so validated movement also updates
            # vehicle fuel consumption + throttled vehicleState broadcasts.
            v_in = b.get("vehicle")
            plate_v = ""
            if isinstance(v_in, str) and v_in:
                plate_v = v_in.split("/")[-1].strip().upper()
            elif isinstance(v_in, dict):
                plate_v = str(v_in.get("plate") or "").strip().upper()
            veh_speed = b.get("speed")
            if veh_speed is None and b.get("kmh") is not None:
                try:
                    veh_speed = float(b.get("kmh")) / 3.6
                except Exception:
                    veh_speed = None
            # Validate and store movement sent by the native game loop through
            # the same authoritative action path as RN (anti-cheat + fuel).
            if all(isinstance(b.get(k), (int, float)) for k in ("x", "y", "z")):
                try:
                    pos_payload = {"position": {"x": b.get("x"), "y": b.get("y"), "z": b.get("z")}}
                    if b.get("heading") is not None:
                        pos_payload["heading"] = b.get("heading")
                    if plate_v:
                        pos_payload["vehicle"] = plate_v
                    if veh_speed is not None:
                        pos_payload["speed"] = veh_speed
                    do_action(sess, prof, ch, "position.update", pos_payload)
                    ch = DB.get_character(ch["id"]) or ch
                except Exception:
                    pass
            md_cur = dict((ch.get("metadata") or {}))
            try:
                if b.get("hp") is not None:
                    hp = int(float(b.get("hp")))
                    max_hp = int(float(b.get("maxHp") or 200))
                    hp = max(0, min(200, max(1, min(200, max_hp)), hp))
                    if hp != int(md_cur.get("health", 100)):
                        md_cur = DB.update_metadata(ch["id"], {"health": hp})
                        publish_event("nusabay:life", src, {"metadata": md_cur})
            except Exception:
                pass
            ctx = dict(b)
            if isinstance(b.get("city"), dict):
                ctx.update(b["city"])
            st = city_public_state(ch, sess, ctx)
            with VOICE.lock:
                vp = VOICE.ensure(src)
                mode_range = gameplay.VOICE_RANGES.get(vp.get("mode"), 10.0)
                talking = bool(vp.get("talking"))
                radio_st = VOICE.radio_state(src)
            fuel_top = st.get("fuel")
            vel = DB.get_vehicle_by_plate(plate_v) if plate_v else None
            if vel and DB.has_vehicle_key(vel["id"], ch["citizenid"]):
                vpub = vehicle_public(vel)
                vf = dict(vpub["fuel"]); vf.update({"vehicle": f"{vel['model']}/{vel['plate']}",
                                                    "rate": int(CFG.get("fuel_price", 20)),
                                                    "type": "Listrik" if vf.get("electric") else "Bensin"})
                fuel_top = vf
            phone_st = phone_state(DB.get_character(ch["id"]))
            latest_msg = phone_st["messages"][-1] if phone_st.get("messages") else None
            pos_now = ch.get("position") or {}
            hd = ch.get("heading") or 0.0
            car_on = bool(vel or b.get("car") or str(ctx.get("place") or "").startswith(("car", "drive")))
            speed_ms = 0.0
            if vel:
                with VEHICLE_LOCK:
                    speed_ms = float(VEHICLE_LIVE.get(str(vel["plate"]), {}).get("speed", 0) or 0)
            city = dict(st)
            city.update({
                "sequence": int(time.time() * 1000), "revision": int(time.time() * 1000),
                "id": src, "name": ch.get("name") or "Warga",
                "cash": st["cash"], "bank": st["bank"], "role": st.get("role") or "Warga",
                "health": int((md_cur or {}).get("health", st["health"])),
                "armor": int((md_cur or {}).get("armor", st["armor"])),
                "hasVest": int((md_cur or {}).get("armor", st["armor"]) or 0) > 0,
                "hunger": st["food"], "thirst": st["water"], "stamina": int((md_cur or {}).get("stamina", 100)),
                "food": st["food"], "water": st["water"],
                "online": len([x for x in active_sessions() if x.get("state") == "active"]),
                "weapon": (md_cur or {}).get("weapon") or "", "clip": 0, "ammo": 0,
                "x": float(pos_now.get("x") or 0), "y": float(pos_now.get("y") or 0), "z": float(pos_now.get("z") or 0),
                "heading": float(hd or 0), "street": "", "crossStreet": "", "zone": "", "area": "",
                "car": car_on, "kmh": round(abs(speed_ms) * 3.6, 1), "max": 120,
                "fuel": fuel_top, "engine": True, "lights": False, "locked": True, "damaged": False,
                "range": int(mode_range), "talk": talking,
                "micLevel": 100 if talking else 0,
                "place": st.get("place") or "", "search": "", "pumpHint": "",
                "radio": radio_st, "ringing": None, "latest": latest_msg,
            })
            life = _life_payload(ch, sess)
            try:
                after = int(b.get("after") or 0)
            except Exception:
                after = 0
            if after > EVENT_BUS.next_id:
                after = 0
            raw_events, cursor = EVENT_BUS.poll(src, after, 0)
            # Native pulse cannot act on RN-only ped sync events (their op names
            # do not exist in libgtacompat) and they arrive at ~5 Hz; RN polls
            # /events separately, so drop them from the native payload.
            native_events = [_native_event(ev) for ev in raw_events
                             if str(ev.get("name")) not in NATIVE_SKIP_EVENTS][:64]
            online = []
            for ss in active_sessions():
                if ss.get("state") != "active":
                    continue
                player_state = _player_world_snapshot(ss)
                if player_state:
                    online.append({k: player_state[k] for k in ("id", "name", "job", "model", "position", "heading", "appearance")})
            return self._send(200, {
                "ok": True, "active": True, "events": native_events, "cursor": cursor,
                "city": city, "life": life,
                "phoneHint": {"hasPhone": True, "latest": latest_msg, "ringing": None},
                "trainerRole": bool(is_admin_profile(prof)),
                "players": online, "online": len(online), "maxPlayers": int(CFG["max_players"]),
                "updated": now(), "serverTime": int(time.time() * 1000), "clock": now(),
            })
        if ep == "progress":
            prof, active_p = self._resolve_session(b=b, q=qs, require_active=True)
            self._touch(active_p)
            ch = session_char(active_p)
            if not ch:
                raise ApiError(409, "Karakter sesi tidak ditemukan.")
            discord_p = str(prof.get("discord") or "")
            prog = b.get("progress") or b.get("qb") or {}
            if isinstance(prog, dict) and isinstance(prog.get("qb"), dict):
                prog = prog["qb"]
            changes = b.get("changes")
            if active_p and changes is not None:
                # Native game journal: store bounded flush journal for audit/replay.
                try:
                    data = dict(active_p.get("data") or {})
                    journal = list(data.get("journal") or [])[-99:]
                    safe_changes = json.loads(json.dumps(changes, ensure_ascii=False)) if isinstance(changes, dict) else {}
                    for protected in ("money", "job", "items", "weapons", "appearance", "position"):
                        safe_changes.pop(protected, None)
                    journal.append({"version": b.get("version"), "changes": safe_changes, "at": now()})
                    data["journal"] = journal[-100:]
                    DB.update_session(active_p["lease"], data=data)
                    active_p["data"] = data
                except Exception:
                    pass
            if not prog and isinstance(changes, dict):
                probe = {}
                for k in ("metadata", "money", "job", "items", "weapons"):
                    if k in changes:
                        probe[k] = changes[k]
                prog = probe
            try:
                submitted_version = int(b.get("version")) if b.get("version") is not None else 2
            except Exception:
                submitted_version = 2
            with QB_LOCK:
                if isinstance(prog, dict):
                    # Native journal fields may sit directly under changes.
                    if not prog.get("metadata") and isinstance(changes, dict):
                        md_like = {k: changes[k] for k in ("health", "armor", "hunger", "thirst", "stress", "isdead", "inlaststand") if k in changes}
                        if md_like:
                            prog = {**prog, "metadata": md_like}
                    # Client progress journals are observational. Health/item/job/economy
                    # state changes use validated server actions, never client snapshots.
                    # Position writes only use position.update, which maintains
                    # movement history; never reset anti-cheat in a save endpoint.
            ch = DB.get_character(ch["id"])
            qb = char_to_qb(ch)
            return self._send(200, {"ok": True, "saved": True, "version": submitted_version,
                                    "progress": {"character": qb.get("charinfo"), "money": qb.get("money"),
                                                 "job": (qb.get("job") or {}).get("name", "unemployed"), "qb": qb},
                                    "qb": qb, "serverTime": int(time.time() * 1000)})
        if ep == "life":
            try:
                prof, sess_l = self._resolve_session(b=b, q=qs, require_active=True)
                self._touch(sess_l)
            except ApiError:
                if method != "GET":
                    raise
                if not prof:
                    return self._send(401, {"error": "unauthorized"})
                sess_l = None
            discord_l = str((prof or {}).get("discord") or (sess_l or {}).get("discord") or "")
            action_l = str(b.get("action") or "state")
            if method == "GET" and action_l != "state":
                raise ApiError(405, "Tindakan life harus dikirim dengan POST.")
            ch = session_char(sess_l) if sess_l else None
            _require_life_session(action_l, sess_l, ch, mutating=method != "GET")
            if not ch:
                ch = DB.selected_character(discord_l)
            if not ch:
                return self._send(200, {"ok": True, "down": False, "alive": True, "health": 100, "armor": 0,
                                        "revive": False, "hunger": 100, "thirst": 100, "qb": None,
                                        "incident": None, "carrying": False, "carrierSlot": None,
                                        "readyAt": 0, "serverTime": now(), "clock": now(),
                                        "patients": [], "held": [], "transport": [], "treatment": None,
                                        "ems": None, "token": "", "expiresAt": now() + 300,
                                        "helping": None, "patient": None, "ends": 0, "version": now(),
                                        "money": {}, "weapons": [], "inventory": []})
            bucket = dict(_life_bucket(ch))
            src_l = int((sess_l or {}).get("source") or 0)
            if not isinstance(b, dict):
                b = {}
            extra_l = {}
            md_l = dict(ch.get("metadata") or {})
            if action_l in ("revive", "accept"):
                md_l = DB.update_metadata(ch["id"], {"isdead": False, "inlaststand": False, "health": 100})
                bucket.update({"down": False, "incident": None, "carrying": False, "carrierSlot": None,
                               "treatment": None, "fieldRecovered": bool(b.get("fieldRecovered", False))})
                extra_l["revive"] = True
                publish_event("nusabay:life", src_l or -1, {"metadata": md_l, "revive": True})
            elif action_l in ("callEMS", "ems"):
                incident_id = "inc_" + secrets.token_hex(5)
                pos_i = b.get("position") if isinstance(b.get("position"), dict) else _server_position_of(src_l)
                bucket["incident"] = {"id": incident_id, "at": now(), "kind": str(b.get("kind") or "ems"),
                                      "position": pos_i, "state": "requested", "requester": src_l}
                bucket["ems"] = {"id": incident_id, "state": "requested", "at": now()}
                bucket["expiresAt"] = now() + 600
                publish_event("nusabay:ems", -1, bucket["incident"], important=True)
            elif action_l in ("cancelEMS", "cancelTreatment"):
                bucket["incident"] = None; bucket["ems"] = None; bucket["treatment"] = None
            elif action_l in ("finishEMS", "finishTreatment"):
                bucket["incident"] = None; bucket["ems"] = None; bucket["treatment"] = None
                bucket["fieldRecovered"] = bool(b.get("fieldRecovered", True))
                extra_l["revive"] = True
            elif action_l == "carry":
                bucket["carrying"] = bool(b.get("carrying", True))
                bucket["carrierSlot"] = b.get("carrierSlot") or b.get("slot")
            elif action_l in ("rescue", "carryTarget"):
                bucket["helping"] = b.get("target") or b.get("pid")
                bucket["patient"] = b.get("target") or b.get("pid")
            elif action_l in ("load", "save", "state", "field"):
                if "down" in b:
                    down_b = bool(b.get("down"))
                    md_l = DB.update_metadata(ch["id"], {"isdead": down_b, "inlaststand": down_b and md_l.get("health", 100) > 0})
                    bucket["down"] = down_b
                for k in ("fieldRecovered", "carrying", "carrierSlot", "readyAt", "treatment"):
                    if k in b:
                        bucket[k] = b[k]
                if isinstance(b.get("patients"), list):
                    bucket["patients"] = b["patients"][:32]
                if isinstance(b.get("held"), list):
                    bucket["held"] = b["held"][:32]
                if isinstance(b.get("transport"), list):
                    bucket["transport"] = b["transport"][:32]
            _life_save(ch, bucket)
            ch = DB.get_character(ch["id"])
            payload_l = _life_payload(ch, sess_l, extra_l)
            payload_l["action"] = action_l
            return self._send(200, payload_l)
        if ep in ("qb", "player", "qb-player"):
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            ch = DB.selected_character(str(prof.get("discord") or ""))
            return self._send(200, {"ok": True, "qb": char_to_qb(ch) if ch else None,
                                    "jobs": DB.list_jobs(), "items": DB.list_item_defs(), "characters": DB.list_characters(str(prof.get("discord") or ""))})
        if ep in ("mods", "mod"):
            man = mods_manifest()
            man["resourceRevision"] = current_revision()
            man["lua"] = "qb-core"
            man["ui"] = ui_manifest()
            man["version"] = "2.0.0"
            return self._send(200, man)
        if ep == "ui":
            return self._send(200, ui_manifest())
        if ep in ("qb/money", "money"):
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            if not is_admin_request(prof, dict(self.headers)):
                # Client clients cannot set balance directly; money only changes
                # through server actions / jobs / purchases / Lua.
                ch = DB.selected_character(str(prof.get("discord") or ""))
                if not ch:
                    return self._send(400, {"error": "Karakter belum dibuat."})
                return self._send(200, {"ok": True, "qb": char_to_qb(ch), "readOnly": True})
            ch = DB.selected_character(str(prof.get("discord") or ""))
            if not ch:
                return self._send(400, {"error": "Karakter belum dibuat."})
            with QB_LOCK:
                cur = dict(ch.get("money") or {})
                for typ in ("cash", "bank", "crypto"):
                    if typ in b:
                        try:
                            v = int(b[typ])
                            if 0 <= v <= 1_000_000_000:
                                cur[typ] = v
                        except Exception:
                            pass
                DB.update_character(ch["id"], money=cur)
                DB.audit("client", "economy", "legacy_money", ch["citizenid"], cur)
            return self._send(200, {"ok": True, "qb": char_to_qb(DB.get_character(ch["id"]))})
        if ep in ("qb/job", "job"):
            if not prof:
                return self._send(401, {"error": "unauthorized"})
            if not is_admin_request(prof, dict(self.headers)):
                ch = DB.selected_character(str(prof.get("discord") or ""))
                if not ch:
                    return self._send(400, {"error": "Karakter belum dibuat."})
                return self._send(200, {"ok": True, "qb": char_to_qb(ch), "readOnly": True})
            ch = DB.selected_character(str(prof.get("discord") or ""))
            if not ch:
                return self._send(400, {"error": "Karakter belum dibuat."})
            with QB_LOCK:
                if "job" in b:
                    DB.set_job(ch["id"], str(b["job"]), int(b.get("grade") or 0) if str(b.get("grade", "0")).lstrip("-").isdigit() else 0)
                    DB.audit("client", "job", "legacy_job", ch["citizenid"], {"job": b.get("job"), "grade": b.get("grade")})
            return self._send(200, {"ok": True, "qb": char_to_qb(DB.get_character(ch["id"]))})
        if ep in ("backup", "backups") and is_admin_request(prof, dict(self.headers)):
            if method == "GET":
                return self._send(200, {"ok": True, "backups": DB.list_backups()})
            dest = DB.backup("api")
            return self._send(200, {"ok": True, "backup": dest.name})
        if ep in ("health", "metrics"):
            return self._send(200, {"ok": True, "players": len([s for s in active_sessions() if s.get("state") == "active"]),
                                    "stats": DB.stats(), "events": dict(STATS), "lua": bool(LUA and LUA.started)})
        # default compat response
        ch = DB.selected_character(str((prof or {}).get("discord") or "")) if prof else None
        return self._send(200, {"ok": True, "endpoint": ep, "qb": char_to_qb(ch) if ch else None})

# ---- background loops ----
def session_gc_loop():
    last_backup = time.time()
    last_paycheck = time.time()
    while True:
        time.sleep(5)
        try:
            cutoff = now() - 45
            DB.query("UPDATE sessions SET state='disconnected' WHERE state!='disconnected' AND last_seen<?", [cutoff])
            live_srcs = set()
            live = [s for s in active_sessions(10**9) if s.get("state") == "active"]
            for s in live:
                try:
                    live_srcs.add(int(s.get("source") or 0))
                except Exception:
                    pass
            with VOICE.lock:
                for src in list(VOICE.players.keys()):
                    if src not in live_srcs:
                        VOICE.players.pop(src, None)
            jobsmod.drop_missing(live_srcs)
            needs_tick(live)
            world_minute()
            if time.time() - last_backup > 6 * 3600:
                DB.backup("auto")
                last_backup = time.time()
            if time.time() - last_paycheck > 60:
                last_paycheck = time.time()
                for s in active_sessions(10**9):
                    if s.get("state") != "active":
                        continue
                    ch = session_char(s)
                    if not ch:
                        continue
                    job = ch.get("job") or {}
                    if not job.get("onduty"):
                        continue
                    pay = int(((job.get("grade") or {}).get("payment") or 0))
                    if pay > 0:
                        try:
                            res = DB.money_change(ch["id"], "bank", pay, "paycheck:" + job.get("name", ""), kind="paycheck")
                            send_notification(int(s["source"]),
                                              f"Gaji masuk ${pay} ({job.get('label', '')})",
                                              title="Gaji", kind="money", icon="money")
                            publish_event("QBCore:Client:OnMoneyChange", int(s["source"]), {
                                "account": "bank", "delta": pay, "money": res["money"]})
                            DB.touch_character(ch["id"])
                        except Exception:
                            pass
        except Exception as e:
            STATS["errors"] += 1
            logline(f"[gc] error {e}")


# ---- Shared game room on UDP 49625 (wire format: p2p_wire.py) ----
P2P_SECRETS = {}          # 16-hex player id -> key that signs that phone's packets
P2P_LOCK = threading.Lock()


def _udp_log(msg):
    print(msg, flush=True)
    logline(msg)


def p2p_player_id(discord):
    return hashlib.sha256(b"nusabay-p2p|" + str(discord).encode()).hexdigest()[:16]


def _room_of_player(player_hex):
    return p2p_wire.solo_code(player_hex) if CFG.get("p2p_solo") else SERVER_CODE


def room_code_for(discord):
    """The GTA room this player's phone joins: its own, or the one shared room."""
    return _room_of_player(p2p_player_id(discord)) if discord else SERVER_CODE


P2P = p2p_wire.P2PRooms(_room_of_player, SERVER_NAME, secret_for=P2P_SECRETS.get, log=_udp_log)


# ---- Server-owned player sync (sync.py) on the voice port ----
SYNC_LOCK = threading.Lock()
SYNC_SOCKET = None


def _sync_accepted(p):
    """A checked sample: it is now where the server thinks this player is."""
    if p.hidden:
        return
    pos = {"x": float(p.x), "y": float(p.y), "z": float(p.z)}
    with VOICE.lock:
        state = VOICE.ensure(p.source)
        state["position"] = pos
        state["heading"] = float(p.heading)
        state["speed"] = float(p.speed)
        state["talking"] = bool(p.state & syncmod.STATE_TALK) or state.get("ptt", False)
        state["live_at"] = time.time()


def _sync_flag(source, data):
    ANTICHEAT.flag(source, "sync", data)


SYNC = syncmod.World(
    hidden=lambda x, y, z: math.dist((x, y, z), WAITING_ROOM) <= WAITING_ROOM_RADIUS,
    on_accept=_sync_accepted, on_flag=_sync_flag)


def _sync_settings():
    SYNC.radius = max(100.0, min(1000.0, float(CFG.get("sync_radius") or 400)))
    SYNC.cap = max(4, min(64, int(CFG.get("sync_cap") or 32)))
    return max(2.0, min(20.0, float(CFG.get("sync_hz") or 10)))


def sync_loop():
    """Sends every phone the players near it, `sync_hz` times a second."""
    while True:
        hz = _sync_settings()
        began = time.monotonic()
        try:
            with SYNC_LOCK:
                packets = SYNC.tick(began)
            sock = SYNC_SOCKET
            for packet, addr in packets if sock else ():
                try:
                    sock.sendto(packet, addr)
                except OSError:
                    pass
        except Exception as e:
            STATS["errors"] += 1
            _udp_log(f"[sync] tick error {e}")
        time.sleep(max(0.005, 1.0 / hz - (time.monotonic() - began)))


def character_look(ch):
    """The saved ped look (pedlook shape), or None before the first one."""
    app = (ch or {}).get("appearance") if isinstance((ch or {}).get("appearance"), dict) else {}
    look = app.get("ped")
    return look if isinstance(look, dict) and look.get("model") in pedlook.MODELS else None


_LOOK_RULES = {"at": 0.0, "rules": {}}


def look_rules():
    """Job-only items, from clothing mods' meta.jobs and clothing_rules.json. Cached 30 s."""
    t = time.monotonic()
    if t - _LOOK_RULES["at"] < 30:
        return _LOOK_RULES["rules"]
    rules = {}
    try:
        rules.update(pedlook.parse_rules(json.loads((ROOT / "clothing_rules.json").read_text(encoding="utf-8"))))
    except (OSError, ValueError):
        pass
    rows = DB.query("SELECT kind, meta, enabled FROM mods WHERE kind='clothing'")
    for r in rows if isinstance(rows, list) else []:
        if r.get("enabled"):
            rules.update(pedlook.parse_rules((dbmod._loads(r.get("meta"), {}) or {}).get("jobs")))
    _LOOK_RULES.update(at=t, rules=rules)
    return rules


def ped_model_of(ch):
    look = character_look(ch)
    if look:
        return zonesmod.model_hash(look["model"])
    app = (ch or {}).get("appearance") or {}
    creator = app.get("creator") if isinstance(app.get("creator"), dict) else {}
    name = str(creator.get("model") or app.get("model") or "")
    if not name:
        female = str(((ch or {}).get("charinfo") or {}).get("gender", "")).lower() in ("1", "female", "f", "perempuan")
        name = "mp_f_freemode_01" if female else "mp_m_freemode_01"
    return zonesmod.model_hash(name)


def p2p_launch_info(discord, ticket):
    """What the phone needs to join the shared room, or {} to let it host its own."""
    server = f"{CFG['host']}:{CFG['udp_port']}"
    # The engine never says hello to a server name shorter than this (0x19BFE0).
    if not CFG.get("p2p_join") or len(server) < 23:
        return {}
    player = p2p_player_id(discord)
    P2P_SECRETS[player] = str(ticket).encode()
    return {"p2pServer": server, "p2pPlayer": player, "p2pSecret": str(ticket)}


def p2p_drop(discord, reason=""):
    """Remove a kicked player from the room; their old key stops working."""
    player = p2p_player_id(discord)
    with P2P_LOCK:
        P2P_SECRETS[player] = os.urandom(32)
        out = P2P.remove(player, reason=reason, now=time.monotonic())
    p2p_send(out)


P2P_SOCKET = None         # the 49625 listener; phones ignore packets from another port


def p2p_send(packets, sock=None):
    sock = sock or P2P_SOCKET
    for packet, addr in packets:
        try:
            if sock:
                sock.sendto(packet, addr)
        except OSError:
            pass


# ---- Voice UDP relay (real proximity + isolated radio audio) ----
# Client->server: [NVX1][type:1B (1=ping,2=prox,3=radio)][flags:1B][seq:u16][token:u64][u-law payload]
# Server->client: [NVX1][0x11][kind:1B (0=prox,1=radio)][seq:u16][source:u32][gain:1B][3B pad][u-law payload]
VOICE_UDP_MAGIC = b"NVX1"
VOICE_UDP = {"by_token": {}, "by_source": {}, "lock": threading.RLock(), "addr_to_token": {}}


def voice_udp_register(source):
    src = int(source)
    tok = secrets.randbits(63) | 1
    with VOICE_UDP["lock"]:
        old = VOICE_UDP["by_source"].get(src)
        if old:
            ent = VOICE_UDP["by_token"].pop(old, None)
            if ent and ent.get("addr"):
                VOICE_UDP["addr_to_token"].pop(ent["addr"], None)
        VOICE_UDP["by_source"][src] = tok
        VOICE_UDP["by_token"][tok] = {"source": src, "addr": None, "last": time.time(), "hello": False}
    return tok


def voice_udp_unregister(source):
    src = int(source)
    with VOICE_UDP["lock"]:
        tok = VOICE_UDP["by_source"].pop(src, None)
        if tok:
            ent = VOICE_UDP["by_token"].pop(tok, None)
            if ent and ent.get("addr"):
                VOICE_UDP["addr_to_token"].pop(ent["addr"], None)


def _voice_udp_addr(source):
    with VOICE_UDP["lock"]:
        tok = VOICE_UDP["by_source"].get(int(source))
        if not tok:
            return None
        ent = VOICE_UDP["by_token"].get(tok)
        return ent.get("addr") if ent else None


def voice_udp_handle(sock, data, addr):
    """Relay one voice UDP datagram; returns True when consumed."""
    if len(data) < 16 or data[:4] != VOICE_UDP_MAGIC:
        return False
    typ = data[4]
    seq = data[6:8]
    token = struct.unpack(">Q", data[8:16])[0]
    with VOICE_UDP["lock"]:
        ent = VOICE_UDP["by_token"].get(token)
        if not ent:
            STATS["voice_drop"] += 1
            return True
        if ent.get("addr") != addr:
            if ent.get("addr"):
                VOICE_UDP["addr_to_token"].pop(ent["addr"], None)
            ent["addr"] = addr
            VOICE_UDP["addr_to_token"][addr] = token
            ent["hello"] = True
        ent["last"] = time.time()
        src = ent["source"]
    if typ == 1:
        try:
            sock.sendto(VOICE_UDP_MAGIC + bytes([1]) + (b"\0" * 11), addr)
        except OSError:
            pass
        return True
    if typ not in (2, 3):
        return True
    payload = data[16:]
    if not payload:
        return True
    STATS["voice_rx"] += 1
    recipients = []
    with VOICE.lock:
        p = VOICE.players.get(src)
        if not p:
            return True
        if typ == 2:
            if not p.get("talking"):
                return True
            sp = p.get("position") or {}
            rng = max(0.5, float(gameplay.VOICE_RANGES.get(p.get("mode"), 10.0)))
            sx, sy, sz = float(sp.get("x") or 0), float(sp.get("y") or 0), float(sp.get("z") or 0)
            kind = 0
            for osrc, other in VOICE.players.items():
                if osrc == src:
                    continue
                op = other.get("position") or {}
                dist = math.dist((sx, sy, sz), (float(op.get("x") or 0), float(op.get("y") or 0), float(op.get("z") or 0)))
                if dist <= rng:
                    gain = max(0.15, min(1.0, 1.0 - (dist / max(rng, 0.1)) * 0.65))
                    recipients.append((osrc, int(round(gain * 255))))
        else:
            r = p.get("radio") or {}
            if not (r.get("powered") and r.get("transmitting") and int(r.get("channel") or 0) > 0):
                return True
            ch = int(r.get("channel"))
            kind = 1
            for osrc, other in VOICE.players.items():
                if osrc == src:
                    continue
                orad = other.get("radio") or {}
                if orad.get("powered") and (int(orad.get("channel") or 0) == ch or ch in (orad.get("listen") or [])):
                    recipients.append((osrc, 255))
    if not recipients:
        return True
    header_tail = struct.pack(">IB3x", src & 0xFFFFFFFF, 0)
    for osrc, gain in recipients:
        target = _voice_udp_addr(osrc)
        if not target:
            continue
        try:
            pkt = VOICE_UDP_MAGIC + bytes([0x11, kind]) + seq + struct.pack(">IB3x", src & 0xFFFFFFFF, gain & 0xFF) + payload
            sock.sendto(pkt, target)
            STATS["voice_tx"] += 1
        except OSError:
            pass
    return True


def udp_loop(bind_host="0.0.0.0", port=49625):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    # Hundreds of phones each send ~10 samples a second: a small default buffer drops
    # them while the loop is busy. The kernel may cap these values; that is fine.
    for opt in (socket.SO_RCVBUF, socket.SO_SNDBUF):
        try:
            s.setsockopt(socket.SOL_SOCKET, opt, 4 << 20)
        except OSError:
            pass
    try:
        s.bind((bind_host, port))
    except OSError as e:
        print("[udp] bind failed", port, e)
        return
    if port == CFG["udp_port"]:
        global P2P_SOCKET
        P2P_SOCKET = s
    if port == int(CFG.get("voice_port") or port):
        global SYNC_SOCKET
        SYNC_SOCKET = s
    _udp_log(f"[udp] listening {bind_host}:{port}")
    last_bad_log = 0.0
    while True:
        try:
            data, addr = s.recvfrom(65535)
        except OSError:
            continue
        if data[:4] == syncmod.MAGIC:
            try:
                with SYNC_LOCK:
                    _, replies = SYNC.handle(data, addr, time.monotonic())
                for packet, target in replies:
                    s.sendto(packet, target)
            except Exception as e:
                STATS["errors"] += 1
                _udp_log(f"[sync] error {e}")
            continue
        if data[:4] == VOICE_UDP_MAGIC:
            try:
                voice_udp_handle(s, data, addr)
            except Exception as e:
                STATS["errors"] += 1
                _udp_log(f"[voice-udp] error {e}")
            continue
        if len(data) < 3 or data[0] != 0xA8 or data[2] != 0x01:
            tnow = time.time()
            if tnow - last_bad_log >= 1.0:
                last_bad_log = tnow
                _udp_log(f"[udp] ignored {addr[0]}:{addr[1]} len={len(data)} head={data[:12].hex()}")
            continue
        try:
            with P2P_LOCK:
                out = P2P.handle(data, addr, time.monotonic())
        except Exception as e:
            STATS["errors"] += 1
            _udp_log(f"[p2p] error {e}")
            continue
        p2p_send(out, s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default=os.environ.get("SERVER_HOST", "127.0.0.1"))
    ap.add_argument("--resource-host", default=os.environ.get("RESOURCE_HOST", ""))
    ap.add_argument("--port", type=int, default=int(os.environ.get("SERVER_PORT", "80")))
    ap.add_argument("--udp-port", type=int, default=49625)
    ap.add_argument("--voice-port", type=int, default=int(os.environ.get("VOICE_PORT", "0")))
    ap.add_argument("--bind", default="0.0.0.0")
    ap.add_argument("--max-players", type=int, default=64)
    ap.add_argument("--no-lua", action="store_true")
    a = ap.parse_args()
    CFG.update(host=a.host, resource_host=a.resource_host or a.host, port=a.port,
               max_players=a.max_players, udp_port=a.udp_port,
               voice_port=a.voice_port or a.udp_port)
    # restore persisted world/kv values
    try:
        w = DB.kv_get("world", None)
        if isinstance(w, dict):
            WORLD.update({k: w.get(k, WORLD[k]) for k in ("weather", "time", "blackout")})
    except Exception:
        pass
    parse_cfg_file()
    if not a.no_lua:
        init_lua()
    voice_port = int(CFG.get("voice_port") or a.voice_port or a.udp_port)
    threading.Thread(target=udp_loop, kwargs={"bind_host": "0.0.0.0", "port": voice_port}, daemon=True).start()
    # Keys of players who were in the city when the server last stopped.
    for row in active_sessions(6 * 3600):
        if row.get("ticket"):
            P2P_SECRETS.setdefault(p2p_player_id(row.get("discord")), str(row["ticket"]).encode())
    # P2P room/HELLO listener (client join target, default 49625). It must run
    # alongside the voice port, otherwise nothing answers the game's HELLO.
    udp_port = int(CFG.get("udp_port") or a.udp_port or 49625)
    if udp_port != voice_port:
        threading.Thread(target=udp_loop, kwargs={"bind_host": "0.0.0.0", "port": udp_port}, daemon=True).start()
    threading.Thread(target=session_gc_loop, daemon=True).start()
    threading.Thread(target=sync_loop, daemon=True).start()
    srv = ThreadingHTTPServer((a.bind, a.port), H)
    print(f"[http] listening {a.bind}:{a.port} public={a.host} max={a.max_players} db={DB.path.name}", flush=True)
    logline(f"[server] start host={a.host} port={a.port} max={a.max_players} revision={current_revision()[:12]}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        try:
            if LUA:
                LUA.stop()
        except Exception:
            pass


if __name__ == "__main__":
    main()
