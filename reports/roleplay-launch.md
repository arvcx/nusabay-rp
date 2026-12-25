# 5IVEIND Roleplay Launch & Touch HUD — Reverse-Engineering Report

Target: `Payload/GTAV.app/Frameworks/libgtacompat.dylib` (all offsets below are direct file/vmaddr offsets; `__TEXT` vmaddr 0) and `GTA5`/`GTA5Engine.dylib` (`__TEXT` vmaddr `0x100000000`; engine offsets are relative to image base).

Status: read-only analysis. No client source files were modified.

---

## 1. Roleplay activation globals, defaults, and writers

### Confirmed

| Address | Symbol / meaning | Evidence |
|---|---|---|
| `0x444e60` | `s_rpRoot` (C string pointer, BSS, initially NULL) | `FiveIndRoleplayModRoot` at `0xae0c8` returns this pointer; BSS begins `0x3c6930`. |
| `0x444e68` | `s_rpMustangMounted` | Written by `-[FIResourceInstall activate]`. |
| `0x444e00` | `s_rpMounted` | Written by `activate`. |
| `0x444e08` | `s_rpSignature` (NSString digest / revision prefix) | Written by `activate`; passed to `online_set_mods_signature` by launcher. |
| `0x444f68` | backing `std::string` used when `activate` writes `s_rpRoot` | `activate` copies `self->_root` into this string then stores its `c_str()` in `s_rpRoot`. |
| `0x4453e0` | `s_roleplayHandle` | Written by `FIStartRoleplayHook` on successful `macport_addon_roleplay` call; returned by `compat_RoleplayAddon` `0x16d834`. |
| `0x444e31` | `s_roleplayNoNpcs` | Roleplay global. |
| `0x444e10`/`0x444e18`/`0x444e20`/`0x444e28` | `s_resourceJob` / `s_resourceHUD` / `s_resourceAlert` / `s_deferredRevision` | Resource-install state. |
| `0x445338` | `FIStartRoleplayHook::ui` struct (0x? bytes; fields below) | UI struct passed to `macport_addon_roleplay`. |

Functions:
- `FiveIndRoleplayModRoot` `0xae0c8`: returns `s_rpRoot` (`0x444e60`).
- `compat_RoleplayAddon` `0x16d834`: returns `s_roleplayHandle` (`0x4453e0`) only when `s_rpRoot != NULL`.
- `FiveIndIsRoleplayActive` `0x70098`: `[FIAccount shared].playingID.length != 0` (`playingID` reads `self+0x20[@"discord"]`). No internal libgtacompat callers; used as external gate/export.
- `FIStartRoleplayHook` `0x16d8bc` — the actual roleplay boot hook.
- `-[FIResourceInstall activate]` `0xaf060` — only writer of `s_rpRoot` in normal flow.
- `-[MPLauncherViewController launch:confirmedResume:]` clears `s_rpRoot` on hook failure at `0xd2f3c`.

### `s_rpRoot` writer path (`-[FIResourceInstall activate]` `0xaf060`)
`-[FIResourceInstall prepare:coldStart:]` `0xb8a3c`:
- Base path `self+0x40` = `NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory=0xe, NSUserDomainMask=1, expandTilde=1).firstObject + "/5rp3"` (`0xb8af8`).
- Creates `objects/`, `next/`, `live/`, `next/mods/`; sets `self->_root` (`self+0x38`) = `<AppSupport>/5rp3/live` (`0xb9a18`).

`activate` preconditions:
- `self+0x3ec == 1`, `self+0x3eb == 1`, `self+0x38 != nil`, not cancelled, not awaiting restart, `<root>/mods` is an existing directory, `runtimeStamp == self+0x360`.
- If already mounted it additionally checks mounted-mod subset (`0xaf154`).
- Then copies `<root>` into `std::string` `0x444f68`, sets `s_rpRoot=0x444e60`, `s_rpMounted=0x444e00`, `s_rpMustangMounted=0x444e68`, `s_rpSignature=0x444e08` (digest of sorted mounted mods joined by `,`, else 12-char revision prefix).

**Important:** libgtacompat expects root `<AppSupport>/5rp3/live`, **not** `Documents/Rockstar Games/GTA V`. The RN resource code (`client/src/resources.ts:27,90`) currently extracts `resource.lua`, `mod.json`, `scripts/`, `dotnet/` directly under `<Documents>/Rockstar Games/GTA V`, so they are not in the roleplay hook layout. `FIAccount`/resource activation is not exercised by RN.

---

## 2. Required `s_rpRoot` path and files

### Canonical path
```
<HOME>/Library/Application Support/5rp3/live
```
(Use the absolute runtime path returned from `NSApplicationSupportDirectory` + `/5rp3/live`.)

### Confirmed requirements of `FIStartRoleplayHook` `0x16d8bc..0x16e2fc`
Under `s_rpRoot` (first byte must be `'/'`, non-NULL):
```
<root>/mods/                                  # directory; needed by FIResourceInstall activate
<root>/scripthook/                            # directory (lstat dir check 0x16e35c)
<root>/scripthook/mod.json                    # regular file, nonempty, <= 0x10000 bytes
<root>/scripthook/scripts/                    # directory; all files enumerated and added
<root>/scripthook/dotnet/                     # directory; all files enumerated and added
```
Parent:
```
<parent(root)>/hook-recovery                  # e.g. .../5rp3/hook-recovery; created/checked mkdir mode 0x1c0
```
`mod.json` must parse with `kind == "scripthook"` and pass `HookLayout::add`; `HookLayout::complete()` `0xb7afc` requires all 10 table entries (`0x370aa0`):
```
mod.json
scripts/NativeUI.dll
scripts/LemonUI.SHVDN3.dll
dotnet/System.Private.CoreLib.dll
dotnet/PostHook.DotNet.dll
dotnet/SHVDN.Core.dll
dotnet/ScriptHookVDotNet2.dll
dotnet/ScriptHookVDotNet3.dll
dotnet/System.Runtime.dll
dotnet/netstandard.dll
```
Limits: each file >= 16 bytes; `mod.json` <= `0x10000`; other entries <= `0x4000000`; total <= `0x10000000`; count <= `0x17f`; names case-folded; extra files allowed.

Frameworks requirement: `mainBundle.privateFrameworksPath` (i.e. `GTAV.app/Frameworks`) must contain nonzero regular files:
```
ScriptHookV.dylib
libmonosgen-2.0.dylib
libcorlib-aot.dylib
```
`LoadScriptHook` `0x16e3f4` checks `[mainBundle.privateFrameworksPath]/ScriptHookV.dylib` and then `dlopen(path, 6)` (`RTLD_NOW|RTLD_GLOBAL`); logs `[macport] add-on: ScriptHookV.dylib didn't load: %s` or `this app has no ScriptHookV.dylib`. `ScriptHookV.dylib` exports `macport_addon_roleplay` (`0x4568`) and `macport_addon_game` (`0x4970`).

The packed `server/GTAV-ScriptHook-Pack.zip` already contains a conforming `mod.json` (91 bytes, `kind:"scripthook"`, `platform:"ios"`, format 1, dotnet 8.0.33) plus all required `scripts/` and `dotnet/` files, but RN must copy it to `<root>/scripthook/` (or point `s_rpRoot` at a tree containing it).

`FIStartRoleplayHook` also fills UI struct `0x445338` (word0=1, +8 recoveryDir, +0x10 logDir, +0x18 root/scripthook, +0x20 FrameworksDir, +0x28 `UiLog` `0x16e564`), creates globals `0x445448` root/scripthook, `0x445460` FrameworksDir, `0x445478` logDir, `0x445490` recoveryDir, loads ScriptHookV, resolves `macport_addon_game` / `macport_addon_roleplay`, and calls `macport_addon_roleplay(&ui)`; on nonzero stores `s_roleplayHandle` at `0x4453e0` and returns 1.

