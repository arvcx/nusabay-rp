#!/usr/bin/env python3
"""Patch 5IVEIND IPA to point at your server and redesigned UI.
Usage: python3 patch_ipa.py <source.ipa> <output.ipa> <host> [http_port=80]
host <= 13 chars for resource manifest host (IPv4/short domain). Server must listen HTTP on port 80.
"""
import sys, zipfile, os, re, struct, plistlib
from pathlib import Path

HOST_MAX = 13

def write_cstr(buf, off, s, maxlen):
    b = s.encode()
    if len(b) > maxlen:
        raise SystemExit(f"string too long for slot at {hex(off)}: {s!r} ({len(b)}>{maxlen})")
    buf[off:off + len(b)] = b
    for i in range(off + len(b), off + maxlen):
        if buf[i] == 0:
            break
        buf[i] = 0

def set_cfstr_lengths(b, loc, newlen):
    """Update length fields of all __cfstring objects whose data pointer is loc."""
    for o in range(0x37aff8, 0x3a0758, 32):
        ptr = struct.unpack_from("<Q", b, o + 16)[0]
        if (ptr & 0xFFFFFFFFF) == loc:
            struct.pack_into("<Q", b, o + 24, newlen)

def patch_literal(b, old, new):
    i = bytes(b).find(old)
    if i < 0:
        return
    nb = new.encode()
    if len(nb) > len(old):
        raise SystemExit(f"replacement too long: {new}")
    b[i:i + len(nb)] = nb
    b[i + len(nb):i + len(old)] = b"\0" * (len(old) - len(nb))
    set_cfstr_lengths(b, i, len(nb))

def enc_b(src, dst):
    return struct.pack("<I", 0x14000000 | (((dst - src) >> 2) & 0x03FFFFFF))

def enc_bl(src, dst):
    return struct.pack("<I", 0x94000000 | (((dst - src) >> 2) & 0x03FFFFFF))

def enc_adrp(pc, dst, rd=0):
    diff = (dst >> 12) - (pc >> 12)
    imm = diff & 0x1FFFFF
    immlo = imm & 3
    immhi = (imm >> 2) & 0x7FFFF
    return struct.pack("<I", 0x90000000 | (immlo << 29) | (immhi << 5) | rd)

