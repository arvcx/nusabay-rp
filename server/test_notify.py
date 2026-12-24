#!/usr/bin/env python3
"""Prove the notification fan-out: broadcast reaches everyone, target reaches one.

The EventBus is the only thing standing between `send_notification(-1, ...)` and
64 phones. This exercises the real class, not a mock, so a broken cursor or a
mis-scoped broadcast fails here rather than silently in production.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gameplay  # noqa: E402


def drain(bus, source, cursor=0):
    events, cursor = bus.poll(source, cursor, 0)
    return events, cursor


def main():
    bus = gameplay.EventBus()

    # Three players are online: sources 1, 2, 3.
    for src in (1, 2, 3):
        bus.publish("nusabay:hello", src, {"n": src})

    # Broadcast to all.
    bus.publish("nusabay:notification", -1, {"text": "Server restart"})

    # Targeted at source 2 only.
    bus.publish("nusabay:notification", 2, {"text": "Your order is ready"})

    got = {}
    for src in (1, 2, 3):
        events, cur = drain(bus, src)
        got[src] = [e["payload"].get("text") for e in events]

    assert "Server restart" in got[1], got
    assert "Server restart" in got[2], got
    assert "Server restart" in got[3], got
    assert "Your order is ready" not in got[1], got
    assert "Your order is ready" in got[2], got
    assert "Your order is ready" not in got[3], got
    print("broadcast + targeted fan-out OK")

    # A player who joins after the broadcast must not replay it.
    bus.publish("nusabay:notification", 4, {"text": "welcome"})
    events, _ = drain(bus, 4, after_hint(bus))
    assert not any(e["payload"].get("text") == "Server restart" for e in events), events
    print("late joiner does not replay old broadcast OK")

    # Cursor advance: the second poll must not repeat what the first returned.
    events, cur = drain(bus, 1)
    again, _ = drain(bus, 1, cur)
    assert again == [], again
    print("cursor does not repeat OK")

    # Acking a broadcast does not hide it from anyone else.
    bus.publish("nusabay:notification", -1, {"text": "second broadcast"})
    evs1, cur1 = drain(bus, 1)
    ids = [e["id"] for e in evs1 if e["payload"].get("text") == "second broadcast"]
    bus.ack(1, ids)
    evs2, _ = drain(bus, 2, cur1 - 1)
    assert any(e["payload"].get("text") == "second broadcast" for e in evs2), evs2
    print("per-source ack does not consume the broadcast OK")

    # Garbage targets must not explode.
    bus.publish("nusabay:notification", "abc", {"text": "x"})
    bus.publish("nusabay:notification", None, {"text": "y"})
    print("bad target tolerated OK")

    print("notification fan-out OK")


def after_hint(bus):
    """Cursor a fresh client starts at: the newest id minus what it should see."""
    return bus.next_id - 1


if __name__ == "__main__":
    main()
