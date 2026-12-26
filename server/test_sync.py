#!/usr/bin/env python3
"""Server-owned player sync and per-player rooms: python3 test_sync.py."""

import struct
import time
import unittest

import p2p_wire as w
import sync

A, B, C = ("36.70.1.2", 51000), ("114.10.1.9", 40395), ("10.0.0.3", 1000)
WAIT = (3428.36, 5174.53, 35.81)


def world(**options):
    options.setdefault("hidden", lambda x, y, z: (x - WAIT[0]) ** 2 + (y - WAIT[1]) ** 2 < 40 ** 2)
    return sync.World(**options)


class Arrival(unittest.TestCase):
    def setUp(self):
        self.flags = []
        self.w = world(on_flag=lambda s, d: self.flags.append((s, d)))
        self.a = self.w.register(1, 111, model=0x705E61F2)
        self.t = 100.0

    def send(self, p, seq, x, y, z, dt=0.1, **kw):
        self.t += dt
        return self.w.handle(sync.pack_state(p.token, seq, x, y, z, **kw), A, self.t)

    def test_waiting_room_is_hidden_then_arrival_anywhere(self):
        self.send(self.a, 1, *WAIT)
        self.assertTrue(self.a.hidden)
        self.assertFalse(self.a.known)
        self.send(self.a, 2, -1037.4, -2738.0, 20.2)         # the game chose the airport
        self.assertEqual((self.a.known, self.a.hidden, round(self.a.x)), (True, False, -1037))

    def test_walking_is_fine_teleport_is_not(self):
        self.send(self.a, 1, 100, 100, 30)
        self.send(self.a, 2, 100.5, 100, 30, dt=3)          # past the arrival window
        _, out = self.send(self.a, 3, 101.5, 100, 30)
        self.assertEqual(out, [])
        _, out = self.send(self.a, 4, 900, 100, 30)
        self.assertEqual(len(out), 1)
        seq, x, y, z, h = sync.CORRECT.unpack(out[0][0])[3:]
        self.assertEqual((seq, round(x, 1)), (4, 101.5))
        self.assertEqual(round(self.a.x, 1), 101.5)

    def test_server_teleport_is_allowed(self):
        self.send(self.a, 1, 100, 100, 30)
        self.send(self.a, 2, 100, 100, 30, dt=3)
        self.w.allow_jump(1, (1500, 1500, 40), now=self.t)
        _, out = self.send(self.a, 3, 1500, 1500, 40)
        self.assertEqual((out, round(self.a.x)), ([], 1500))

    def test_cars_go_faster(self):
        self.send(self.a, 1, 100, 100, 30)
        self.send(self.a, 2, 100, 100, 30, dt=3)
        _, out = self.send(self.a, 3, 105, 100, 30, state=sync.STATE_VEHICLE)
        self.assertEqual(out, [])
        self.send(self.a, 4, 106, 100, 30)                   # out of the car
        _, out = self.send(self.a, 5, 114, 100, 30)          # then 80 m/s on foot
        self.assertEqual(len(out), 1)

    def test_bad_numbers_and_order(self):
        self.send(self.a, 5, 100, 100, 30)
        _, out = self.send(self.a, 4, 100, 100, 30)          # older sequence
        self.assertEqual((out, self.w.stats["accepted"]), ([], 1))
        self.send(self.a, 6, float("nan"), 100, 30)
        self.send(self.a, 7, 100, 99999, 30)
        self.assertEqual(round(self.a.y), 100)

    def test_flags_after_repeated_cheating(self):
        self.send(self.a, 1, 100, 100, 30)
        self.send(self.a, 2, 100, 100, 30, dt=3)
        for i in range(sync.STRIKES_TO_FLAG):
            self.send(self.a, 3 + i, 3000, 100, 30)
        self.assertEqual(len(self.flags), 1)
        self.assertEqual(self.flags[0][0], 1)

    def test_death_lets_the_game_respawn(self):
        self.send(self.a, 1, 100, 100, 30)
        self.send(self.a, 2, 100, 100, 30, dt=3, state=sync.STATE_DEAD, health=0)
        _, out = self.send(self.a, 3, 300, -1300, 40)        # hospital
        self.assertEqual(out, [])

    def test_unknown_token_and_flood(self):
        p, out = self.w.handle(sync.pack_state(999, 1, 0, 0, 0), A, 1.0)
        self.assertIsNone(p)
        self.send(self.a, 1, 100, 100, 30)
        self.send(self.a, 2, 100, 100, 30, dt=0.001)
        self.assertEqual(self.w.stats["accepted"], 1)


