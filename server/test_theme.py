#!/usr/bin/env python3
"""Global UI theme store self-check: python3 test_theme.py.

Proves the server-owned theme document behaves predictably without booting the
HTTP server:

1. ``theme_read`` returns the default document when nothing is stored.
2. ``theme_write`` merges partial patches (colours and HTML overrides merge,
   scalars replace) and persists them.
3. ``reset`` restores the default document.
4. Empty values remove a key instead of storing an empty string.
"""

import ast
import json
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
source = (HERE / "server.py").read_text(encoding="utf-8")
tree = ast.parse(source)

wanted_assign = {"THEME_DEFAULT"}
wanted_fn = {"theme_read", "theme_write"}
body = []
for node in tree.body:
    if isinstance(node, ast.Assign) and any(
        isinstance(t, ast.Name) and t.id in wanted_assign for t in node.targets
    ):
        body.append(node)
    elif isinstance(node, ast.FunctionDef) and node.name in wanted_fn:
        body.append(node)

tmp = tempfile.TemporaryDirectory()
theme_file = Path(tmp.name) / "theme.json"


class FakeDB:
    def __init__(self):
        self.audits = []

    def audit(self, actor, category, action, target, data):
        self.audits.append((actor, category, action, target, data))
        return True


scope = {
    "json": json,
    "UI_OVERRIDE_DIR": Path(tmp.name),
    "THEME_FILE": theme_file,
    "DB": FakeDB(),
}
exec(compile(ast.Module(body=body, type_ignores=[]), "server.py", "exec"), scope)

theme_read = scope["theme_read"]
theme_write = scope["theme_write"]
THEME_DEFAULT = scope["THEME_DEFAULT"]

# --- 1. default document ------------------------------------------------------
base = theme_read()
assert base == THEME_DEFAULT, base
assert base["enabled"] is True
assert "black" in base["colors"]
assert not theme_file.exists(), "reading must not create the file"

# --- 2. partial merge ---------------------------------------------------------
out = theme_write({"colors": {"black": "#101820"}})
assert out["colors"]["black"] == "#101820", out["colors"]
# untouched keys survive
assert out["colors"]["label"] == THEME_DEFAULT["colors"]["label"], out["colors"]
assert theme_file.exists()
assert json.loads(theme_file.read_text())["colors"]["black"] == "#101820"

# css / js replace wholesale
theme_write({"css": "body{background:#000}"})
assert theme_read()["css"] == "body{background:#000}"

# html overrides merge and empty values delete
theme_write({"htmlOverrides": {"Grab · NusaBay": "<html>custom</html>"}})
assert theme_read()["htmlOverrides"]["Grab · NusaBay"] == "<html>custom</html>"
theme_write({"htmlOverrides": {"Grab · NusaBay": ""}})
assert "Grab · NusaBay" not in theme_read()["htmlOverrides"], theme_read()["htmlOverrides"]

# empty colour deletes the key
theme_write({"colors": {"label": ""}})
assert "label" not in theme_read()["colors"], theme_read()["colors"]

# enabled can be switched off
theme_write({"enabled": False})
assert theme_read()["enabled"] is False

# --- 3. reset -----------------------------------------------------------------
theme_write({"reset": True})
assert theme_read() == THEME_DEFAULT, theme_read()

# --- 4. audits recorded -------------------------------------------------------
assert len(scope["DB"].audits) >= 6, scope["DB"].audits
assert all(a[1] == "theme" for a in scope["DB"].audits), scope["DB"].audits

# --- 5. bad payload rejected --------------------------------------------------
for bad in (None, "nope", 5, []):
    try:
        theme_write(bad)
    except ValueError:
        pass
    else:
        raise AssertionError("theme_write accepted bad payload: %r" % (bad,))

tmp.cleanup()
print("theme store OK")
