This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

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

### Shared room on UDP 49625 (how phones see each other)
- Wire format and room logic: `server/p2p_wire.py`, tested by `server/test_p2p_wire.py` with packets recorded from `libgtacompat` itself.
- `/play` returns `p2pServer`, `p2pPlayer` (16 hex), `p2pSecret` (the session ticket) only while `p2p_join` is on, which is the default. Alone in a private room the engine keeps every control but pause disabled, so players cannot move. If the room does not answer within 20 s the app stops the launch and says so. `set p2p_join 0` in `server/nusabay.cfg` or the admin console turns it off; it applies to the next `/play`.
- `NusaEngineModule.connectSharedRoom` follows the original launcher: `p2p_account_relay(server, player, secret)` (`compat +0x189a3c`), then poll `p2p_server_view()` (`+0x189e74`) before StartGame. The first view starts the P2P thread (`Loop` `+0x190c2c`); otherwise it only starts ~20 s after StartGame, after the single `compat_P2pJoin` (`+0x18c8f4`) attempt.
- `compat_P2pJoin` returns 0 ("Izin masuk kota tidak berlaku") unless the room code matches, byte `+0x44704d` is 1 and u32 `+0x446e48` is 3. Without that within 10 s the app clears the account and hosts a private room.
- The server name must be at least 23 characters, or the engine never sends HELLO (`+0x19bfe0`).
- Checked in an ARM64 emulator, not on a phone yet: first player nominated as host, second player joins.

### In-game menu, settings and zones
- One HUD only: `server/resources/roleplay-loading/city/hud/index.html` hides every block of the old engine HUD except the interaction prompt (`.container-helpnotify`), which `nusa-hud` does not have yet. Swift also sets that web view `isHidden` once in the world, but on a device it stayed visible (build 23).
- ScriptHookV lookup: libgtacompat loads `ScriptHookV.dylib` with local symbols, so `dlsym(dlopen(nil))` finds nothing (build 24 log: `world: still waiting for ScriptHookV`, server sync `in: 0`). `NusaWorld.scriptHookHandle` walks `_dyld_get_image_name` and reopens the image with `RTLD_NOLOAD`. `scriptRegister` (ScriptHookV 0x5e74) has no lock: it only appends to a 64-entry table. "[addon] official Roleplay ScriptHook locked" (0x46f0 in `macport_addon_roleplay`) only means the roleplay add-on is bound.
- Carry ("Gendong") is a 5IVEIND feature inside libgtacompat: `-[FIAccount useCarry:slot:]`, `FiveIndCarry`, `s_carrying`; its notice says to press Use again to put the citizen down.
- Jump: two taps on the engine Sprint button. `NusaTouchPad.isSprint` asks `-[TCOverlay buttonAt:]` (0x1df260, returns the nearest button view), reads its `def` (TCDef, id `run` at row 0x3750b8) and `NusaWorld` runs `TASK_JUMP` on the next script frame.
- Body tiles: `NusaWorld.onBody` sends stamina (`100 - GET_PLAYER_SPRINT_STAMINA_REMAINING`, the native counts stamina used), armour (`GET_PED_ARMOUR`) and air underwater as `NusaHUD.body`. Stamina and air show only when below 100; the game's armour wins over the server's.
- New citizen creator: `/play` `character.creatorDone=false` reaches native as `roleplay.creatorDone`; 3 s after the HUD first shows, native calls `openCreator(edit:false)`, and the HUD menu has "Buat penampilan" until then. The HUD hides while creator global +0x2dc is set and +0x2cc (result) is not. RN uploads `character.json` once `creatorOpened()` is true. Not verified on a phone: whether the creator opens in the world and whether it writes the file.
- Info perangkat (menu Umum > Layar, off by default, a `data-optin` block the player can move): `NusaHudOverlay.sendPerf` sends `NusaHUD.perf({fps, heat, device})` once a second. FPS counts `NusaWorld` script ticks (one per game frame), so it reads "FPS dihitung..." until that script runs. Heat is `ProcessInfo.thermalState` (0-3): iOS gives apps no temperature in degrees. Shown only when native reports `perf:true`.
- Map pictures: the HUD web view must be allowed to read `roleplay-loading/`, not just `nusa-hud/`, because the map loads `../street-map/`. Build 22 only allowed `nusa-hud/`, so its map stayed empty and said to update the app; build 23 fixed it.
- Engine touch buttons the HUD replaces are hidden once through `touchhide.<label>` (TCDef +8): `Pause`, `Mic`, `Chat`, `Aksi`, `Emote` (`NusaTouchPad.hideReplacedButtonsOnce`). The keyboard button (`TCOverlay` +0x210, label "Keyboard") is outside the table and is re-hidden every 0.15 s by `hideKeyboardButton`. `Camera` (switch view) stays.
- `scripts/patch-title.py` changes the pause menu title. `scripts/patch-game-thread.py` replaces `compat_MapPlacements` (`compat +0x1a63a4`) with a jump through `compat +0x447958`, which gives the app a call on GTA's game thread. Both run in CI and stop the build when the bytes are not the expected ones.
- `NusaGame.swift` is the only place that writes game settings. Offsets and ranges are listed at its top. Texture, particle, grass and shader quality apply at the next start.
- `NusaZones.swift` fetches `GET /api/game-account/zones` and downloads a zone only within its radius + 600 m. Files are checked against the listed SHA-256 and kept in `AppSupport/5rp3/zones`. The engine draws each object within about 300 m. Only models already in GTA work.
- `NusaTouchPad.swift` watches `TCOverlay`: opens its control editor, reads whether GTA's menu is open, and crouches on a double tap of the stick.
- The engine reads only these `macport.ini` keys: `autofps fpsaimfov metalfx taa texturelow drawdistance fpscounter metal4 upscaler metaldump`, 2 KB at most. The app no longer writes `settings.xml`; the game owns it.
- None of this has run on a phone yet.

### Look editor, floating buttons, NPC density
- `NusaWorld.swift` dresses the player's own ped from `character.look` (`/play`) and every `nusabay:look` event; remote peds get the same look through `/sync/look/<source>`. A different model is set with `SET_PLAYER_MODEL` first (gives up after 10 s).
- The HUD editor sends `{type:'look'}` for live preview, `editorView` (`face`/`body`/`legs`/null) for the scripted camera, `editorTurn` to turn the ped, and `lookQuery` (`counts`, `textures`) for item counts from the game. Cancel sends the saved look back.
- Floating buttons: the HUD sends `promptPoints` from `/hud` `interact`; `NusaWorld` projects them with `GET_SCREEN_COORD_FROM_WORLD_COORD` at 20 Hz within 12 m and calls `NusaHUD.prompts`.
- NPC: `world.npcPeds/npcCars/npcCops` from `/play`, `/sync/register` and every `/hud` reply drive the per-frame density natives in `NusaWorld.applyAmbient`.
- None of this has been compiled or run on a phone yet.