def patch_orientation_and_ui(b):
    # Call RequestOrientation before StartGameNow so normal game mode rotates to landscape.
    tramp = 0x35b980
    if b[0x230ce4:0x230ce8] != b"\xff\x83\x02\xd1":
        raise SystemExit("unexpected StartGameNow prologue")
    if any(b[tramp:tramp + 24]):
        raise SystemExit("orientation trampoline slot not empty")
    code = (struct.pack("<II", 0xA9BF7BFD, 0x910003FD) +
            enc_bl(tramp + 8, 0x2312c8) +
            struct.pack("<I", 0xA8C17BFD) +
            b[0x230ce4:0x230ce8] +
            enc_b(tramp + 20, 0x230ce8))
    b[tramp:tramp + len(code)] = code
    b[0x230ce4:0x230ce8] = enc_b(0x230ce4, tramp)
    # Ignore hardcoded old 5iveindroleplay.my.id:49625 spec comparison in pollRoleplayServer.
    if b[0xda4e8:0xda4ec] != bytes.fromhex("e81fc339"):
        raise SystemExit("unexpected pollRoleplayServer bytes")
    b[0xda4e8:0xda4ec] = enc_b(0xda4e8, 0xda634)
    # Keep old Roleplay sidebar row hidden even after layoutRows unhides rows.
    if b[0x1028a8:0x1028ac] != bytes.fromhex("010080d2"):
        raise SystemExit("unexpected layoutRows hide bytes")
    b[0x1028a8:0x1028ac] = bytes.fromhex("210080d2")  # mov x1, #1 (hidden=YES)
    # If P2P state isn't ready, continue using the patched server spec instead of blocking.
    if b[0xda63c:0xda640] != bytes.fromhex("01150054"):
        raise SystemExit("unexpected p2p status branch")
    b[0xda63c:0xda640] = b"\x1f\x20\x03\xd5"
    if b[0xda648:0xda64c] != bytes.fromhex("e8834439"):
        raise SystemExit("unexpected p2p confirm bytes")
    b[0xda648:0xda64c] = enc_b(0xda648, 0xda650)
    if b[0xda7c4:0xda7c8] != bytes.fromhex("e8bf4239"):
        raise SystemExit("unexpected p2p room bytes")
    b[0xda7c4:0xda7c8] = enc_b(0xda7c4, 0xda7dc)
    if b[0xda7f0:0xda7f4] != bytes.fromhex("c0130054"):
        raise SystemExit("unexpected poll verified branch")
    b[0xda7f0:0xda7f4] = enc_b(0xda7f0, 0xdaa68)  # launch once checks pass
    if b[0xd234c:0xd2350] != bytes.fromhex("f35c0036"):
        raise SystemExit("unexpected launch p2p confirm branch")
    b[0xd234c:0xd2350] = b"\x1f\x20\x03\xd5"  # don't retry loop when P2P not confirmed
    # Skip remaining P2P/account retry branches in launch: (already validated by server/API)
    for off, raw in ((0xd21f4, "a0670034"), (0xd2204, "286700b4"), (0xd2220, "486600b4"),
                     (0xd2270, "40630034"), (0xd22d0, "805f0034"), (0xd22f4, "205e00b4"),
                     (0xd2308, "805d0037"), (0xd2314, "215d0054")):
        if b[off:off + 4] != bytes.fromhex(raw):
            raise SystemExit(f"unexpected launch branch bytes at {hex(off)}")
        b[off:off + 4] = b"\x1f\x20\x03\xd5"
    if b[0xdaa6c:0xdaa70] != bytes.fromhex("e0630291"):
        raise SystemExit("unexpected p2p target arg bytes")
    b[0xdaa6c:0xdaa70] = struct.pack("<I", 0x9102c3e0)  # add x0, sp, #0xb0 (server spec)
    # GTA Online button -> roleplay/NusaBay page (tab 6 instead of 4).
    if b[0xcd0c4:0xcd0c8] != bytes.fromhex("82008052"):
        raise SystemExit("unexpected showOnline bytes")
    b[0xcd0c4:0xcd0c8] = enc_b(0xcd0c4, 0xda290)  # NusaBay row opens roleplay/login page
    # Hide the roleplay sidebar row (the 5IVE item) when buildRoleplay configures it.
    cave2 = 0x35ba00
    if any(b[cave2:cave2 + 40]):
        raise SystemExit("hide-row trampoline slot not empty")
    ldr_row = struct.pack("<I", 0xF9400000 | ((0x360 >> 3) << 10) | (20 << 5) | 0)
    code2 = (ldr_row +
             struct.pack("<I", 0x52800022) +                 # mov w2, #1
             enc_bl(cave2 + 8, 0x261ac0) +                   # objc_msgSend$setHidden:
             enc_adrp(cave2 + 12, 0x3c0000, 24) +            # adrp x24, #0x3c0000
             b[0xd619c:0xd61a0] +                            # ldr x0, [x24, #0x9f0]
             enc_b(cave2 + 20, 0xd61a0))
    b[cave2:cave2 + len(code2)] = code2
    b[0xd6198:0xd619c] = enc_b(0xd6198, cave2)

