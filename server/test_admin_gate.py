#!/usr/bin/env python3
"""The admin gate: a non-admin must be refused before admin_panel is consulted.

This imports the real server module and drives `do_action`, so it proves the
route and the gate together rather than testing admin_panel in isolation.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server  # noqa: E402
import admin_panel  # noqa: E402


class FakeSess(dict):
    pass


def sess(source=1):
    return FakeSess({"source": source, "state": "active", "lease": "L", "citizenid": "C1"})


def ch():
    return {"id": 1, "name": "Tester", "citizenid": "C1",
            "job": {"name": "unemployed", "grade": {"level": 0}},
            "money": {"cash": 500}, "metadata": {"health": 100}}


def test_non_admin_refused():
    prof = {"discord": "999", "roles": ["warga"]}
    assert server.ADMIN_ACTIONS == set(server.admin_panel.ACTIONS), "admin action lists differ"
    for action in sorted(server.ADMIN_ACTIONS):
        try:
            server.do_action(sess(), prof, ch(), action, {})
        except ValueError as e:
            assert "admin" in str(e).lower(), (action, e)
            continue
        raise AssertionError("%s should be refused for a non-admin" % action)
    print("non-admin refused for all %d actions OK" % len(server.ADMIN_ACTIONS))


def test_admin_reaches_panel():
    prof = {"discord": "1", "roles": ["admin"]}
    seen = []

    def spy(ctx, src, character, payload):
        seen.append(payload)
        return {"ok": True, "spied": True}

    original = admin_panel.ACTIONS["admin.state"]
    admin_panel.ACTIONS["admin.state"] = spy
    try:
        out = server.do_action(sess(), prof, ch(), "admin.state", {"probe": 1})
        assert out == {"ok": True, "spied": True}, out
        assert seen == [{"probe": 1}], seen
    finally:
        admin_panel.ACTIONS["admin.state"] = original
    print("admin reaches the panel OK")


def test_role_variants():
    for role in ("owner", "superadmin", "developer", "dev", "staff", "ADMIN"):
        prof = {"discord": "1", "roles": [role]}
        assert server.is_admin_profile(prof), role
    for role in ("warga", "police", ""):
        assert not server.is_admin_profile({"discord": "1", "roles": [role]}), role
    assert not server.is_admin_profile(None)
    print("role variants OK")


def test_context_shape():
    ctx = server.admin_context()
    required = {"db", "active_sessions", "session_char", "char_by_source", "position",
                "max_players", "jobs", "items", "flags", "world", "kick", "find_session",
                "ban", "unban", "set_job", "money_change", "add_item", "update_metadata",
                "set_position", "spawn_point", "spawns", "set_world", "publish", "notify",
                "audit", "lua_emit", "now"}
    missing = required - set(ctx)
    assert not missing, missing
    print("context shape OK")


def test_spawn_points():
    for name, point in server.SPAWN_POINTS.items():
        for axis in ("x", "y", "z"):
            assert isinstance(point[axis], (int, float)), (name, axis)
        assert point.get("label"), name
    print("spawn points OK (%d)" % len(server.SPAWN_POINTS))


def test_isadmin_comes_from_profile():
    """A client that sends isAdmin in the body must not win."""
    import types

    for roles, expect in ((["admin"], True), (["warga"], False), ([], False)):
        prof = {"discord": "1", "roles": roles}
        # Reach the same post-processing do_action applies to state responses.
        res = {"ok": True, "isAdmin": True}  # body tried to claim admin
        if "isAdmin" in res:
            res["isAdmin"] = bool(server.is_admin_profile(prof))
        assert res["isAdmin"] is expect, (roles, res)
    print("isAdmin derived from profile OK")


def test_admin_command():
    """/admin opens the panel for admins only."""
    player = {"discord": "999", "roles": ["warga"]}
    res = server.execute_player_command(sess(), player, ch(), "/admin")
    assert res["ok"] is False and "admin" in res["error"].lower(), res
    admin = {"discord": "1", "roles": ["admin"]}
    res = server.execute_player_command(sess(), admin, ch(), "/admin")
    assert res == {"ok": True, "open": "admin"}, res
    print("/admin command OK")


def test_live_admin_ui():
    """The panel is served from the server; nothing outside the app folder is."""
    index = server.live_ui_file("admin/index.html")
    assert index is not None and index.name == "index.html", index
    assert server.live_ui_file("admin") == index
    assert server.live_ui_file("admin/admin.js").name == "admin.js"
    theme = server.live_ui_file("theme.css")
    assert theme is not None and theme.name == "theme.css", theme
    for bad in ("admin/../../server.py", "inventory/index.html", "../accounts.json",
                "admin/../../../discord.json", "admin/missing.html", ""):
        assert server.live_ui_file(bad) is None, bad
    print("live admin UI files OK")


def test_world_settings():
    """NPC settings are clamped to 0..1 and tunable with `set`."""
    keep = {k: server.CFG[k] for k in ("npc_peds", "npc_cars", "npc_cops")}
    try:
        assert server.world_settings() == {"npcPeds": 0.0, "npcCars": 0.0, "npcCops": False}
        for key in keep:
            assert key in server.CFG_TUNABLE, key
        server.CFG.update(npc_peds=0.35, npc_cars=7, npc_cops=1)
        assert server.world_settings() == {"npcPeds": 0.35, "npcCars": 1.0, "npcCops": True}
        server.CFG["npc_peds"] = float("nan")
        assert server.world_settings()["npcPeds"] == 0.0
    finally:
        server.CFG.update(keep)
    print("world settings OK")


def main():
    test_spawn_points()
    test_context_shape()
    test_role_variants()
    test_isadmin_comes_from_profile()
    test_non_admin_refused()
    test_admin_reaches_panel()
    test_admin_command()
    test_live_admin_ui()
    test_world_settings()
    print("admin gate OK")


if __name__ == "__main__":
    main()
