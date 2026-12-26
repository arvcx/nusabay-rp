"""P2P room protocol spoken by libgtacompat on UDP 49625 (stdlib only).

Layouts were taken from the client itself: its HELLO builder and receive path
were run in an emulator against this module. All integers are big endian.

Frame: a8 <op> 01 ...
  client -> server: 1 hello, 3 lookup, 6 relay, 8 list, 10 bye
  server -> client: 2 state, 4 lookup reply, 5 peer intro, 7 relayed, 9 list, 11 removed

State reply (op 2): u8 subtype, u32 nonce echo, 16-byte token, candidate (the
client's public address), u16 public sessions, u16 players, lp server name,
lp room code, then for a welcome 'R' + u64 host node + u8 0.
"""

import hashlib
import hmac
import os
import socket
import struct
from collections import namedtuple

MAGIC = 0xA8
VERSION = 0x01
OP_HELLO, OP_STATE, OP_LOOKUP, OP_LOOKUP_REPLY, OP_PEER = 1, 2, 3, 4, 5
OP_RELAY, OP_RELAYED, OP_LIST, OP_LIST_REPLY, OP_BYE, OP_REMOVED = 6, 7, 8, 9, 10, 11

STATE_CHALLENGE, STATE_WELCOME = 0, 1
STATE_FULL = 2

FLAG_HOSTING, FLAG_LISTING, FLAG_SIGNED = 0x01, 0x02, 0x08