def patch_dylib(data, host, port, resource_host=None):
    resource_host = resource_host or host
    b = bytearray(data)
    origin = f"https://{host}"
    # URLs with literal hostnames; overwrite in-place, nul-terminate, and fix CFString lengths.
    api = f"{origin}/api/game-account"
    repls = [
        (b"https://5iveindroleplay.pages.dev/api/game-account/start", f"{origin}/start"),
        (b"https://5iveindroleplay.pages.dev/api/roleplay-access?action=callback", f"{origin}/cb"),
        (b"https://5iveind-roleplay-f8c1f2.abyte.my.id/api/game-account", api),
        (b"https://5iveind-roleplay-f8c1f2.abyte.my.id/log/v1?view=notifications", f"{origin}/log/v1?view=notifications"),
        (b"https://5iveind-roleplay-f8c1f2.abyte.my.id/log/v1", f"{origin}/log/v1"),
        (b"https://5iveind-roleplay-f8c1f2.abyte.my.id/issue/v1", f"{origin}/issue/v1"),
    ]
    for old, new in repls:
        i = bytes(b).find(old)
        if i < 0:
            print("warn: url not found", old.decode())
            continue
        if len(new.encode()) > len(old):
            raise SystemExit(f"server origin too long for {old.decode()}: {new}")
        nb = new.encode()
        b[i:i + len(nb)] = nb
        b[i + len(nb):i + len(old)] = b"\0" * (len(old) - len(nb))
        set_cfstr_lengths(b, i, len(nb))
    # Resource manifest strict URL check: scheme literal + s3 host + path stays /bkt-897391c7bde8bc4f/
    # Host slot is 13 bytes (s3.dahono.com). Port must be 80 because validator rejects explicit ports.
    # Keep shared CFSTR 'https' (cstring at 0x327c1c) intact; only replace the 13-byte host slot.
    old_host = b"\x00https\x00s3.dahono.com\x00X-Amz-Signature=\x00"
    i = bytes(b).find(old_host)
    if i < 0:
        raise SystemExit("resource host strings not found")
    if len(resource_host.encode()) > 13:
        raise SystemExit(f"resource host too long for resource host slot: {resource_host}")
    b[i + 7:i + 20] = resource_host.encode().ljust(13, b"\x00")
    # Accept http:// for resource manifest URLs: NOP the `cbz w0, #0xb3aa4` scheme check.
    if b[0xb37c8:0xb37cc] != b"\xe0\x16\x00\x34":
        raise SystemExit(f"unexpected resource scheme branch bytes: {b[0xb37c8:0xb37cc].hex()}")
    b[0xb37c8:0xb37cc] = b"\x1f\x20\x03\xd5"
    # Login URL validator expects host CFSTR 'discord.com'; relocate/rewrite it to our HTTPS host.
    hb = host.encode()
    slot = 0x35b930  # zero slack in __TEXT
    if any(b[slot:slot + len(hb) + 1]):
        raise SystemExit("host relocation slot not empty")
    b[slot:slot + len(hb) + 1] = hb + b"\x00"
    if struct.unpack_from("<Q", b, 0x384588)[0] != 0x00200000003198d2:
        raise SystemExit("unexpected discord.com CFString pointer")
    struct.pack_into("<Q", b, 0x384588, 0x0020000000000000 | slot)
    struct.pack_into("<Q", b, 0x384590, len(hb))
    # Roleplay server spec + label (port 49625 fixed by p2p_roleplay_server_spec).
    spec = f"{resource_host}:49625"
    old = b"5iveindroleplay.my.id:49625"
    i = bytes(b).find(old)
    if i < 0:
        raise SystemExit("roleplay server spec not found")
    if len(spec) > len(old):
        raise SystemExit(f"host too long for roleplay spec slot: {spec}")
    b[i:i + len(spec)] = spec.encode()
    b[i + len(spec):i + len(old)] = b"\0" * (len(old) - len(spec))
    patch_orientation_and_ui(b)
    # Sidebar/page branding: NusaBay replaces GTA Online labels.
    for old, new in ((b"Grand Theft Auto Online", "NusaBay"),
                     (b"GTA ONLINE", "NusaBay"),
                     (b"GTA Online", "NusaBay")):
        patch_literal(b, old, new)
    # Rebrand remaining visible 5IVEIND strings in dylib (same length: NusaBay).
    body = bytes(b).replace(b"5IVEIND", b"NusaBay")
    return patch_phone(body)

UI_DIR = Path(__file__).resolve().parent / "ui"

def patch_phone(data):
    """Rebuild the phone WebView CSS embedded in the dylib string, same length."""
    b = bytearray(data)
    a = data.find(b"<!doctype html>", 0x2df000)
    if a < 0 or b"#frame.phone" not in data[a:a + 40000]:
        return bytes(b)
    end = data.find(b"\x00", a)
    html = data[a:end]
    i, j = html.find(b"<style>") + 7, html.find(b"</style>")
    if i < 7 or j < i:
        return bytes(b)
    css = (UI_DIR / "phone.css").read_text().strip()
    old_len = j - i
    if len(css) > old_len:
        raise SystemExit(f"phone.css too long: {len(css)} > {old_len}")
    css = css + " " * (old_len - len(css))
    b[a + i:a + j] = css.encode()
    return bytes(b)

