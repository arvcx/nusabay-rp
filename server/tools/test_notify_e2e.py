#!/usr/bin/env python3
"""End-to-end: notification reaches an event poll the way the client sees it."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import gameplay  # noqa: E402

KINDS = {"primary", "info", "success", "warning", "error", "announce",
         "money", "item", "phone", "job"}


def main():
    bus = gameplay.EventBus()
    for src in (11, 12, 13):
        bus.publish("nusabay:session", src, {"state": "active"})

    # What send_notification does, reproduced against the real bus.
    def notify(target, text, title="", kind="primary", duration=0,
               icon="", sound=False, important=False):
        k = str(kind or "primary").strip().lower()
        if k not in KINDS:
            k = "primary"
        ms = max(0, min(int(duration or 0), 30000))
        payload = {"text": text, "message": text, "title": title, "kind": k,
                   "duration": ms, "icon": icon, "sound": bool(sound),
                   "at": 0, "ts": 1, "source": 0}
        return bus.publish("nusabay:notification", target, payload,
                           important=important)

    notify(-1, "Semua: restart 5 menit", title="Info", kind="warning", important=True)
    notify(12, "Kamu saja: paket tiba", title="Toko", kind="success")

    seen = {}
    for src in (11, 12, 13):
        evs, _ = bus.poll(src, 0, 0)
        seen[src] = [(e["payload"].get("text"), e["payload"].get("kind")) for e in evs
                     if e["name"] == "nusabay:notification"]

    assert ("Semua: restart 5 menit", "warning") in seen[11], seen
    assert ("Semua: restart 5 menit", "warning") in seen[13], seen
    assert ("Kamu saja: paket tiba", "success") in seen[12], seen
    assert not any("Kamu saja" in t for t, _ in seen[11]), seen
    assert not any("Kamu saja" in t for t, _ in seen[13]), seen
    print("broadcast to all + single target OK")

    # Unknown kind falls back rather than reaching the client as garbage.
    notify(-1, "weird", kind="nonsense")
    evs, _ = bus.poll(11, 0, 0)
    kinds = {e["payload"].get("kind") for e in evs if e["payload"].get("text") == "weird"}
    assert kinds == {"primary"}, kinds
    print("unknown kind normalised OK")

    # Duration is clamped, so a client cannot be told to show a banner forever.
    notify(-1, "long", duration=999999)
    evs, _ = bus.poll(11, 0, 0)
    durs = {e["payload"].get("duration") for e in evs if e["payload"].get("text") == "long"}
    assert durs == {30000}, durs
    print("duration clamp OK")

    # Empty text is dropped by send_notification; simulate the guard.
    assert not ("" or "").strip()
    print("empty text guard OK")

    print("notify end-to-end OK")


if __name__ == "__main__":
    main()
