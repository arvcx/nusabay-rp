#!/usr/bin/env python3
"""Runnable movement-guard self-check: python3 test_movement.py."""
import time

import gameplay


class AuditStub:
    def audit(self, *args):
        pass

    def set_state(self, *args):
        pass


guard = gameplay.AntiCheat(AuditStub(), {})
start = {"x": 10.0, "y": 20.0, "z": 3.0}
assert guard.seed_position(7, start)
guard.last_pos[7]["t"] = time.monotonic() - 1.0
walked, flags = guard.validate_position(7, {"x": 11.0, "y": 20.0, "z": 3.0})
assert not flags and walked["x"] == 11.0

guard.last_pos[7]["t"] = time.monotonic() - 0.1
kept, flags = guard.validate_position(7, {"x": 200.0, "y": 20.0, "z": 3.0})
assert "teleport" in flags and kept["x"] == walked["x"]
assert not guard.seed_position(7, {"x": float("nan"), "y": 0, "z": 0})
print("movement validation OK")
