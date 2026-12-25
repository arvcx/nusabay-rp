#!/usr/bin/env python3
"""Long-lived Lua 5.4 worker + JSON line bridge for NusaBay resources."""
from __future__ import annotations

import json
import os
import select
import subprocess
import threading
import time
from pathlib import Path


class LuaWorker:
    def __init__(self, root: Path, db=None, resources_getter=None, players_getter=None,
                 resources_list_getter=None, handlers=None, log_fn=None,
                 on_actions=None):
        self.root = Path(root)
        self.db = db
        self.resources_getter = resources_getter or (lambda: self.root / "resources")
        self.players_getter = players_getter or (lambda: [])
        self.resources_list_getter = resources_list_getter or (lambda: [])
        self.handlers = handlers or {}
        self.log_fn = log_fn or (lambda s: None)
        self.on_actions = on_actions or (lambda a: None)
        self.lock = threading.RLock()
        self.proc = None
        self.buf = b""
        self.seq = 0
        self.started = False
        self.last_error = ""
        self.resources = []
        self._stderr_thread = None

    # ---------------- process plumbing ----------------
    def _lua_bin(self):
        p = self.root / "lua"
        return str(p if p.exists() else "lua")

    def start(self):
        with self.lock:
            if self.proc and self.proc.poll() is None:
                return True
            prelude = self.root / "lua_prelude.lua"
            lua = self._lua_bin()
            try:
                self.proc = subprocess.Popen(
                    [lua, str(prelude), str(self.resources_getter())],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    cwd=str(self.root), bufsize=0,
                )
            except OSError as e:
                # No Lua for this machine: the Python rules still run, /healthz says why.
                self.last_error = f"Lua tidak bisa dijalankan: {e}"
                self.log_fn("[lua] " + self.last_error)
                return False
            self.buf = b""
            self._stderr_thread = threading.Thread(target=self._drain_stderr, daemon=True)
            self._stderr_thread.start()
            try:
                msg = self._read_message(20.0, handle_req=True)
                while msg is not None and msg.get("type") != "ready":
                    msg = self._read_message(20.0, handle_req=True)
                if msg and msg.get("type") == "ready":
                    for a in msg.get("actions") or []:
                        self._dispatch_action(a)
                    self.resources = list(msg.get("resources") or [])
                    self.started = True
                    self.log_fn(f"[lua] runtime ready resources={len(msg.get('resources') or [])}")
                    return True
            except Exception as e:
                self.last_error = str(e)
                self.log_fn(f"[lua] start error {e}")
            self.started = False
            return False

    def _drain_stderr(self):
        proc = self.proc
        if not proc or not proc.stderr:
            return
        try:
            for raw in iter(proc.stderr.readline, b""):
                line = raw.decode("utf-8", "replace").rstrip()
                if line:
                    self.log_fn(f"[lua] {line}")
        except Exception:
            pass

    def _read_line(self, deadline):
        fd = self.proc.stdout.fileno()
        while True:
            nl = self.buf.find(b"\n")
            if nl >= 0:
                line = self.buf[:nl]
                self.buf = self.buf[nl + 1:]
                return line
            remain = deadline - time.monotonic()
            if remain <= 0:
                raise TimeoutError("lua timeout")
            r, _, _ = select.select([fd], [], [], min(remain, 0.5))
            if not r:
                if self.proc.poll() is not None:
                    return None
                continue
            chunk = os.read(fd, 65536)
            if not chunk:
                return None
            self.buf += chunk

    def _send(self, obj):
        if not self.proc or not self.proc.stdin:
            raise RuntimeError("lua process not running")
        data = (json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
        self.proc.stdin.write(data)
        self.proc.stdin.flush()

    def _read_message(self, timeout, handle_req=False):
        deadline = time.monotonic() + timeout
        while True:
            line = self._read_line(deadline)
            if line is None:
                raise RuntimeError("lua process exited")
            if not line.strip():
                continue
            try:
                msg = json.loads(line.decode("utf-8", "replace"))
            except Exception:
                self.log_fn(f"[lua] non-json: {line[:200]!r}")
                continue
            if msg.get("type") == "req" and handle_req:
                self._handle_bridge_req(msg)
                continue
            if msg.get("type") == "req":
                # unexpected nested request: reply with error so Lua doesn't hang
                self._send({"type": "reply", "rid": msg.get("rid"), "ok": False, "error": "unexpected request"})
                continue
            return msg

    def _handle_bridge_req(self, msg):
        op = str(msg.get("op") or "")
        payload = msg.get("payload") or {}
        rid = msg.get("rid")
        try:
            result = self._bridge(op, payload)
            self._send({"type": "reply", "rid": rid, "ok": True, "result": result})
        except Exception as e:
            self._send({"type": "reply", "rid": rid, "ok": False, "error": str(e)})

    def _bridge(self, op, p):
        if op == "time_ms":
            return int(time.time() * 1000) & 0x7FFFFFFF
        if op == "sql":
            if not self.db:
                return []
            kind = p.get("kind") or "query"
            sql = str(p.get("sql") or "")
            params = p.get("params") or []
            if kind == "transaction":
                # p.payload may be list of {sql, params}
                out = []
                for item in (params if isinstance(params, list) else []):
                    if isinstance(item, dict):
                        out.append(self.db.query(str(item.get("sql") or ""), item.get("params") or []))
                return out
            res = self.db.query(sql, params)
            if kind == "scalar":
                if isinstance(res, list) and res:
                    first = res[0]
                    return next(iter(first.values()), None)
                return None
            if kind == "single":
                if isinstance(res, list) and res:
                    return res[0]
                return None
            return res
        if op == "state_get":
            key = str(p.get("key") or "global")
            field = p.get("field")
            value = self.db.get_state(key, {}) if self.db else {}
            if field is None:
                return value
            if isinstance(value, dict):
                return value.get(str(field))
            return None
        handler = self.handlers.get(op)
        if handler:
            return handler(p)
        # fallback to NusaBridge handlers with "bridge_"+op
        handler = self.handlers.get("bridge_" + op)
        if handler:
            return handler(p)
        x = self.handlers.get(str(p.get("action") or ""))
        if callable(x):
            return x(p)
        return None

    def _dispatch_action(self, action):
        if not isinstance(action, dict):
            return
        typ = action.get("type")
        if typ == "log":
            lvl = action.get("level") or "info"
            self.log_fn(f"[lua:{lvl}] {action.get('resource') or '?'} {action.get('message') or ''}")
        if typ in ("state_set",):
            if self.db:
                key = str(action.get("key") or "global")
                field = action.get("field")
                cur = self.db.get_state(key, {})
                if not isinstance(cur, dict):
                    cur = {}
                if field is not None:
                    cur[str(field)] = action.get("value")
                    self.db.set_state(key, cur)
        try:
            self.on_actions(action)
        except Exception as e:
            self.log_fn(f"[lua] action error {e}")

    def _command(self, cmd, timeout=5.0):
        with self.lock:
            if not self.proc or self.proc.poll() is not None:
                self.started = False
                if not self.start() and not self.proc:
                    return {"ok": False, "actions": [], "error": "lua unavailable"}
            self.seq += 1
            cmd["id"] = self.seq
            if "now" not in cmd:
                cmd["now"] = int(time.time() * 1000) & 0x7FFFFFFF
            if "players" not in cmd:
                try:
                    cmd["players"] = self.players_getter()
                except Exception:
                    cmd["players"] = []
            if "resources" not in cmd:
                try:
                    cmd["resources"] = self.resources_list_getter()
                except Exception:
                    cmd["resources"] = []
            try:
                self._send(cmd)
                deadline = time.monotonic() + timeout
                while True:
                    msg = self._read_message(max(0.01, deadline - time.monotonic()), handle_req=True)
                    if msg is None:
                        raise RuntimeError("lua closed")
                    if msg.get("type") == "res" and msg.get("id") == self.seq:
                        for a in msg.get("actions") or []:
                            self._dispatch_action(a)
                        return msg
                    if msg.get("type") == "req":
                        self._handle_bridge_req(msg)
            except Exception as e:
                self.last_error = str(e)
                self.log_fn(f"[lua] command {cmd.get('type')} error {e}")
                return {"ok": False, "actions": [], "error": str(e)}

    # ---------------- public API ----------------
    def _cmd(self, typ, **kw):
        req = {"type": typ}
        req.update(kw)
        return self._command(req)

    def tick(self):
        if not self.proc or self.proc.poll() is not None:
            self.start()
        return self._cmd("tick", timeout=1.0)

    def emit_event(self, name, args=None, source=0):
        return self._cmd("event", name=str(name), args=list(args or []), source=int(source or 0))

    def execute_command(self, name, args=None, raw="", source=0):
        return self._cmd("command", name=str(name), args=list(args or []), raw=raw, source=int(source or 0))

    def console(self, name, args=None, raw=""):
        return self._cmd("console", name=str(name), args=list(args or []), raw=raw)

    def resource(self, action, name):
        return self._cmd("resource", action=str(action), name=str(name))

    def eval(self, code):
        return self._cmd("eval", code=str(code))

    def stop(self):
        with self.lock:
            if self.proc and self.proc.poll() is None:
                try:
                    self._send({"type": "shutdown"})
                except Exception:
                    pass
                try:
                    self.proc.wait(timeout=2)
                except Exception:
                    try:
                        self.proc.kill()
                    except Exception:
                        pass
            self.proc = None
            self.started = False

    def restart(self):
        self.stop()
        return self.start()