### Uncertain / caveats
- `FIStartRoleplayHook` alone does **not** create `<root>` or verify `mods/`; it assumes the layout. Directly writing `s_rpRoot` can bypass `-[FIResourceInstall activate]`, but then `s_rpSignature`, `s_rpMounted`, and resource-session state stay unset unless replicated/called.
- `-[FIResourceInstall activate]` checks internal `runtimeStamp` (`self+0x360`) and resource manager state; calling it from RN without the full original account/resource session may simply fail its preconditions. Setting `s_rpRoot` directly to the live path is therefore the lower-risk first experiment.

---

## 3. Exact call order in the original roleplay launch

Confirmed from `-[MPLauncherViewController launch:confirmedResume:]` (`0xd25e0..0xd2c30`):

Readmission/account flow:
1. `-[FIResourceInstall activate]` (`0xaf060` / call site `0xd26b8`) — sets `s_rpRoot`, `s_rpSignature`, mounted flags.
2. `FIStartRoleplayHook` (`0x16d8bc` / call site `0xd26d4`).
3. `online_set_mods_signature([s_rpSignature UTF8String])` (`0x1811b8`) — defaults NULL/empty to `"0:00000000"` into `s_modsSignature` `0x446810`.
4. `compat_SetOnlineMode(3, roleplayTarget)` (`0x175668`) — stores mode 3 in `0x3c59d8`, copies `arg1`/NULL-safe into `s_joinTarget` std::string `0x445568`, clears freemode-join global.
5. `-[FIAccount beginGame:]` (`0x69210`) — builds and stores 5-key account dictionary at `self+0x20` at `0x69708`.
6. `FiveIndResumeRoleplayWindow` (`0x2312ac`) — if byte `0x44e933 == 1`, clears it and calls `RequestOrientation` `0x2312c8`.
7. `online_begin_account(discord, playingDisplayName)` (`0x177a9c`) — first arg decimal uint64 stored at `0x445e40`; second copies online profile-name state.

Non-readmission branch (`0xd2a60`): `FIPreparePlayGraphics` `0xd38f4`, `FIAccount beginGame:`, `online_begin_account`, `online_creator_at_start(0)` `0x1817b0`, `compat_SetOnlineMode(3, roleplayTarget)` at `0xd2b98`, `unsetenv("MACPORT_GTA6")`.

`-[FIAccount beginGame:]` `0x69210` consumes reply-dict fields:
- `progress.character.name`, `progress.character.identity.first`, `progress.character.identity.last`
- `progress.roleplayName`, `profile.name`, `profile.discord`
- `player`, `token`, `lease`

It stores a 5-key dict (`discord`, `player`, `name` or `roleplayName`, `token`, `lease`) at `self+0x20` (`0x69708`). `playingID` (`0x63bb4`) = `self+0x20[@"discord"]`; `playingDisplayName` (`0x63f90`) prefers `self+0x30[@"character"][@"name"]` then `self+0x20[@"name"]`.

### StartGame vs launch
- `StartGame` `0x233ae0`: reads `NSUserDefaults` `"verticalMode"`, sets `s_portraitFull` `0x44e930`, `s_portrait` `0x44e932`, `s_startPending` `0x44e934`; computes scale, calls `RequestOrientation` `0x2312c8`, then calls `StartGameNow` `0x230ce4` directly or via `dispatch_after` block `0x2391d4` → `0x2392a4`.
- In the original app, `StartGame` is **not** called directly by `launch:`; it is invoked from `MacwinSceneDelegate` completion blocks at `0x233a8c`/`0x233adc`. RN calls it directly at `compatBase+0x233ae0` after `_ = engineVC.view` and before presenting the VC (see `client/modules/nusa-engine/ios/NusaEngineModule.swift:499-515`). That is why libgtacompat's scene-delegate setup never runs.

### StartGameNow details (confirmed)
- Sets bootlogo, `MACPORT_METAL_DIRECT_PRESENT=0`, `FI_RP_QUEUED_PRESENT=1` when roleplay/playingID path or low memory, `MACPORT_SCREEN_PIXELS`, `DXMT_FORCE_BC_DECODE=1` when BC supported.
- Calls global callback pointer `0x44eb80` if nonzero.
- `FI_RP_QUEUED_PRESENT=1` is set for roleplay/playingID path; useful signal that account state affects render/present behavior.

---

## 4. Why the touch HUD/buttons are absent

### Confirmed root cause in RN flow
- `-[MacwinViewController loadView]` `0x22fd18` creates `s_root` (container) and `s_view` (render child), storing `s_view` at `0x44e8d0` (`0x22fdc8`) and `s_root` at `0x44e8d8` (`0x22fdd8`). RN does load this view, so both globals exist after `_ = engineVC.view`.
- `-[MacwinSceneDelegate scene:willConnectToSession:options:]` `0x23321c` is what creates the window/HUD/touch overlay:
  - creates window/root VC, stores `s_window` at `0x44e8c8` (`0x233348`);
  - calls `hudpanel_create(s_root, s_view.layer)` at `0x80714` (`0x233390`), stores `s_panel` at `0x44e8e0`, initially hidden;
  - calls `touchpad_attach(s_root)` at `0x218be0` (`0x2333c8`), which creates `TCOverlay` stored at `0x44c310` and adds it as a subview of `s_root`, initializing from pending globals:
    - `s_pendingFeatures` `0x44e5e8`
    - `s_pendingContext` `0x44e5ec`
    - `s_pendingPrompts` `0x44e5d8`
    - `s_pendingSoftKey` `0x44e5e0` / `0x44e5f0`
    - `s_pendingController` `0x44e5f4`
- The Expo-built RN app has no `MacwinSceneDelegate` instance from libgtacompat's Info.plist/UIApplicationSceneManifest (see `client/.github/workflows/ios-ipa.yml`); `NusaEngineModule` manually instantiates `MacwinViewController`. Therefore:
  - `s_window` (`0x44e8c8`) = NULL
  - `s_panel` (`0x44e8e0`) = NULL
  - `TCOverlay` (`0x44c310`) never created
  - `RequestOrientation` (`0x2312c8`), which uses `[s_window rootViewController]`, is a no-op (RN has its own `forceLandscape()` workaround).
- This alone explains absent touch controls/HUD even if roleplay hook succeeded. `-skipLandingPage`/calibration only skips vanilla startup menus; it does not create these overlays.

### What creates/controls the overlays
- `TCOverlay` class `0x3c31c0`, classref `0x3c0ef0`; `-setFeatures:` `0x1dc6c8`, `-setContext:` `0x1dc664`.
- `compat_SetTouchFeatures` `0x21b59c` updates `s_pendingFeatures` and calls `TCOverlay setFeatures:`.
- `compat_SetTouchPrompts` `0x21bc30`, `compat_SetTouchSoftKey` `0x21bb58`, `compat_SetTouchContext` `0x21b51c`.
- No internal libgtacompat callers were found for these setters; they appear to be exported for external/addon scripts (e.g. ScriptHookV/roleplay scripts installed from the server pack). `ScriptHookV.dylib` references `compat_TouchHasArrows` and resolves compat symbols dynamically (`dlsym` helper near `0x2dd70`; string at `0xc5909`), so the scripts/addon are expected to push the actual feature/prompt masks. Exact bitmask constants were not fully decoded (see uncertain).
- HUD panel classes: `MPHudPanel` `0x3c24f0`, `MPHudBar` `0x3c24a0`; `FIWalkPanel` `0x3c2d10`; phone/device classes `FIHandset` `0x3c30a8`, `FIPhoneHome` `0x3c2fe0`, `FIPhone` `0x3c2d60`, `FIPhonePresentation` `0x3c3030`, `FIDeviceBridge` `0x3c33c8`.
- Phone/device UI is account-gated: `FiveIndOpenPhone` `0x1e8d94` tail-calls `FIShowHandset` `0x218cc4`; its block `0x22c9f8` requires `FIAccount shared`, nonempty `playingID`, `!requiresReadmission`, `!waitingForResourceRestart`, and an available root VC presentation. `FIPhoneAlertsSignal` `0x21a808` has similar gates. `FIOpenDevice` `0x1c5f84` calls `[[FIAccount shared] phoneRequest:reply:]` and creates `FIWalkPanel`/`FIDeviceBridge`. Without `FIAccount beginGame:` (`playingID` empty) phone/5IVEIND UI stays gated.

