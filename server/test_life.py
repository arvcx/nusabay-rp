#!/usr/bin/env python3
"""Runnable life-session guard check: python3 test_life.py."""
import tempfile
import ast
from pathlib import Path

import db
source = Path(__file__).with_name("server.py").read_text(encoding="utf-8")
tree = ast.parse(source)
guard_fn = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "_require_life_session")


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


scope = {"ApiError": ApiError}
exec(compile(ast.Module(body=[guard_fn], type_ignores=[]), "server.py", "exec"), scope)
require_life_session = scope["_require_life_session"]


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    database = db.Database(Path(tmp))
    character = database.create_character("life-check", {"firstname": "Test", "lastname": "Warga"})

require_life_session("state", None, None)
try:
    require_life_session("state", None, None, mutating=True)
except ApiError as error:
    assert error.status == 409
else:
    raise AssertionError("life POST accepted without an active session")
try:
    require_life_session("revive", None, None, mutating=True)
except ApiError as error:
    assert error.status == 409
else:
    raise AssertionError("life POST accepted without an active session")
require_life_session("revive", {"state": "active"}, character, mutating=True)
try:
    require_life_session("revive", {"state": "disconnected"}, character, mutating=True)
except ApiError as error:
    assert error.status == 409
else:
    raise AssertionError("life mutation accepted on a disconnected session")

print("life session guard OK")
