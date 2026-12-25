"""Tests for p2p_wire. GOLDEN was recorded from libgtacompat's own code running in an
emulator: it built every request, and it accepted every reply listed here (player A
became host with P2pWorldState 1, then player B joined A). HELLOs are stored without
their zero padding."""

import hashlib
import hmac
import random
import struct
import unittest

import p2p_wire as w

CODE = "NVSABAYRP001"
SECRETS = {"00112233445566aa": b"tk_" + b"ab" * 16, "8899aabbccddeeff": b"tk_" + b"cd" * 16}
A, B = ("36.70.1.2", 51000), ("114.10.1.9", 40395)

GOLDEN = [
    (100.16, ('36.70.1.2', 51000),
     "a8010100000000000000000000000000000000396f08bbc5f61884a71570bf1407f540096e30eb3848baff00000000000187190400000000000000000000000000000000000000000000112233445566aa",
     [("a802010000018719f4db48f37ef6e56d96a9f0b10b3333ef0a24460102c738000100000a4e7573614261792052500c4e5653414241595250303031", ('36.70.1.2', 51000))]),
    (100.28, ('36.70.1.2', 51000),
     "a80101f4db48f37ef6e56d96a9f0b10b3333ef396f08bbc5f61884a71570bf1407f540096e30eb3848baff00000000000187910c00000000000000000000000000000000000000000000112233445566aa001ffaf1d5d5fa118579b4c82cd9703d933549525078c427f173c7acf6cedb7e52038043753098d71c",
     [("a802010100018791f4db48f37ef6e56d96a9f0b10b3333ef0a24460102c738000100010a4e7573614261792052500c4e565341424159525030303152000000000000000000", ('36.70.1.2', 51000))]),
    (101.16, ('36.70.1.2', 51000),
     "a80101f4db48f37ef6e56d96a9f0b10b3333ef396f08bbc5f61884a71570bf1407f540096e30eb3848baff3f4d689d00018b010c0000000000000000000000000000000000000000010a24460102c73800112233445566aa001ffaf1d5d5fa118579b4c82cd9703d933549525078c427f16a90a96773127e4a516eb73b0802713f",
     [("a802010100018b01f4db48f37ef6e56d96a9f0b10b3333ef0a24460102c738000100010a4e7573614261792052500c4e565341424159525030303152000000000000000000", ('36.70.1.2', 51000))]),
    (101.28, ('36.70.1.2', 51000),
     "a80301f4db48f37ef6e56d96a9f0b10b3333efe1eccb72f7509725b4aeccaa719a699c69fa3219",
     [("a80401e1eccb72f7509725b4aeccaa719a699c69fa3219000000000000000001", ('36.70.1.2', 51000))]),
    (102.16, ('36.70.1.2', 51000),
     "a80101f4db48f37ef6e56d96a9f0b10b3333ef396f08bbc5f61884a71570bf1407f540096e30eb3848baff3f4d689d00018ee90de1eccb72f7509725b4aeccaa719a699c69fa3219010a24460102c73800112233445566aa001ffaf1d5d5fa118579b4c82cd9703d933549525078c427f1d78e6b91d782e7a78e3b3b6c540bd69b",
     [("a802010100018ee9f4db48f37ef6e56d96a9f0b10b3333ef0a24460102c738000100010a4e7573614261792052500c4e565341424159525030303152396f08bbc5f6188400", ('36.70.1.2', 51000))]),
    (104.16, ('114.10.1.9', 40395),
     "a80101000000000000000000000000000000006f0b6fea9bf7d9f0238b04487ca89a39622ecbacc5b8abfa00000000000196b9040000000000000000000000000000000000000000008899aabbccddeeff",
     [("a8020100000196b93566eaa264bba647cab25b9a99c93fa90a720a01099dcb000100010a4e7573614261792052500c4e5653414241595250303031", ('114.10.1.9', 40395))]),
    (104.28, ('114.10.1.9', 40395),
     "a801013566eaa264bba647cab25b9a99c93fa96f0b6fea9bf7d9f0238b04487ca89a39622ecbacc5b8abfa00000000000197310c0000000000000000000000000000000000000000008899aabbccddeeff0076ac9c0f7948cb147f4d86b19a5b78fe3549525078c427f19124659385cec8a323fcc8c21354e469",
     [("a8020101000197313566eaa264bba647cab25b9a99c93fa90a720a01099dcb000100020a4e7573614261792052500c4e565341424159525030303152396f08bbc5f6188400", ('114.10.1.9', 40395))]),
    (105.16, ('114.10.1.9', 40395),
     "a801013566eaa264bba647cab25b9a99c93fa96f0b6fea9bf7d9f0238b04487ca89a39622ecbacc5b8abfa3f4d689d00019aa10c0000000000000000000000000000000000000000010a720a01099dcb8899aabbccddeeff0076ac9c0f7948cb147f4d86b19a5b78fe3549525078c427f1a42ed4975a6fdcdab17674bcbca6aa88",
     [("a802010100019aa13566eaa264bba647cab25b9a99c93fa90a720a01099dcb000100020a4e7573614261792052500c4e565341424159525030303152396f08bbc5f6188400", ('114.10.1.9', 40395))]),
    (105.28, ('114.10.1.9', 40395),
     "a803013566eaa264bba647cab25b9a99c93fa9e1eccb72f7509725b4aeccaa719a699c69fa3219",
     [("a80401e1eccb72f7509725b4aeccaa719a699c69fa3219396f08bbc5f618840a24460102c738010a24460102c738", ('114.10.1.9', 40395)),
      ("a805016f0b6fea9bf7d9f00a720a01099dcb010a720a01099dcb", ('36.70.1.2', 51000))]),
    (105.4, ('36.70.1.2', 51000),
     "a806016f0b6fea9bf7d9f0a7013f4d689d396f08bbc5f618846f0b6fea9bf7d9f000019b910a9910401a10010a0000000000000000af84c0593b476c22",
     [("a80701396f08bbc5f61884a7013f4d689d396f08bbc5f618846f0b6fea9bf7d9f000019b910a9910401a10010a0000000000000000af84c0593b476c22", ('114.10.1.9', 40395))]),
    (105.4, ('114.10.1.9', 40395),
     "a80601396f08bbc5f61884a7013f4d689d6f0b6fea9bf7d9f0396f08bbc5f6188400019b910afcb61b1a10000a000000000000000064059809c9172e8b",
     [("a807016f0b6fea9bf7d9f0a7013f4d689d6f0b6fea9bf7d9f0396f08bbc5f6188400019b910afcb61b1a10000a000000000000000064059809c9172e8b", ('36.70.1.2', 51000))]),
]