### Uncertain
- Exact `TCOverlay` feature bit constants and default mask were not enumerated. Setting features to `0` may leave the overlay blank even after attach; enabling all/known masks or letting the installed roleplay scripts call `compat_SetTouchFeatures` is required.
- Whether RN's Java/Objective-C bundle exports `compat_SetTouchFeatures` et al. via `-exported_symbols_list`/`dlsym` to ScriptHookV scripts is unverified from code; `ScriptHookV.dylib` expects to find them dynamically. If RN runs the official GTAV.app bundle, exports should match, but host process/loading context should be checked.
- `MPHudPanel` creation alone may show only the empty/minimap panel; `FIWalkPanel`/`FIPhone` are separate and account-gated.

---

## 5. Other init flags / env / settings

### Command-line file path — now confirmed
`CmdPath` `0x9f834` returns:
```
<string from compat::DataDir()> + "/commandline.txt"
```
`compat::DataDir` `0x1a501c` / `compat::InitPaths` `0x1a5088` searches `GTA5_DATA_DIR`, then `$HOME/Documents/GTAV`, executable dir, `/../Resources/GTAData`, validating `common.rpf`. User data is in `Documents/GTAV`, so the engine/launcher read:
```
<Documents>/GTAV/commandline.txt
```
This matches the existing `/root/5iveind/gta5data/commandline.txt`. `MPLauncherConfig load` `0x9dfcc` reads the same file (via `CmdPath`/`ReadText`) into its command tokens, and `UserDir` `0x1051a0` = `Documents/Rockstar Games/GTA V` for `macport.ini`, `settings.xml`, `pc_settings.bin`.

### Display calibration
Engine `CDisplayCalibration::ShouldActivateAtStartup` at engine offset `0x89ef64` (runtime `0x10089ef64`):
- reads byte `ms_ActivateAtStartup` `0x102930e78`;
- reads `PARAM_displaycalibration` (`0x102c8eb50`, field `+0x10`), `PARAM_nodisplaycalibration` (`0x102c8eb80`, field `+0x10`), `PARAM_unattended` (`0x10332c668`, field `+0x10`);
- calls `CProfileSettings::Exists(id 0xd5)` `0x1007f7c90`.
- `-nodisplaycalibration` forces false; `-unattended` makes calibration/signin/controller popups skip; otherwise calibration shows when profile setting `0xd5` does not exist.
- `PARAM_skipLandingPage` at `0x102c6bfe8`.

Current `Documents/GTAV/commandline.txt` has `-skipLandingPage` but **not** `-nodisplaycalibration`/`-unattended`, and no seeded profile setting `0xd5`. Adding `-nodisplaycalibration` (and optionally `-unattended`) is the direct fix for the vanilla "Display Configuration" screen.

### NSUserDefaults / env
- `StartGame` reads `NSUserDefaults` key `"verticalMode"` (string choice `"phone"` vs `"iPad"`/default); see `MPLauncherConfig init/load/saveWithBenchmark`.
- `MPLauncherConfig load` reads `macport.ini` (`IniRead` `0x98dec`, path `UserDir()/macport.ini`, custom `IniPath` `0x98e54`), `settings.xml` (`UserDir()/settings.xml`), `pc_settings.bin`, and `NSUserDefaults.standardUserDefaults`.
- `StartGameNow` sets env `MACPORT_METAL_DIRECT_PRESENT=0`, conditionally `FI_RP_QUEUED_PRESENT=1`, `MACPORT_SCREEN_PIXELS`, `DXMT_FORCE_BC_DECODE=1`.
- `online_set_mods_signature` default `"0:00000000"`; `compat_SetOnlineMode` mode must be `3` for roleplay target; `s_joinTarget` holds join target string.

### RN resource/settings mismatch (confirmed)
- `client/src/resources.ts` extracts packs to `Paths.document/Rockstar Games/GTA V` (`userDir()`), including `mod.json`, `scripts/`, `dotnet/`; roleplay hook needs them under `<AppSupport>/5rp3/live/scripthook/`.
- `client/src/settings.ts` writes `macport.ini`, `settings.xml`, `nusabay-client.json` to `Paths.document/Rockstar Games/GTA V`, which matches libgtacompat's `UserDir()` (`0x1051a0`).
- `engineLaunch` in `client/src/settings.ts:460` was not inspected in full but `commandline.txt` is expected in `Documents/GTAV` per `CmdPath`.

---

## 6. Top candidate actions for `NusaEngineModule.swift`

`NusaEngineModule` already has `callCompat(offset,arg0,arg1,arg2,onMain)` (`compatBase + offset`), `compatPreStart`/`compatPostStart` hooks, and calls `StartGame` at `0x233ae0`. The current ordering is: create `MacwinViewController`, `_ = engineVC.view`, run preStart hooks, call `StartGame`, run postStart hooks, present `engineVC`. None of the roleplay globals, hook layout, account state, or scene-delegate HUD setup currently exist.

### Action 1 (highest value): create the roleplay hook files and activate the hook before `StartGame`
1. Copy/extract the ScriptHook pack into:
   ```
   <AppSupport>/5rp3/live/scripthook/{mod.json,scripts/*,dotnet/*}
   <AppSupport>/5rp3/live/mods/            (mkdir if missing)
   <AppSupport>/5rp3/hook-recovery/         (mkdir if missing)
   ```
   Ensure `Frameworks/ScriptHookV.dylib`, `libmonosgen-2.0.dylib`, `libcorlib-aot.dylib` exist/nonzero. Do **not** rely on `Documents/Rockstar Games/GTA V/mod.json` alone.
2. Before `StartGame`, set `s_rpRoot` (`compatBase+0x444e60`) to the absolute UTF-8 path `<AppSupport>/5rp3/live` (allocate/copy a NUL-terminated C string that stays alive; or call `-[FIResourceInstall activate]` `0xaf060` only if the full resource session is initialized — otherwise direct write is simpler). Optionally also set `s_rpMounted`/`s_rpSignature` only if replicating resource state.
3. Call in this order on the main thread, before `StartGame`:
   - `FIStartRoleplayHook` at `compatBase+0x16d8bc` (args none; returns bool; check `s_roleplayHandle` at `0x4453e0`/`compat_RoleplayAddon` `0x16d834` is nonzero).
   - `online_set_mods_signature` at `compatBase+0x1811b8` with `arg0 = NULL` (defaults to `"0:00000000"`) or `s_rpSignature` UTF-8 string.
   - `compat_SetOnlineMode` at `compatBase+0x175668` with `arg0 = 3`, `arg1 = NULL` or roleplay target C string (e.g. event/server target if known).
   - `online_begin_account` at `compatBase+0x177a9c` with `arg0 = discordID` decimal string pointer, `arg1 = displayName` UTF-8 pointer (from RN login/session data).
