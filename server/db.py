#!/usr/bin/env python3
"""NusaBay server database layer.

SQLite is the source of truth for accounts, characters, inventories, vehicles,
transactions, sessions, bans, resource state, mods and audit logs.  The first
start automatically backs up and migrates the old JSON files.
"""
from __future__ import annotations

import hashlib
import json
import os
import secrets
import shutil
import sqlite3
import threading
import time
from pathlib import Path

SCHEMA = r"""
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS accounts (
  discord TEXT PRIMARY KEY,
  username TEXT, display_name TEXT, data TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  token TEXT PRIMARY KEY,
  discord TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discord TEXT NOT NULL,
  slot INTEGER NOT NULL DEFAULT 1,
  citizenid TEXT NOT NULL UNIQUE,
  firstname TEXT NOT NULL, lastname TEXT NOT NULL,
  birthdate TEXT NOT NULL DEFAULT '1990-01-01',
  gender INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 175,
  nationality TEXT NOT NULL DEFAULT 'Indonesia',
  appearance TEXT NOT NULL DEFAULT '{}',
  job TEXT NOT NULL DEFAULT '{}',
  gang TEXT NOT NULL DEFAULT '{}',
  money TEXT NOT NULL DEFAULT '{}',
  position TEXT NOT NULL DEFAULT '{"x":0,"y":0,"z":0}',
  heading REAL NOT NULL DEFAULT 0,
  metadata TEXT NOT NULL DEFAULT '{}',
  xp INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  selected INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL DEFAULT 0,
  UNIQUE(discord, slot)
);
CREATE TABLE IF NOT EXISTS items (
  name TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS inventories (
  character_id INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  item TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 1,
  metadata TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY(character_id, slot),
  FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS player_state (
  character_id INTEGER PRIMARY KEY,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_citizenid TEXT NOT NULL,
  plate TEXT NOT NULL UNIQUE,
  model TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '{}',
  mods TEXT NOT NULL DEFAULT '{}',
  fuel REAL NOT NULL DEFAULT 45,
  capacity REAL NOT NULL DEFAULT 60,
  damage TEXT NOT NULL DEFAULT '{}',
  insurance TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'garage',
  position TEXT NOT NULL DEFAULT '{"x":0,"y":0,"z":0}',
  heading REAL NOT NULL DEFAULT 0,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vehicle_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id INTEGER NOT NULL,
  citizenid TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'shared',
  created_at INTEGER NOT NULL,
  UNIQUE(vehicle_id, citizenid, kind),
  FOREIGN KEY(vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_citizenid TEXT NOT NULL,
  name TEXT NOT NULL,
  coords TEXT NOT NULL DEFAULT '{}',
  locked INTEGER NOT NULL DEFAULT 1,
  storage TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  name TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discord TEXT, character_id INTEGER, citizenid TEXT,
  kind TEXT NOT NULL, account TEXT NOT NULL DEFAULT 'cash',
  amount INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '',
  ref TEXT NOT NULL DEFAULT '', balance_after INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  lease TEXT PRIMARY KEY,
  discord TEXT NOT NULL,
  character_id INTEGER,
  citizenid TEXT,
  source TEXT,
  ticket TEXT,
  token TEXT,
  state TEXT NOT NULL DEFAULT 'connecting',
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  until INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL DEFAULT 'system',
  category TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS resource_state (
  name TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'stopped',
  version TEXT NOT NULL DEFAULT '1.0.0',
  error TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS state_bags (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mods (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',
  version TEXT NOT NULL DEFAULT '1.0.0',
  enabled INTEGER NOT NULL DEFAULT 1,
  url TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  sha256 TEXT NOT NULL DEFAULT '',
  bytes INTEGER NOT NULL DEFAULT 0,
  meta TEXT NOT NULL DEFAULT '{}',
  installed_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mod_files (
  mod_id TEXT NOT NULL,
  relpath TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(mod_id, relpath),
  FOREIGN KEY(mod_id) REFERENCES mods(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS ui_state (
  app TEXT PRIMARY KEY,
  revision TEXT NOT NULL,
  files TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS entitlements (
  discord TEXT PRIMARY KEY,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS phone_contacts (
  character_id INTEGER NOT NULL,
  number TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(character_id, number),
  FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS phone_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL,
  peer TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'in',
  body TEXT NOT NULL,
  at INTEGER NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(character_id) REFERENCES characters(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tokens_discord ON tokens(discord);
CREATE INDEX IF NOT EXISTS idx_chars_discord ON characters(discord);
CREATE INDEX IF NOT EXISTS idx_inv_char ON inventories(character_id);
CREATE INDEX IF NOT EXISTS idx_tx_char ON transactions(character_id);
CREATE INDEX IF NOT EXISTS idx_sessions_last ON sessions(last_seen);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_logs(at);
CREATE INDEX IF NOT EXISTS idx_mods_kind ON mods(kind);
"""

DEFAULT_JOBS = {
    "unemployed": {"label": "Warga", "grades": {"0": {"name": "Warga", "payment": 0}}},
    "police": {"label": "Polisi", "grades": {"0": {"name": "Cadet", "payment": 100}, "1": {"name": "Officer", "payment": 200}, "2": {"name": "Chief", "payment": 350}}},
    "ambulance": {"label": "EMS", "grades": {"0": {"name": "Paramedic", "payment": 100}, "1": {"name": "Doctor", "payment": 250}}},
    "mechanic": {"label": "Montir", "grades": {"0": {"name": "Magang", "payment": 75}, "1": {"name": "Montir", "payment": 150}}},
}
DEFAULT_ITEMS = {
    "phone": {"label": "Ponsel", "weight": 200},
    "radio": {"label": "HT", "weight": 300},
    "water": {"label": "Air Mineral", "weight": 500},
    "sandwich": {"label": "Sandwich", "weight": 250},
    "juice": {"label": "Jus", "weight": 400},
    "bread": {"label": "Roti", "weight": 200},
    "tosti": {"label": "Tosti", "weight": 250},
    "meal": {"label": "Makanan", "weight": 500},
    "bandage": {"label": "Perban", "weight": 100},
    "id_card": {"label": "KTP", "weight": 0},
    "driver_license": {"label": "SIM", "weight": 0},
    "lockpick": {"label": "Lockpick", "weight": 100},
    "weapon_pistol": {"label": "Pistol", "weight": 1000},
}
STARTER_ITEMS = (("phone", 1), ("water", 3), ("sandwich", 3), ("bandage", 1))


def _now():
    return int(time.time())


def _json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _loads(value, default=None):
    if value is None:
        return default
    if isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except Exception:
        return default if default is not None else {}


def _same_face(a, b):
    """Both are the 19-float surgery array; compare with the client's tolerance."""
    if not isinstance(a, list) or not isinstance(b, list) or len(a) != len(b):
        return False
    try:
        return all(abs(float(x) - float(y)) <= 1e-6 for x, y in zip(a, b))
    except (TypeError, ValueError):
        return False


def _jload(path: Path, default):
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8") or "null")
    except Exception:
        pass
    return default


