#!/usr/bin/env python3
"""Compile-check a Lua resource through the server's own Lua worker."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import lua_bridge  # noqa: E402


def check(path):
    root = Path(__file__).resolve().parent.parent
    worker = lua_bridge.LuaWorker(root)
    worker.start()
    try:
        src = Path(path).read_text()
        # Escape the long-bracket delimiter so the body cannot terminate early.
        body = src.replace("]", "] ")
        probe = (
            "local chunk, err = load([==[\n" + body + "\n]==], 'resource.lua')\n"
            "if chunk then return 'compiled' else return 'error: ' .. tostring(err) end\n"
        )
        res = worker.eval(probe)
        print(path, "->", json.dumps(res)[:400])
        return 0
    finally:
        worker.stop()


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("usage: lua_compile_check.py <file.lua>")
    raise SystemExit(check(sys.argv[1]))