4. Also set `FIAccount` state before `StartGame`: easiest is to invoke `-[FIAccount beginGame:]` (`0x69210`) via Objective-C with a reply dictionary containing `profile.discord`, `profile.name`, `player`, `token`, `lease`, `progress.character.name`, `progress.roleplayName` etc. At minimum ensure `self+0x20[@"discord"]` is nonempty so `playingID` is nonempty and `FiveIndIsRoleplayActive` (`0x70098`) becomes true; without this roleplay/account-gated UI (phone, HUD, `FI_RP_QUEUED_PRESENT`) is skipped.
5. Keep this before `StartGame`, matching the original launch order (activate → hook → signature → online mode → account → online account).

**Concrete first experiment (minimal, if RN has no full account reply):**
- Ensure files under live root above.
- In `compatPreStart`/just before `StartGame`:
  - write `s_rpRoot` (`0x444e60`);
  - call `FIStartRoleplayHook` (`0x16d8bc`);
  - call `online_set_mods_signature` (`0x1811b8`, NULL);
  - call `compat_SetOnlineMode` (`0x175668`, 3, NULL);
  - invoke `FIAccount beginGame:` (`0x69210`) with a minimal dictionary (or set playingID dictionary at `FIAccount+0x20` if verified in runtime);
  - call `online_begin_account` (`0x177a9c`, discord string, name string).
- Log/inspect `s_roleplayHandle` (`0x4453e0`), `s_rpRoot` (`0x444e60`), `s_rpMounted` (`0x444e00`), and `-[FIAccount shared].playingID` after `StartGame`.

### Action 2: create the missing scene-delegate HUD/touch overlay after `MacwinViewController.view` loads
Because `MacwinSceneDelegate` does not run in the Expo app, `s_window`/`s_panel`/`TCOverlay` are absent. After `_ = engineVC.view` and access to `compatBase`:
1. Read `s_root = *(void**)(compatBase + 0x44e8d8)` and `s_view = *(void**)(compatBase + 0x44e8d0)`.
2. Create/attach HUD panel:
   - `hudpanel_create` at `compatBase + 0x80714`, args `x0 = s_root`, `x1 = [s_view layer]` (pass `s_view.layer` pointer; if only `callCompat` 3 args, `arg0=s_root`, `arg1=layer`, `arg2=0`), store returned pointer at `*(void**)(compatBase + 0x44e8e0)` if nonnull; then set hidden initially as scene-delegate does (`s_panel.hidden = YES` initially; panel is later unhidden by game/UI code).
3. Attach touch overlay:
   - `touchpad_attach` at `compatBase + 0x218be0`, arg `x0 = s_root`. This creates `TCOverlay` (`0x44c310`) and adds it to `s_root` using pending feature/context/prompt globals.
4. Set `s_window` (`compatBase+0x44e8c8`) to the actual key `UIWindow` (or RN window hosting `engineVC` after presentation) so `RequestOrientation` (`0x2312c8`) works; otherwise keep RN `forceLandscape()`.
5. Enable overlay features/prompts. If the ScriptHook roleplay addon/scripts do not call compat setters themselves, invoke:
   - `compat_SetTouchFeatures` `0x21b59c` with the roleplay feature mask (exact bitmask uncertain; test values/observe `TCOverlay` state; at minimum `s_pendingFeatures=0x44e5e8` must be nonzero);
   - `compat_SetTouchPrompts` `0x21bc30`, `compat_SetTouchContext` `0x21b51c`, `compat_SetTouchSoftKey` `0x21bb58` as needed.
   Log `TCOverlay` pointer at `0x44c310`, `s_panel` at `0x44e8e0`, and `s_pendingFeatures` to confirm creation.
6. Ordering note: `touchpad_attach`/`hudpanel_create` should happen after `engineVC.view` is loaded and preferably after `engineVC` is presented (or at least after `s_root` exists); the scene delegate does it during scene connect before game start, so doing it right after `_ = engineVC.view` and before/after `StartGame` is reasonable. Do not call `StartGame` with `s_window == nil` if `RequestOrientation` matters; assign `s_window` first.

### Action 3: eliminate vanilla calibration/startup blocking and verify roleplay root/logs
1. Append to `<Documents>/GTAV/commandline.txt`:
   ```
   -nodisplaycalibration
   # optional, stronger: -unattended
   ```
   (keep existing `-skipLandingPage`). This is read via `compat::DataDir()/commandline.txt` (`CmdPath` `0x9f834`), confirmed to resolve to `$HOME/Documents/GTAV/commandline.txt` when data dir is there. Alternatively seed `CProfileSettings` id `0xd5` so `Exists(0xd5)` is true, but command-line flag is simpler.
2. Move/copy the downloaded `GTAV-ScriptHook-Pack` `mod.json`/`scripts`/`dotnet` into `<AppSupport>/5rp3/live/scripthook/` (do not leave them only in `Documents/Rockstar Games/GTA V`), and create `mods/` + `5rp3/hook-recovery/`.
3. Ensure `Documents/GTAV` is still recognized as data dir (`common.rpf` validation in `compat::DataDir`); current 21 GB data layout matches, and `commandline.txt` path confirmation depends on it.
4. Capture logs from `LoadScriptHook` (`[macport] add-on: ScriptHookV.dylib ...`) and `FIStartRoleplayHook` UI log to verify `macport_addon_roleplay` returned nonzero and `s_roleplayHandle` is set.

---

## 7. Confirmed vs uncertain summary

### Confirmed
- `s_rpRoot` at `0x444e60`; normal writer `-[FIResourceInstall activate]` `0xaf060` from `<AppSupport>/5rp3/live`; cleared on hook failure at `0xd2f3c`.
- `FiveIndRoleplayModRoot` `0xae0c8`; `compat_RoleplayAddon` `0x16d834`; `s_roleplayHandle` `0x4453e0`; `FiveIndIsRoleplayActive` `0x70098` (account `playingID` = `discord`).
- `FIStartRoleplayHook` `0x16d8bc` requires absolute `s_rpRoot`, `<root>/scripthook/{mod.json,scripts/,dotnet/}`, `mod.json kind=="scripthook"`, 10 required HookLayout files, nonzero `Frameworks/{ScriptHookV.dylib,libmonosgen-2.0.dylib,libcorlib-aot.dylib}`, creates `<parent>/hook-recovery`; calls `macport_addon_roleplay`; stores handle at `0x4453e0`.
- Original order: activate → `FIStartRoleplayHook` → `online_set_mods_signature` (`0x1811b8`) → `compat_SetOnlineMode(3,target)` (`0x175668`) → `FIAccount beginGame:` (`0x69210`) → `FiveIndResumeRoleplayWindow` (`0x2312ac`) → `online_begin_account` (`0x177a9c`).
- `StartGame` `0x233ae0`, `StartGameNow` `0x230ce4`; RN calls `StartGame` directly and never runs `MacwinSceneDelegate`, so `s_window`/`s_panel`/`TCOverlay` absent; `MacwinViewController loadView` does set `s_view` `0x44e8d0` and `s_root` `0x44e8d8`.
- Scene-delegate setup: `hudpanel_create` `0x80714`, `touchpad_attach` `0x218be0`, stores `s_window` `0x44e8c8`, `s_panel` `0x44e8e0`, `TCOverlay` `0x44c310`.
- `commandline.txt` path = `compat::DataDir()/commandline.txt` (`CmdPath` `0x9f834`), i.e. `Documents/GTAV/commandline.txt` for current data layout.
- Engine calibration: `CDisplayCalibration::ShouldActivateAtStartup` engine offset `0x89ef64`; `-nodisplaycalibration`/`-unattended` force false; otherwise profile setting `0xd5` controls it. Current commandline lacks these.
- RN currently extracts ScriptHook pack to `Documents/Rockstar Games/GTA V`, not `<AppSupport>/5rp3/live/scripthook`.

