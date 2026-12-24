#!/usr/bin/env python3
"""Chat round trip: `chat:message` -> `execute_player_command` -> event fan-out.

This exercises the real server path, not a mock. The chat box is the single most
used surface in the city, so the contract it depends on needs a guard: a plain
say reaches everyone, `/me` carries its kind and display form, `/ooc` is a chat
line not a command, an admin verb is refused for a normal player, and an empty
line never reaches the bus.

Everything is asserted against `gameplay.EventBus` as published by
`server.publish_event`, so a change to the fan-out or to the payload shape fails
here instead of silently in the client.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent / "tools"))

import server as S  # noqa: E402


class Capture:
    """Stand-in for gameplay.EventBus that records what the server published."""

    def __init__(self):
        self.events = []

    def publish(self, name, target, payload=None, source=0, important=False):
        self.events.append({"name": name, "target": target, "payload": payload or {}})
        return {"name": name, "target": target, "payload": payload or {}}

    def poll(self, *a, **k):
        return [], 0

    def clear(self):
        self.events = []

    def names(self):
        return [e["name"] for e in self.events]

    def chat(self):
        return [e["payload"] for e in self.events if e["name"] == "nusabay:chat"]

    def client_chat(self):
        return [e["payload"] for e in self.events if e["name"] == "chat:addMessage"]


def make_session(source=42, name="Rafael Montoya"):
    sess = {"source": source, "discord": "100000000000000001", "cid": 7}
    ch = {"id": 7, "name": name, "source": source}
    prof = {"discord": "100000000000000001", "roles": [], "displayName": name}
    return sess, prof, ch


def run(cap, sess, prof, ch, text):
    cap.clear()
    return S.execute_player_command(sess, prof, ch, text)


def test_plain_say():
    cap = Capture()
    S.EVENT_BUS = cap
    sess, prof, ch = make_session()

    res = run(cap, sess, prof, ch, "selamat malam semua")
    assert res["ok"] is True, res
    chat = cap.chat()
    assert len(chat) == 1, chat
    assert chat[0]["text"] == "selamat malam semua", chat
    assert chat[0]["kind"] == "chat", chat
    assert chat[0]["author"] == "Rafael Montoya", chat
    assert chat[0]["authorId"] == 42, chat
    # chat:addMessage still fires for anything that renders the legacy shape.
    legacy = cap.client_chat()
    assert legacy, legacy
    body = legacy[0]
    inner = body["args"][0] if isinstance(body["args"][0], dict) else body
    assert inner["args"][1] == "selamat malam semua", legacy
    print("plain say -> nusabay:chat + chat:addMessage OK")


def test_me_and_do():
    cap = Capture()
    S.EVENT_BUS = cap
    sess, prof, ch = make_session()

    res = run(cap, sess, prof, ch, "/me menyalakan rokok")
    assert res["ok"] is True, res
    chat = cap.chat()
    assert chat[0]["kind"] == "me", chat
    assert chat[0]["text"] == "menyalakan rokok", chat
    assert chat[0]["display"] == "* Rafael Montoya menyalakan rokok", chat
    assert chat[0]["author"] == "Rafael Montoya", chat

    res = run(cap, sess, prof, ch, "/do lampu jalan berkedip")
    assert res["ok"] is True, res
    chat = cap.chat()
    assert chat[0]["kind"] == "do", chat
    assert chat[0]["text"] == "lampu jalan berkedip", chat
    assert "(( Rafael Montoya ))" in chat[0]["display"], chat
    print("/me and /do carry kind + text + display OK")


def test_ooc_is_chat_not_command():
    cap = Capture()
    S.EVENT_BUS = cap
    sess, prof, ch = make_session()

    res = run(cap, sess, prof, ch, "/ooc maaf afk sebentar")
    assert res["ok"] is True, res
    chat = cap.chat()
    assert chat and chat[0]["kind"] == "ooc", chat
    print("/ooc renders as chat OK")


def test_empty_and_blank():
    cap = Capture()
    S.EVENT_BUS = cap
    sess, prof, ch = make_session()

    for text in ("", "   ", "\n\t "):
        res = run(cap, sess, prof, ch, text)
        assert res["ok"] is False, (text, res)
    assert cap.events == [], cap.events
    print("empty line never reaches the bus OK")


def test_admin_verb_refused_for_player():
    cap = Capture()
    S.EVENT_BUS = cap
    sess, prof, ch = make_session()
    # A normal player is not an admin: /kick must not reach any fan-out or
    # touch a session. It falls through to the Lua command layer (which also
    # refuses it), and crucially publishes nothing here.
    res = run(cap, sess, prof, ch, "/kick 1 keluar")
    assert cap.events == [], cap.events
    assert res.get("command") == "kick", res
    print("admin verb refused for a normal player OK")


def test_pm_targets_one():
    cap = Capture()
    S.EVENT_BUS = cap
    sess, prof, ch = make_session(source=42)

    res = run(cap, sess, prof, ch, "/pm 9 halo bro")
    assert res["ok"] is True, res
    chat = cap.chat()
    assert len(chat) == 2, chat
    out = [c for c in chat if c["kind"] == "pm_out"][0]
    inc = [c for c in chat if c["kind"] == "pm_in"][0]
    assert out["text"] == "PM ke #9: halo bro", out
    assert inc["text"] == "PM dari #42: halo bro", inc
    targets = sorted(e["target"] for e in cap.events if e["name"] == "nusabay:chat")
    assert targets == [9, 42], targets
    print("/pm reaches sender and target only OK")


def test_chat_message_route_shape():
    """`chat:message` accepts a dict, a list and a bare string."""
    cap = Capture()
    S.EVENT_BUS = cap
    sess, prof, ch = make_session()

    for payload, expect in (
        ({"text": "dari dict"}, "dari dict"),
        (["dari list"], "dari list"),
        ("dari string", "dari string"),
    ):
        cap.clear()
        res = S.do_action(sess, prof, ch, "chat:message", payload)
        assert res["ok"] is True, (payload, res)
        chat = cap.chat()
        assert chat and chat[0]["text"] == expect, (payload, chat)
    print("chat:message payload shapes OK")


def main():
    test_plain_say()
    test_me_and_do()
    test_ooc_is_chat_not_command()
    test_empty_and_blank()
    test_admin_verb_refused_for_player()
    test_pm_targets_one()
    test_chat_message_route_shape()
    print("chat suite OK")


if __name__ == "__main__":
    main()