def server(**options):
    options.setdefault("secret_for", SECRETS.get)
    return w.P2PServer(CODE, "NusaBay RP", key=b"k" * 32, **options)


def hello(player, node, token=b"\0" * 16, nonce=1000, in_room=True, hosting=False, secret=None):
    key, infohash = w.room_hashes(CODE)
    secret = SECRETS.get(player) if secret is None else secret
    signed = bool(secret) and token != b"\0" * 16
    flags = 4 | (8 if signed else 0) | (1 if hosting else 0)
    raw = (b"\xa8\x01\x01" + token + struct.pack(">Q", node) + b"i" * 16
           + struct.pack(">II", key if in_room else 0, nonce) + bytes((flags,))
           + (infohash if hosting else b"\0" * 20) + b"\0" + bytes.fromhex(player) + b"\0")
    if signed:
        n = struct.pack(">Q", node)
        raw += hmac.new(secret, b"gtavmp-server|" + token + n, hashlib.sha256).digest()[:16]
        raw += b"5IRP" + bytes.fromhex("78c427f1")
        raw += hmac.new(secret, b"gtavmp-server|" + hashlib.sha256(raw).digest()[:16] + n,
                        hashlib.sha256).digest()[:16]
    return raw.ljust(w.HELLO_MIN, b"\0")


def lookup(token):
    return b"\xa8\x03\x01" + token + w.room_hashes(CODE)[1]


def token_of(reply):
    return reply[8:24]


def host_of(reply):
    return struct.unpack(">Q", reply[-9:-1])[0]


class Phone:
    def __init__(self, srv, player, node, addr):
        self.srv, self.player, self.node, self.addr, self.token = srv, player, node, addr, b"\0" * 16

    def hello(self, now, **options):
        out = self.srv.handle(hello(self.player, self.node, self.token, **options), self.addr, now)
        self.token = token_of(out[0][0])
        return out[0][0]

    def join(self, now):
        self.hello(now)
        self.hello(now)
        return self.srv.handle(lookup(self.token), self.addr, now)