### Uncertain / not verified
- Exact `TCOverlay` feature/prompt bitmasks; whether the roleplay scripts/addon automatically call `compat_SetTouchFeatures`/`compat_SetTouchPrompts` or whether RN must call them.
- Exact full `FIAccount beginGame:` reply dictionary schema; minimal working account dictionary fields beyond `@"discord"` (and whether `requiresReadmission`/`waitingForResourceRestart` ivars are false by default in RN, allowing phone/HUD).
- Whether `FIResourceInstall activate` can be called from RN without the original resource/account session (and whether `runtimeStamp`/internal flags can be made to pass); direct `s_rpRoot` write + `FIStartRoleplayHook` is the fallback.
- Whether `ScriptHookV.dylib`/roleplay scripts can resolve libgtacompat's `compat_*` exports in the RN host process (dynamic lookup expectations; only `compat_TouchHasArrows` string confirmed in ScriptHookV).
- `TCOverlay` initial visibility/behavior if attached before presentation vs after presentation; `s_window` lifetime/ownership in RN.

---

## 8. Evidence commands used
- Symbol tables and disassembly helper:
  - `lief` symbol dump of `libgtacompat.dylib` → `/tmp/opencode/gtacompat_syms.txt`
  - engine symbols → `/tmp/opencode/engine_syms.txt`
  - `python3 /tmp/opencode/rev2.py <start> <end>` on `libgtacompat.dylib`
  - capstone 5.0.7 with `md.skipdata=True` for scans
- Key disassembly captures: `/tmp/opencode/firstart2.txt`, `/tmp/opencode/firactivate.txt`, `/tmp/opencode/firprepare.txt`, `/tmp/opencode/launch.txt`, `/tmp/opencode/launchercfg.txt`.
- Direct byte/string checks:
  - `FiveIndRoleplayModRoot` `0xae0c8` references `0x444e60`.
  - `activate` `0xaf060` references `0x444e60`, `0x444f68`, `0x444e00/08/68`.
  - `FIStartRoleplayHook` `0x16d8bc` references `0x16e35c`, `0x16ee48`, `0x370aa0`, `0x3a8ac0`, `0x3a8ad8`, `0x445338`, `0x4453e0`, `0x445448/60/78/90`.
  - `CmdPath` `0x9f834` calls `compat::DataDir` `0x1a501c` then appends `"commandline.txt"`.
  - Engine `ShouldActivateAtStartup` at `0x89ef64` reads `PARAM_nodisplaycalibration`/`PARAM_unattended`/`CProfileSettings::Exists(0xd5)`.

---

## 9. City wardrobe / surgery contract (2026-12-24)

### Fixed this pass
- **Wardrobe catalogue parity.** Server `WEAR_SLOTS`/`WEAR_PRICES` now document index 8 (`vest`) as a real FIParts slot that is intentionally unsold, so native slot numbering cannot shift. `WEAR_CAPS` stays `[256,32,32,32,256,64,32,32,32,32,32,32,32,64,256]`.
- **Original-slot sentinel.** `WEAR_BASE_STYLES`/`WEAR_BASE_TEXTURES` changed from `0` to `-1`. `clothes.js` `rebase()` treats `-1` as "the creator's own drawable/colour"; emitting `0` forced every character into model 0 of each slot.
- **`hair` sold in the clothes counter.** `clothes.js` catalogue gained `['hair',6,'Rambut','Rambut',0]`, matching the server price (35) and `city.js` barber.
- **`/city` state emits `face`.** `surgery.js` `open()` hard-fails unless `state.face` is exactly 19 finite floats in `[-1,1]`. `city_public_state` now sends `face_floats(appearance)`, defaulting to a neutral 19-zero face for characters that never visited the clinic.
- **`toggle` gated.** `toggle` previously flipped a slot on/off with no place check. It now shares the clothes/barber place + position gate with `appearance`, and returns `cash` alongside `wear`.
- **Dead publish removed.** Dropped `publish_event("QBCore:Client:OnMetadata", src, {"appearance": app})`; `MacportJobsUpdate` never dispatched it to the ped loadout.

### Server surgery action (authoritative, nonce-idempotent)
`do_face_surgery` + `DB.purchase_face` now implement the `surgery.js` contract:
- `baseFace` and `face` must each be 19 finite floats in `[-1,1]`; `nonce` must match `[A-Za-z0-9_-]{16,128}`.
- `baseFace` must equal the character's cached face and differ from `face` (replay cannot overwrite a face someone already paid for).
- Clinic place + position gate before charging.
- Atomic `$500` debit inside `BEGIN IMMEDIATE`, `kind='surgery'`, `reason='surgery:face'`, with nonce replay returning the original balance.
- Receipt: `{ok, face, price:500, cash, id, revision}` — matches `receipt.price===price`, `valid(receipt.face)`, `currency(receipt.cash)`.

### Native surgery contract (corrected)
The earlier reading of `0x3a8fb8` was inverted. `0x2007f0` is `tbz w0,#0,#0x200ad4` — it branches to the *refusal* block (`"Di ruang operasi kamu hanya bisa mengubah wajah."`) when the action is **not** in the native-owned list, and falls through to the per-action dispatch when it **is**.

Actual `FICityWeb` flow for `surgery`:
1. `0x3a8fb8` contains it → falls through to `0x2007f4`.
2. `0x39c0f8 == "surgery"` → `0x200840` checks `0x39c0b8 == "surgery1"` (the clinic room tag, same string the webview uses as `place`).
3. Copies the profile under lock `0x44c3d0`, requires profile flag `+0xabc == 1`, `+0xbd0 == 0`, `+0xbdc > 0`, and the place string at `+0xb74` to equal `surgery1` plus flag `+0xd4c`.
4. Validates `face` via `0x2080bc` (`NSArray`, count `0x13` = 19, each `NSNumber` in `[-1,1]`) — the exact `surgery.js` `valid()` mirror.
5. Validates `baseFace` the same way when present.
6. Compares the submitted face against the cached face at `0x44e008` element-wise (`fcmeq` on four `4s` vectors, `uminv` fold) plus three scalar/flag fields.
7. On success continues to `0x2009f8`, the `radio` check, and keeps walking the dispatch chain — **it never replies**.

So `surgery` produces no reply value at all, and is **not** forwarded (it is also absent from `0x3a9000`; that array starts with `give`, not `surgery`).

### Consequence and what changed
`surgery.js` previously required `receipt?.ok === true`, which can never be satisfied when the bridge returns `undefined`. The clinic was unreachable by design of the JS check, not because the native refused.

`surgery.js` `save()` now accepts three outcomes:
- full server receipt (`ok`, `face`, `price === 500`, `cash`) — used when a build charges through `/city`;
- explicit refusal (`ok === false`) — rethrown so the retry path runs;
- `null`/`undefined` — treated as "native applied it locally", followed by a `state` refresh to pick up the wallet.

The server `do_face_surgery` handler stays as the authoritative charge path, gated on `place.startswith("surgery")` and a validated position, with nonce idempotency and `baseFace` replay protection.

### City `state` place propagation
The native answers `state` from its cache and never forwards it, so `city.js refresh()` was sending `{action:'state',gifts:1}` with no `place`, and `city_public_state` resolved `shop` to `None` for every counter.

Two fixes, belt and braces:
- `city.js refresh()` now sends `place` in the state body.
- `city_public_state` falls back to `VOICE.ensure(src)["place"]` when a request carries no place, so the remembered counter always resolves.

### Pause / radio / arrival schemas
Confirmed present as CF strings in `libgtacompat`: `resume`, `map`, `settings`, `disconnect`, `discord`, `announcements`, `ptt`, `edit`, `play`, `left`, `right`, `clear`. `tiktok` is absent from the dylib's string table, so the pause menu's `tiktok` button has no native handler and falls into the generic `catch` (shows "Pilihan belum bisa dibuka").

---

