# NusaBay RP — Agent Guide (monorepo)

Repo ini adalah sumber kebenaran utama untuk **NusaBay RP** (GTA V roleplay di iOS, FiveM/QBCore-like).
Dipakai untuk bekerja dari laptop lokal (Windows/macOS/Linux) — tidak lagi bergantung pada VPS dev lama.

> **Konfigurasi rahasia ikut disimpan di repo private ini.** `server/discord.json`, `server/accounts.json`,
> dan `server/store_config.json` (berisi `adminToken`) ada di dalam repo. Jangan jadikan repo ini public
> tanpa menghapus secret dari history terlebih dahulu.

## Peta monorepo

| Path | Isi | Keterangan |
|---|---|---|
| `client/` | App Expo/React Native (`com.nusabay.client`) + native module `NusaEngine` (Swift) | Pekerjaan UI/UX, login Discord, karakter, resource downloader |
| `client/AGENTS.md` | Panduan khusus Expo + hasil riset biner engine (offset `libgtacompat`/`GTA5Engine`) | Baca sebelum menyentuh offset atau Swift native |
| `client/DESIGN.md` | Desain launcher bergaya iOS (hitam, grup abu-abu, tombol utama putih, oranye hanya untuk tanda) | Aturan wajib UI RN |
| `server/` | Server Python 3 + Lua 5.4 (`server.py`, `db.py`, `gameplay.py`, `rp.py`, `admin_panel.py`, `store_api.py`, `lua_bridge.py`) | Server otoritatif (SQLite) |
| `server/resources/` | `qb-core`, `nusabay-core`, `roleplay-loading` (loading, city, HUD, phone, radio, admin, speedometer) | Semua UI in-game berbasis WebView |
| `server/tools/` | `gamedata_catalogue.py` (RPF7 → wear caps), `relay_stub.py` (UDP verb stub), `lua_compile_check.py`, e2e tests | Utilitas & test |
| `engine-bundle/` | `GTA5Engine.dylib` + `Frameworks/` (sudah termasuk `libgtacompat.dylib` ter-patch) + `Resources/` | Binary engine; juga tersedia di CDN `NusaBay-Engine-v21.zip` |
| `gta5data/` | Data tambahan GTA V (`common/shaders`) | Untuk riset / katalog drawable |
| `dl/`, `artifacts/` | IPA referensi (`5IVEIND-original.ipa`), IPA engine hasil repack (`NusaBay-RP-engine.ipa`), bundle server | Artefak besar (Git LFS) |
| `patch_ipa.py`, `repack_work.py` | Script patch IPA standalone lama & repack folder `work/` | Referensi jalur Wine standalone |
| `reports/` | Laporan RE & fitur (`roleplay-launch.md` §1–§12, `TODO-FIVEM-RP.md`) | Dokumentasi keputusan & bukti disassembly |

## Setup di laptop lokal

```bash
# 1. Install git-lfs dulu (https://git-lfs.com) — IPA, dylib, zip, rpf disimpan di LFS
git lfs install
git clone https://github.com/arvcx/nusabay-rp.git
cd nusabay-rp

# 2. Client (Node 22 disarankan)
cd client
npm ci --legacy-peer-deps
npx tsc --noEmit
npx expo export --platform ios --output-dir /tmp/export-check
cd ..

# 3. Server (Python 3.11+)
cd server
python3 -m py_compile *.py
for t in test_rp test_wardrobe test_movement test_life test_notify test_admin test_admin_gate test_spawn test_theme test_chat test_creator test_needs test_stores test_jobs test_zones test_sync test_p2p_wire test_pedlook; do
  python3 "$t.py" || exit 1
done
python3 tools/test_catalogue.py
python3 tools/clothes_pack_check.py --selftest
python3 tools/relay_stub.py --selftest
# Perlu binary `lua` (server/lua adalah build Linux x86_64). Di Windows/macOS gunakan WSL / luac 5.4.
```

Catatan lintas platform:
- `server/lua` adalah ELF Linux x86_64 — di macOS/Windows native tidak bisa dijalankan langsung.
  Server akan fallback ke `lua` dari PATH (`lua_bridge.py`). Gunakan WSL2 di Windows agar paling dekat dengan VPS.
- File `.ipa` dan `.zip` disimpan lewat Git LFS. Kalau `git clone` biasa tanpa LFS terinstall, yang terunduh hanya pointer teks.
  Jalankan `git lfs pull` setelah install `git-lfs`.

## Menjalankan server secara lokal

```bash
cd server
python3 server.py --host localhost --resource-host 127.0.0.1 --bind 0.0.0.0 --port 9000 \
  --udp-port 49625 --voice-port 49626 --max-players 64
curl -s http://127.0.0.1:9000/healthz   # harus {"status":"healthy","lua":true,"luaError":""}
```

Untuk login Discord di lokal, redirect URI OAuth harus cocok dengan yang diizinkan di Discord Developer Portal
(`server/discord.json` saat ini memakai `https://nusabayrp.growtopia.loc.cc/cb`). Login non-Discord hanya bisa dengan env
`NUSABAY_ALLOW_LOCAL_LOGIN=1`.

## Live deployment (VPS produksi)