class Database:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.path = self.root / "nusabay.db"
        fresh = not self.path.exists() or self.path.stat().st_size == 0
        self.lock = threading.RLock()
        self.conn = sqlite3.connect(str(self.path), check_same_thread=False, timeout=30)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        self.conn.execute("PRAGMA foreign_keys=ON")
        self.conn.executescript(SCHEMA)
        self._backup_old_json()
        self._seed_defaults()
        # Run once even if the SQLite file was pre-created empty by sqlite3.connect.
        done = self.root / "backups" / ".json-migrated-done"
        if fresh or not done.exists():
            self.migrate_json()
            try:
                done.parent.mkdir(parents=True, exist_ok=True)
                done.write_text(str(_now()), encoding="utf-8")
            except Exception:
                pass
        self.conn.commit()

    # ---------------- infra ----------------
    def _backup_old_json(self):
        files = [self.root / n for n in ("accounts.json", "qb_players.json", "entitlements.json")]
        existing = [p for p in files if p.exists() and p.stat().st_size > 2]
        marker = self.root / "backups" / ".json-migrated"
        if not existing or marker.exists():
            return
        dest = self.root / "backups" / ("pre-sqlite-" + time.strftime("%Y%m%d-%H%M%S"))
        try:
            dest.mkdir(parents=True, exist_ok=True)
            for p in existing:
                shutil.copy2(p, dest / p.name)
            marker.write_text(str(dest), encoding="utf-8")
        except Exception:
            pass

    def _seed_defaults(self):
        with self.lock:
            for name, job in DEFAULT_JOBS.items():
                self.conn.execute(
                    "INSERT OR IGNORE INTO jobs(name,label,data) VALUES(?,?,?)",
                    (name, job["label"], _json(job)),
                )
            for name, item in DEFAULT_ITEMS.items():
                self.conn.execute(
                    "INSERT OR IGNORE INTO items(name,label,weight,data) VALUES(?,?,?,?)",
                    (name, item["label"], int(item.get("weight") or 0), _json(item)),
                )
            self.conn.commit()

    def migrate_json(self):
        with self.lock:
            acc_file = self.root / "accounts.json"
            raw = _jload(acc_file, {})
            if isinstance(raw, dict):
                for token, prof in raw.items():
                    if not isinstance(prof, dict):
                        continue
                    discord = str(prof.get("discord") or "")
                    if not discord:
                        continue
                    now = _now()
                    self.conn.execute(
                        "INSERT OR IGNORE INTO accounts(discord,username,display_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                        (discord, str(prof.get("username") or ""), str(prof.get("displayName") or prof.get("name") or ""), _json(prof), now, now),
                    )
                    self.conn.execute(
                        "INSERT OR IGNORE INTO tokens(token,discord,created_at) VALUES(?,?,?)",
                        (str(token), discord, now),
                    )
            qb_raw = _jload(self.root / "qb_players.json", {})
            if isinstance(qb_raw, dict):
                for discord, qb in qb_raw.items():
                    if not isinstance(qb, dict):
                        continue
                    self.migrate_qb(discord, qb)
            ent = _jload(self.root / "entitlements.json", {})
            if isinstance(ent, dict):
                for discord, data in ent.items():
                    self.conn.execute(
                        "INSERT OR IGNORE INTO entitlements(discord,data,updated_at) VALUES(?,?,?)",
                        (str(discord), _json(data), _now()),
                    )
            self.conn.commit()

    def migrate_qb(self, discord, qb):
        """Insert one legacy qb_players record as a character if none exists."""
        ch = self.conn.execute(
            "SELECT id FROM characters WHERE discord=? LIMIT 1", (str(discord),)
        ).fetchone()
        if ch:
            return ch["id"]
        ci = qb.get("charinfo") if isinstance(qb.get("charinfo"), dict) else {}
        first = str(ci.get("firstname") or qb.get("name") or "Warga")[:24]
        last = str(ci.get("lastname") or "Citizen")[:24]
        cid = str(qb.get("citizenid") or ("NB" + hashlib.sha256(("qb:" + str(discord)).encode()).hexdigest()[:8].upper()))
        now = _now()
        money = qb.get("money") if isinstance(qb.get("money"), dict) else {"cash": 5000, "bank": 25000, "crypto": 0}
        job = qb.get("job") if isinstance(qb.get("job"), dict) else self.default_job()
        gang = qb.get("gang") if isinstance(qb.get("gang"), dict) else {"name": "none", "label": "None", "grade": {"level": 0, "name": "None"}}
        md = qb.get("metadata") if isinstance(qb.get("metadata"), dict) else {}
        pos = qb.get("position") if isinstance(qb.get("position"), dict) else {"x": 0, "y": 0, "z": 0}
        cur = self.conn.execute(
            """INSERT INTO characters(discord,slot,citizenid,firstname,lastname,birthdate,gender,height,nationality,
               appearance,job,gang,money,position,metadata,xp,level,selected,created_at,updated_at,last_seen)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                str(discord), 1, cid, first, last, str(ci.get("birthdate") or "1990-01-01"),
                int(ci.get("gender") or 0), int(ci.get("height") or 175), str(ci.get("nationality") or "Indonesia"),
                _json(qb.get("appearance") or {}), _json(job), _json(gang), _json(money),
                _json(pos), _json(md), int(qb.get("xp") or 0), int(qb.get("level") or 1), 1,
                now, now, int(time.time()),
            ),
        )
        char_id = cur.lastrowid
        items = qb.get("items") or []
        if isinstance(items, dict):
            items = [items[k] for k in sorted(items)]
        if isinstance(items, list):
            for idx, item in enumerate(items, start=1):
                if not isinstance(item, dict):
                    continue
                slot = int(item.get("slot") or idx)
                self.conn.execute(
                    "INSERT OR IGNORE INTO inventories(character_id,slot,item,amount,metadata) VALUES(?,?,?,?,?)",
                    (char_id, slot, str(item.get("name") or "water"), int(item.get("amount") or 1), _json(item.get("info") or {})),
                )
        self.conn.execute(
            "INSERT OR REPLACE INTO player_state(character_id,data,updated_at) VALUES(?,?,?)",
            (char_id, _json(md), now),
        )
        return char_id

    def backup(self, label=""):
        with self.lock:
            bdir = self.root / "backups"
            bdir.mkdir(exist_ok=True)
            stamp = time.strftime("%Y%m%d-%H%M%S")
            name = f"nusabay-{stamp}{('-'+label) if label else ''}.db"
            dest = bdir / name
            self.conn.commit()
            target = sqlite3.connect(str(dest))
            try:
                self.conn.backup(target)
            finally:
                target.close()
            # prune to latest 20 backups
            backups = sorted(bdir.glob("nusabay-*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
            for old in backups[20:]:
                try:
                    old.unlink()
                except Exception:
                    pass
            return dest

    def list_backups(self):
        bdir = self.root / "backups"
        if not bdir.exists():
            return []
        return [
            {"name": p.name, "bytes": p.stat().st_size, "at": int(p.stat().st_mtime)}
            for p in sorted(bdir.glob("*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
        ]

    def restore(self, name):
        src = (self.root / "backups" / Path(name).name)
        if not src.exists():
            raise FileNotFoundError(name)
        with self.lock:
            tmp = self.root / "nusabay.restore.tmp"
            shutil.copy2(src, tmp)
            self.conn.close()
            os.replace(tmp, self.path)
            self.conn = sqlite3.connect(str(self.path), check_same_thread=False, timeout=30)
            self.conn.row_factory = sqlite3.Row
            self.conn.execute("PRAGMA journal_mode=WAL")
            self.conn.execute("PRAGMA foreign_keys=ON")
        return True

    # ---------------- accounts/tokens ----------------
    def save_account(self, discord, profile, token=None):
        now = _now()
        with self.lock:
            self.conn.execute(
                """INSERT INTO accounts(discord,username,display_name,data,created_at,updated_at)
                   VALUES(?,?,?,?,?,?)
                   ON CONFLICT(discord) DO UPDATE SET username=excluded.username,
                   display_name=excluded.display_name, data=excluded.data, updated_at=excluded.updated_at""",
                (str(discord), str(profile.get("username") or ""), str(profile.get("displayName") or profile.get("name") or ""), _json(profile), now, now),
            )
            if token:
                self.conn.execute("INSERT OR REPLACE INTO tokens(token,discord,created_at) VALUES(?,?,?)", (token, str(discord), now))
            self.conn.commit()

    def account_by_token(self, token):
        with self.lock:
            row = self.conn.execute(
                "SELECT a.data FROM tokens t JOIN accounts a ON a.discord=t.discord WHERE t.token=?",
                (str(token or ""),),
            ).fetchone()
            return _loads(row["data"]) if row else None

    def delete_token(self, token):
        with self.lock:
            self.conn.execute("DELETE FROM tokens WHERE token=?", (str(token or ""),))
            self.conn.commit()

    def save_token(self, token, discord):
        with self.lock:
            self.conn.execute("INSERT OR REPLACE INTO tokens(token,discord,created_at) VALUES(?,?,?)", (token, str(discord), _now()))
            self.conn.commit()

    def all_accounts(self):
        with self.lock:
            return {r["token"]: _loads(r["data"]) for r in self.conn.execute(
                "SELECT t.token,a.data FROM tokens t JOIN accounts a ON a.discord=t.discord"
            ).fetchall()}

    def get_entitlement(self, discord):
        with self.lock:
            row = self.conn.execute("SELECT data FROM entitlements WHERE discord=?", (str(discord),)).fetchone()
            return _loads(row["data"], {}) if row else {}

    # ---------------- characters ----------------
    def default_job(self, name="unemployed"):
        return {
            "name": name, "label": DEFAULT_JOBS.get(name, DEFAULT_JOBS["unemployed"])["label"],
            "grade": {"level": 0, "name": DEFAULT_JOBS.get(name, DEFAULT_JOBS["unemployed"])["grades"]["0"]["name"], "payment": 0},
            "onduty": True, "isboss": False,
        }

    def list_characters(self, discord):
        with self.lock:
            rows = self.conn.execute(
                "SELECT * FROM characters WHERE discord=? ORDER BY slot ASC, id ASC", (str(discord),)
            ).fetchall()
            return [self.char_from_row(r) for r in rows]

    def char_from_row(self, row):
        if not row:
            return None
        d = dict(row)
        md = _loads(d.get("metadata"), {})
        ci = {
            "firstname": d["firstname"], "lastname": d["lastname"],
            "birthdate": d["birthdate"], "gender": d["gender"],
            "height": d["height"], "nationality": d["nationality"],
        }
        first, last = d["firstname"], d["lastname"]
        return {
            "id": d["id"], "discord": d["discord"], "slot": d["slot"],
            "citizenid": d["citizenid"], "cid": d["id"],
            "charinfo": ci, "firstname": first, "lastname": last,
            "name": f"{first} {last}".strip(), "birthdate": d["birthdate"],
            "gender": d["gender"], "height": d["height"], "nationality": d["nationality"],
            "appearance": _loads(d.get("appearance"), {}),
            "job": _loads(d.get("job"), self.default_job()),
            "gang": _loads(d.get("gang"), {"name": "none", "label": "None", "grade": {"level": 0, "name": "None"}}),
            "money": _loads(d.get("money"), {"cash": 5000, "bank": 25000, "crypto": 0}),
            "position": _loads(d.get("position"), {"x": 0, "y": 0, "z": 0}),
            "heading": d["heading"], "metadata": md,
            "phone": md.get("phone") or "",
            "license": "license:" + str(d["discord"]), "discord": str(d["discord"]),
            "xp": d["xp"], "level": d["level"], "selected": bool(d["selected"]),
            "created_at": d["created_at"], "updated_at": d["updated_at"], "last_seen": d["last_seen"],
            "items": self.get_inventory(d["id"]),
        }

    def get_character(self, char_id, discord=None):
        with self.lock:
            row = self.conn.execute(
                "SELECT * FROM characters WHERE id=? AND (? IS NULL OR discord=?)",
                (int(char_id), discord, discord),
            ).fetchone()
            return self.char_from_row(row)

    def get_character_by_citizenid(self, citizenid):
        with self.lock:
            row = self.conn.execute("SELECT * FROM characters WHERE citizenid=?", (str(citizenid),)).fetchone()
            return self.char_from_row(row)

    def selected_character(self, discord):
        with self.lock:
            row = self.conn.execute(
                "SELECT * FROM characters WHERE discord=? ORDER BY selected DESC, last_seen DESC, id ASC LIMIT 1",
                (str(discord),),
            ).fetchone()
            return self.char_from_row(row)

    def create_character(self, discord, data, profile=None):
        with self.lock:
            rows = self.conn.execute("SELECT slot FROM characters WHERE discord=?", (str(discord),)).fetchall()
            used = {int(r["slot"]) for r in rows}
            if len(used) >= 5:
                raise ValueError("Slot karakter penuh (maksimal 5).")
            slot = int(data.get("slot") or next((i for i in range(1, 6) if i not in used), 1))
            if slot < 1 or slot > 5:
                raise ValueError("Slot karakter harus 1-5.")
            if slot in used:
                raise ValueError("Slot karakter sudah dipakai.")
            first = self.validate_name(data.get("firstname") or data.get("first") or (profile or {}).get("name") or "Warga")
            last = self.validate_name(data.get("lastname") or data.get("last") or "Citizen")
            birth = str(data.get("birthdate") or "1990-01-01")
            if not self._valid_date(birth):
                raise ValueError("Tanggal lahir tidak valid.")
            gender = 1 if str(data.get("gender", 0)).lower() in ("1", "f", "female", "perempuan") else 0
            height = int(data.get("height") or 175)
            if height < 120 or height > 220:
                raise ValueError("Tinggi harus 120-220 cm.")
            nationality = str(data.get("nationality") or "Indonesia")[:32]
            appearance = data.get("appearance") if isinstance(data.get("appearance"), dict) else {}
            cid = data.get("citizenid") or ("NB" + hashlib.sha256((str(discord) + ":" + str(slot) + ":" + secrets.token_hex(6)).encode()).hexdigest()[:8].upper())
            if self.conn.execute("SELECT 1 FROM characters WHERE citizenid=?", (cid,)).fetchone():
                cid = "NB" + secrets.token_hex(4).upper()
            phone = "08" + "".join(secrets.choice("0123456789") for _ in range(10))
            # Server-authoritative defaults: client creation payload cannot set
            # money/metadata/position (prevents injecting balance or stats).
            md = {"hunger": 100, "thirst": 100, "stress": 0, "health": 100, "armor": 0,
                  "isdead": False, "inlaststand": False, "phone": phone}
            money = {"cash": 5000, "bank": 25000, "crypto": 0}
            # Spawn point is server-owned. server.py resolves the client-supplied
            # spawn *name* against SPAWN_POINTS and passes the coordinates down as
            # data["spawn_pos"]; the client never supplies x/y/z directly.
            spawn_name = str(data.get("spawn") or "").strip().lower()
            spawn_pos = data.get("spawn_pos") if isinstance(data.get("spawn_pos"), dict) else None
            if spawn_pos and all(k in spawn_pos for k in ("x", "y", "z")):
                pos = {"x": float(spawn_pos["x"]), "y": float(spawn_pos["y"]), "z": float(spawn_pos["z"])}
                heading = float(spawn_pos.get("h") or 0.0)
            else:
                # No valid spawn supplied: fall back to the canonical Legion Square
                # ground point instead of the origin (0,0,0) which is out of world.
                pos = {"x": 215.9, "y": -810.1, "z": 30.7}
                heading = 0.0
            if spawn_name:
                md["spawn"] = spawn_name
            now = _now()
            cur = self.conn.execute(
                """INSERT INTO characters(discord,slot,citizenid,firstname,lastname,birthdate,gender,height,nationality,
                   appearance,job,gang,money,position,heading,metadata,selected,created_at,updated_at,last_seen)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (str(discord), slot, cid, first, last, birth, gender, height, nationality,
                 _json(appearance), _json(self.default_job()), _json({"name": "none", "label": "None", "grade": {"level": 0, "name": "None"}}),
                 _json(money), _json(pos), heading, _json(md),
                 1 if len(used) == 0 else 0, now, now, now),
            )
            char_id = cur.lastrowid
            # Starter kit: enough food and water for the first two hours.
            for slot_no, (item, amount) in enumerate(STARTER_ITEMS, 1):
                self.conn.execute(
                    "INSERT INTO inventories(character_id,slot,item,amount,metadata) VALUES(?,?,?,?,?)",
                    (char_id, slot_no, item, amount, _json({})),
                )
            self.conn.execute("INSERT OR REPLACE INTO player_state(character_id,data,updated_at) VALUES(?,?,?)", (char_id, _json(md), now))
            self.conn.commit()
            return self.get_character(char_id)["id"] and self.get_character(char_id)

    def select_character(self, discord, char_id):
        with self.lock:
            row = self.conn.execute("SELECT id FROM characters WHERE id=? AND discord=?", (int(char_id), str(discord))).fetchone()
            if not row:
                raise ValueError("Karakter tidak ditemukan.")
            self.conn.execute("UPDATE characters SET selected=0 WHERE discord=?", (str(discord),))
            self.conn.execute("UPDATE characters SET selected=1, updated_at=? WHERE id=?", (_now(), int(char_id)))
            self.conn.commit()
            return self.get_character(char_id)

    def delete_character(self, discord, char_id, confirm=""):
        with self.lock:
            ch = self.get_character(char_id, discord)
            if not ch:
                raise ValueError("Karakter tidak ditemukan.")
            if ch.get("selected") and confirm != ch["name"]:
                raise ValueError("Konfirmasi nama karakter diperlukan untuk menghapus karakter aktif.")
            self.conn.execute("DELETE FROM characters WHERE id=? AND discord=?", (int(char_id), str(discord)))
            rest = self.conn.execute("SELECT id FROM characters WHERE discord=? ORDER BY slot ASC LIMIT 1", (str(discord),)).fetchone()
            if rest:
                self.conn.execute("UPDATE characters SET selected=1 WHERE id=?", (rest["id"],))
            self.conn.commit()
            return True

    def validate_name(self, value):
        s = " ".join(str(value or "").strip().split())
        if not s or len(s) > 24:
            raise ValueError("Nama harus 1-24 karakter.")
        if any(ch.isdigit() for ch in s) or any(not (ch.isalpha() or ch in " '-") for ch in s):
            raise ValueError("Nama hanya boleh huruf, spasi, apostrof, dan tanda hubung.")
        return s

    def _valid_date(self, s):
        try:
            import datetime
            d = datetime.date.fromisoformat(str(s))
            return 1900 <= d.year <= 2025 and d < datetime.date.today()
        except Exception:
            return False

    def update_character(self, char_id, **fields):
        allowed = {"firstname", "lastname", "birthdate", "gender", "height", "nationality",
                   "appearance", "job", "gang", "money", "position", "heading", "metadata", "xp", "level", "last_seen"}
        sets, vals = [], []
        with self.lock:
            row = self.conn.execute("SELECT * FROM characters WHERE id=?", (int(char_id),)).fetchone()
            if not row:
                raise ValueError("character_not_found")
            cur = self.char_from_row(row)
            for k, v in fields.items():
                if k not in allowed:
                    continue
                if k in ("appearance", "job", "gang", "money", "position", "metadata"):
                    sets.append(f"{k}=?")
                    vals.append(_json(v))
                else:
                    sets.append(f"{k}=?")
                    vals.append(v)
            if not sets:
                return cur
            sets.append("updated_at=?")
            vals.append(_now())
            vals.append(int(char_id))
            self.conn.execute(f"UPDATE characters SET {', '.join(sets)} WHERE id=?", vals)
            self.conn.commit()
            return self.get_character(int(char_id))

    def touch_character(self, char_id):
        with self.lock:
            self.conn.execute("UPDATE characters SET last_seen=? WHERE id=?", (_now(), int(char_id)))
            self.conn.commit()

    # ---------------- inventory ----------------
    def get_inventory(self, char_id):
        with self.lock:
            rows = self.conn.execute(
                """SELECT i.slot,i.item,i.amount,i.metadata,it.label,it.weight FROM inventories i
                   LEFT JOIN items it ON it.name=i.item WHERE i.character_id=? ORDER BY i.slot""",
                (int(char_id),),
            ).fetchall()
            return [{
                "slot": int(r["slot"]), "name": r["item"], "label": r["label"] or r["item"],
                "amount": int(r["amount"]), "weight": int(r["weight"] or 0),
                "info": _loads(r["metadata"], {}),
            } for r in rows]

    def add_item(self, char_id, name, amount=1, info=None, item_def=None):
        amount = int(amount or 1)
        if amount <= 0:
            raise ValueError("Jumlah item tidak valid.")
        with self.lock:
            item_def = item_def or self.get_item_def(name) or {"label": name, "weight": 0}
            rows = self.conn.execute(
                "SELECT slot,item,amount,metadata FROM inventories WHERE character_id=? ORDER BY slot", (int(char_id),)
            ).fetchall()
            max_slot = max([int(r["slot"]) for r in rows] + [0]) + 1
            for r in rows:
                if r["item"] == name and _loads(r["metadata"], {}) == (info or {}):
                    self.conn.execute(
                        "UPDATE inventories SET amount=amount+? WHERE character_id=? AND slot=?",
                        (amount, int(char_id), int(r["slot"])),
                    )
                    self.conn.commit()
                    return {"slot": int(r["slot"]), "name": name, "amount": int(r["amount"]) + amount}
            if max_slot > 40:
                raise ValueError("Inventory penuh (40 slot).")
            self.conn.execute(
                "INSERT INTO inventories(character_id,slot,item,amount,metadata) VALUES(?,?,?,?,?)",
                (int(char_id), max_slot, str(name), amount, _json(info or {})),
            )
            self.conn.commit()
            return {"slot": max_slot, "name": name, "amount": amount}

    def remove_item(self, char_id, name, amount=1, slot=None):
        amount = int(amount or 1)
        if amount <= 0:
            raise ValueError("Jumlah item tidak valid.")
        with self.lock:
            if slot is not None:
                rows = self.conn.execute(
                    "SELECT slot,item,amount FROM inventories WHERE character_id=? AND slot=? AND item=?",
                    (int(char_id), int(slot), str(name)),
                ).fetchall()
            else:
                rows = self.conn.execute(
                    "SELECT slot,item,amount FROM inventories WHERE character_id=? AND item=? ORDER BY slot",
                    (int(char_id), str(name)),
                ).fetchall()
            need = amount
            if sum(int(r["amount"]) for r in rows) < need:
                raise ValueError("Item tidak cukup.")
            for r in rows:
                take = min(need, int(r["amount"]))
                if take >= int(r["amount"]):
                    self.conn.execute("DELETE FROM inventories WHERE character_id=? AND slot=?", (int(char_id), int(r["slot"])))
                else:
                    self.conn.execute(
                        "UPDATE inventories SET amount=amount-? WHERE character_id=? AND slot=?",
                        (take, int(char_id), int(r["slot"])),
                    )
                need -= take
                if need <= 0:
                    break
            self.conn.commit()
            return True

    def has_item(self, char_id, name, amount=1):
        with self.lock:
            row = self.conn.execute(
                "SELECT COALESCE(SUM(amount),0) AS total FROM inventories WHERE character_id=? AND item=?",
                (int(char_id), str(name)),
            ).fetchone()
            return int(row["total"] or 0) >= int(amount or 1)

    def get_item_def(self, name):
        with self.lock:
            r = self.conn.execute("SELECT * FROM items WHERE name=?", (str(name),)).fetchone()
            return dict(r) if r else None

    def list_item_defs(self):
        with self.lock:
            return {r["name"]: {"label": r["label"], "weight": int(r["weight"] or 0), **_loads(r["data"], {})}
                    for r in self.conn.execute("SELECT * FROM items").fetchall()}

    # ---------------- money / jobs ----------------
    def money_change(self, char_id, account, delta, reason="", ref="", kind="adjust"):
        account = account if account in ("cash", "bank", "crypto") else "cash"
        delta = int(delta)
        with self.lock:
            ch = self.get_character(char_id)
            if not ch:
                raise ValueError("character_not_found")
            money = dict(ch.get("money") or {})
            before = int(money.get(account) or 0)
            after = before + delta
            if after < 0:
                raise ValueError("Saldo tidak cukup.")
            money[account] = after
            now = _now()
            self.conn.execute("UPDATE characters SET money=?, updated_at=? WHERE id=?", (_json(money), now, int(char_id)))
            self.conn.execute(
                """INSERT INTO transactions(discord,character_id,citizenid,kind,account,amount,reason,ref,balance_after,at)
                   VALUES(?,?,?,?,?,?,?,?,?,?)""",
                (ch["discord"], int(char_id), ch["citizenid"], kind, account, delta, str(reason or "")[:160], str(ref or "")[:64], after, now),
            )
            self.conn.commit()
            return {"money": money, "account": account, "before": before, "after": after, "delta": delta}

    def purchase_appearance(self, char_id, part, style, price, ref, texture=0, arms=None):
        """Atomically charge, persist one outfit piece, and make retries safe."""
        with self.lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                ch = self.get_character(char_id)
                if not ch:
                    raise ValueError("character_not_found")
                tx = self.conn.execute(
                    "SELECT amount,reason,balance_after FROM transactions "
                    "WHERE character_id=? AND ref=? AND kind='clothing' ORDER BY id DESC LIMIT 1",
                    (int(char_id), str(ref)),
                ).fetchone()
                if tx:
                    app = ch.get("appearance") or {}
                    wear = app.get("wear") if isinstance(app.get("wear"), dict) else {}
                    saved = wear.get(part) if isinstance(wear.get(part), dict) else {}
                    if (tx["reason"] != "clothing:" + part or
                            saved.get("style") != int(style) or
                            saved.get("texture", 0) != int(texture) or
                            (part == "top" and arms is not None and saved.get("arms") != int(arms))):
                        raise ValueError("Transaksi pakaian sudah digunakan.")
                    self.conn.commit()
                    return {"character": ch, "cash": int(tx["balance_after"]),
                            "price": -int(tx["amount"]), "duplicate": True}

                money = dict(ch.get("money") or {})
                before = int(money.get("cash") or 0)
                if before < int(price):
                    raise ValueError("Saldo tunai tidak cukup.")
                after = before - int(price)
                money["cash"] = after
                app = dict(ch.get("appearance") or {})
                wear = dict(app.get("wear") or {}) if isinstance(app.get("wear"), dict) else {}
                item = dict(wear.get(part) or {})
                item.update({"style": int(style), "off": False, "equipped": True,
                             "texture": int(texture)})
                if part == "top" and arms is not None:
                    item["arms"] = int(arms)
                wear[part] = item
                app[part] = int(style)
                app["wear"] = wear
                at = _now()
                self.conn.execute("UPDATE characters SET money=?,appearance=?,updated_at=? WHERE id=?",
                                  (_json(money), _json(app), at, int(char_id)))
                self.conn.execute(
                    "INSERT INTO transactions(discord,character_id,citizenid,kind,account,amount,reason,ref,balance_after,at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (ch["discord"], int(char_id), ch["citizenid"], "clothing", "cash", -int(price),
                     "clothing:" + part, str(ref)[:64], after, at),
                )
                self.conn.commit()
                updated = self.get_character(char_id)
                return {"character": updated, "cash": after, "price": int(price), "duplicate": False}
            except Exception:
                self.conn.rollback()
                raise


    def find_transaction(self, char_id, ref, kind):
        """The latest transaction with this ref, or None. Used to answer retries."""
        with self.lock:
            row = self.conn.execute(
                "SELECT amount,reason,balance_after FROM transactions "
                "WHERE character_id=? AND ref=? AND kind=? ORDER BY id DESC LIMIT 1",
                (int(char_id), str(ref), str(kind)),
            ).fetchone()
        return dict(row) if row else None

    def purchase_look(self, char_id, look, price, ref, kind):
        """Atomically charge cash and store a new ped look; a retried ref is a no-op.

        `look` is already sanitised and priced by the caller (pedlook.quote)."""
        with self.lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                ch = self.get_character(char_id)
                if not ch:
                    raise ValueError("character_not_found")
                tx = self.conn.execute(
                    "SELECT amount,reason,balance_after FROM transactions "
                    "WHERE character_id=? AND ref=? AND kind='look' ORDER BY id DESC LIMIT 1",
                    (int(char_id), str(ref)),
                ).fetchone()
                if tx:
                    saved = (ch.get("appearance") or {}).get("ped")
                    if tx["reason"] != "look:" + kind or saved != look:
                        raise ValueError("Transaksi penampilan sudah digunakan.")
                    self.conn.commit()
                    return {"character": ch, "cash": int(tx["balance_after"]),
                            "price": -int(tx["amount"]), "duplicate": True}
                money = dict(ch.get("money") or {})
                before = int(money.get("cash") or 0)
                if before < int(price):
                    raise ValueError("Uang tunai tidak cukup (butuh $%d)." % int(price))
                after = before - int(price)
                money["cash"] = after
                app = dict(ch.get("appearance") or {})
                app["ped"] = look
                at = _now()
                self.conn.execute("UPDATE characters SET money=?,appearance=?,updated_at=? WHERE id=?",
                                  (_json(money), _json(app), at, int(char_id)))
                self.conn.execute(
                    "INSERT INTO transactions(discord,character_id,citizenid,kind,account,amount,reason,ref,balance_after,at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (ch["discord"], int(char_id), ch["citizenid"], "look", "cash", -int(price),
                     "look:" + kind, str(ref)[:64], after, at),
                )
                self.conn.commit()
                return {"character": self.get_character(char_id), "cash": after, "price": int(price), "duplicate": False}
            except Exception:
                self.conn.rollback()
                raise

    def purchase_face(self, char_id, face, price, ref):
        """Atomically charge, persist a new face, and make retries safe."""
        if not isinstance(face, (list, tuple)) or len(face) != 19:
            raise ValueError("face_shape")
        face = [round(float(x), 6) for x in face]
        with self.lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                ch = self.get_character(char_id)
                if not ch:
                    raise ValueError("character_not_found")
                tx = self.conn.execute(
                    "SELECT amount,reason,balance_after FROM transactions "
                    "WHERE character_id=? AND ref=? AND kind='surgery' ORDER BY id DESC LIMIT 1",
                    (int(char_id), str(ref)),
                ).fetchone()
                if tx:
                    app = ch.get("appearance") or {}
                    saved = app.get("face")
                    if (tx["reason"] != "surgery:face" or not _same_face(saved, face)):
                        raise ValueError("Transaksi operasi wajah sudah digunakan.")
                    self.conn.commit()
                    return {"character": ch, "cash": int(tx["balance_after"]),
                            "price": -int(tx["amount"]), "duplicate": True}

                money = dict(ch.get("money") or {})
                before = int(money.get("cash") or 0)
                if before < int(price):
                    raise ValueError("Saldo tunai tidak cukup.")
                after = before - int(price)
                money["cash"] = after
                app = dict(ch.get("appearance") or {})
                app["face"] = face
                at = _now()
                self.conn.execute("UPDATE characters SET money=?,appearance=?,updated_at=? WHERE id=?",
                                  (_json(money), _json(app), at, int(char_id)))
                self.conn.execute(
                    "INSERT INTO transactions(discord,character_id,citizenid,kind,account,amount,reason,ref,balance_after,at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (ch["discord"], int(char_id), ch["citizenid"], "surgery", "cash", -int(price),
                     "surgery:face", str(ref)[:64], after, at),
                )
                self.conn.commit()
                updated = self.get_character(char_id)
                return {"character": updated, "cash": after, "price": int(price), "duplicate": False}
            except Exception:
                self.conn.rollback()
                raise

    def job_payment(self, char_id, ref):
        """The recorded pay for one task run, or None when it was never paid."""
        with self.lock:
            tx = self.conn.execute(
                "SELECT amount,reason FROM transactions "
                "WHERE character_id=? AND ref=? AND kind='job' ORDER BY id DESC LIMIT 1",
                (int(char_id), str(ref)),
            ).fetchone()
            if not tx:
                return None
            ch = self.get_character(char_id) or {}
            return {"task": str(tx["reason"]).split(":", 1)[-1], "pay": int(tx["amount"]),
                    "money": dict(ch.get("money") or {}), "duplicate": True}

    def job_earned(self, char_id, since):
        """Total task pay since an epoch second."""
        with self.lock:
            row = self.conn.execute(
                "SELECT COALESCE(SUM(amount),0) AS total FROM transactions "
                "WHERE character_id=? AND kind='job' AND at>=?", (int(char_id), int(since)),
            ).fetchone()
            return int(row["total"] or 0)

    def pay_job(self, char_id, task, pay, ref):
        """Atomically pay one task run in cash; the same ref never pays twice."""
        if int(pay) <= 0 or not ref:
            raise ValueError("Upah tidak valid.")
        with self.lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                old = self.job_payment(char_id, ref)
                if old:
                    self.conn.commit()
                    return old
                ch = self.get_character(char_id)
                if not ch:
                    raise ValueError("character_not_found")
                money = dict(ch.get("money") or {})
                after = int(money.get("cash") or 0) + int(pay)
                money["cash"] = after
                at = _now()
                self.conn.execute("UPDATE characters SET money=?,updated_at=? WHERE id=?",
                                  (_json(money), at, int(char_id)))
                self.conn.execute(
                    "INSERT INTO transactions(discord,character_id,citizenid,kind,account,amount,reason,ref,balance_after,at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (ch["discord"], int(char_id), ch["citizenid"], "job", "cash", int(pay),
                     "job:" + str(task), str(ref)[:64], after, at),
                )
                self.conn.commit()
                return {"task": str(task), "pay": int(pay), "money": money, "duplicate": False}
            except Exception:
                self.conn.rollback()
                raise

    def transfer_money(self, from_char, to_char, account, amount, reason="transfer"):
        amount = int(amount)
        if amount <= 0:
            raise ValueError("Nominal transfer tidak valid.")
        account = account if account in ("cash", "bank", "crypto") else "cash"
        with self.lock:
            a = self.get_character(from_char)
            b = self.get_character(to_char)
            if not a or not b:
                raise ValueError("Karakter tidak ditemukan.")
            if int(a["id"]) == int(b["id"]):
                raise ValueError("Tidak bisa transfer ke diri sendiri.")
            ma, mb = dict(a.get("money") or {}), dict(b.get("money") or {})
            if int(ma.get(account) or 0) < amount:
                raise ValueError("Saldo tidak cukup.")
            ma[account] = int(ma.get(account) or 0) - amount
            mb[account] = int(mb.get(account) or 0) + amount
            now = _now()
            self.conn.execute("UPDATE characters SET money=?,updated_at=? WHERE id=?", (_json(ma), now, int(from_char)))
            self.conn.execute("UPDATE characters SET money=?,updated_at=? WHERE id=?", (_json(mb), now, int(to_char)))
            ref = secrets.token_hex(6)
            self.conn.execute(
                """INSERT INTO transactions(discord,character_id,citizenid,kind,account,amount,reason,ref,balance_after,at)
                   VALUES(?,?,?,?,?,?,?,?,?,?)""",
                (a["discord"], int(from_char), a["citizenid"], "transfer_out", account, -amount, str(reason)[:160], ref, ma[account], now),
            )
            self.conn.execute(
                """INSERT INTO transactions(discord,character_id,citizenid,kind,account,amount,reason,ref,balance_after,at)
                   VALUES(?,?,?,?,?,?,?,?,?,?)""",
                (b["discord"], int(to_char), b["citizenid"], "transfer_in", account, amount, str(reason)[:160], ref, mb[account], now),
            )
            self.conn.commit()
            return {"from": ma, "to": mb, "ref": ref, "amount": amount, "account": account}

    def get_metadata(self, char_id):
        with self.lock:
            row = self.conn.execute("SELECT metadata FROM characters WHERE id=?", (int(char_id),)).fetchone()
        return dict(_loads(row["metadata"], {}) or {}) if row else {}

    def update_metadata(self, char_id, patch):
        with self.lock:
            ch = self.get_character(char_id)
            if not ch:
                raise ValueError("character_not_found")
            md = dict(ch.get("metadata") or {})
            md.update(patch or {})
            self.conn.execute("UPDATE characters SET metadata=?, updated_at=? WHERE id=?", (_json(md), _now(), int(char_id)))
            self.conn.execute("INSERT OR REPLACE INTO player_state(character_id,data,updated_at) VALUES(?,?,?)", (int(char_id), _json(md), _now()))
            self.conn.commit()
            return md

    def set_job(self, char_id, job, grade=0, onduty=None, isboss=None):
        with self.lock:
            r = self.conn.execute("SELECT * FROM jobs WHERE name=?", (str(job),)).fetchone()
            if not r:
                raise ValueError("Job tidak ditemukan.")
            data = _loads(r["data"], {})
            grades = data.get("grades") or {}
            gkey = str(int(grade or 0))
            g = grades.get(gkey) or grades.get("0") or {"name": "Warga", "payment": 0}
            ch = self.get_character(char_id)
            old = ch.get("job") or {}
            new = {
                "name": str(job), "label": data.get("label") or r["label"],
                "grade": {"level": int(grade or 0), "name": g.get("name") or "Warga", "payment": int(g.get("payment") or 0)},
                "onduty": bool(old.get("onduty", True)) if onduty is None else bool(onduty),
                "isboss": bool(old.get("isboss", False)) if isboss is None else bool(isboss),
            }
            self.conn.execute("UPDATE characters SET job=?, updated_at=? WHERE id=?", (_json(new), _now(), int(char_id)))
            self.conn.commit()
            return new

    def list_jobs(self):
        with self.lock:
            out = {}
            for r in self.conn.execute("SELECT * FROM jobs").fetchall():
                d = _loads(r["data"], {})
                out[r["name"]] = {"label": d.get("label") or r["label"], "grades": d.get("grades") or {}}
            return out

    def upsert_job(self, name, label, grades):
        with self.lock:
            self.conn.execute("INSERT OR REPLACE INTO jobs(name,label,data) VALUES(?,?,?)", (str(name), str(label), _json({"label": label, "grades": grades})))
            self.conn.commit()

    # ---------------- sessions ----------------
    def create_session(self, lease, discord, character_id=None, citizenid=None, source=None, ticket=None, token=None, state="active", data=None):
        now = _now()
        with self.lock:
            self.conn.execute(
                """INSERT OR REPLACE INTO sessions(lease,discord,character_id,citizenid,source,ticket,token,state,data,created_at,last_seen)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                (lease, str(discord), character_id, citizenid, source, ticket, token, state, _json(data or {}), now, now),
            )
            self.conn.commit()
            return self.get_session(lease)

    def get_session(self, lease):
        with self.lock:
            r = self.conn.execute("SELECT * FROM sessions WHERE lease=?", (str(lease or ""),)).fetchone()
            if not r:
                return None
            d = dict(r)
            d["data"] = _loads(d.get("data"), {})
            return d

    def update_session(self, lease, **fields):
        allowed = {"state", "character_id", "citizenid", "source", "ticket", "token", "data", "last_seen"}
        sets, vals = [], []
        with self.lock:
            for k, v in fields.items():
                if k not in allowed:
                    continue
                sets.append(f"{k}=?")
                vals.append(_json(v) if k == "data" else v)
            if not sets:
                return self.get_session(lease)
            vals.append(str(lease))
            self.conn.execute(f"UPDATE sessions SET {', '.join(sets)} WHERE lease=?", vals)
            self.conn.commit()
            return self.get_session(lease)

    def active_sessions(self, max_age=45):
        cutoff = _now() - int(max_age)
        with self.lock:
            rows = self.conn.execute(
                "SELECT * FROM sessions WHERE state IN ('active','loading','char_select','auth','connecting') AND last_seen>=? ORDER BY last_seen DESC",
                (cutoff,),
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["data"] = _loads(d.get("data"), {})
                out.append(d)
            return out

    def count_active_sessions(self, max_age=60):
        with self.lock:
            return int(self.conn.execute(
                "SELECT COUNT(*) FROM sessions WHERE state='active' AND last_seen>=?",
                (_now() - int(max_age),)).fetchone()[0])

    def expire_sessions(self, max_age=45):
        cutoff = _now() - int(max_age)
        with self.lock:
            self.conn.execute("UPDATE sessions SET state='disconnected' WHERE state NOT IN ('disconnected') AND last_seen<?", (cutoff,))
            self.conn.commit()

    def session_by_source(self, source):
        with self.lock:
            r = self.conn.execute(
                "SELECT * FROM sessions WHERE source=? AND state='active' ORDER BY last_seen DESC LIMIT 1",
                (source,),
            ).fetchone()
            if not r:
                return None
            d = dict(r)
            d["data"] = _loads(d.get("data"), {})
            return d

    # ---------------- vehicles ----------------
    def list_vehicles(self, citizenid):
        with self.lock:
            rows = self.conn.execute("SELECT * FROM vehicles WHERE owner_citizenid=? ORDER BY id", (str(citizenid),)).fetchall()
            return [self.veh_from_row(r) for r in rows]

    def veh_from_row(self, row):
        if not row:
            return None
        d = dict(row)
        return {
            "id": d["id"], "owner": d["owner_citizenid"], "plate": d["plate"], "model": d["model"],
            "color": _loads(d["color"], {}), "mods": _loads(d["mods"], {}),
            "fuel": {"litres": d["fuel"], "capacity": d["capacity"]},
            "damage": _loads(d["damage"], {}), "insurance": _loads(d["insurance"], {}),
            "state": d["state"], "position": _loads(d["position"], {}), "heading": d["heading"],
            "meta": _loads(d["meta"], {}), "created_at": d["created_at"], "updated_at": d["updated_at"],
            "keys": [dict(r) for r in self.conn.execute("SELECT citizenid,kind FROM vehicle_keys WHERE vehicle_id=?", (d["id"],)).fetchall()],
        }

    def create_vehicle(self, owner_citizenid, model, plate=None, color=None, mods=None, meta=None):
        with self.lock:
            plate = (plate or ("NB" + secrets.token_hex(3).upper()))[:8].upper()
            if self.conn.execute("SELECT 1 FROM vehicles WHERE plate=?", (plate,)).fetchone():
                plate = "NB" + secrets.token_hex(3).upper()
            cap = 60.0
            now = _now()
            cur = self.conn.execute(
                """INSERT INTO vehicles(owner_citizenid,plate,model,color,mods,fuel,capacity,meta,created_at,updated_at)
                   VALUES(?,?,?,?,?,?,?,?,?,?)""",
                (str(owner_citizenid), plate, str(model), _json(color or {}), _json(mods or {}), cap, cap, _json(meta or {}), now, now),
            )
            vid = cur.lastrowid
            self.conn.execute(
                "INSERT OR IGNORE INTO vehicle_keys(vehicle_id,citizenid,kind,created_at) VALUES(?,?,?,?)",
                (vid, str(owner_citizenid), "owner", now),
            )
            self.conn.commit()
            return self.get_vehicle(vid)

    def get_vehicle(self, vid):
        with self.lock:
            r = self.conn.execute("SELECT * FROM vehicles WHERE id=?", (int(vid),)).fetchone()
            return self.veh_from_row(r) if r else None

    def get_vehicle_by_plate(self, plate):
        with self.lock:
            r = self.conn.execute("SELECT * FROM vehicles WHERE plate=?", (str(plate).upper(),)).fetchone()
            return self.veh_from_row(r) if r else None

    def has_vehicle_key(self, vid, citizenid):
        with self.lock:
            return bool(self.conn.execute(
                "SELECT 1 FROM vehicle_keys WHERE vehicle_id=? AND citizenid=?", (int(vid), str(citizenid))
            ).fetchone())

    def update_vehicle(self, vid, **fields):
        allowed = {"color", "mods", "fuel", "damage", "insurance", "state", "position", "heading", "meta"}
        sets, vals = [], []
        with self.lock:
            for k, v in fields.items():
                if k not in allowed:
                    continue
                sets.append(f"{k}=?")
                vals.append(_json(v) if k in ("color", "mods", "damage", "insurance", "position", "meta") else v)
            if sets:
                sets.append("updated_at=?")
                vals.append(_now())
                vals.append(int(vid))
                self.conn.execute(f"UPDATE vehicles SET {', '.join(sets)} WHERE id=?", vals)
                self.conn.commit()
            return self.get_vehicle(vid)

    def share_vehicle_key(self, vid, citizenid, kind="shared"):
        with self.lock:
            self.conn.execute(
                "INSERT OR IGNORE INTO vehicle_keys(vehicle_id,citizenid,kind,created_at) VALUES(?,?,?,?)",
                (int(vid), str(citizenid), kind, _now()),
            )
            self.conn.commit()
            return True

    # ---------------- state bags / audit / bans / kv ----------------
    def set_state(self, key, value, merge=None):
        now = _now()
        with self.lock:
            if merge is True:
                old = self.get_state(key, {})
                if isinstance(old, dict) and isinstance(value, dict):
                    old.update(value)
                    value = old
            self.conn.execute(
                "INSERT INTO state_bags(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                (str(key), _json(value), now),
            )
            self.conn.commit()

    def get_state(self, key, default=None):
        with self.lock:
            r = self.conn.execute("SELECT value FROM state_bags WHERE key=?", (str(key),)).fetchone()
            return _loads(r["value"], default if default is not None else {}) if r else (default if default is not None else {})

    def audit(self, actor, category, action, target="", data=None):
        with self.lock:
            self.conn.execute(
                "INSERT INTO audit_logs(at,actor,category,action,target,data) VALUES(?,?,?,?,?,?)",
                (_now(), str(actor or "system"), str(category or "system"), str(action), str(target or ""), _json(data or {})),
            )
            self.conn.commit()

    def list_audit(self, limit=200, category=None):
        with self.lock:
            if category:
                rows = self.conn.execute("SELECT * FROM audit_logs WHERE category=? ORDER BY id DESC LIMIT ?", (str(category), int(limit))).fetchall()
            else:
                rows = self.conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (int(limit),)).fetchall()
            return [dict(r, data=_loads(r["data"], {})) for r in rows]

    def add_ban(self, target, reason="", until=0, created_by="admin"):
        with self.lock:
            self.conn.execute("UPDATE bans SET active=0 WHERE target=? AND active=1", (str(target),))
            cur = self.conn.execute(
                "INSERT INTO bans(target,reason,until,created_by,created_at,active) VALUES(?,?,?,?,?,1)",
                (str(target), str(reason or ""), int(until or 0), str(created_by or "admin"), _now()),
            )
            self.conn.commit()
            return cur.lastrowid

    def unban(self, target):
        with self.lock:
            cur = self.conn.execute("UPDATE bans SET active=0 WHERE target=? AND active=1", (str(target),))
            self.conn.commit()
            return cur.rowcount > 0

    def get_ban(self, target):
        now = _now()
        with self.lock:
            r = self.conn.execute(
                "SELECT * FROM bans WHERE target=? AND active=1 ORDER BY id DESC LIMIT 1", (str(target),)
            ).fetchone()
            if not r:
                return None
            if int(r["until"] or 0) and int(r["until"]) < now:
                self.conn.execute("UPDATE bans SET active=0 WHERE id=?", (int(r["id"]),))
                self.conn.commit()
                return None
            return dict(r)

    def list_bans(self):
        with self.lock:
            return [dict(r) for r in self.conn.execute("SELECT * FROM bans WHERE active=1 ORDER BY id DESC").fetchall()]

    def kv_set(self, key, value):
        with self.lock:
            self.conn.execute(
                "INSERT INTO kv(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                (str(key), _json(value), _now()),
            )
            self.conn.commit()

    def kv_get(self, key, default=None):
        with self.lock:
            r = self.conn.execute("SELECT value FROM kv WHERE key=?", (str(key),)).fetchone()
            return _loads(r["value"], default if default is not None else {}) if r else (default if default is not None else {})

    # ---------------- raw SQL for oxmysql bridge ----------------
    def query(self, sql, params=None):
        with self.lock:
            cur = self.conn.execute(sql, tuple(params or []))
            if cur.description:
                return [dict(r) for r in cur.fetchall()]
            self.conn.commit()
            return {"affected": cur.rowcount, "lastrowid": cur.lastrowid}

    # ---------------- resource/mod/ui state ----------------
    def resource_set(self, name, state, version="1.0.0", error=""):
        now = _now()
        with self.lock:
            old = self.conn.execute("SELECT started_at FROM resource_state WHERE name=?", (str(name),)).fetchone()
            started = now if state == "started" else (old["started_at"] if old else 0)
            self.conn.execute(
                """INSERT INTO resource_state(name,state,version,error,started_at,updated_at) VALUES(?,?,?,?,?,?)
                   ON CONFLICT(name) DO UPDATE SET state=excluded.state, version=excluded.version,
                   error=excluded.error, started_at=excluded.started_at, updated_at=excluded.updated_at""",
                (str(name), str(state), str(version), str(error or "")[:2000], started, now),
            )
            self.conn.commit()

    def resource_list(self):
        with self.lock:
            return [dict(r) for r in self.conn.execute("SELECT * FROM resource_state ORDER BY name").fetchall()]

    def transaction_list(self, char_id=None, discord=None, limit=100):
        with self.lock:
            if char_id:
                rows = self.conn.execute("SELECT * FROM transactions WHERE character_id=? ORDER BY id DESC LIMIT ?", (int(char_id), int(limit))).fetchall()
            elif discord:
                rows = self.conn.execute("SELECT * FROM transactions WHERE discord=? ORDER BY id DESC LIMIT ?", (str(discord), int(limit))).fetchall()
            else:
                rows = self.conn.execute("SELECT * FROM transactions ORDER BY id DESC LIMIT ?", (int(limit),)).fetchall()
            return [dict(r) for r in rows]

    def stats(self):
        with self.lock:
            def one(sql, *a):
                return self.conn.execute(sql, a).fetchone()[0]
            return {
                "accounts": one("SELECT COUNT(*) FROM accounts"),
                "characters": one("SELECT COUNT(*) FROM characters"),
                "vehicles": one("SELECT COUNT(*) FROM vehicles"),
                "sessions": one("SELECT COUNT(*) FROM sessions WHERE state!='disconnected'"),
                "mods": one("SELECT COUNT(*) FROM mods"),
                "transactions": one("SELECT COUNT(*) FROM transactions"),
                "audit": one("SELECT COUNT(*) FROM audit_logs"),
            }