## 10. Roleplay verb layer and the Rust transport path

### Why a separate verb layer exists

The RP rules were previously implied by whichever endpoint happened to carry
them. That made a future transport swap (a `muguet`-style UDP relay) a rewrite
instead of a port. `server/rp.py` now owns the rules; transports only carry
bytes.

```
client --UDP/HTTPS--> transport --(verb, fields)--> rp.normalize()
                                                        |
                                                  rp.apply()
                                                        |
                                            DB money/audit/metadata
```

### Wire verbs

Reimplemented from the field layout in `muguet`'s `proto.rs` (facts, not
code -- NusaBay keeps its own licensing). Magic `0x47`, two-byte header,
little-endian fixed-width bodies.

| verb | id | body | action |
|---|---|---|---|
| `role` | 1 | `<u8 stars><u8 flags>` | `player.role` |
| `arrest` | 2 | `<u16 target><u8 stars>` | `police.arrest` |
| `heal` | 3 | `<u16 target>` | `medical.heal` |
| `call911` | 4 | `<f32 x><f32 y><f32 z>` | `police.call` |
| `rob` | 5 | `<u16 target><u32 amount>` | `crime.rob` |
| `paid` | 6 | `<u16 robber><u32 amount>` | `crime.paid` |

`flags` bitmask: 1 jailed, 2 cuffed.

### Authority rules enforced in `rp.py`

- **arrest** -- officer job (`police`/`lspd`/`bcso`/`sast`/`sheriff`), on duty,
  target present and alive, within 4 m. Sets cuffed+jailed. Audited.
- **heal** -- medic job (`ambulance`/`ems`/`doctor`/`medic`), on duty, patient
  within 4 m. Restores health, clears dead/laststand and role state. Audited.
- **call911** -- 20 s per-source cooldown. Broadcast, no mutation.
- **rob** -- within 3 m, robber not dead, target holds cash. The demand is
  clamped to the victim's *actual* cash, and the clamp is what gets audited,
  so an inflated claim cannot move money.
- **paid** -- the victim confirms; the transfer amount is clamped again to the
  victim's live cash, then routed through `DB.transfer_money` (transactional,
  ref-tagged). Audited.

All mutations go through existing `DB` helpers. `rp.py` never writes SQL.

### Transport neutrality

`server.py` gained only three things: `import rp as rpmod`, the explicit
`RP_ACTIONS` set, and `rp_context()` (a dependency bundle so `rp.py` does not
import `server.py` and create a cycle). `do_action` gained one branch that
routes `RP_ACTIONS` into `rp.apply`.

Diff against live before deploy: **0 removed lines** -- purely additive.

### `tools/relay_stub.py`

Standalone UDP listener speaking the framing above. `--selftest` round-trips
all six verbs. `tools/test_relay_e2e.py` drives real datagrams through a real
socket, asserts all six parse, and asserts a garbage packet is rejected
without killing the loop.

When the Rust relay is written it replaces `relay_stub.py` only. `rp.py`, the
DB helpers, and `do_action` stay untouched.

### Verification

- `test_rp.py` -- wire round-trip, garbage rejection, required-field rejection,
  range/bool/NaN rejection, arrest/heal/911/rob/paid rules, role state.
- `test_relay_e2e.py` -- 6 verbs over UDP + garbage tolerance.
- Existing `test_wardrobe.py`, `test_movement.py`, `test_life.py` still pass.
- Deployed: `server.py`, `rp.py`, `tools/relay_stub.py`, `test_rp.py` all
  hash-match local on the VPS. Backup at
  `/opt/fiveind/backups/pre-rp-20261224-070449`. Service healthy, `luaError: ""`.

---

## 11. Catalogue, Lua bridge, and citizen action UI

Three pieces finished the RP layer: caps derived from real data, a Lua entry
point, and a client surface that actually sends the verbs.

### 11.1 `tools/gamedata_catalogue.py` -- real wear caps

`WEAR_CAPS` was a hand-written guess. It is now a fact read from the game data
that shipped.

- Parses RPF7 TOCs (magic `RPF7`/`0x52504637`, `OPEN`/`0x4E45504F`, 16-byte
  entries, `0x7fffff00` dir marker, NUL string table at `16 + count*16`,
  512-byte aligned data). Layout written from the field format as implemented
  by CodeWalker and Mugoat's `tools/rpf-builder.cjs`, not copied code.
- Recurses into nested archives by scanning for a valid RPF7 header on 512-byte
  boundaries, so `common.rpf` -> `x64a.rpf` chains are followed without
  extracting file bodies.
- Counts drawables per component prefix (`uppr`, `lowr`, `feet`, `hair`,
  `jbib`, `berd`, plus `p_*` props) by taking the max numeric suffix seen, which
  is exactly the drawable count for that slot.
- Emits `gamedata_catalogue.json` with `caps` (15 slots) plus the raw
  `prefixMax` map and the archive list, so a future data update is auditable.

`server.py` now calls `_load_wear_caps()`, which reads that file and falls back
to `WEAR_CAPS_DEFAULT` (the previous hardcoded list) on any problem: missing
file, wrong length, non-int, negative, or a zero slot. A slot the catalogue
could not resolve keeps its known-good bound rather than `0`, which would make
the part unsellable.

`test_wardrobe.py` no longer `literal_eval`s `WEAR_CAPS` from source (it is
computed now); it mirrors `_load_wear_caps` and still asserts the vest/slot
invariant. `tools/test_catalogue.py` builds synthetic RPF7 archives and proves
TOC parsing, nested walking, suffix variants (`_u`/`_r`/plain), caps mapping,
and garbage tolerance.

### 11.2 `resources/qb-core/server/rp.lua` -- Lua entry point

A new server script, registered in `fxmanifest.lua` after `server/main.lua`.

- `QBCore.RP.{SetRole, Arrest, Heal, Call911, Rob, Paid, GetRole}` all funnel
  through `NusaBridge('rp', {source, verb, fields})`.
- Mirrored onto `QBCore.Functions` (`Arrest`, `Heal`, `Call911`, `Rob`,
  `SetRole`) so existing FiveM-style resources keep working.
- Exported as `exports['qb-core']:RP()`.
- Compile-checked through the server's own Lua worker via
  `tools/lua_compile_check.py` -- the same VM that runs resources, not a
  different interpreter.

Server side gained one bridge op, `op == "rp"`, in `lua_bridge_handler`. It
resolves the source to a character, runs `rpmod.normalize`, then
`rpmod.apply` with the same `rp_context()`. Lua therefore cannot bypass job,
distance, duty, or cash checks: it reaches the identical door as HTTP and UDP.

### 11.3 Citizen action UI (`inventory/city.js`)

`roleplayMenu()` is reachable from the identity screen ("Aksi warga"). It:

- offers **Panggil 911**;
- lists nearby players from `action:'near'` and offers **Tangkap**, **Rawat**,
  and **Rampok tunai** (with an amount field);
- reports server refusals verbatim instead of guessing locally.

The UI deliberately does not gate on its own copy of the rules. A stale client
cannot act on stale policy: the server decides and the message comes back.

Radius text says 3 metre because `action:'near'` uses 3.5 m, while the server
gates arrest/heal at 4 m and rob at 3 m. The list is a convenience; the
authority is the server.

### 11.4 911 coordinates are server-owned

`call911` coordinates became optional. `normalize` accepts either all three
axes or none, and rejects a partial triple as a client bug. When absent,
`_call911` reads `ctx["position"](src)` -- the server's tracked position --
so a modified client cannot dispatch police to somewhere it is not standing.
`rp_context()` gained a `position` key pointing at `_server_position_of`.

### 11.5 Verification

- `test_rp.py` -- wire round-trip, garbage rejection, required-field rejection,
  optional/partial 911 coordinates, range/bool/NaN rejection, arrest/heal/911/
  rob/paid rules, role state, and the server-position fallback.