- VPS: `13.55.183.221`, direktori `/opt/fiveind`, systemd unit `fiveind.service` (bind `127.0.0.1:9000`, di belakang Caddy/reverse proxy).
- Domain API publik: `https://nusabayrp.growtopia.loc.cc`
  - Admin console HTTP: `POST /api/store/admin/console` (header `X-Admin-Token`), body `{"command":"eval <lua>"}`.
  - Restart: `systemctl restart fiveind.service` (memutus sesi console handler; cek `/healthz` setelah ~9 detik).
  - Backup dulu ke `/opt/fiveind/backups/<stamp>/` sebelum menimpa file server.
- UI WebView juga bisa di-override tanpa restart: `POST /api/store/admin/ui/<app>` dengan `{"files":{"<rel>":{"encoding":"base64","content":"..."}}}`.
  Apps: `inventory`, `phone`, `radio`, `speedometer`, `admin`. Base file tetap disimpan di `server/resources/roleplay-loading/city/<app>/` supaya tahan lama.

## CI / Build IPA

Ada dua workflow di `.github/workflows/`:
1. `server-tests.yml` — jalan di `ubuntu-latest` setiap perubahan di `server/**`. Menjalankan py_compile, 15 suite Python, test katalog, dan Lua selftest.
2. `ios-ipa.yml` — jalan di `macos-15` setiap perubahan di `client/**` (atau manual `workflow_dispatch`).
   Menghasilkan `NusaBayClient-unsigned.ipa` → release `client-build-<run_number>` → upload ke R2 `NusaBayClient-unsigned.ipa`
   (jika secrets R2 diset di repo ini; kalau belum, tambahkan di GitHub → Settings → Secrets → Actions: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`, `R2_BUCKET`).

IPA client yang dihasilkan **belum di-sign** — install di iPhone harus lewat AltStore / Sideloadly / TrollStore / Esign.

## Status fitur RP (per build `845eb6f` / client build 40)

**Sudah jalan (server + client terhubung):**
- Login Discord wajib (guild `1561291084942942280`, role `warga` `1585375188378329283`).
- Buat karakter (maks 5 slot, validasi nama/tanggal/tinggi), pilih karakter (`/characters/:id/select`), hapus dengan konfirmasi.
- Sesi `/play` + lease: server membuat source, ticket, voice, Lua `PlayerLoaded`, dan mengirim `QBCore:Client:OnPlayerLoaded`.
- Engine launch dari RN: `MacwinViewController` + `StartGame` + `FIStartRoleplayHook` + `FIAccount beginGame:` + `online_begin_account` + `SetOnlineMode(3, NVSABAYRP001)` + `-skipLandingPage`.
- Konsistensi tampilan pemain: resource pack (`PACK_SPLIT_VERSION = "split-v4"`) + shader `metal-shaders.zip` diunduh dari server dengan ETag/revision check.
- Otoritas server: uang, job, inventory, kendaraan, telepon, pakaian/wardrobe (caps 15 slot), operasi wajah (`surgery`, `SURGERY_PRICE = 500`, 19 float, nonce), health/life (`/life` butuh `X-Session-Lease`).
- RP verb layer (`server/rp.py`): `police.arrest`, `medical.heal`, `police.call` (911), `crime.rob`, `crime.paid`, plus `player.role`. Semua lewat `do_action` (tidak ada mutasi SQL langsung).
  - Lua bridge: `QBCore.RP.*` (`server/resources/qb-core/server/rp.lua`) → op `rp` → `rp.normalize` → `rp.apply`.
  - UI warga: Tas → nama pemain / `i` → "Aksi warga · 911 / tangkap / rawat / rampok".
- Panel admin (`server/admin_panel.py` + `resources/roleplay-loading/city/admin/`): 15 verb `admin.*`, digate `is_admin_profile(prof)`. Dibuka lewat Tas → nama / `i` → "Panel admin" (tombol hanya muncul kalau `isAdmin` dari profil server).
  - Bisa di-edit sebagai HTML/CSS/JS tanpa build ulang IPA (override `/api/store/admin/ui/admin`).
- Notifikasi fan-out: broadcast (`target = -1`, disimpan sekali di ring global) dan target per-source, dikirim via `EventBus`, `/api/store/admin/notify`, atau Lua `sendNotification`. Banner in-game native UIKit saat engine jalan, `NoticeHost` RN saat di launcher.

**Keterbatasan yang masih terbuka (jangan diasumsikan sudah selesai):**
- **Spawn posisi (sudah server-authoritative, menunggu uji perangkat)**: client hanya mengirim **nama** spawn (`legion`/`alta`/`sandy`/`paleto`/`airport`/`garage`), tidak pernah x/y/z.
  - `server/server.py`: `resolve_spawn()` memvalidasi nama terhadap `SPAWN_POINTS` (nama tak dikenal → `DEFAULT_SPAWN = "legion"`), lalu `DB.create_character` menyimpan `position` asli + `metadata.spawn` (tidak lagi `{0,0,0}`).
  - Payload `/play` sekarang memuat `spawn`, `spawnPoint {x,y,z,h}`, `spawnLabel`.
  - Aksi baru `spawn.set` / `spawn.respawn` (divalidasi, diaudit, publish `nusabay:spawnSet`).
  - Native: `FIAccount.setArrivalIdentity(spawn)`. `FiveIndPublishCoordinates` (`0x218a7c`) hanya mengumumkan koordinat, **tidak** memindahkan ped. Di room pribadi ped muncul di LSIA, bukan Legion.
  - Titik kedatangan dipilih di layar buat karakter (`client/src/app/character-new.tsx`).
- **Input chat in-game**: parser command server (`execute_player_command`: `/me`, `/do`, `/try`, `/shout`, `/pm`, command admin) sudah lengkap dan `client/src/store.tsx` menerima `nusabay:chat`/`chat:addMessage`, dan HUD baru (`nusa-hud`) punya tombol chat yang mengirim `chat:message`. Belum diuji di HP.
- **Verifikasi di perangkat fisik**: belum diuji pada iPhone sungguhan untuk render panel admin/wardrobe/phone WebView, pergerakan ped, penerapan appearance, dan spawn point.
- **Wear catalogue**: `server/gamedata.json` masih `files: []` — caps memakai `WEAR_CAPS_DEFAULT` sampai `tools/gamedata_catalogue.py` dijalankan pada pohon data GTA V asli.
- **Admin panel rate limit**: belum ada throttle khusus per-admin di luar `ANTICHEAT.allow_event`.
- **Bergerak dan melihat pemain lain (server yang memegang posisi)**: setiap HP sekarang menjadi host ruang GTA miliknya sendiri (kode ruang per pemain dari `/play`), jadi kontrol tetap jalan tanpa HP lain. Pemain lain dikirim oleh server lewat UDP, bukan oleh netcode GTA; lihat "Server-owned player sync". Server sudah diuji dengan 300 dan 500 pemain palsu di laptop; kode Swift (`NusaWorld.swift`) belum dikompilasi dan belum diuji di HP.
- **Menu, pengaturan, dan zona dalam game**: sudah ditulis, belum diuji di HP; lihat `client/AGENTS.md` "In-game menu, settings and zones". Zona dibuat di `server/zones/` (format di `server/zones.py`).
- **`/admin` dan NPC (belum diuji di HP)**:
  - `/admin` di chat, khusus admin, membuka panel admin di atas HUD. Panel dimuat langsung dari server (`GET /api/game-account/ui/admin/...`, `Cache-Control: no-store`, file dari `ui_app_dir("admin")` termasuk override). Edit HTML/CSS/JS-nya terlihat begitu panel dibuka lagi, tanpa build atau restart. Panel bertanya lewat halaman induk (`adminCall`); hanya verb `admin.*` yang diteruskan, dan server memeriksa peran admin di setiap verb.
  - NPC: `npc_peds`, `npc_cars` (0..1) dan `npc_cops` (0/1). Bawaannya 0, jadi kota sepi seperti FiveM. Ubah dengan `set npc_peds 0.3` di konsol admin. Nilainya ikut di `/play`, `/sync/register`, dan setiap balasan `/hud`, jadi perubahan berlaku tanpa restart. `NusaWorld.applyAmbient` memanggil native density setiap frame.
- **Penampilan ala FiveM dan baju mod (belum diuji di HP)**:
  - Format penampilan baru `appearance.ped` memakai nomor component/prop GTA (`server/pedlook.py`), jadi pemain lain bisa memakaikannya ke ped. Aksi: `look.get`, `look.create` (gratis, sekali per karakter), `look.shop` (bayar hanya saat Simpan, cek jarak + nonce), `interact.open`.
  - Editor di HUD (`nusa-hud/editor.js`): tab Orang tua, Wajah, Kulit, Rambut, Riasan, Baju, Aksesoris; kamera wajah/badan/kaki; geser untuk memutar karakter. Warga baru otomatis masuk editor, menggantikan editor bawaan engine.
  - Tombol melayang yang ditahan 600 ms (`nusa-hud/interact.js`) di titik dari `server/interact.py` (toko baju, barber, klinik operasi). Koordinat diambil dari config FiveM umum dan perlu dicek di HP.
  - Pack baju: mod kind `clothing` dengan file `dlc.rpf`, dipasang ke `live/mods/<id>/dlc.rpf`. File `.rpf` atau di atas 8 MB diunduh lewat downloader native dan dilayani server secara streaming (Range). Item khusus job ditulis di `meta.jobs`. Cek pack dulu dengan `python tools/clothes_pack_check.py dlc.rpf`.
  - Belum dibuktikan: engine benar-benar memuat pack add-on dalam mode kota, urutan pack tetap (nomor item add-on bisa bergeser kalau daftar pack berubah), dan `SET_PLAYER_MODEL` di mode roleplay.
- **Bahasa**: pilihan Indonesia/Inggris berlaku untuk HUD dan menu dalam game, belum untuk launcher.
- Tidak ada push notification (APNs); semua notifikasi in-app.

## Referensi eksternal

- **Mugoat** (`iOSVNNews/mugoat`) — **referensi format wire saja, bukan basis kode.** Lisensi GPL-3.0, tidak ada bridge yang bisa dipakai ulang.
  Wire diimplementasikan ulang dari layout field (`MAGIC 0x47`, tabel verb `HELLO..PAID` di `server/tools/relay_stub.py`). Jangan menyalin kode GPL ke repo ini.
- Laporan lengkap disassembly, kontrak `FICityWeb`, wardrobe, surgery, RP layer, dan panel admin: `reports/roleplay-launch.md`.
- Peta lengkap `libgtacompat.dylib` (82 kelas ObjC, 127 export `FiveInd*`, 205 export `compat_*`, 2176 stub `objc_msgSend`, teknik xref lewat `__objc_stubs`, hook spawn/koordinat): `reports/libgtacompat-map.md`.

---

# Catatan riset biner & Expo (dari client/AGENTS.md)
## NusaBay native engine research notes (5IVEIND / VPROT)

Engine runtime is embedded in `ios` build from R2 `NusaBay-Engine.zip` and accessed via `modules/nusa-engine/ios/NusaEngineModule.swift`. All `compat` offsets below are direct offsets from `libgtacompat.dylib` base unless noted; engine offsets are from `GTA5Engine.dylib` base (`__TEXT` vmaddr 0x100000000, file offset 0 relative to base).

### Engine loading / boot
- `GTA5Engine.dylib` is the original `GTA5` MH_EXECUTE converted with LIEF: remove `LC_MAIN`/`LC_LOAD_DYLINKER`/`LC_CODE_SIGNATURE`, add `LC_ID_DYLIB @rpath/GTA5Engine.dylib`.
- `GTA5Engine.dylib +0x4624` `CloseHandle`: NOP (`1f2003d5`).
- Engine `main()` at `GTA5Engine.dylib +0x453c`; engine base found via `dlsym(GTA5Engine, "opus_decode")` + `dladdr`.
- **Critical:** `dlopen` and engine `main()` must run on the same thread (C++ global ctors populate rage TLS allocator pointers; otherwise crash in `rage::sysThreadRegistry::RegisterThread` at `+0x1bbc8d8`).
- `libgtacompat.dylib` base found via `dlsym(RTLD_DEFAULT, "compat_GetMetalLayer")` + `dladdr`.
- `libgtacompat` patches in `engine-bundle/Frameworks/libgtacompat.dylib`:
  - `+0x235c78`: NOP `UIApplicationMain` (`1f2003d5`)
  - `+0x235c8c`: `bl pause` (`0x2558b0`) (`097f0094`)
  - `+0x235c90`: `b +0x235c8c` (`ffffff17`) park loop; keeps GTA5 `main()` stack/WinMain args alive.
  - `compat_RunMainEventLoop` is at `+0x2404c8`.
- `StartGame` at `libgtacompat +0x233ae0`; `StartGameNow` at `+0x230ce4`; `RequestOrientation` at `+0x2312c8`; compat engine thread handle at `compat +0x44ef30`, callback at `compat +0x44eb80`; `compat_GetMetalLayer` export is used for base lookup.
- Native logs: `Documents/nusabay-engine.log`, `Documents/Logs/nusabay-engine.log`, and POST each line to `<apiBase>/log/v1` (`mode: NusaEngine`, event `nusa-engine`); server logs `/opt/fiveind/nusabay.log`.

### Roleplay activation (5IVEIND mode)
- `FiveIndRoleplayModRoot` = `compat +0xae0c8` returns `s_rpRoot` at `compat +0x444e60`.
- Normal writer `-[FIResourceInstall activate]` at `compat +0xaf060`; `s_rpMounted` `+0x444e00`, `s_rpSignature` `+0x444e08`, `s_rpMustangMounted` `+0x444e68`.
- `FIStartRoleplayHook` at `compat +0x16d8bc`; `s_roleplayHandle` at `compat +0x4453e0`; `compat_RoleplayAddon` at `+0x16d834`; `FiveIndIsRoleplayActive` at `+0x70098` (requires `[FIAccount shared].playingID.length != 0`, which reads account dict `@"discord"`).
- Required roleplay root layout: `<AppSupport>/5rp3/live` (absolute path in `s_rpRoot`), with:
  - `live/mods/` directory
  - `live/scripthook/mod.json` (`kind == "scripthook"`), `live/scripthook/scripts/{NativeUI.dll,LemonUI.SHVDN3.dll}`, `live/scripthook/dotnet/{System.Private.CoreLib.dll,PostHook.DotNet.dll,SHVDN.Core.dll,ScriptHookVDotNet2.dll,ScriptHookVDotNet3.dll,System.Runtime.dll,netstandard.dll}` (all 10 required files, >=16B; mod.json <= 64KB)
  - `<AppSupport>/5rp3/hook-recovery/`
  - Frameworks: `ScriptHookV.dylib`, `libmonosgen-2.0.dylib`, `libcorlib-aot.dylib` nonzero in `Bundle.main.privateFrameworksPath`.
- RN resource packs extract to `Documents/Rockstar Games/GTA V` (`mod.json`, `scripts/`, `dotnet/`, `resource.lua`, etc.). Native `prepareRoleplayLayout()` mirrors `mod.json` + `scripts/` + `dotnet/` into `AppSupport/5rp3/live/scripthook/` on launch and creates `mods/` + `hook-recovery/`.
- Original launch order: `FIResourceInstall activate` → `FIStartRoleplayHook` → `online_set_mods_signature` (`+0x1811b8`, NULL -> `"0:00000000"`) → `compat_SetOnlineMode(3, target)` (`+0x175668`, target NULL safe) → `-[FIAccount beginGame:]` (`+0x69210`, class methods: `+[FIAccount shared]` at `+0x5fa50`) → `online_begin_account(discordCString, displayNameCString)` (`+0x177a9c`; parses first arg decimal with strtoull, stores at `+0x445e40`).
- `-[FIAccount beginGame:]` consumes reply keys: `profile.discord`, `profile.name`, `player`, `token`, `lease`, `progress.character.name`, `progress.character.identity.first/last`, `progress.roleplayName`. It stores a 5-key dict at `FIAccount +0x20` (`discord`, `player`, `name`, `token`, `lease`). `playingID` at `+0x63bb4`, `playingDisplayName` at `+0x63f90`.
- `NSUserDefaults` key `"verticalMode"` read by `StartGame`; `online_begin_account` / `SetOnlineMode` use mutex at `+0x445598`; `s_modsSignature` at `+0x446810`; `s_joinTarget` at `+0x445568`; online mode global at `+0x3c59d8`.
- `Documents/Rockstar Games/GTA V/` is `UserDir()` (macport.ini, settings.xml, pc_settings.bin); `Documents/GTAV/commandline.txt` is `CmdPath()` (`+0x9f834` -> `compat::DataDir` `+0x1a501c` / `InitPaths` `+0x1a5088` searching `GTA5_DATA_DIR`, `$HOME/Documents/GTAV`, executable dir, `../Resources/GTAData`, validating `common.rpf`).
- Display calibration: `CDisplayCalibration::ShouldActivateAtStartup` at engine `+0x89ef64`; flags `-nodisplaycalibration` / `-unattended` force skip; profile setting `0xd5` if unflagged. Native launch ensures `-skipLandingPage`, `-nodisplaycalibration`, `-unattended` in `Documents/GTAV/commandline.txt`.

### HUD / touch overlay (5IVEIND buttons)
- RN host never runs libgtacompat's `MacwinSceneDelegate`, so `s_window`/`s_panel`/`TCOverlay` are not created by original scene lifecycle.
- `MacwinViewController -loadView` at `+0x22fd18` sets `s_view` (`compat +0x44e8d0`) and `s_root` (`+0x44e8d8`).
- Scene delegate setup: `s_window` (`+0x44e8c8`), `hudpanel_create(s_root, s_view.layer)` at `+0x80714` -> `s_panel` (`+0x44e8e0`, initially `setHidden:YES` via `objc_msgSend$setHidden:` thunk at `+0x261ac0`), `touchpad_attach(s_root)` at `+0x218be0` -> `TCOverlay` (`+0x44c310`).
- `hudpanel_create` caches its own static at `compat +0x410908`; scene global `s_panel` is `+0x44e8e0`.
- Touch pending globals: features `+0x44e5e8`, context `+0x44e5ec`, prompts `+0x44e5d8`, softkey `+0x44e5e0`/`+0x44e5f0`, controller `+0x44e5f4`.
- `compat_SetTouchFeatures` `+0x21b59c`, `compat_SetTouchPrompts` `+0x21bc30`, `compat_SetTouchSoftKey` `+0x21bb58`, `compat_SetTouchContext` `+0x21b51c`; `-setFeatures:` `+0x1dc6c8`, `-setContext:` `+0x1dc664`.
- Native `setupWindowAndHud()` sets `s_window` to RN key window, creates hidden HUD panel, writes default feature mask `0x8001B800` into `s_pendingFeatures`, and calls `touchpad_attach(s_root)` + `compat_SetTouchFeatures`. Feature bits known from TCOverlay defs: `0x800` ability, `0x1000` detonate, `0x2000` enter, `0x8000` melee hide, `0x10000` flashlight, `0x80000000` use. Adjust mask if buttons missing/extra.
- `TCOverlay` / HUD classes exist in libgtacompat: `MPHudPanel` (`0x3c24f0`), `FIWalkPanel` (`0x3c2d10`), `FIPlayHUD` (`0x3c2130`), `FIHandset` `+0x1e8d94` (`FiveIndOpenPhone`), `FIShowHandset` `+0x218cc4` (phone gated by `FIAccount playingID`).

### Anti-tamper art check (fixed build 18 crash)
- Build 17 exited ~24.6 s after launch right after log `[macport] pictures: 31 checked: this copy was altered`, with no crash report. Cause: engine main at `GTA5Engine.dylib +0x492a8` calls `compat_ArtOk` (`libgtacompat +0x166fe8` via GOT `0x1027549c8`) and at `+0x492ac` (`cbz w0`) calls `_exit(0)` (stub `0x10242ff4c` -> `__exit`/`_exit` at GOT `0x102755138`) when it returns 0.
- `compat_ArtOk` checks 33 app-root images (`boot-logo-*.webp`, `launcher-*`, `radio-logos.png`, `AppIcon*`, `Assets.car`) in a table at `compat +0x2d15b6` (65-byte entries: len, XOR-padded name with key `compat +0x2d1420`, 16-byte expected digest). It hashes `name + NUL + file bytes` with HMAC-SHA256 using key `compat +0x2d1576` XOR `+0x2d1596[(3+5*i)&31]` (`k32 = 91a1e978bf2050f3dea4d734f4f9ff00fbe550b6ec23b875cb0c5b7d90e748a7`) and compares first 16 bytes. 2 entries are absent in original IPA (`launcher-roleplay-bg.jpg`, `launcher-roleplay-logo.png`), so 31 are checked. NusaBay/Expo replaces `Assets.car`, `AppIcon60x60@2x.png`, `AppIcon76x76@2x~ipad.png`, so the check always fails on a rebranded build.
- Fix: patch `libgtacompat.dylib +0x166fe8` to `mov w0,#1; ret` (`20 00 80 52 c0 03 5f d6`), embedded via `NusaBay-Engine.zip` on R2. Engine then skips the exit branch and continues from `+0x492b0`. (Engine only caller of ArtOk is `+0x492a8`; compat launcher also reads it at `+0xd24b4`.)
- **Build 19/20 spawn crash root cause (fixed build 21):** those IPAs were built from a stale R2 engine zip whose `libgtacompat.dylib` still had the original ArtOk prologue (`e81600f0081541f9` at `+0x166fe8`, no `0x35ba20` helper, UI call sites still `bl 0x25ca00`). Device log again ended at `[macport] pictures: 31 checked: this copy was altered` right after spawn (`player mp_m_freemode_01 ...`), then silent `_exit(0)` at engine `+0x492ac`; no crash file because intentional exit. The ArtOk patch removes the whole `dispatch_once` block (`___compat_ArtOk_block_invoke` at `compat +0x167018`, `s_ok` at `+0x3c5878`, `once` at `+0x445228`), so the scanner/print at `+0x167340` (format `+0x32f96c`, suffix `": this copy was altered"` at `+0x32f98e`) never runs. The workflow now downloads `NusaBay-Engine-v21.zip` and asserts the ArtOk, helper, and 12-call redirect patch bytes before building.

### Streamed HTML/CSS/JS UI (roleplay-loading)
- `libgtacompat` loads all `roleplay-loading/...` WebViews/JS/RPF via `[NSBundle mainBundle]` at 12 call sites (originally `bl 0x25ca00`). Patched `libgtacompat.dylib`: added 76-byte helper at `0x35ba20` that returns `[NSBundle bundleWithPath:@(s_rpRoot)]` (`char **` global `0x444e60`, set by NusaEngine to `<AppSupport>/5rp3/live`) and falls back to mainBundle; all 12 call sites now `bl 0x35ba20` (`0x34eb0`, `0x6f83c`, `0x1633cc`, `0x163a30`, `0x1a96e8`, `0x1aa1b8`, `0x1f00c0`, `0x1fcec8`, `0x20da0c`, `0x2153f8`, `0x220a24`, `0x22ab80`).
- `NusaEngineModule.prepareStreamedUi()` creates `<live>/Info.plist` (so `bundleWithPath:` is a valid bundle and `resourceURL` = `<live>`) and `<live>/roleplay-loading/`; seeds bundle `roleplay-loading/` once per bundle mtime/version via `.nusabay-seed-version`, then overlays files from `Documents/Rockstar Games/GTA V/roleplay-loading/` (server resource pack, extracted by RN `resources.ts`).
- Build 20+: full `roleplay-loading/` (587 files, 28 MB) is removed from the engine bundle and streamed as a full tree in server `resources/roleplay-loading/`; RN extracts it to `Documents/Rockstar Games/GTA V/roleplay-loading/` on resource revision change (resource pack ~26 MB), native overlays into `live/roleplay-loading/` before launch (skips unchanged files by size+mtime), and engine reads live via the helper above. `prepareStreamedUi` still seeds from bundle if present for fallback. Initial download requires network before Play; phone handset HTML remains embedded in libgtacompat.
- Server `resources/roleplay-loading/` holds editable text overrides (`.html/.css/.js/.json/.svg`); `pack_bytes()` includes them automatically and `current_revision()` changes when files change, so app reconnect/relaunch downloads updated UI with no IPA rebuild. Phone handset HTML is still embedded in libgtacompat; external WebViews `arrival/hud/inventory/pause/radio/clip/loading` + street map are streamable.

### Streamed engine shader pack + separate server packs (slim IPA build 21+)
- `metal_shaders.pack` (60 MB) is no longer in the engine bundle/IPA. Server stores `metal-shaders.zip` (42.65 MB) at `/opt/fiveind/metal-shaders.zip`; `server.py` exposes it as a third manifest pack (`kind: engine`, key `metal-shaders.zip`, id `nusabay-metal-shaders-ios-v1`), revision and ETag derive from cached file metadata (`_file_meta`), `/bkt-897391c7bde8bc4f/metal-shaders.zip` serves it. Client extracts it to `Documents/Rockstar Games/GTA V/metal_shaders.pack`; `NusaEngineModule.prepareStreamedUi()` sets `MACPORT_METAL_PACK` env var to that absolute path before engine loads (engine reads getenv at `GTA5Engine.dylib +0x23c1928`; non-empty path with `/` is opened directly).
- `resources.ts` `installManifest(..., force)` now skips any pack whose `etag` + `bytes` match the saved state, so fixing/changing small text UI does not redownload 42 MB shader or unchanged 26 MB UI pack. `force` reinstall still downloads all.
- Engine shader env logic at `GTA5Engine.dylib +0x23c1928`: reads `getenv("MACPORT_METAL_PACK")`; `"0"` disables pack, value containing `/` is used directly as path via `snprintf(buf, 0x400, "%s", env)` at `+0x23c19a4`, then opened at `+0x23c1bf0` (header `GPSH` check). So absolute Documents path works.

### Dropped `libcorlib-full.dylib` (build 21+, IPA ~57 MB)
- `libcorlib-full.dylib` (55.7 MB raw / 12.2 MB compressed) is omitted from engine bundle/IPA; `libcorlib-aot.dylib` (467 KB) + `libmonosgen-2.0.dylib` + `ScriptHookV.dylib` remain. `libgtacompat` only requires `libcorlib-aot` in its add-on check.
- `ScriptHookV.dylib` loader function starts at `+0x100b0`. Framework dir `%s` comes from compat's `FIStartRoleplayHook` UI struct `ui+0x20` (`macport_addon_roleplay` exported at `+0x4568`; string refs corrected: `loading the precompiled CoreLib` `+0xc14e2`, `%s/libcorlib-full.dylib` `+0xc1502`, `%s/libcorlib-aot.dylib` `+0xc151a`, module symbol `+0xc1531`).
- At `+0x10758` builds full path; `cbz w22` skips full if `<root>/posthook/no-full-aot` exists (checked `+0x102a4`); `dlopen(full, 0xa)` at `+0x1077c`, on failure falls to `+0x10820` which builds aot path and dlopens it. Both validate `mono_aot_module_System_Private_CoreLib_info` format `0xb9` (185) and call `mono_aot_register_module`. Full branch additionally registers 7 System.* modules and writes `<root>/posthook/full-aot-trying`; AOT branch skips them, logs `[net] precompiled CoreLib registered (for the interpreter)`. `mono_jit_set_aot_mode(5)` is unconditional; missing full only loses precompiled CoreLib/extra modules (interpreter fallback).
- Crash-recovery markers under `<root>/posthook/`: `no-full-aot`, `full-aot-trying`, `dotnet-failed-5`. Omitting full is the intended fallback path; no env redirect exists (`%s` is `ui+0x20`; could patch host path if ever needed). Only app `_CodeSignature/CodeResources` listed the old file, so unsigned IPA repack is clean.

### React Native UI rework (build 22)
- Current design contract is `client/DESIGN.md` (iOS look: black page, grey groups, system type, white main action, orange only as a mark). The "Night-Drive Cockpit" notes below describe build 22 and are history.
- `src/theme.ts` holds surface/semantic tokens + `MONO` (Menlo/monospace); `src/ui.tsx` is the shared kit: slow `Ambience` drift, `Reveal` stagger, `StatusDot`, spring-press `Button`, focus-state `Field`, animated `SliderRow`, and `useReducedMotion` (honors iOS/Android reduce-motion via `AccessibilityInfo`).
- Home: big breathing-glow `PlayButton` as single focal point, 2x2 metric tiles, vertical `01–05` command menu; Settings: sticky horizontal tab rail with fading sheet, slider fill animation; `DownloadOverlay`: spring entrance, shimmer progress bar, 2x2 transfer tiles; native stack uses `slide_from_right` + minimal back button. No new npm dependencies; opacity/transform animations use `useNativeDriver`.
- Smoke-tested with `npx tsc --noEmit` and `npx expo export --platform ios` (bundles 1193 modules / 2.9 MB hbc).

### Launcher art assets dropped (next build, IPA ~51 MB)
- Removed all 25 `Resources/launcher-*` files (launcher card/hero/logo/icon images + `launcher-gta6-save.sav`, ~5.9 MB compressed) from the engine bundle; NusaBay boots straight into roleplay and `compat_ArtOk` is bypassed, so the original GTA V/Online/GTA6 launcher menu art is unused.
- Kept `Resources/launcher_*.json` (`launcher_id.json`, `launcher_zh-Hans.json`, `launcher_template.json`) because engine l10n reads `launcher_id.json` at boot (`[l10n] launcher_id.json` in run.log). R2 `NusaBay-Engine-v21.zip` / `NusaBay-Engine.zip` rebuilt at 39,461,340 bytes; workflow now asserts `launcher_id.json` exists and no `launcher-*` file remains. Build deferred until next bug/fix batch (user request).

## NusaBay app state, session, Discord gate & research archive

- Project map: client `/root/5iveind/client`, server `/root/5iveind/server`, engine bundle `/root/5iveind/engine-bundle`, landing + research archive `/root/nusabay-app` (see `/root/nusabay-app/AGENTS.md`).
- Original 5IVEIND has two session layers: (1) RP account/lease on its server (`/start`, `/presence`, `/city`, `/life`, `/phone`, `/progress`; `FIAccount playingID`; `endGameWithMessage:` sets session lock `0x41083c`), and (2) GTA Online P2P room (12-char code + optional password; Bonjour `_gtavmp._udp`, DHT, or UDP 49625 community server). NusaBay bypasses the original launcher, rebrands `libgtacompat` to `https://nusabayrp.growtopia.loc.cc/api/game-account` + host `13.55.183.221:49625`, and injects `FIAccount beginGame:` + `compat_SetOnlineMode(3, NVSABAYRP001)` + `compat_OnlineSetSessionInfo("made=1\nhost=1\nstate=session\ninvite=1\nrphost=...")`.
- Discord login is mandatory in the RN client: guild `1561291084942942280` (invite `https://discord.gg/hkQ7gGzcyA`), role `1585375188378329283` (`warga`). OAuth scope includes `guilds.members.read`; server checks `/users/@me/guilds/{guild}/member`. `/api/game-account/exchange` is blocked unless `NUSABAY_ALLOW_LOCAL_LOGIN=1`. Fill `server/discord.json` (or env) with `client_id`/`client_secret` before real login; redirect URI `https://nusabayrp.growtopia.loc.cc/cb`.
- Server-driven notifications: Python `send_notification(...)` / Lua `sendNotification(...)` publish `nusabay:notification`; RN `NoticeHost` handles pre-game, native UIKit banner in `NusaEngineModule.swift` handles in-engine. Admin `POST /api/store/admin/notify` + `/notify`.
- Build checklist: commit `scripts/patch-p2p-target.py` (untracked, called by `.github/workflows/ios-ipa.yml`) and the workflow change; `npx tsc --noEmit`, `npx expo export --platform ios`, server py_compile + `test_movement.py` + `test_wardrobe.py` + Lua prelude check.
- Research archive (from `/tmp`, cleaned to save VPS): `/root/nusabay-app/research/` (`reversed/`, `reports/`, `binary/`, `analysis/`, `tools/`).

### Shared room on UDP 49625 (GTA's own room; one per player since `p2p_solo`)
- Wire format and room logic: `server/p2p_wire.py`, tested by `server/test_p2p_wire.py` with packets recorded from `libgtacompat` itself.
- `/play` returns `p2pServer`, `p2pPlayer` (16 hex), `p2pSecret` (the session ticket) only while `p2p_join` is on, which is the default. Alone in a private room the engine keeps every control but pause disabled, so players cannot move. If the room does not answer within 20 s the app stops the launch and says so. `set p2p_join 0` in `server/nusabay.cfg` or the admin console turns it off; it applies to the next `/play`.
- `NusaEngineModule.connectSharedRoom` follows the original launcher: `p2p_account_relay(server, player, secret)` (`compat +0x189a3c`), then poll `p2p_server_view()` (`+0x189e74`) before StartGame. The first view starts the P2P thread (`Loop` `+0x190c2c`); otherwise it only starts ~20 s after StartGame, after the single `compat_P2pJoin` (`+0x18c8f4`) attempt.
- `compat_P2pJoin` returns 0 ("Izin masuk kota tidak berlaku") unless the room code matches, byte `+0x44704d` is 1 and u32 `+0x446e48` is 3. Without that within 10 s the app clears the account and hosts a private room.
- The server name must be at least 23 characters, or the engine never sends HELLO (`+0x19bfe0`).
- Checked in an ARM64 emulator, not on a phone yet: first player nominated as host, second player joins.
- `p2p_solo` (default 1): `server/p2p_wire.py` `P2PRooms` gives every player a room of its own (`solo_code(player)`), and `/play` returns that code as `sessionCode`. Each phone is nominated host of its own room, which keeps its controls on. `set p2p_solo 0` goes back to one shared room (`NVSABAYRP001`), which GTA caps at 32 and runs on one phone.

### Server-owned player sync (how phones see each other)
- Server: `server/sync.py` (wire format in its docstring, magic `NVS1`), on the voice UDP port (49626). Tests: `server/test_sync.py`. Load tool: `server/tools/sync_load.py` (local test server only).
- The phone sends its state about 10 times a second: position, heading, speed, state bits, vehicle model, seat, health, armour. The server checks every sample (numbers, map bounds, speed on foot / swimming / in a car, fall and climb speed, order, at most 40 a second), keeps the last good one, feeds it to voice/shops/jobs (`VOICE.players` `position` + `live_at`), and answers a refused sample with a correction. Every fifth refusal raises an anti-cheat flag (`sync`); good samples wear the count down.
- Jumps the server allows: the arrival (first 120 s, the waiting room is hidden and never shown), 30 s after death (the game respawns at a hospital), and every `_set_position` (spawn, respawn, admin tp).
- Every `sync_hz` (10) the server sends each phone the `sync_cap` (32) nearest players within `sync_radius` (400 m), from a 200 m grid. `POST /api/game-account/sync/register` gives the UDP token; `GET /api/game-account/sync/look/<source>` gives a player's model and creator data.
- Measured on the dev laptop (Windows, Python 3.13, local loopback, no Lua, no `/hud` traffic): 300 players at 10 Hz, 90,000 of 90,000 samples accepted, 10 snapshots a second each, snapshot age median 60 ms, server about 31% of one core and 89 MB. 500 players: 99% accepted (the rest were bursts closer than 25 ms), about 73% of one core and 132 MB. Not yet measured on the VPS.
- Phone: `client/modules/nusa-engine/ios/NusaWorld.swift`, started from `attachHudOverlay`. It registers itself with the play session's token and lease, registers a ScriptHookV script (natives only run inside one: `[shv] a native was called outside a script`), sends its own state from that script, and draws each nearby player as a mission ped with a map blip, 150 ms behind with interpolation. Drivers get a local copy of their car; passengers are hidden. After three corrections within 2 s the phone moves its own ped back. Clothes of other players are not applied yet: the server keeps `wear` in libgtacompat's slot numbers, which still need mapping to GTA component ids.
- Not compiled or tested on a phone yet. Native hashes are the standard ScriptHookV ones; a wrong one shows in the engine log as `[shv] native ... isn't available in this build`.