def patch_ui(root, host):
    # New portrait launch screen + shared game theme.
    rl = root / "Payload/GTAV.app/roleplay-loading"
    (rl / "config.js").write_text((UI_DIR / "config.js").read_text().replace("__HOST__", host))
    (rl / "index.html").write_text((UI_DIR / "loading.html").read_text().replace("__HOST__", host))
    (rl / "style.css").write_text((UI_DIR / "loading.css").read_text())
    (rl / "app.js").write_text((UI_DIR / "loading.js").read_text())
    (rl / "city" / "theme.css").write_text((UI_DIR / "theme.css").read_text())
    # Inject shared theme + rebrand game WebViews.
    city = rl / "city"
    for sub, depth in (("hud", "hud"), ("radio", "radio"), ("pause", "pause"),
                       ("inventory", "inventory"), ("arrival", "arrival")):
        p = city / depth / "index.html"
        if not p.exists():
            continue
        t = p.read_text()
        if "../theme.css" not in t:
            t = t.replace("</head>", '<link rel="stylesheet" href="../theme.css">\n</head>', 1)
        if sub == "hud":
            t = t.replace('<p class="servername1">5IVE</p>', '<p class="servername1">Nusa</p>')
            t = t.replace('<p class="servername2">IND</p>', '<p class="servername2">Bay</p>')
        if sub == "pause":
            t = t.replace('5IVE<span>IND</span> Roleplay', 'Nusa<span>Bay</span> Roleplay')
        t = t.replace("5IVEIND", "NusaBay").replace("5IVE", "Nusa").replace("IND</span> Roleplay", "Bay</span> Roleplay")
        p.write_text(t)
    # Rebrand text in launcher/localization and remaining city web assets.
    for p in list((root / "Payload/GTAV.app").glob("launcher_*.json")) + list(rl.rglob("*.html")) + list(rl.rglob("*.js")) + list(rl.rglob("*.css")):
        try:
            t = p.read_text()
        except Exception:
            continue
        t2 = t.replace("5IVEIND", "NusaBay").replace("5iveindroleplay.my.id:49625", f"{host}:49625")
        if t2 != t:
            p.write_text(t2)
    plist = root / "Payload/GTAV.app/Info.plist"
    if plist.exists():
        pl = plistlib.loads(plist.read_bytes())
        pl["CFBundleDisplayName"] = "NusaBay"
        pl["CFBundleName"] = "NusaBay"
        pl["CFBundleIdentifier"] = "com.nusabay.rp"
        for ut in pl.get("CFBundleURLTypes", []):
            if isinstance(ut.get("CFBundleURLName"), str):
                ut["CFBundleURLName"] = ut["CFBundleURLName"].replace("5IVEIND", "NusaBay").replace("Nusabay", "NusaBay")
        pl["NSAppTransportSecurity"] = {"NSAllowsArbitraryLoads": True}
        # Launch portrait; RequestOrientation rotates the game to landscape after Play.
        pl["UIInterfaceOrientation"] = "UIInterfaceOrientationPortrait"
        pl["UISupportedInterfaceOrientations"] = ["UIInterfaceOrientationPortrait",
            "UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"]
        pl["UISupportedInterfaceOrientations~ipad"] = ["UIInterfaceOrientationPortrait",
            "UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"]
        plist.write_bytes(plistlib.dumps(pl, fmt=plistlib.FMT_XML, sort_keys=False))

IDX_HTML = '''<!DOCTYPE html>
<html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Server Roleplay</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'">
<link rel="stylesheet" href="style.css"><script src="config.js"></script></head>
<body><div id="app" class="is-loading">
<div id="stage" class="stage"></div>
<div class="overlay"></div>
<header class="top"><div class="brand"><img class="brand__badge" id="badge" src="img/logo.png" alt=""><div class="brand__text"><span class="brand__name" id="brandName"></span><span class="server-pill">__HOST__</span></div></div></header>
<main class="hero"><p class="eyebrow" id="welcome"></p><h1 id="title"></h1><p id="tagline"></p>
<section class="tip" id="tip"><div class="tip__head"><span class="dot"></span><span id="tipTitle"></span><span id="tipCount"></span></div><p id="tipText"></p></section></main>
<aside class="caption"><span id="capIndex"></span><span id="capTitle"></span><span id="capSub"></span><div class="dots" id="dots"></div></aside>
<footer class="bottom"><div class="meta"><span id="status">Menyiapkan perjalanan</span><b><span id="pct">0</span>%</b></div><div class="bar"><i id="fill"></i></div><div class="credit" id="credit">© <span id="notice"></span></div></footer>
</div><script src="app.js"></script></body></html>'''

CFG_JS = '''window.KD_CONFIG = {
  brand: 'SERVER ROLEPLAY', welcome: 'Selamat datang', host: '__HOST__',
  slides: [
    {src:'img/1.jpg',caption:'Downtown',sub:'Pusat kota'},
    {src:'img/2.jpg',caption:'Strawberry',sub:'Kawasan warga'},
    {src:'img/3.jpg',caption:'Vespucci',sub:'Pesisir Los Santos'},
    {src:'img/4.jpg',caption:'Blaine County',sub:'Jalan bebas'},
  ],
  slideDuration: 6500, transitionDuration: 1200, tipTitle: 'Info server',
  tips: ['Server: __HOST__','Patuh roleplay, hormati warga lain.','Gunakan /help di kota untuk bantuan.','Laporan kendala lewat menu laporan.'],
  tipDuration: 7000
};'''