- `tools/test_catalogue.py` -- RPF7 parsing against synthetic archives.
- `tools/test_relay_e2e.py` -- six verbs over real UDP plus garbage tolerance.
- `test_wardrobe.py`, `test_movement.py`, `test_life.py` still pass.
- `node --check` on `city.js`, `clothes.js`, `surgery.js`, `app.js`.
- `rp.lua` compiles through the live Lua worker.
- Deployed and hash-matched: `server.py`, `rp.py`, `test_rp.py`,
  `test_wardrobe.py`, `tools/gamedata_catalogue.py`, `tools/test_catalogue.py`,
  `tools/lua_compile_check.py`, `resources/qb-core/server/rp.lua`,
  `resources/qb-core/fxmanifest.lua`, `resources/.../inventory/city.js`.
  Backup at `/opt/fiveind/backups/pre-rp2-20261224-071057`. Service healthy,
  `luaError: ""`, `city.js` UI override revision `1edff993484a4044babd45fa8e9af8e1`
  and served bytes match local.

### 11.6 Still open

- `gamedata.json` remains `files: []` because no GTA V data tree is on the VPS.
  `tools/gamedata_catalogue.py` is ready and `build_gamedata_manifest.py`
  already produces `files[]`; both need a real source directory.
- `homeKeys` is still an honest empty list (no housing table yet).
- The native surgery path validates and applies a face but does not return a
  receipt and does not charge; `do_face_surgery` stays as the authoritative
  charge path for any build that forwards it.

---

## 12. Admin panel

A WebView app like `phone` and `inventory`, not a new native surface. That
matters: it inherits the existing transport, the existing session resolution,
and the existing override mechanism, so restyling it is a file drop.

### 12.1 Layout

```
resources/roleplay-loading/city/admin/
    index.html   markup + tab shell
    admin.css    obsidian glass, cyan accent, reduced-motion honoured
    admin.js     request shaping, rendering, no business rules
```

Registered as `UI_APPS = (..., "admin")` with `UI_DEFAULT_DIRS["admin"]`
pointing at that folder. Served at `/api/game-account/ui/file/admin/<rel>`,
overridable through the same `POST /api/store/admin/ui/admin` route the other
apps use. Verified live: all three files return 200 and appear in the
`/api/game-account/mods` UI manifest.

### 12.2 Opening it

The panel is an iframe inside the inventory WebView, exactly like the phone
overlay. `openAdminOverlay()` in `city.js` appends it; the panel's Tutup button
posts `{adminClose:true}` to its parent, which removes the frame.

The button only renders when `state.isAdmin` is true. That flag is set in
`do_action` from the authenticated profile:

```python
if "isAdmin" in res:
    res["isAdmin"] = bool(is_admin_profile(prof))
```

`city_public_state` has no profile handle, so it always emits `False`; the
action handler overwrites it before the payload leaves. A client that edits the
JSON in transit gains nothing anyway -- the actions themselves are gated.

### 12.3 The gate

`do_action` gained one branch above the roleplay block:

```python
if action in ADMIN_ACTIONS:
    if not is_admin_profile(prof):
        raise ValueError("Aksi admin ditolak.")
    handler = admin_panel.ACTIONS.get(action)
    ...
    return handler(admin_context(), src, ch, b)
```

`ADMIN_ACTIONS` is an explicit frozenset of the 15 verbs, so a typo cannot fall
through to "unknown action" and look like a transport bug. `test_admin_gate.py`
drives the real `do_action` and asserts every one of the 15 is refused for a
non-admin, that an admin reaches the handler with the body intact, and that
`isAdmin` cannot be spoofed from the request body.

### 12.4 Actions

| action | what it does |
|---|---|
| `admin.state` | online players, jobs, items, spawns, weather, clock, flags |
| `admin.players` | player list only |
| `admin.kick` | kick a source |
| `admin.ban` / `admin.unban` | ban by discord or source |
| `admin.setjob` | job + grade, publishes `OnJobUpdate` |
| `admin.money` | grant or deduct on cash/bank/crypto |
| `admin.item` | grant an item |
| `admin.tp` | teleport to a named spawn, or explicit coords |
| `admin.notify` | notify one source or `-1` for everyone |
| `admin.announce` | broadcast announcement |
| `admin.weather` / `admin.time` | world state |
| `admin.revive` | clear dead/laststand, restore health |
| `admin.flags` | recent anti-cheat flags |

`admin_panel.py` never writes SQL and never mutates money directly. Every
mutation calls the same helper a console command uses -- `DB.money_change`,
`DB.set_job`, `kick_source`, `ban_target`, `send_notification` -- so the audit
trail is identical whichever surface an admin used. `test_admin.py` asserts
each mutating action produces exactly one audit row.

Validation is server-side and strict: money is bounded to ±10,000,000 and
rejects zero, unknown accounts, unknown targets and non-integers; weather must
be one of the 13 valid GTA names; hour 0–23 and minute 0–59; teleport to an
unknown spawn name is refused rather than silently no-op'd.

### 12.5 Spawn points

`SPAWN_POINTS` is new in `server.py`: legion, alta, sandy, paleto, airport,
garage, each with real GTA V ground coordinates and a label. It backs
`admin.tp` today and is the table the player-spawn work will use. The client
may only name a point; it never supplies coordinates, so a modified client
cannot teleport by inventing x/y/z.

### 12.6 Notifications

Documented alongside the panel because they share the event bus. `target -1` is
everyone; any other value is a source id.

```
send_notification(-1, "Server restart", title="Info", kind="warning")
send_notification(7, "Pesananmu siap", kind="success")
```

Three entry points: the Python helper, `POST /api/store/admin/notify` with
`X-Admin-Token`, and `sendNotification(target, text, opts)` in `lua_prelude.lua`.
A broadcast is stored once in the global ring with target `-1`, not copied per
source, so one entry serves all players and a late joiner does not replay old
broadcasts.

`EventBus.broadcast()` was cleaned up: it had an unused `targets = list(...)`
that suggested per-source fan-out. It now documents the single-entry behaviour.

Verified by `test_notify.py` (fan-out, late joiner, cursor, per-source ack does
not consume the broadcast, bad targets) and `tools/test_notify_e2e.py`
(kind fallback, duration clamp).

### 12.7 Verification

- `test_admin.py` -- state shape, notify targets, money bounds, teleport,
  weather/clock, moderation, audit-per-mutation, action table completeness.
- `test_admin_gate.py` -- gate refuses all 15 for non-admins, admin reaches the
  panel, role variants, context shape, spawn point sanity, `isAdmin` spoofing.
- `test_notify.py`, `tools/test_notify_e2e.py` -- notification fan-out.
- `node --check` on `admin.js` and `city.js`.
- All existing suites still pass.
- Deployed and hash-matched: `server.py`, `gameplay.py`, `admin_panel.py`,
  `test_admin.py`, `test_admin_gate.py`, `test_notify.py`,
  `tools/test_notify_e2e.py`, `admin/index.html`, `admin/admin.css`,
  `admin/admin.js`, `inventory/city.js`. Backup at
  `/opt/fiveind/backups/pre-admin-20261224-075613`. Service healthy,
  `luaError: ""`. `city.js` UI override revision `8a66e479fe2642bb4564f164ca388bd1`,
  served bytes match local.

### 12.8 Still open

- The panel has no rate limit of its own; it relies on `ANTICHEAT.allow_event`
  on the poll path. Worth adding per-admin throttling before opening it to
  staff beyond the owner.
- Ban/unban take a raw Discord id because there is no `account_by_discord`
  helper yet. A lookup would let the panel offer a picker instead of a text box.

---

## 13. P2P join target — why the client hosted a private room (build 11 fix)