class Golden(unittest.TestCase):
    def test_replies_match_what_the_client_accepted(self):
        srv = server()
        for now, addr, request, replies in GOLDEN:
            data = bytes.fromhex(request)
            if data[1] == w.OP_HELLO:
                data = data.ljust(w.HELLO_MIN, b"\0")
            self.assertEqual([(d.hex(), a) for d, a in srv.handle(data, addr, now)], replies)
        self.assertEqual(srv.host.player.hex(), "00112233445566aa")

    def test_parse_signed_hosting_hello(self):
        data = bytes.fromhex(GOLDEN[4][2]).ljust(w.HELLO_MIN, b"\0")
        got = w.parse_hello(data)
        self.assertEqual(got.player.hex(), "00112233445566aa")
        self.assertEqual((got.session_key, got.infohash), w.room_hashes(CODE))
        self.assertTrue(got.flags & w.FLAG_HOSTING)
        self.assertEqual(got.candidates, (w.Candidate(5, "36.70.1.2", 51000),))
        self.assertTrue(w.verify_hello(got, data, SECRETS["00112233445566aa"]))
        self.assertFalse(w.verify_hello(got, data, b"other"))


class Handshake(unittest.TestCase):
    def test_hellos_in_flight_do_not_invalidate_each_other(self):
        srv = server()
        first, second = (srv.handle(hello("00112233445566aa", 1, nonce=n), A, 10.0)[0][0] for n in (1, 2))
        self.assertEqual(token_of(first), token_of(second))
        self.assertEqual(srv.handle(hello("00112233445566aa", 1, token_of(first)), A, 10.3)[0][0][3], w.STATE_WELCOME)

    def test_token_is_bound_to_address_and_expires(self):
        srv = server()
        token = token_of(srv.handle(hello("00112233445566aa", 1), A, 10.0)[0][0])
        signed = hello("00112233445566aa", 1, token)
        self.assertEqual(srv.handle(signed, B, 10.0)[0][0][3], w.STATE_CHALLENGE)
        self.assertEqual(srv.handle(signed, A, 70.0)[0][0][3], w.STATE_WELCOME)
        self.assertEqual(srv.handle(signed, A, 130.0)[0][0][3], w.STATE_CHALLENGE)

    def test_proofs(self):
        srv = server()
        token = srv.token_for(A, 10.0)
        good = hello("00112233445566aa", 1, token)
        for bad in (hello("00112233445566aa", 1, token, secret=b"wrong"),
                    hello("00112233445566aa", 1, token, secret=b""),
                    good[:47] + b"\xff" + good[48:]):
            self.assertEqual(srv.handle(bad, A, 10.0)[0][0][3], w.STATE_CHALLENGE)
        self.assertEqual(srv.handle(good, A, 10.0)[0][0][3], w.STATE_WELCOME)

    def test_unknown_player_needs_lenient_mode(self):
        for strict, want in ((False, w.STATE_WELCOME), (True, w.STATE_CHALLENGE)):
            srv = server(strict=strict)
            out = srv.handle(hello("0102030405060708", 1, srv.token_for(A, 10.0)), A, 10.0)
            self.assertEqual(out[0][0][3], want)

    def test_challenge_is_not_an_amplifier(self):
        out = server().handle(hello("00112233445566aa", 1), A, 10.0)
        self.assertLess(len(out[0][0]), w.HELLO_MIN)

    def test_garbage(self):
        srv, rng = server(), random.Random(1)
        base = hello("00112233445566aa", 1, srv.token_for(A, 10.0))
        for _ in range(3000):
            data = bytearray(base[:rng.randrange(len(base) + 1)])
            for _ in range(rng.randrange(4)):
                if data:
                    data[rng.randrange(len(data))] = rng.randrange(256)
            srv.handle(bytes(data), A, 10.0)
        for op in range(256):
            for size in (0, 1, 8, 30, 200):
                srv.handle(bytes((0xA8, op, 1)) + b"\xff" * size, A, 10.0)