class Interest(unittest.TestCase):
    def test_only_near_players_nearest_first_and_capped(self):
        w2 = world(radius=400, cap=3)
        me = w2.register(1, 1)
        w2.handle(sync.pack_state(1, 1, 0, 0, 30), A, 1.0)
        spots = {2: 50, 3: 10, 4: 300, 5: 399, 6: 1000}
        for src, x in spots.items():
            w2.register(src, src, model=src)
            w2.handle(sync.pack_state(src, 1, x, 0, 30, heading=270), B, 1.0)
        snap = sync.unpack_snapshot(w2.snapshot(me, 1.5))
        self.assertEqual([p["source"] for p in snap["players"]], [3, 2, 4])
        self.assertEqual(snap["players"][0]["model"], 3)
        self.assertEqual(snap["players"][0]["heading"], -90.0)
        self.assertEqual(len(w2.snapshot(me, 1.5)), sync.SNAP_HEAD.size + 3 * sync.SNAP_ITEM.size)

    def test_stale_hidden_and_gone_players_are_not_sent(self):
        w2 = world()
        me = w2.register(1, 1)
        w2.handle(sync.pack_state(1, 1, 0, 0, 30), A, 1.0)
        w2.register(2, 2)
        w2.handle(sync.pack_state(2, 1, 5, 0, 30), B, 1.0)
        w2.register(3, 3)
        w2.handle(sync.pack_state(3, 1, *WAIT), C, 1.0)
        self.assertEqual([p.source for p in w2.near(me, 2.0)], [2])
        self.assertEqual(w2.near(me, 1.0 + sync.STALE + 0.1), [])
        w2.unregister(2)
        self.assertEqual(w2.near(me, 2.0), [])
        self.assertEqual(w2.grid.get((0, 0)), {me})

    def test_tick_sends_to_everyone_heard_from(self):
        w2 = world()
        for src in (1, 2):
            w2.register(src, src)
            w2.handle(sync.pack_state(src, 1, src, 0, 30), (f"1.1.1.{src}", 9), 1.0)
        w2.register(3, 3)                                     # never sent anything
        out = w2.tick(1.2)
        self.assertEqual(sorted(a for _, a in out), [("1.1.1.1", 9), ("1.1.1.2", 9)])
        self.assertTrue(all(sync.unpack_snapshot(d)["players"] for d, _ in out))


def hello(code, player, node, token=b"\0" * 16, hosting=False):
    key, infohash = w.room_hashes(code)
    raw = (b"\xa8\x01\x01" + token + struct.pack(">Q", node) + b"i" * 16 + struct.pack(">II", key, 7)
           + bytes((4 | (1 if hosting else 0),)) + (infohash if hosting else b"\0" * 20)
           + b"\0" + bytes.fromhex(player) + b"\0")
    return raw.ljust(w.HELLO_MIN, b"\0")


class Rooms(unittest.TestCase):
    def test_each_player_gets_a_room_and_becomes_its_host(self):
        rooms = w.P2PRooms(w.solo_code, "NusaBay Roleplay")
        players = {A: ("00112233445566aa", 0xA1), B: ("8899aabbccddeeff", 0xB2)}
        for addr, (player, node) in players.items():
            code = w.solo_code(player)
            reply = rooms.handle(hello(code, player, node), addr, 10.0)[0][0]
            token = reply[8:24]
            welcome = rooms.handle(hello(code, player, node, token), addr, 10.0)[0][0]
            self.assertIn(code.encode(), welcome)
            look = rooms.handle(b"\xa8\x03\x01" + token + w.room_hashes(code)[1], addr, 10.0)[0][0]
            self.assertEqual(look[-1], 1, "nominated as host of its own room")
            rooms.handle(hello(code, player, node, token, hosting=True), addr, 11.0)
            self.assertEqual(rooms.rooms[code].host.player.hex(), player)
        self.assertEqual(len(rooms.rooms), 2)
        self.assertEqual(len(rooms.players), 2)
        # A relay to a node in another room goes nowhere.
        relay = b"\xa8\x06\x01" + struct.pack(">Q", 0xB2) + b"data"
        self.assertEqual(rooms.handle(relay, A, 12.0), [])
        self.assertEqual(rooms.remove("8899aabbccddeeff", now=12.0)[0][1], B)
        later = 12.0 + w.P2PServer.PLAYER_TIMEOUT + 1
        rooms._sweep(later)                                   # players time out
        rooms._sweep(later + rooms.EMPTY_TTL + 1)             # then empty rooms go
        self.assertEqual(len(rooms.rooms), 0)

    def test_codes_are_valid_and_differ(self):
        codes = {w.solo_code(f"{i:016x}") for i in range(500)}
        self.assertEqual(len(codes), 500)
        self.assertTrue(all(w.valid_code(c) for c in codes))


if __name__ == "__main__":
    unittest.main()