CSS = '''*{box-sizing:border-box;margin:0;padding:0}html,body,#app{width:100%;height:100%;overflow:hidden;background:#080b12;color:#f4f7ff;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.stage,.slide,.slide__img,.slide__streak,.overlay{position:absolute;inset:0}.slide__img{background-size:cover;background-position:center}.overlay{background:linear-gradient(180deg,rgba(4,7,14,.35),rgba(4,7,14,.82) 70%,#080b12);z-index:1}
.top,.hero,.caption,.bottom{position:relative;z-index:2}.top{position:absolute;top:max(22px,env(safe-area-inset-top));left:22px;right:22px;display:flex;justify-content:space-between;align-items:center}
.brand{display:flex;align-items:center;gap:12px}.brand__badge{width:40px;height:56px;object-fit:contain;border-radius:10px;background:rgba(255,255,255,.08)}
.brand__text{display:flex;flex-direction:column;gap:4px}.brand__name{font-size:15px;font-weight:800;letter-spacing:.16em}.server-pill{font-size:10px;letter-spacing:.08em;color:#8de8ff;background:rgba(70,190,255,.14);border:1px solid rgba(120,210,255,.35);padding:3px 8px;border-radius:999px;width:max-content}
.hero{position:absolute;left:22px;right:22px;bottom:170px}.eyebrow{font-size:13px;color:#8de8ff;letter-spacing:.2em;text-transform:uppercase;margin-bottom:10px}
h1{font-size:clamp(34px,9vw,64px);line-height:.96;letter-spacing:-.045em;text-transform:uppercase;max-width:11ch;margin-bottom:12px}
#tagline{font-size:15px;color:#b9c4d8;margin-bottom:20px}.tip{max-width:420px;background:rgba(13,20,34,.72);border:1px solid rgba(255,255,255,.1);backdrop-filter:blur(16px);border-radius:16px;padding:14px 16px}
.tip__head{display:flex;align-items:center;gap:8px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#9fb0c9;margin-bottom:8px}.tip__head .dot{width:7px;height:7px;border-radius:50%;background:#42e6a4;box-shadow:0 0 12px #42e6a4}
#tipCount{margin-left:auto}#tipText{font-size:14px;line-height:1.45;color:#e7edf8}.caption{position:absolute;right:22px;bottom:170px;text-align:right;font-size:12px;color:#c8d2e4;display:flex;flex-direction:column;gap:4px;align-items:flex-end}
#capIndex{font-size:11px;color:#8de8ff;letter-spacing:.14em}.caption .dots{display:flex;gap:5px;margin-top:8px}.dot{width:18px;height:3px;border-radius:2px;background:rgba(255,255,255,.25);overflow:hidden;display:block}.dot i{display:block;height:100%;width:0;background:#8de8ff}
.bottom{position:absolute;left:22px;right:22px;bottom:max(22px,env(safe-area-inset-bottom))}.meta{display:flex;justify-content:space-between;font-size:12px;color:#c1cce0;margin-bottom:10px}
.bar{height:5px;border-radius:99px;background:rgba(255,255,255,.14);overflow:hidden}.bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#42e6a4,#52a8ff);transition:width .35s}
.credit{font-size:10px;color:#72809a;margin-top:10px;letter-spacing:.08em}.is-loading .hero,.is-loading .caption{opacity:0;transform:translateY(12px);transition:.7s}.is-ready .hero,.is-ready .caption{opacity:1;transform:none}'''

def main():
    if len(sys.argv) < 4:
        raise SystemExit("usage: patch_ipa.py <source.ipa> <out.ipa> <host> [http_port=80]")
    src, dst, host = sys.argv[1], sys.argv[2], sys.argv[3]
    port = int(sys.argv[4]) if len(sys.argv) > 4 else 80
    resource_host = sys.argv[5] if len(sys.argv) > 5 else host
    if len(resource_host) > HOST_MAX:
        raise SystemExit(f"resource host {resource_host!r} exceeds {HOST_MAX} chars (s3.dahono.com string slot)")
    zin = zipfile.ZipFile(src)
    with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            data = zin.read(info.filename)
            name = info.filename
            if name.endswith("Frameworks/libgtacompat.dylib"):
                data = patch_dylib(data, host, port, resource_host)
            zout.writestr(info, data)
    import tempfile, shutil
    with tempfile.TemporaryDirectory() as td:
        with zipfile.ZipFile(dst) as z:
            z.extractall(td)
        patch_ui(Path(td), host)
        # rewrite zip preserving entries
        out2 = dst + ".tmp"
        with zipfile.ZipFile(out2, "w", zipfile.ZIP_DEFLATED) as z2:
            for p in sorted(Path(td).rglob("*")):
                if p.is_file():
                    z2.write(p, p.relative_to(td).as_posix())
        os.replace(out2, dst)
    print("patched", dst, "host", host, "port", port)

if __name__ == "__main__":
    main()