class Hosting(unittest.TestCase):
    def setUp(self):
        self.srv = server()
        self.a = Phone(self.srv, "00112233445566aa", 0xA1, A)
        self.b = Phone(self.srv, "8899aabbccddeeff", 0xB2, B)

    def test_only_one_nominee(self):
        self.assertEqual(self.a.join(10.0)[0][0][-1], 1)
        self.assertEqual(self.b.join(10.0)[0][0][-1], 0)
        self.assertEqual(self.srv.handle(lookup(self.b.token), B, 41.0)[0][0][-1], 1)

    def test_second_player_is_sent_to_the_host(self):
        self.a.join(10.0)
        self.assertEqual(host_of(self.a.hello(11.0, hosting=True)), 0xA1)
        reply, intro = self.b.join(12.0)
        self.assertEqual((reply[1], reply[0][1], struct.unpack(">Q", reply[0][23:31])[0]), (B, 4, 0xA1))
        self.assertEqual((intro[1], intro[0][1], struct.unpack(">Q", intro[0][3:11])[0]), (A, 5, 0xB2))

    def test_a_second_host_does_not_replace_a_live_one(self):
        self.a.join(10.0)
        self.a.hello(11.0, hosting=True)
        self.b.join(12.0)
        self.assertEqual(host_of(self.b.hello(18.0, hosting=True)), 0xA1)

    def test_silent_host_is_replaced(self):
        self.a.join(10.0)
        self.a.hello(11.0, hosting=True)
        self.b.join(12.0)
        self.b.hello(24.0)
        self.assertEqual(self.srv.handle(lookup(self.b.token), B, 25.0)[0][0][23:31], struct.pack(">Q", 0xA1))
        self.assertEqual(self.srv.handle(lookup(self.b.token), B, 32.0)[0][0][23:], b"\0" * 8 + b"\1")

    def test_migration_to_a_joined_player(self):
        self.a.join(10.0)
        self.a.hello(11.0, hosting=True)
        self.b.join(12.0)
        self.srv.handle(b"\xa8\x06\x01" + struct.pack(">Q", 0xA1) + b"\xa7ping", B, 14.0)
        self.assertEqual(host_of(self.b.hello(15.0, hosting=True)), 0xA1)
        self.assertEqual(host_of(self.b.hello(18.0, hosting=True)), 0xB2)

    def test_bye_frees_the_room_at_once(self):
        self.a.join(10.0)
        self.a.hello(11.0, hosting=True)
        self.srv.handle(b"\xa8\x0a\x01" + struct.pack(">Q", 0xA1), B, 12.0)
        self.assertIsNotNone(self.srv.host)
        self.srv.handle(b"\xa8\x0a\x01" + struct.pack(">Q", 0xA1), A, 12.0)
        self.assertEqual(self.b.join(12.1)[0][0][-1], 1)

    def test_relay_needs_two_registered_players(self):
        packet = b"\xa8\x06\x01" + struct.pack(">Q", 0xA1) + b"\xa7data"
        self.a.join(10.0)
        self.assertEqual(self.srv.handle(packet, B, 10.0), [])
        self.b.join(10.0)
        self.assertEqual(self.srv.handle(packet, B, 10.0),
                         [(b"\xa8\x07\x01" + struct.pack(">Q", 0xB2) + b"\xa7data", A)])

    def test_reconnect_with_a_new_node(self):
        self.a.join(10.0)
        self.a.hello(11.0, hosting=True)
        again = Phone(self.srv, "00112233445566aa", 0xA2, A)
        self.assertEqual(again.join(12.0)[0][0][-1], 1)
        self.assertEqual(len(self.srv.players), 1)

    def test_room_limit(self):
        self.srv.max_players = 1
        self.a.join(10.0)
        self.b.hello(10.0)
        self.assertEqual(self.b.hello(10.0)[3], w.STATE_FULL)

    def test_kick(self):
        self.a.join(10.0)
        [(data, addr)] = self.srv.remove("00112233445566aa", 0, 5, "alasan", 10.0)
        self.assertEqual((addr, data[1], data[35:]), (A, 11, struct.pack(">QBH", 0xA1, 0, 5) + b"\x06alasan"))
        self.assertEqual(self.srv.players, {})


if __name__ == "__main__":
    unittest.main()