HELLO_MIN = 160          # the client always pads its HELLO to this length
RELAY_HEADER = 11
RELAY_INNER_MAX = 0x640 - RELAY_HEADER
MAX_CANDIDATES = 8
CODE_ALPHABET = frozenset("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
KIND_OBSERVED = 5

Candidate = namedtuple("Candidate", "kind ip port")
Hello = namedtuple(
    "Hello",
    "token node instance session_key nonce flags infohash candidates "
    "code room_name max_players player name proof proof2 proof2_at")


def _frame(op, payload=b""):
    return bytes((MAGIC, op, VERSION)) + payload


def _lp(value, limit=255):
    raw = value.encode("utf-8") if isinstance(value, str) else bytes(value)
    raw = raw[:min(limit, 255)]
    # Never cut a UTF-8 sequence in half: the client drops malformed text.
    raw = raw.decode("utf-8", "ignore").encode("utf-8")
    return bytes((len(raw),)) + raw


def pack_candidate(ip, port, kind=KIND_OBSERVED):
    family = socket.AF_INET6 if ":" in ip else socket.AF_INET
    return (bytes(((kind << 1) | (family == socket.AF_INET6),))
            + socket.inet_pton(family, ip) + struct.pack(">H", port & 0xFFFF))


def valid_code(code):
    return len(code) == 12 and set(code) <= CODE_ALPHABET


def room_hashes(code):
    """(session key, host infohash) the client derives from a room code."""
    root = hashlib.sha256(b"gtavmp-p2p-1|" + code.encode("ascii")).digest()
    key = struct.unpack(">I", hashlib.sha256(b"net|" + root).digest()[:4])[0]
    return key, hashlib.sha1(b"host|" + root).digest()


class _Reader:
    def __init__(self, data, pos=0):
        self.data, self.pos = data, pos

    def take(self, count):
        end = self.pos + count
        if end > len(self.data):
            raise ValueError("truncated packet")
        chunk = self.data[self.pos:end]
        self.pos = end
        return chunk

    def u8(self):
        return self.take(1)[0]

    def lp(self):
        return self.take(self.u8())


def parse_hello(data):
    """Decode a HELLO, or return None when it is malformed."""
    if len(data) < HELLO_MIN or data[0] != MAGIC or data[1] != OP_HELLO or data[2] != VERSION:
        return None
    try:
        r = _Reader(data, 3)
        token = r.take(16)
        node = struct.unpack(">Q", r.take(8))[0]
        instance = r.take(16)
        session_key, nonce = struct.unpack(">II", r.take(8))
        flags = r.u8()
        infohash = r.take(20)
        count = r.u8()
        if count > MAX_CANDIDATES:
            return None
        candidates = []
        for _ in range(count):
            head = r.u8()
            v6 = head & 1
            raw = r.take(16 if v6 else 4)
            port = struct.unpack(">H", r.take(2))[0]
            ip = socket.inet_ntop(socket.AF_INET6 if v6 else socket.AF_INET, raw)
            candidates.append(Candidate(head >> 1, ip, port))
        code = room_name = ""
        max_players = 0
        if flags & FLAG_LISTING:
            code = r.lp().decode("ascii", "replace")
            room_name = r.lp().decode("utf-8", "replace")
            max_players = r.u8()
            r.u8()
            for _ in range(3):
                r.lp()
        player = r.take(8)
        name = r.lp().decode("utf-8", "replace")
        proof = proof2 = b""
        proof2_at = 0
        if flags & FLAG_SIGNED:
            proof = r.take(16)
            if data[r.pos:r.pos + 4] == b"5IRP":
                r.take(8)
                proof2_at = r.pos
                proof2 = r.take(16)
    except ValueError:
        return None
    if not node:
        return None
    return Hello(token, node, instance, session_key, nonce, flags, infohash,
                 tuple(candidates), code, room_name, max_players, player, name,
                 proof, proof2, proof2_at)


def verify_hello(hello, data, secret):
    """Check the client's proofs. The key is the secret given to
    p2p_account_relay(); proof 1 covers token + node, proof 2 the whole packet."""
    if not secret or not hello.flags & FLAG_SIGNED:
        return False
    node = struct.pack(">Q", hello.node)
    want = hmac.new(secret, b"gtavmp-server|" + hello.token + node, hashlib.sha256).digest()[:16]
    if not hmac.compare_digest(want, hello.proof):
        return False
    if not hello.proof2:
        return False
    digest = hashlib.sha256(data[:hello.proof2_at]).digest()[:16]
    want = hmac.new(secret, b"gtavmp-server|" + digest + node, hashlib.sha256).digest()[:16]
    return hmac.compare_digest(want, hello.proof2)


def build_state(subtype, nonce, token, addr, name, code, players=0, tail=b""):
    return _frame(OP_STATE, bytes((subtype,)) + struct.pack(">I", nonce & 0xFFFFFFFF)
                  + token + pack_candidate(addr[0], addr[1])
                  + struct.pack(">HH", 1, min(players, 0xFFFF))
                  + _lp(name, 31) + _lp(code, 12) + tail)


def build_challenge(nonce, token, addr, name, code, players=0):
    return build_state(STATE_CHALLENGE, nonce, token, addr, name, code, players)


def build_welcome(nonce, token, addr, name, code, players=0, host=0):
    # The trailing byte stays 0: 1 makes a hosting client drop its session.
    return build_state(STATE_WELCOME, nonce, token, addr, name, code, players,
                       b"R" + struct.pack(">QB", host, 0))


def build_lookup_reply(infohash, host=0, addr=None, candidates=(), nominate=False):
    """host=0: nobody hosts; nominate tells this client to become the host."""
    if not host:
        return _frame(OP_LOOKUP_REPLY, infohash + struct.pack(">QB", 0, 1 if nominate else 0))
    return _frame(OP_LOOKUP_REPLY, infohash + _peer(host, addr, candidates))


def build_peer(node, addr, candidates=()):
    """Tell the host that a player is joining, so that it opens its NAT."""
    return _frame(OP_PEER, _peer(node, addr, candidates))


def _peer(node, addr, candidates):
    listed = list(candidates)[:MAX_CANDIDATES]
    return (struct.pack(">Q", node) + pack_candidate(addr[0], addr[1]) + bytes((len(listed),))
            + b"".join(pack_candidate(c.ip, c.port, c.kind) for c in listed))


def build_relayed(sender_node, inner):
    return _frame(OP_RELAYED, struct.pack(">Q", sender_node) + inner)


def build_list_reply(start=0):
    """An empty public session list; this server has one fixed room."""
    return _frame(OP_LIST_REPLY, struct.pack(">HHB", start, 0, 0))


def build_removed(token, node, kind=0, minutes=0, reason=""):
    return _frame(OP_REMOVED, token + token + struct.pack(">QBH", node, kind, minutes) + _lp(reason, 200))


class _Player:
    __slots__ = ("player", "node", "addr", "seen", "active", "relayed", "candidates", "name",
                 "in_room", "hosting", "verified")


class P2PServer:
    """One room. handle() takes a datagram and returns the datagrams to send.

    secret_for(player_hex) -> bytes | None returns the secret handed to that
    player's client. A player with a known secret is only accepted when signed.
    strict=True also refuses players that have no known secret.
    Not thread safe: call it from the UDP thread, or hold a lock.
    """

    TOKEN_WINDOW = 60.0      # a challenge token lives for one to two windows
    PLAYER_TIMEOUT = 45.0    # the client treats a joined world as lost after 45 s
    HOST_TIMEOUT = 20.0      # a host says HELLO every 8 s, or 2.5 s after a lost reply
    TAKEOVER_SILENCE = 6.0   # joined players hear from a live host about every 2 s
    NOMINEE_TIMEOUT = 30.0   # time a nominated player has to start hosting

    def __init__(self, code, name, secret_for=None, strict=False, max_players=64, key=None, log=None):
        if not valid_code(code):
            raise ValueError("room code must be 12 characters from the client's alphabet")
        self.code, self.name = code, name
        self.secret_for, self.strict = secret_for, strict
        self.max_players = max_players
        self.key = key or os.urandom(32)
        self.log = log or (lambda message: None)
        self.session_key, self.infohash = room_hashes(code)
        self.players = {}     # 8-byte player id -> _Player
        self.nodes = {}       # node id -> _Player
        self.addrs = {}       # (ip, port) -> _Player
        self.next_expire = 0.0
        self.host = None
        self.nominee = None
        self.nominee_until = 0.0

    # Tokens are derived, not stored. The previous server made a new random token
    # for each HELLO and kept only the last one, so two HELLOs in flight
    # invalidated each other's answer until the client gave up after 20.
    def _token(self, addr, window):
        message = f"{addr[0]}|{addr[1]}|{window}".encode()
        return hmac.new(self.key, message, hashlib.sha256).digest()[:16]

    def token_for(self, addr, now):
        return self._token(addr, int(now // self.TOKEN_WINDOW))

    def token_ok(self, token, addr, now):
        window = int(now // self.TOKEN_WINDOW)
        return any(hmac.compare_digest(token, self._token(addr, w)) for w in (window, window - 1))

    def handle(self, data, addr, now):
        if len(data) < 3 or data[0] != MAGIC or data[2] != VERSION:
            return []
        if now >= self.next_expire:      # relayed game traffic comes through here too
            self.next_expire = now + 0.5
            self._expire(now)
        handler = {OP_HELLO: self._hello, OP_LOOKUP: self._lookup, OP_RELAY: self._relay,
                   OP_LIST: self._list, OP_BYE: self._bye}.get(data[1])
        return handler(data, addr, now) if handler else []

    def remove(self, player_hex, kind=0, minutes=0, reason="", now=0.0):
        """Kick a player; returns the datagrams that tell its client."""
        entry = self.players.get(bytes.fromhex(player_hex))
        if not entry:
            return []
        self._drop(entry, "removed")
        return [(build_removed(self.token_for(entry.addr, now), entry.node, kind, minutes, reason), entry.addr)]

    def _drop(self, entry, why):
        if self.players.get(entry.player) is entry:
            del self.players[entry.player]
        if self.nodes.get(entry.node) is entry:
            del self.nodes[entry.node]
        if self.addrs.get(entry.addr) is entry:
            del self.addrs[entry.addr]
        if self.nominee is entry:
            self.nominee = None
        if self.host is entry:
            self.host = None
            self.log(f"[p2p] host {entry.player.hex()} left ({why})")

    def _expire(self, now):
        for entry in [e for e in self.players.values() if now - e.seen > self.PLAYER_TIMEOUT]:
            self._drop(entry, "timeout")
        if self.host and now - self.host.seen > self.HOST_TIMEOUT:
            self.log(f"[p2p] host {self.host.player.hex()} is silent")
            self.host = None
        if self.nominee and now > self.nominee_until:
            self.nominee = None

    def _hello(self, data, addr, now):
        hello = parse_hello(data)
        if not hello:
            return []
        token = self.token_for(addr, now)

        def challenge():
            return [(build_challenge(hello.nonce, token, addr, self.name, self.code, len(self.players)), addr)]

        if not self.token_ok(hello.token, addr, now):
            return challenge()
        secret = self.secret_for(hello.player.hex()) if self.secret_for else None
        verified = verify_hello(hello, data, secret) if secret else False
        if not verified and (secret or self.strict):
            self.log(f"[p2p] {addr[0]}:{addr[1]} player {hello.player.hex()} not verified "
                     f"(signed={bool(hello.flags & FLAG_SIGNED)}, known={bool(secret)})")
            return challenge()

        entry = self.players.get(hello.player)
        if entry and entry.node != hello.node:
            self._drop(entry, "reconnected")
            entry = None
        clash = self.nodes.get(hello.node)
        if clash and clash is not entry:
            return []
        if not entry:
            if len(self.players) >= self.max_players:
                return [(build_state(STATE_FULL, hello.nonce, token, addr, self.name, self.code, len(self.players)), addr)]
            entry = _Player()
            entry.player, entry.node, entry.addr = hello.player, hello.node, None
            entry.relayed = 0.0
            self.players[entry.player] = self.nodes[entry.node] = entry
            self.log(f"[p2p] player {hello.player.hex()} registered from {addr[0]}:{addr[1]} verified={verified}")
        if self.addrs.get(entry.addr) is entry:
            del self.addrs[entry.addr]
        self.addrs[addr] = entry
        entry.addr, entry.seen, entry.active, entry.verified = addr, now, now, verified
        entry.candidates, entry.name = hello.candidates, hello.name
        entry.in_room = hello.session_key == self.session_key
        entry.hosting = bool(entry.in_room and hello.flags & FLAG_HOSTING and hello.infohash == self.infohash)
        if entry.hosting and self.host and self.host is not entry and self._host_lost(entry, now):
            self.log(f"[p2p] host {self.host.player.hex()} stopped answering; the game moved the session")
            self.host = None
        if entry.hosting and self.host is None and self.nominee in (None, entry):
            self.host, self.nominee = entry, None
            self.log(f"[p2p] host is {entry.player.hex()}")
        elif self.host is entry and not entry.hosting:
            self.host = None
            self.log(f"[p2p] host {entry.player.hex()} stopped hosting")
        return [(build_welcome(hello.nonce, token, addr, self.name, self.code, len(self.players),
                               self.host.node if self.host else 0), addr)]

    def _host_lost(self, entry, now):
        # After a crash the game migrates to a joined player before HOST_TIMEOUT.
        # Believe it only if that player kept talking to a host that went quiet.
        quiet = now - self.host.active
        return quiet > self.TAKEOVER_SILENCE and entry.relayed > self.host.active

    def _lookup(self, data, addr, now):
        if len(data) < 39 or not self.token_ok(data[3:19], addr, now):
            return []
        infohash, entry = data[19:39], self.addrs.get(addr)
        if infohash != self.infohash or not entry:
            return []
        host = self.host
        if host and host is not entry:
            return [(build_lookup_reply(infohash, host.node, host.addr, host.candidates), addr),
                    (build_peer(entry.node, addr, entry.candidates), host.addr)]
        if not host and self.nominee is None:
            self.nominee, self.nominee_until = entry, now + self.NOMINEE_TIMEOUT
            self.log(f"[p2p] nominated {entry.player.hex()} as host")
        return [(build_lookup_reply(infohash, nominate=self.nominee is entry), addr)]

    def _relay(self, data, addr, now):
        inner = data[RELAY_HEADER:]
        if not inner or len(inner) > RELAY_INNER_MAX:
            return []
        sender = self.addrs.get(addr)
        target = self.nodes.get(struct.unpack(">Q", data[3:RELAY_HEADER])[0])
        if not sender:
            return []
        sender.active = sender.relayed = now
        if not target or target is sender:
            return []
        return [(build_relayed(sender.node, inner), target.addr)]

    def _list(self, data, addr, now):
        if len(data) < 19 or not self.token_ok(data[3:19], addr, now):
            return []
        start = struct.unpack(">H", data[19:21])[0] if len(data) >= 21 else 0
        return [(build_list_reply(start), addr)]

    def _bye(self, data, addr, now):
        entry = self.addrs.get(addr)
        if entry and len(data) >= 11 and struct.unpack(">Q", data[3:11])[0] == entry.node:
            self._drop(entry, "bye")
        return []


def solo_code(player_hex, salt=b""):
    """A room code of this player's own: 12 characters from the client's alphabet."""
    alphabet = sorted(CODE_ALPHABET)
    n = int.from_bytes(hashlib.sha256(b"nusabay-room|" + salt + player_hex.encode()).digest()[:8], "big")
    return "".join(alphabet[(n >> (5 * i)) & 31] for i in range(12))


class P2PRooms:
    """Many rooms behind one port. Each player is routed to the room `code_for`
    names for them, so every phone can host a room of its own: the engine then keeps
    the controls on, while the server, not GTA's netcode, shares players with each
    other (see sync.py). Same interface as P2PServer.
    """

    EMPTY_TTL = 120.0

    def __init__(self, code_for, name, secret_for=None, strict=False, max_players=64, log=None):
        self.code_for, self.name = code_for, name
        self.secret_for, self.strict, self.max_players = secret_for, strict, max_players
        self.key = os.urandom(32)          # one key, so a token is valid in every room
        self.log = log or (lambda message: None)
        self.rooms = {}                    # code -> P2PServer
        self.by_addr = {}                  # (ip, port) -> code
        self.empty_since = {}
        self.next_sweep = 0.0

    def room(self, code):
        r = self.rooms.get(code)
        if r is None:
            r = self.rooms[code] = P2PServer(code, self.name, self.secret_for, self.strict,
                                             self.max_players, key=self.key, log=self.log)
        return r

    @property
    def players(self):
        return {k: v for r in self.rooms.values() for k, v in r.players.items()}

    def handle(self, data, addr, now):
        if len(data) < 3 or data[0] != MAGIC or data[2] != VERSION:
            return []
        if now >= self.next_sweep:
            self.next_sweep = now + 5.0
            self._sweep(now)
        if data[1] == OP_HELLO:
            hello = parse_hello(data)
            if not hello:
                return []
            code = self.code_for(hello.player.hex())
            if not code or not valid_code(code):
                return []
            old = self.by_addr.get(addr)
            if old and old != code and old in self.rooms:
                entry = self.rooms[old].addrs.get(addr)
                if entry:
                    self.rooms[old]._drop(entry, "moved")
            self.by_addr[addr] = code
            return self.room(code).handle(data, addr, now)
        code = self.by_addr.get(addr)
        room = self.rooms.get(code) if code else None
        return room.handle(data, addr, now) if room else []

    def remove(self, player_hex, kind=0, minutes=0, reason="", now=0.0):
        out = []
        for r in self.rooms.values():
            out += r.remove(player_hex, kind, minutes, reason, now)
        return out

    def _sweep(self, now):
        for code, r in list(self.rooms.items()):
            r._expire(now)
            if r.players:
                self.empty_since.pop(code, None)
            elif now - self.empty_since.setdefault(code, now) > self.EMPTY_TTL:
                del self.rooms[code]
                self.empty_since.pop(code, None)
        live = {e.addr for r in self.rooms.values() for e in r.players.values()}
        for addr in [a for a, c in self.by_addr.items() if a not in live and c not in self.rooms]:
            del self.by_addr[addr]