### Symptom
After `StartGame` the arrival screen sat on "Dalam perjalanan menuju kota…"
forever. Device log (build 9) showed:

```
[p2p] server: 13.55.183.221:49625
[p2p] hosting: code NVSA-BAYR-P001, UDP 33776
left the session NVSA-BAYR-P001
```

The client was **hosting** a room instead of joining the server's, and the VPS
showed zero players and zero sessions.

### Root cause
`activateRoleplay` did two things that forced the host path:

1. It passed the **raw 12-char code** to `compat_SetOnlineMode(3, code)`.
   `ParseTarget` (`0x185810`) requires the full `gtavmp:2.<code>.<payload>`
   grammar, so `online_session_code` (`0x176658`) parsed nothing and returned
   an empty string.
2. It called `compat_OnlineSetSessionInfo("made=1\nhost=1\nstate=session\n…")`,
   which sets the host flag. `p2p_game_session` (`0x1862bc`) then takes the
   `StartSession(code, host=1, rand)` branch at `0x18667c` and opens a private
   room.

### Verified target grammar
`ParseTarget` (`0x185810`):

- `strncmp(input, "gtavmp:2.", 9) == 0`
- `strlen(rest) >= 12`, code copied from `+9` for 12 bytes
- byte at offset `0x15` must be `'.'`
- payload starts at `+0x16`

Payload layout (as written by `p2p_server_target` at `0x18b914`):

- byte 0 — candidate count, clamped to 8, `0` = invalid
- per record — `b0` (bit0: 0 = IPv4 4 bytes / 1 = IPv6 16 bytes,
  `b0 >> 1` = transport kind), address bytes, 2-byte big-endian port

`compat_P2pJoin` (`0x18c8f4`) only takes the join path when a candidate has
**kind 7** and its address/port match the server descriptor at `0x446de0`.
`p2p_server_target` writes exactly that for our server, so the client can build
the same string itself.

The encoder `B64` (`0x185d5c`) uses the alphabet at `0x2d2c9f`
(`ABC…xyz0123456789-_`) with **no** `=` padding — identical to
`base64.urlsafe_b64encode(...).rstrip('=')`.

For `13.55.183.221:49625` + `NVSABAYRP001`:

```
payload = 01 0e 0d 37 b7 dd c1 d9
target  = gtavmp:2.NVSABAYRP001.AQ4NN7fdwdk
```

### Fix (build 11)
`NusaEngineModule.activateRoleplay` now:

- builds the full target in Swift via `p2pJoinTarget(code:host:port:)`
  (with `encodeP2pPayload` mirroring the engine's encoder),
- sets `MACPORT_ONLINE_CODE` to that **full** target and calls
  `compat_SetOnlineMode(3, fullTarget)`,
- keeps `setOnlineServer(target)` and `MACPORT_ONLINE_SERVER`,
- writes `0x3c59f8 = 1` then calls `compat_P2pActive`,
- **removes** the forced `compat_OnlineSetSessionInfo`, the
  `0x446a08 → 0x446f90` mirror, and the `0x446a08 → 0x446b70` room-code seed.

The seed was dead code: `0x446b70` is only *read* (`0x186d58`, `0x1876fc`,
`0x19d518`) and cleared (`0x186d70`, `0x19d504`), never consumed on the join
path.

Launch order is unchanged: `FIStartRoleplayHook` → `online_set_mods_signature(NULL)`
→ `invokeObjCSharedBeginGame` → `online_begin_account(discord, roleplayName)`
→ `StartGame`.

### Diagnostics
Build-10's 5-timer probe sweep was replaced by a single `logP2pState(tag:)`
line at `postStart` plus `t+8s / t+20s / t+45s`. Each line reports session
state, P2P view state, arrived flag, HELLO count, host flag, socket flag,
server room-code length and the resolved server `addr:port`, plus one
`roleplay:` line with `joinTargetLen / mode / active / sessionState /
codeLen / roomLen`.

### Expected success signal
VPS `gtav-online` journal should log the client's HELLO and the server's room
registration (`the server's session: … came in`, `hosts it now`), and the device
log should stop showing `hosting: code …`.

---

## 14. Character creator (GTA Online freemode) bridge (2026-12-26)

Found while looking for 5IVEIND leftovers in `libgtacompat.dylib` (Python `lief` +
`capstone`; `rea` has no Mach-O provider on Windows). The engine already ships the
freemode creator, so ped customisation does not need a new editor.

### Native contract (offsets are libgtacompat VAs)
| Function | VA | Behaviour |
|---|---|---|
| `compat_OnlineCreatorOpen(const MacportOnlineChar*, int edit)` | `0x17f82c` | Under lock `0x445598` copies `0x2c4` bytes into the global at `0x446008`, clears result flag `+0x2cc`, sets active flag `+0x2dc = 1`, stores `edit != 0` at `+0x2dd`. The engine's own UI loop polls those flags. `edit=0` is "Create your character", `edit=1` is "Edit your character". |
| `online_creator_get(MacportOnlineChar*, bool*)` | `0x17fa98` | memcpy of the same `0x2c4` bytes out, plus the `+0x2dd` flag. |
| `compat_OnlineCreatorTake(MacportOnlineChar*)` | `0x17f974` | Returns `+0x2cc` (1 = a result is ready) and copies the struct out only then. |
| `compat_OnlineCreatorDone()` | `0x17f9dc` | Returns the `+0x2d0` status word. |
| `online_creator_at_start(bool)` | `0x1817b0` | Setter for the "start the game in the creator" flag at `0x446878`; the getter `compat_OnlineCreatorAtStart` is `0x1817bc`. |
| `online_set_creator_hook(void(*)(bool))` | exported | Callback hook for creator open/close. Not used yet. |

`MACPORT_CREATOR_TEST=1` is read in `CreatorOpen` (debug path).

### Persistence format
`Documents/Rockstar Games/GTA V/Online/character.json` with the keys `mother`, `father`,
`resemblance`, `skinTone`, `features`, `eyeColour`, `hairColour`, `hairHighlight`,
`overlays` (entries carry `colour2`, `texture`, `palette`). Siblings: `outfits.json`,
`weapons.json`, `money.json`, `work.json`. The exact `overlays` entry schema is not
confirmed, so `server/creator.py` bounds it generically instead of pinning it.

### What was built
- `server/creator.py`: range-checked sanitiser, 16 KiB cap, unknown keys dropped.
- Server actions: `appearance.creator` (once per character, sets `metadata.creator_done`)
  and admin-only `appearance.creator.reset`. `/play` returns `character.creator` and
  `character.creatorDone`.
- Swift: `readCreatorJson`, `writeCreatorJson` (empty string deletes the file so looks never
  leak between characters), `openCreator(edit)`.
- RN: `store.tsx` writes the saved looks before launch, polls the file after the player
  presses KUSTOM KARAKTER and uploads it; `session.tsx` shows the one-time button.

### Not verified on device
- Whether the engine writes `character.json` at creator finish or only on a later save.
- Whether `openCreator` raises the creator UI while the engine is already in the world.
- `0x2dd` is documented from both ends but its meaning (`edit`) is inferred from the
  "Create"/"Edit" strings.

### P2P note from the same pass
`compat_P2pJoin` (`0x18c8f4`) calls `p2p_roleplay_server_spec` (`0x188f94`) at `+0xe9c`.
That function normalises a `host:port` spec (port must equal `49625`, i.e. `0xC1D9`) and
stores the "roleplay server" flag at `[state+0x1f8]`. `13.55.183.221:49625` already fits it,
so it does not explain `session=0 sock=0 srv=0.0.0.0:0`; the diagnostic build (`cd2aa41`)
samples the P2P state at 1/2/4/8/15/20/30/45/60 s to find where the socket never opens.
