# libgtacompat.dylib - full teardown map

Reverse-engineered map of the NusaBay iOS engine shim, so we can customise it ourselves.

| fact | value |
|---|---|
| file | `engine-bundle/Frameworks/libgtacompat.dylib` |
| sha256 | `935b307fb80c145a6b2b1743e399e641a9765180b6def0cbf811090cb66e4d30` |
| format | Mach-O 64-bit arm64, dynamic library |
| fixups | `DYLD_CHAINED_FIXUPS` (no classic relocations) |
| `__text` | va `0x4000`, size `0x2502a8` |
| symbols | 13,670 |
| exported functions | 1,446 |
| `compat_*` exports | 205 |
| `FiveInd*` exports | 127 |
| ObjC classes | 82 (117 classname strings) |
| `objc_msgSend$` stubs | 2,176 |

## How to xref in this binary (important)

Classic `adrp` + `add` xrefs return nothing here. Two reasons:

1. C strings are reached through `__cfstring` structs in `__DATA_CONST.__cfstring`
   (`[chars_ptr, length, flags, extra]`, 32 bytes each). Code loads the struct slot,
   not the character data.
2. ObjC calls go through the `__objc_stubs` trampolines (va `0x255ec0`, size `0x11000`),
   one named stub per selector, e.g. `_objc_msgSend$setArrivalIdentity:`.

Reliable recipe:

```
selector -> sym["_objc_msgSend$<sel>"] -> stub address
         -> scan __text for BL whose target == stub address
         -> those are the real call sites
```

Xrefing the `__objc_selrefs` slot directly yields 0 hits and wastes time.

## Section layout (relevant parts)

| section | va | size |
|---|---|---|
| `__text` | `0x4000` | `0x2502a8` |
| `__objc_stubs` | `0x255ec0` | `0x11000` |
| `__objc_methlist` | `0x266f18` | `0x5e54` |
| `__cstring` | `0x2fc010` | `0x3dd83` |
| `__objc_methname` | `0x339d93` | `0x109d1` |
| `__objc_classname` | `0x34a764` | `0x780` |
| `__objc_const` | `0x3ac000` | `0xf380` |
| `__objc_selrefs` | `0x3bb380` | `0x5470` |
| `__DATA_CONST.__cfstring` | `0x37aff8` | `0x25760` |

## Spawn / arrival

Native API (exported):

```
_FiveIndOpenSpawnPicker       0x71264   -> PresentSpawnPicker(bool, uint32) @0x712ec
_FiveIndCloseSpawnPicker      0x71210
_FiveIndSpawnSelection        0x71dc0   -> reads global flag at 0x4108a0
_FiveIndPublishCoordinates    0x218a7c
_FiveIndInjuryPosition        0x6f4e4
```

The picker is a **native UIKit view**, not a WebView:
`PresentSpawnPicker(bool, unsigned int)` at `0x712ec` is a C++ static that builds a
UIStackView (`initWithArrangedSubviews:`, spacing 8) and presents it. The latch at
`0x4108a0` is the "spawn picker is open" byte; `_FiveIndSpawnSelection` simply returns it,
and `_FiveIndOpenSpawnPicker` clears it before calling `FiveIndSessionCycle`.

`0x71dd0` shows the call shape: `ldrb w8, [x0,#0x24]` + `ldr w1, [x0,#0x20]` then
`b PresentSpawnPicker` — so the presenter takes two args out of a state struct.

The design is already server-authoritative. `FIAccount` holds an `arrivalIdentity`
string (ivar at `+0x2d0`), not raw coordinates. The server sends an identity name and
native resolves the position. That matches our `SPAWN_POINTS` name-keyed design.

Call sites, found via stub xref:

| selector | stub | call sites |
|---|---|---|
| `arrivalIdentity` | `0x256e00` | `0x2c154`, `0x324f4`, `0x337a8`, `0x6e260` |
| `setArrivalIdentity:` | `0x260560` | `0x325a0`, `0x3348c`, `0x33840`, `0x33f48`, `0x34840`, `0x699b8`, `0x6e380` |
| `injuryPosition:y:z:` | `0x25b4e0` | `0x6f524` |
| `recordInjury:` | `0x25e9c0` | `0x6f424` |
| `finishInjury` | `0x259d20` | `0x6f5f4` |
| `leaveCity:` | `0x25c320` | `0x211618` |
| `requestEMS:token:failure:` | `0x25f2a0` | `0x66e08`, `0x67234`, `0x672ac`, `0x68754`, `0x68774` |
| `useCarry:slot:` | `0x266760` | `0x6f9c8` |
| `cityRequest:reply:` | `0x257f80` | 27 sites, all RP traffic |

`-[FIAccount injuryPosition:y:z:]` (`0x681a8`) reads a 3-element array at `+0xa8` and
writes three `floatValue` results: that is the server `injuryPosition` triple as JSON.

`-[FIAccount cityRequest:reply:]` (`0x6c174`) forwards into `gameRequest:body:reply:`.
Every RP action from the UI goes through it.

## Hardcoded city data (5IVEIND defaults)

Everything below is baked into `libgtacompat.dylib`. None of it is streamable and none
of it comes from the server — it is the engine's own idea of where the city's
services are. Coordinates are GTA V world space, metres.

### Parking spots — `FICityPlace` table at `__const 0x379e00`

Row layout (stride 64): `+0x00` pad, `+0x08` `float x`, `+0x0C` `float y`,
`+0x10` `float z`, `+0x14` `float heading`, `+0x18` label cfstring, `+0x1C` service
name. Consumed by `-[FIStreetMap addPins]` (`0x1f1184`), which turns each row into a
map pin, and by `FIStreetMap nameForPin:` / `locate`.

| # | x | y | z | h | label |
|---|---|---|---|---|---|
| 1 | -950.31 | -2706.23 | 13.83 | -104.36 | Parkir · Bandara LSIA |
| 2 | 215.80 | -810.10 | 30.73 | 158.00 | Parkir · Legion Square |
| 3 | 275.40 | -345.00 | 44.92 | 160.00 | Parkir · Pillbox Hill |
| 4 | 409.40 | -998.40 | 29.27 | 51.00 | Parkir · Mission Row |
| 5 | -1184.90 | -1508.20 | 4.38 | 125.00 | Parkir · Vespucci Beach |
| 6 | -1522.70 | -451.60 | 35.59 | 230.00 | Parkir · Del Perro |
| 7 | -795.10 | -202.50 | 37.28 | 120.00 | Parkir · Rockford Hills |
| 8 | 638.80 | 205.10 | 97.50 | 70.00 | Parkir · Vinewood |
| 9 | 1037.20 | -771.00 | 58.00 | 145.00 | Parkir · Mirror Park |
| 10 | 65.40 | -1728.30 | 29.30 | 50.00 | Parkir · Davis |
| 11 | 971.10 | -1023.30 | 40.85 | 90.00 | Parkir · La Mesa |
| 12 | -3142.10 | 1093.30 | 20.69 | 80.00 | Parkir · Chumash |
| 13 | 1179.30 | 2659.80 | 37.81 | 0.00 | Parkir · Harmony |
| 14 | 1737.60 | 3710.30 | 34.14 | 21.00 | Parkir · Sandy Shores |
| 15 | 1693.50 | 4786.50 | 41.92 | 90.00 | Parkir · Grapeseed |
| 16 | -73.40 | 6427.90 | 31.44 | 45.00 | Parkir · Paleto Bay |

`Parkir` (bare) is the service key at `0x333e7e`; `garage2`, `garage3`, `garage6`,
`garage9`, `garage12`, `garage15` are the garage slot ids referenced by the same
table.

### Service labels (strings at `__cstring`, no coordinates attached)

These are the pin categories `-[FIStreetMap addPins]` filters on. The label text is
hardcoded; the positions come from the `FICityPlace` rows above plus whatever the
server sends.

| string | va | service key |
|---|---|---|
| `Bank · Setor dan tarik` | `0x33750c` | `bank` |
| `Operasi plastik · Pillbox` | `0x337524` | `surgery` |
| `market` | — | shop pin |
| `arms` | — | gun shop pin |
| `barber` | — | barber pin |
| `clothes` | — | clothing pin |
| `garage` | — | garage pin |
| `bike1` / `bike2` | — | bicycle rental |
| `fuel` | — | petrol station |

The pin icons are built with `systemImageNamed:` + `systemRedColor` / `systemGreenColor`
inside `addPins`, so a theme can recolour them by remapping those two colours.

### Other baked-in coordinates

| what | va | value |
|---|---|---|
| Legion Square default spawn | `__const 0x379e28` | `215.8, -810.1, 30.7`, h `158` |
| legacy arrival table (4 rows, no heading) | `__const 0x379d90` | `253, 2599, 44.9` / `-800, -1504, 0.5` / `-1114, -2883, 13.95` / `1741, 3285, 41.1` |
| `-950.31, -2706.23, 13.83` | `0x37a000` | duplicate of row 1, used by the parking flow |

The `0x379d90` block is the old four-entry arrival list (Sandy, Vespucci-ish,
LSIA, Sandy airport); the live picker at `0x379e00` supersedes it.

### What this means for us

- Our `SPAWN_POINTS` in `server/server.py` already matches rows 1–3 of the parking
  table plus Paleto/Sandy/garage, so a pick in the native panel lands where the
  engine expects.
- The 16 parking rows are **not** editable without patching the dylib, but they are
  only map pins and garage anchors. The server stores the chosen point (`spawn.set`);
  moving the ped to it natively is still open.
- `Bank · Setor dan tarik` and `Operasi plastik · Pillbox` are labels only; the
  actual bank/surgery logic is already server-side (`do_face_surgery`,
  `SURGERY_PRICE`).

## Customisation hooks we can call from our Swift module

These are exported C symbols. Declare them in `NusaEngineModule.swift` and call them
directly. This is the whole point of the teardown.

| export | addr | signature | use |
|---|---|---|---|
| `FiveIndPublishCoordinates` | `0x218a7c` | `void(float x, float y, float z, float w)` | publish coordinates; does **not** move the ped (see below) |
| `FiveIndShowNotice` | `0x1aff64` | notice text | native toast, no WebView needed |
| `FiveIndTakePhoneWaypoint` | `0x218800` | waypoint | set GPS from server |
| `FiveIndOpenSpawnPicker` | `0x71264` | `void(bool)` | show native spawn picker |
| `FiveIndCloseSpawnPicker` | `0x71210` | `void(void)` | dismiss it |
| `FiveIndSpawnSelection` | `0x71dc0` | `bool(void)` | is picker open? |
| `FiveIndPublishCarKey` | `0x2155e0` | car key payload | garage / key handoff |
| `FiveIndCityTakeGun` | `0x20f4b8` | gun | weapon pickup from RP |
| `FiveIndTakeCarOpen` | `0x215774` | vehicle | open vehicle interaction |
| `FiveIndRescueSend` | `0x6f61c` | rescue payload | EMS flow |
| `FiveIndRadioPush` | `0x24c888` | radio state | push radio UI |
| `FiveIndDeviceWalkReset` | `0x1af004` | `void(void)` | reset the walk stick |

### `FiveIndPublishCoordinates`

Correction: an earlier version of this report called this the spawn primitive. It only publishes
coordinates for the compat layer; it does not place or move the ped.

Body at `0x218a7c`:

1. Checks global gate `[0x35d7c0]` (bit 0) and gate `[0x44e67c]`; returns if either is off.
2. Builds a 4-lane float vector from `s0,s1,s2,s3` (`mov v5.s[1], v1.s[0]` ...).
3. NaN / range validation (`bic v5.4s,#0x80,lsl#24`, `cmge`, `umaxv`) — returns on failure.
4. Takes an atomic rate-limit latch at `0x44e5d0` (`ldaxrb`/`stlxrb`) so callers can't spam.
5. Scales and stores the position.

So: `(x, y, z, heading)`, validated, rate-limited.

## WebView bridge classes (how we customise UI)

Each is a `WKScriptMessageHandlerWithReply`, a JS `postMessage` surface with a reply:

- `FIArrivalHandler`
- `FICityWeb`
- `FIClipBridge`
- `FIDeviceBridge`
- `FIGrabBridge`
- `FIPauseHandler`
- `FIPhoneTextPage`
- `FIRPScriptDiagnostic`

They reply, so a page can ask native and await an answer. That is the hook for the
admin panel, spawn picker, and any chat surface.

### Chat push path (confirmed)

`_FiveIndCityAnnounce` (`0x20f31c`) is a block invoke. Its body reads the city
WebView from a struct field: `adrp x19, #0x44c3d0` + `ldr x0, [x19, #0x328]`,
so the slot is **`0x44c6f8`**. It guards on `isHidden`, then calls
`FIWebSend` (`0x20d3bc`) with the event name `announce` (`0x37cbf8`) and
`{text: <arg>}` (`0x37d7f8` = `text`). That is the same `window.cityEvent`
surface the HUD's `city.js` exposes, so a direct
`evaluateJavaScript:` on `0x44c6f8` reaches it without the `FIWebSend` dictionary
round trip.

`-[TCOverlay showChat]` (`0x1ea104`) is a `UIAlertController` with one text
field; its send block (`0x1ea3d8`) calls `_compat_OnlineSendChat` (`0x1786c8`),
which only appends to the engine's own session chat queue. Our RP server never
sees it, which is why the chat composer is a separate native overlay.

## ObjC classes by function

### Launcher / boot

**`MPLauncherViewController`** (176)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-accountSyncStopped:`
- `-acknowledgeSupporterWelcome:account:key:`
- `-actionRow:detail:button:`
- `-addonButtonTapped:`
- `-addonSwitchToggled:`
- `-avatarTapped`
- `-benchmarkTapped`
- `-buildData`
- `-buildGames`
- `-buildMods`
- `-buildOnline`
- `-buildRoleplay`
- `-buildSettings`
- `-canEditProfile:`
- `-canShowIntro`
- `-cancelRoleplayConnection`
- `-cancelSupporterWelcome`
- `-card:value:lines:accent:`
- `-catalogCard:`
- `-catalogCardTapped:`
- `-categoryTapped:`
- `-checkLauncherVersion`
- `-checkOnForeground:`
- `-codeTyped:`
- `-confirmProfileLogout:`
- `-connectAccountRelay`
- `-continueLauncherIntro`
- `-continueResourcePlay:`
- `-continueRoleplayPlay`
- `-documentPicker:didPickDocumentsAtURLs:`
- `-dropdownButton:`
- `-editCharacterTapped`
- `-editPasswordTapped`
- `-editServerPasswordTapped`
- `-editServerTapped`
- `-editTouchControls`
- `-enableVoiceMicrophone:`
- `-enterCodeTapped`
- `-exportGraphicsAsText:from:`
- `-finishSupporterWelcome:`
- `-gamePlaces:`
- `-gestureRecognizer:shouldReceiveTouch:`
- `-hideSaves`
- `-hideScriptHook`
- `-importGraphicsData:`
- `-importGraphicsFromClipboard:`
- `-importMod`
- `-importModsFrom:`
- `-importMusic`
- `-importMusicFrom:`
- `-importPlan:rejected:`
- `-importSave`
- `-importTick`
- `-initWithPlay:host:`
- `-inspectStorage`
- `-installResume:`
- `-installedRow:`
- `-joinUpdateDiscord`
- `-launch:`
- `-launch:confirmedResume:`
- `-launchOnline:creator:`
- `-launcherOutdated:`
- `-layoutData`
- `-layoutGames:safe:`
- `-layoutMods`
- `-layoutOnline:safe:`
- `-layoutRows`
- `-layoutSettings`
- `-listedTapped:`
- `-micTapped:`
- `-modRemoveTapped:`
- `-modRowTapped:`
- `-modToggled:`
- `-modeTapped:`
- `-modsSection:`
- `-modsTagTapped:`
- `-msaaOffTapped`
- `-narrowScreen`
- `-nearbyTapped:`
- `-nextTiles`
- `-nextTilesIn:tiles:`
- `-noticeActivity:`
- `-noticeSlotAvailable`
- `-onQuit`
- `-onlinePlayTapped`
- `-openDiscord`
- `-openFiles`
- `-openGithub`
- `-openLanguageFolder`
- `-openLogs`
- `-openModsFolder`
- `-openMusicFolder`
- `-padBack`
- `-padFocusPreferred`
- `-padPage`
- `-padPressed:`
- `-padRelease`
- `-padSelectTab:`
- `-padTick`
- `-passwordTyped:`
- `-pasteInviteTapped`
- `-pickInvite:label:`
- `-pickSlotFor:rejected:`
- `-playTapped`
- `-pollLauncherNotices`
- `-pollRoleplayServer`
- `-pollRoleplayServerWithVerifiedJob:`
- `-prefersStatusBarHidden`
- `-prepareAccountPlay`
- `-prepareResources`
- `-presentAccountLogin:`
- `-queueSupporterWelcomeForPlay:`
- `-quitTapped`
- `-realOnlineTapped`
- `-refreshAccountAvatar`
- `-refreshPresets`
- `-refreshServerRow`
- `-reloadData`
- `-reloadMods`
- `-reloadNearby`
- `-reloadOnline`
- `-reloadRows`
- `-reloadSaves`
- `-reloadScriptHook:`
- `-reloadTouchSettings`
- `-renameFiveindAccount:`
- `-requireLegacyCleanup:attempt:`
- `-requireRoleplayMicrophone`
- `-resourceNotice:`
- `-resumeResourceRelog:`
- `-roleplayButtonTapped`
- `-roleplayTapped`
- `-rowButton:`
- `-runServerTapped`
- `-scan`
- `-scheduleLauncherNotices:`
- `-scriptHookLine:`
- `-scriptRemoveTapped:`
- `-scriptRow:detail:symbol:on:bin:`
- `-scriptToggled:`
- `-scrollViewDidScroll:`
- `-selectTab:animated:`
- `-serverPasswordTyped:`
- `-serverTyped:`
- `-setImporting:`
- `-setOnQuit:`
- `-settingChanged`
- `-settingsActionPressed:`
- `-settingsLocked`
- `-showData`
- `-showGames`
- `-showLauncherUpdate:`
- `-showOnline`
- `-showRestriction:`
- `-showRoleplay`
- `-showSaves`
- `-showScriptHook`
- `-showSettingsCategory:animated:`
- `-showSupporterWelcome`
- `-stopLauncherNotices`
- `-stopResourcePlay:message:`
- `-storageIdle`
- `-tabTapped:`
- `-talkModePicked:`
- `-textButton:font:color:kern:action:`
- `-tileTapped:`
- `-toggleSidebar`
- `-undoTapped`
- `-useLanguage:`
- `-viewDidAppear:`
- `-viewDidLayoutSubviews`
- `-viewDidLoad`
- `-viewWillDisappear:`
- `-voiceRangePicked:`

**`MPBootLogoView`** (27)

- `-.cxx_destruct`
- `-crawlFor:`
- `-fill`
- `-glideTo:`
- `-hitTest:withEvent:`
- `-initWithFrame:`
- `-layoutSubviews`
- `-line`
- `-logo`
- `-pictureSize`
- `-placeLogo`
- `-restSize`
- `-roleplayBrand`
- `-roleplayLoading`
- `-setFill:`
- `-setLine:`
- `-setLogo:`
- `-setPictureSize:`
- `-setRoleplayBrand:`
- `-setRoleplayLoading:`
- `-setSpinner:`
- `-setTarget:`
- `-setTrack:`
- `-spinner`
- `-target`
- `-track`
- `-useNativeCover:`

**`MPLPlayButton`** (12)

- `-.cxx_destruct`
- `-confirmPlayImpact`
- `-dimmed`
- `-faceImage:pressed:`
- `-initWithFrame:`
- `-layoutSubviews`
- `-preparePlayImpact`
- `-setDimmed:`
- `-setEnabled:`
- `-setHighlighted:`
- `-setTitle:symbol:busy:`
- `-startShine`

**`MPLModeCard`** (6)

- `-.cxx_destruct`
- `-initWithArt:title:`
- `-layoutSubviews`
- `-picked`
- `-setHighlighted:`
- `-setPicked:`

**`MPLTile`** (8)

- `-.cxx_destruct`
- `-active`
- `-initWithPreset:`
- `-layoutSubviews`
- `-preset`
- `-setActive:`
- `-setHighlighted:`
- `-setPreset:`

**`MPLStepper`** (11)

- `-.cxx_destruct`
- `-back`
- `-changed`
- `-forward`
- `-initWithFrame:`
- `-padIsFocusUnit`
- `-refresh`
- `-setChanged:`
- `-setSetting:`
- `-setting`
- `-step:`

**`MPLToggle`** (8)

- `-.cxx_destruct`
- `-accessibilityTraits`
- `-flip`
- `-initWithFrame:`
- `-isAccessibilityElement`
- `-on`
- `-setEnabled:`
- `-setOn:`

**`MPLSetting`** (42)

- `-.cxx_destruct`
- `-alsoKeys`
- `-available`
- `-base`
- `-ceiling`
- `-choose:`
- `-custom`
- `-detail`
- `-dirty`
- `-find:`
- `-index`
- `-key`
- `-label`
- `-labels`
- `-load:`
- `-locked`
- `-lockedLabel`
- `-profileId`
- `-saved`
- `-setAlsoKeys:`
- `-setAvailable:`
- `-setBase:`
- `-setCeiling:`
- `-setCustom:`
- `-setDetail:`
- `-setIndex:`
- `-setKey:`
- `-setLabels:`
- `-setLockedLabel:`
- `-setProfileId:`
- `-setSaved:`
- `-setSlider:`
- `-setStore:`
- `-setTitle:`
- `-setToggle:`
- `-setValues:`
- `-slider`
- `-store`
- `-title`
- `-toggle`
- `-value`
- `-values`

**`MPLToast`** (18)

- `-.cxx_destruct`
- `-bodyOverflows`
- `-hide`
- `-hideIfPassing`
- `-initWithFrame:`
- `-layoutFill`
- `-layoutSubviews`
- `-offscreen`
- `-onOpen`
- `-open`
- `-setLauncherNoticeStyle:`
- `-setOnOpen:`
- `-setProgressShown:`
- `-showLauncherNotice:body:`
- `-showProgress:title:step:detail:`
- `-showTitle:body:sticky:`
- `-slideIn`
- `-startShine`

**`MPLMessage`** (9)

- `-.cxx_destruct`
- `-accessibilityPerformEscape`
- `-close`
- `-copyText`
- `-initWithFrame:`
- `-layoutSubviews`
- `-padPressed:`
- `+showTitle:body:in:`
- `-tapped:`

**`MPLFreeNote`** (8)

- `-.cxx_destruct`
- `-accessibilityPerformEscape`
- `-close`
- `-initWithFrame:`
- `-layoutSubviews`
- `-openPage`
- `-padPressed:`
- `+showIn:`

**`MPLXmlTree`** (6)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-parser:didEndElement:namespaceURI:qualifiedName:`
- `-parser:didStartElement:namespaceURI:qualifiedName:attributes:`
- `-parser:foundCDATA:`
- `-parser:foundCharacters:`

**`MPLauncherConfig`** (20)

- `-.cxx_destruct`
- `-all`
- `-anyDirty`
- `-byKey`
- `-categories`
- `-graphicsExport`
- `-graphicsImport:summary:`
- `-graphicsSettings`
- `-hasProfile`
- `-hasXml`
- `-init`
- `-load`
- `-objectForKeyedSubscript:`
- `-revert`
- `-saveWithBenchmark:`
- `-setAll:`
- `-setByKey:`
- `-setCategories:`
- `-setHasProfile:`
- `-setHasXml:`

**`MPHudBar`** (7)

- `-.cxx_destruct`
- `-capacity`
- `-initWithSymbol:color:`
- `-layoutSubviews`
- `-setCapacity:`
- `-setValue:`
- `-value`

**`MPHudPanel`** (8)

- `-.cxx_destruct`
- `-initWithFrame:source:`
- `-layoutSubviews`
- `-mapFrame`
- `-placeMap`
- `-setAbility:capacity:active:`
- `-setHealth:armour:wanted:flash:hour:minute:weapon:clip:ammo:`
- `-setMap:`

### Loading / resources

**`FIRoleplayLoadingView`** (10)

- `-.cxx_destruct`
- `-didMoveToWindow`
- `-initWithFrame:playerName:notice:`
- `-sendProgress`
- `-showProgress:`
- `-silenceTheme:`
- `-updateTheme`
- `-webView:decidePolicyForNavigationAction:decisionHandler:`
- `-webView:didFinishNavigation:`
- `-webViewWebContentProcessDidTerminate:`

**`FIResourceInstall`** (51)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-URLSession:dataTask:didReceiveData:`
- `-URLSession:dataTask:didReceiveResponse:completionHandler:`
- `-URLSession:downloadTask:didFinishDownloadingToURL:`
- `-URLSession:downloadTask:didWriteData:totalBytesWritten:totalBytesExpectedToWrite:`
- `-URLSession:task:didCompleteWithError:`
- `-URLSession:task:willPerformHTTPRedirection:newRequest:completionHandler:`
- `-activate`
- `-awaitingRestart`
- `-cancel`
- `-cancelled`
- `-checkpoint:`
- `-discardPartial:`
- `-download:`
- `-fetchPack:path:`
- `-fetchRanges:`
- `-hasDownloads`
- `-hookProgress`
- `-inspectLegacy:`
- `-legacyBytes`
- `-legacyClean`
- `-legacyCount`
- `-matchesTag:`
- `-other`
- `-partialKey:`
- `-pendingActivation`
- `-prepare:coldStart:`
- `-rangeError:`
- `-refreshCatalog`
- `-rejectHTTP:`
- `-removeConfirmedLegacy`
- `-renewLinks`
- `-report:detail:`
- `-requestForPack:`
- `-restorePartial:`
- `-revision`
- `-runtimeStamp`
- `-savePartial:`
- `-setCancelled:`
- `-setHookProgress:`
- `-setOther:`
- `-setTask:`
- `-showTransfer:`
- `-stageDownloads`
- `-stagePack:stage:path:defer:`
- `-task`
- `-transfer:`
- `-unpack:from:into:files:`
- `-verifiedForPlay`
- `-verifyForPlay:`

**`FIResourceHUD`** (16)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-attempt`
- `-dealloc`
- `-finish:`
- `-hitTest:withEvent:`
- `-initInHost:`
- `-movePanel:`
- `-reposition`
- `-resetPanel`
- `-retryDownload`
- `-revision`
- `-setAttempt:`
- `-setRevision:`
- `-showFraction:pack:detail:`
- `-updateDetail`

**`FILaunchMetrics`** (1)

- `-didReceiveDiagnosticPayloads:`

### Account / session

**`FIAccount`** (65)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-acceptLife:`
- `-acceptTrainerRole:`
- `-accountName:reply:`
- `-accounts`
- `-addCityEarnings:`
- `-arrivalIdentity`
- `-background:`
- `-beginGame:`
- `-cancelLogin`
- `-checkGameSession`
- `-cityRequest:reply:`
- `-completeResourceRelogAfterSave`
- `-consumeResourceRelogIntent`
- `-emsPressed`
- `-endGameWithMessage:`
- `-finishInjury`
- `-finishResourceRelogRequest:`
- `-flush`
- `-gameRequest:body:reply:`
- `-hasResourceRelogIntent`
- `-injuryKey`
- `-injuryPosition:y:z:`
- `-injuryTick`
- `-launcherNotices:`
- `-leaveCity:`
- `-loadLife:`
- `-loginFrom:reply:`
- `-logout:`
- `-membership:`
- `-minimumLauncher:`
- `-phoneCall`
- `-phoneRequest:reply:`
- `-phoneSignal:previews:`
- `-playingDisplayName`
- `-playingID`
- `-playingPlayerID`
- `-preparePlayWithRevision:reply:`
- `-presentationAnchorForWebAuthenticationSession:`
- `-publishPulse:`
- `-readGameFile:`
- `-recordInjury:`
- `-relogForResources:`
- `-removeInjuryPanel`
- `-requestEMS:token:failure:`
- `-requestResourceRestart`
- `-requiresReadmission`
- `-rescue:target:`
- `-resourceCatalog:`
- `-resume:`
- `-revivePressed`
- `-saveBeforeExit:reply:`
- `-saveJournal`
- `-sendLife:`
- `-setArrivalIdentity:`
- `+shared`
- `-showCarryNotice:`
- `-supporterWelcome:seen:account:reply:`
- `-takeEffect:`
- `-trainerRequest:reply:`
- `-useCarry:slot:`
- `-verifyResume:`
- `-waitingForResourceRestart`
- `-writeGameFile:data:`

**`FIAccountProfile`** (25)

- `-.cxx_destruct`
- `-accept:`
- `-accessibilityPerformEscape`
- `-account`
- `-button:symbol:title:`
- `-closeProfile`
- `-didChoose`
- `-editable`
- `-finish:`
- `-foreground:`
- `-padPressed:`
- `-padTick`
- `-photo`
- `-pressed:`
- `-refresh`
- `-setAccount:`
- `-setDidChoose:`
- `-setEditable:`
- `-setPhoto:`
- `-showPhoto:`
- `-stat:symbol:value:detail:`
- `-viewDidAppear:`
- `-viewDidDisappear:`
- `-viewDidLoad`
- `-viewWillLayoutSubviews`

**`FIAccountTransport`** (1)

- `-URLSession:task:willPerformHTTPRedirection:newRequest:completionHandler:`

**`FICityWait`** (18)

- `-.cxx_destruct`
- `-body`
- `-cancelWait`
- `-completion`
- `-finish:status:error:`
- `-leave:`
- `-nextPoll`
- `-poll`
- `-popup`
- `-retries`
- `-setBody:`
- `-setCompletion:`
- `-setPopup:`
- `-setRetries:`
- `-setTicket:`
- `-setToken:`
- `-ticket`
- `-token`

**`FIArrivalHandler`** (3)

- `-userContentController:didReceiveScriptMessage:replyHandler:`
- `-webView:decidePolicyForNavigationAction:decisionHandler:`
- `-webViewWebContentProcessDidTerminate:`

### City WebView bridges

**`FICityWeb`** (3)

- `-userContentController:didReceiveScriptMessage:replyHandler:`
- `-webView:decidePolicyForNavigationAction:decisionHandler:`
- `-webViewWebContentProcessDidTerminate:`

**`FIClipBridge`** (6)

- `-emergencyExit:`
- `-userContentController:didReceiveScriptMessage:replyHandler:`
- `-webView:decidePolicyForNavigationAction:decisionHandler:`
- `-webView:didFailNavigation:withError:`
- `-webView:didFailProvisionalNavigation:withError:`
- `-webViewWebContentProcessDidTerminate:`

**`FIDeviceBridge`** (4)

- `-userContentController:didReceiveScriptMessage:replyHandler:`
- `-webView:decidePolicyForNavigationAction:decisionHandler:`
- `-webView:didFailProvisionalNavigation:withError:`
- `-webViewWebContentProcessDidTerminate:`

**`FIGrabBridge`** (4)

- `-.cxx_destruct`
- `-page`
- `-setPage:`
- `-userContentController:didReceiveScriptMessage:replyHandler:`

**`FIPauseHandler`** (4)

- `-.cxx_destruct`
- `-owner`
- `-setOwner:`
- `-userContentController:didReceiveScriptMessage:replyHandler:`

**`FIPhoneTextPage`** (17)

- `-.cxx_destruct`
- `-body`
- `-current`
- `-cycle`
- `-limit`
- `-owner`
- `-save`
- `-setBody:`
- `-setCycle:`
- `-setLimit:`
- `-setOwner:`
- `-setSave:`
- `-setText:`
- `-store`
- `-text`
- `-textView:shouldChangeTextInRange:replacementText:`
- `-viewDidLoad`

**`FIRPScriptDiagnostic`** (4)

- `-.cxx_destruct`
- `-setSurface:`
- `-surface`
- `-userContentController:didReceiveScriptMessage:`

### Phone

**`FIPhone`** (54)

- `-.cxx_destruct`
- `-addNumber`
- `-alias`
- `-browsingOlder`
- `-closePhone`
- `-contacts`
- `-contactsOnly`
- `-dial`
- `-draft`
- `-inbox`
- `-loadOlder:`
- `-loading`
- `-messages`
- `-more`
- `-nameFor:`
- `-nonce`
- `-number`
- `-numberOfSectionsInTableView:`
- `-openThread:`
- `-peer`
- `-refreshAgain`
- `-refreshPhone`
- `-setAlias:`
- `-setBrowsingOlder:`
- `-setContacts:`
- `-setContactsOnly:`
- `-setDraft:`
- `-setInbox:`
- `-setLoading:`
- `-setMessages:`
- `-setMore:`
- `-setNonce:`
- `-setNumber:`
- `-setPeer:`
- `-setRefreshAgain:`
- `-setStatusText:`
- `-setTimer:`
- `-setWriting:`
- `-showError:`
- `-statusText`
- `-tableView:canEditRowAtIndexPath:`
- `-tableView:cellForRowAtIndexPath:`
- `-tableView:commitEditingStyle:forRowAtIndexPath:`
- `-tableView:didSelectRowAtIndexPath:`
- `-tableView:numberOfRowsInSection:`
- `-tableView:titleForFooterInSection:`
- `-tableView:titleForHeaderInSection:`
- `-timer`
- `-viewDidAppear:`
- `-viewDidLoad`
- `-viewWillAppear:`
- `-viewWillDisappear:`
- `-writeMessage`
- `-writing`

**`FIPhoneStore`** (39)

- `-.cxx_destruct`
- `-busy`
- `-catalog`
- `-confirmStoreApp:removing:`
- `-currentStore`
- `-cycle`
- `-failure`
- `-filterChanged`
- `-generation`
- `-openInstalled`
- `-owner`
- `-pendingSlug`
- `-refreshStore`
- `-renderStore`
- `-rows`
- `-scope`
- `-scroll`
- `-search`
- `-setBusy:`
- `-setCatalog:`
- `-setCycle:`
- `-setFailure:`
- `-setGeneration:`
- `-setOpenInstalled:`
- `-setOwner:`
- `-setPendingSlug:`
- `-setRows:`
- `-setScope:`
- `-setScroll:`
- `-setSearch:`
- `-storeAction:slug:`
- `-storeMessage:`
- `-storeRemove:`
- `-storeSelection:`
- `-storeTap:`
- `-textFieldShouldReturn:`
- `-viewDidAppear:`
- `-viewDidLoad`
- `-viewWillDisappear:`

**`FIPhoneCards`** (27)

- `-.cxx_destruct`
- `-busy`
- `-cards`
- `-current`
- `-cycle`
- `-failure`
- `-generation`
- `-label:size:weight:colour:`
- `-load`
- `-message:`
- `-owner`
- `-query`
- `-render`
- `-reply`
- `-rows`
- `-setBusy:`
- `-setCards:`
- `-setCycle:`
- `-setFailure:`
- `-setGeneration:`
- `-setOwner:`
- `-setQuery:`
- `-setReply:`
- `-setRows:`
- `-viewDidAppear:`
- `-viewDidLoad`
- `-viewWillDisappear:`

**`FIPhoneHome`** (65)

- `-.cxx_destruct`
- `-appButton:dock:`
- `-appOrder`
- `-callButton`
- `-callPanel`
- `-choose:rows:pick:`
- `-clock`
- `-close`
- `-command:`
- `-emergency`
- `-form:fields:values:done:`
- `-gallery`
- `-garage`
- `-garageWidget`
- `-grid`
- `-homeRequest`
- `-homes`
- `-housingBusy`
- `-housingCurrent`
- `-housingRequest:done:`
- `-housingSession`
- `-initialState`
- `-inviteHome:`
- `-mail`
- `-mailDraft`
- `-mailNonce`
- `-message`
- `-number`
- `-numberLabel`
- `-openApp:`
- `-openExtra:`
- `-populateApps:`
- `-reminders`
- `-request:done:`
- `-setAppOrder:`
- `-setCallButton:`
- `-setClock:`
- `-setGarageWidget:`
- `-setGrid:`
- `-setHomeRequest:`
- `-setHousingBusy:`
- `-setHousingSession:`
- `-setInitialState:`
- `-setMailDraft:`
- `-setMailNonce:`
- `-setMessage:`
- `-setNumber:`
- `-setNumberLabel:`
- `-setStack:`
- `-setTimeLabel:`
- `-setWall:`
- `-showDialog:`
- `-showHome:`
- `-stack`
- `-status:`
- `-timeLabel`
- `-toggleDND`
- `-updateCall`
- `-updateDND`
- `-updateTime`
- `-viewDidLayoutSubviews`
- `-viewDidLoad`
- `-viewWillAppear:`
- `-viewWillDisappear:`
- `-wall`

**`FIPhonePresentation`** (14)

- `-.cxx_destruct`
- `-adaptivePresentationStyleForTraitCollection:`
- `-containerViewWillLayoutSubviews`
- `-dismissalTransitionDidEnd:`
- `-dismissalTransitionWillBegin`
- `-frameOfPresentedViewInContainerView`
- `-handsetLayout`
- `-mic`
- `-presentationTransitionDidEnd:`
- `-presentationTransitionWillBegin`
- `-restoreMic`
- `-setMic:`
- `-setWalk:`
- `-walk`

**`FIPhonePeek`** (9)

- `-.cxx_destruct`
- `-configure:kind:`
- `-dismissPeek`
- `-event`
- `-kind`
- `+layerClass`
- `-openPeek`
- `-setEvent:`
- `-setKind:`

**`FIInstagram`** (23)

- `-.cxx_destruct`
- `-closeInstagram`
- `-currentInstagram:`
- `-cycle`
- `-encoding`
- `-generation`
- `-owner`
- `-receive:reply:`
- `-requestInstagram:generation:reply:`
- `-setCycle:`
- `-setEncoding:`
- `-setGeneration:`
- `-setOwner:`
- `-setSignedIn:`
- `-setWeb:`
- `-signedIn`
- `-viewDidAppear:`
- `-viewDidDisappear:`
- `-viewDidLoad`
- `-viewWillDisappear:`
- `-web`
- `-webView:decidePolicyForNavigationAction:decisionHandler:`
- `-webViewWebContentProcessDidTerminate:`

**`FIInstagramBridge`** (4)

- `-.cxx_destruct`
- `-page`
- `-setPage:`
- `-userContentController:didReceiveScriptMessage:replyHandler:`

**`FIHandset`** (1)

- `-presentationControllerForPresentedViewController:presentingViewController:sourceViewController:`

### Grab / carry

**`FIGrab`** (21)

- `-.cxx_destruct`
- `-busy`
- `-closeGrab`
- `-current`
- `-cycle`
- `-number`
- `-owner`
- `-receive:reply:`
- `-setBusy:`
- `-setCycle:`
- `-setNumber:`
- `-setOwner:`
- `-setTrip:`
- `-setWeb:`
- `-trip`
- `-viewDidAppear:`
- `-viewDidLoad`
- `-viewWillDisappear:`
- `-web`
- `-webView:decidePolicyForNavigationAction:decisionHandler:`
- `-webViewWebContentProcessDidTerminate:`

### Pause / HUD / map

**`FIPauseMenu`** (35)

- `-.cxx_destruct`
- `-accessibilityPerformEscape`
- `-announcements:`
- `-closing`
- `-confirmDisconnect`
- `-cycle`
- `-detachMenu`
- `-finish:`
- `-holdingPad`
- `-leaving`
- `-loadView`
- `-padPressed:`
- `-pageUnavailable`
- `-previousHUDAlpha`
- `-previousOverlayAlpha`
- `-ready`
- `-releaseInput`
- `-setClosing:`
- `-setCycle:`
- `-setHoldingPad:`
- `-setLeaving:`
- `-setPreviousHUDAlpha:`
- `-setPreviousOverlayAlpha:`
- `-setReady:`
- `-setWeb:`
- `-settings`
- `-state:`
- `-userContentController:didReceiveScriptMessage:replyHandler:`
- `-viewDidDisappear:`
- `-viewWillAppear:`
- `-web`
- `-webView:decidePolicyForNavigationAction:decisionHandler:`
- `-webView:didFailNavigation:withError:`
- `-webView:didFailProvisionalNavigation:withError:`
- `-webViewWebContentProcessDidTerminate:`

**`FIPlayHUD`** (18)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-addPresets:`
- `-close`
- `-closeTapped`
- `-cycle`
- `-panel`
- `-refreshPerformance`
- `-reloadCommands`
- `-run:`
- `-selectPreset:`
- `-setCycle:`
- `-setPanel:`
- `-tableView:cellForRowAtIndexPath:`
- `-tableView:didSelectRowAtIndexPath:`
- `-tableView:numberOfRowsInSection:`
- `-viewDidDisappear:`
- `-viewDidLoad`

**`FICarPanel`** (22)

- `-.cxx_destruct`
- `-changeMode:`
- `-closeButton`
- `-control:action:`
- `-endMenu`
- `-frameData`
- `-initWithFrame:motorcycle:`
- `-lastUpdate`
- `-layoutSubviews`
- `-mode`
- `-pins`
- `-resigning:`
- `-setCloseButton:`
- `-setFrameData:`
- `-setLastUpdate:`
- `-setMode:`
- `-setPins:`
- `-setTabs:`
- `-setWatchdog:`
- `-tabs`
- `-tapped:`
- `-watchdog`

**`FIGameKeypad`** (16)

- `-.cxx_destruct`
- `-addKey:usage:row:`
- `-availableArea`
- `-buildGrid`
- `-button:action:`
- `-closePanel`
- `-didMoveToWindow`
- `-drag:`
- `-fitInSafeArea`
- `-initWithFrame:`
- `-keyDown:`
- `-keyUp:`
- `-layoutSubviews`
- `-rowIn:`
- `-togglePin`
- `-updatePin`

**`FIWalkStick`** (16)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-applyMovement`
- `-available`
- `-beginTrackingWithTouch:withEvent:`
- `-cancelTrackingWithEvent:`
- `-continueTrackingWithTouch:withEvent:`
- `-didMoveToWindow`
- `-endTrackingWithTouch:withEvent:`
- `-fit:safe:`
- `-initForPanel:`
- `-interrupted:`
- `-key:down:`
- `-pointInside:withEvent:`
- `-refreshInput:`
- `-resetMovement`

**`FIWalkPanel`** (4)

- `-.cxx_destruct`
- `-installDevice:`
- `-viewDidLayoutSubviews`
- `-viewWillDisappear:`

**`FIRescueButtons`** (16)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-current`
- `-expanded`
- `-hover`
- `-liveUntil`
- `-moved:`
- `-observe:`
- `-observed`
- `-refresh:expanded:`
- `-setCurrent:`
- `-setExpanded:`
- `-setHover:`
- `-setLiveUntil:`
- `-setObserved:`
- `-tap:`

**`FIStreetTile`** (4)

- `-.cxx_destruct`
- `-detail`
- `-readTile:queue:`
- `-setDetail:`

**`FIStreetPin`** (7)

- `-.cxx_destruct`
- `-badge`
- `-group`
- `-pinCount`
- `-setBadge:`
- `-setGroup:`
- `-setPinCount:`

**`FIStreetMap`** (52)

- `-.cxx_destruct`
- `-addPins`
- `-canvas`
- `-close`
- `-cycle`
- `-dealloc`
- `-didReceiveMemoryWarning`
- `-filter`
- `-fitted`
- `-inCity`
- `-lastTileUpdate`
- `-layoutPins`
- `-locate`
- `-nameForPin:`
- `-navigateTo:`
- `-owner`
- `-pins`
- `-player`
- `-position`
- `-queue`
- `-retryDetailAt`
- `-route:`
- `-scroll`
- `-scrollViewDidEndDecelerating:`
- `-scrollViewDidEndDragging:willDecelerate:`
- `-scrollViewDidEndScrollingAnimation:`
- `-scrollViewDidEndZooming:withView:atScale:`
- `-scrollViewDidScroll:`
- `-scrollViewDidZoom:`
- `-setCanvas:`
- `-setCycle:`
- `-setFilter:`
- `-setFitted:`
- `-setLastTileUpdate:`
- `-setOwner:`
- `-setPins:`
- `-setPlayer:`
- `-setPosition:`
- `-setQueue:`
- `-setRetryDetailAt:`
- `-setScroll:`
- `-setTiles:`
- `-setTimer:`
- `-tiles`
- `-timer`
- `-updatePosition`
- `-updateTiles`
- `-viewDidAppear:`
- `-viewDidDisappear:`
- `-viewDidLayoutSubviews`
- `-viewDidLoad`
- `-viewForZoomingInScrollView:`

### Radio / media

**`FIRadioWeb`** (5)

- `-userContentController:didReceiveScriptMessage:replyHandler:`
- `-webView:decidePolicyForNavigationAction:decisionHandler:`
- `-webView:didFailNavigation:withError:`
- `-webView:didFailProvisionalNavigation:withError:`
- `-webViewWebContentProcessDidTerminate:`

**`MPMovie`** (2)

- `-.cxx_destruct`
- `-dealloc`

**`MPRumbleChannel`** (21)

- `-.cxx_destruct`
- `-complained`
- `-controller`
- `-engine`
- `-intensity`
- `-player`
- `-playing`
- `-quietSince`
- `-retryAt`
- `-running`
- `-setComplained:`
- `-setController:`
- `-setEngine:`
- `-setIntensity:`
- `-setPlayer:`
- `-setPlaying:`
- `-setQuietSince:`
- `-setRetryAt:`
- `-setRunning:`
- `-setSharpness:`
- `-sharpness`

### Trainer / admin

**`FITrainerMenu`** (34)

- `-.cxx_destruct`
- `-alert:message:`
- `-canManageTarget`
- `-changingRole`
- `-closeMenu`
- `-confirmRole:`
- `-groups`
- `-headers`
- `-initPage:target:`
- `-loadRoleOptions`
- `-loadRows`
- `-numberOfSectionsInTableView:`
- `-page`
- `-request:done:`
- `-roleQuery`
- `-setChangingRole:`
- `-setGroups:`
- `-setHeaders:`
- `-setPage:`
- `-setRoleQuery:`
- `-setSpawning:`
- `-setTarget:`
- `-setVehicles:`
- `-spawning`
- `-submit:text:`
- `-tableView:cellForRowAtIndexPath:`
- `-tableView:didSelectRowAtIndexPath:`
- `-tableView:numberOfRowsInSection:`
- `-tableView:titleForHeaderInSection:`
- `-target`
- `-updateSearchResultsForSearchController:`
- `-vehicles`
- `-viewDidLoad`
- `-viewWillAppear:`

**`FITxPanel`** (6)

- `-.cxx_destruct`
- `-browser`
- `-loadView`
- `-setBrowser:`
- `-webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:`
- `-webViewDidClose:`

**`CMTrainerController`** (17)

- `-.cxx_destruct`
- `-contentRect`
- `-dealloc`
- `-displayChanged`
- `-initWithPage:`
- `-narrow`
- `-roleChanged`
- `-setDressing:page:`
- `-showCategory:`
- `-stepCategory:`
- `-tableView:cellForRowAtIndexPath:`
- `-tableView:didSelectRowAtIndexPath:`
- `-tableView:numberOfRowsInSection:`
- `-tappedBeside:`
- `-viewDidDisappear:`
- `-viewDidLayoutSubviews`
- `-viewDidLoad`

**`CMListController`** (30)

- `-.cxx_destruct`
- `-chip`
- `-chipNames`
- `-done`
- `-initWithPage:`
- `-navigationItem`
- `-numberOfSectionsInTableView:`
- `-padMoveTo:`
- `-padPressed:`
- `-padStep:`
- `-padStyle:at:`
- `-page`
- `-refilter`
- `-restoreScroll`
- `-rowAt:`
- `-saveScroll`
- `-scrollKey`
- `-setChip:`
- `-tableView:cellForRowAtIndexPath:`
- `-tableView:didSelectRowAtIndexPath:`
- `-tableView:numberOfRowsInSection:`
- `-tableView:titleForFooterInSection:`
- `-tableView:titleForHeaderInSection:`
- `-tableView:trailingSwipeActionsConfigurationForRowAtIndexPath:`
- `-toggleFavouriteAt:`
- `-toggled:`
- `-updateSearchResultsForSearchController:`
- `-viewDidAppear:`
- `-viewWillAppear:`
- `-viewWillDisappear:`

**`CMNavController`** (3)

- `-padPressed:`
- `-viewDidAppear:`
- `-viewDidDisappear:`

**`CMPageController`** (9)

- `-.cxx_destruct`
- `-chipsChanged`
- `-initWithPage:`
- `-list`
- `-rememberChip`
- `-stepChip:`
- `-styleChips`
- `-viewDidLayoutSubviews`
- `-viewDidLoad`

**`CMRow`** (17)

- `-.cxx_destruct`
- `-bit`
- `-code`
- `-detail`
- `-find`
- `-kind`
- `-page`
- `-setBit:`
- `-setCode:`
- `-setDetail:`
- `-setFind:`
- `-setKind:`
- `-setPage:`
- `-setSymbol:`
- `-setTitle:`
- `-symbol`
- `-title`

**`CMSection`** (10)

- `-.cxx_destruct`
- `-counted`
- `-footer`
- `-header`
- `-name`
- `-rows`
- `-setCounted:`
- `-setFooter:`
- `-setName:`
- `-setRows:`

**`MPPadPoller`** (5)

- `-.cxx_destruct`
- `-start`
- `-stop`
- `-tick:`
- `-top`

**`MPPadFocus`** (10)

- `-.cxx_destruct`
- `-activate`
- `-candidates`
- `-focus:`
- `-focused`
- `-hide`
- `-initWithRoot:`
- `-moveBy:`
- `-rectOf:`
- `-update`

### Reports / intro

**`FIReportMotion`** (5)

- `-.cxx_destruct`
- `-initWithFrame:`
- `-layoutSubviews`
- `-prepareMotion`
- `-showElapsed:animate:`

**`FIIntroTick`** (4)

- `-.cxx_destruct`
- `-owner`
- `-setOwner:`
- `-tick:`

**`FIReportIntro`** (12)

- `-.cxx_destruct`
- `-accessibilityPerformEscape`
- `-countVisibleTime`
- `-dealloc`
- `-done`
- `-finish`
- `-prefersStatusBarHidden`
- `-setDone:`
- `-skipGuide`
- `-viewDidAppear:`
- `-viewDidLayoutSubviews`
- `-viewDidLoad`

**`FIGameReport`** (12)

- `-.cxx_destruct`
- `-addLocation:`
- `-body`
- `-close`
- `-game`
- `-mode`
- `-send`
- `-setGame:`
- `-setMode:`
- `-showError:`
- `-textViewDidChange:`
- `-viewDidLoad`

**`FIReportWindow`** (1)

- `-sendEvent:`

### Voice / warnings

**`FIVoicePreferences`** (5)

- `-.cxx_destruct`
- `-closeVoicePreferences`
- `-tableView:cellForRowAtIndexPath:`
- `-tableView:numberOfRowsInSection:`
- `-viewDidLoad`

**`FIVPNWarning`** (7)

- `-.cxx_destruct`
- `-detail`
- `-headline`
- `-retryCheck`
- `-setDetail:`
- `-setHeadline:`
- `-viewDidLoad`

### Overlay / touch

**`TCOverlay`** (137)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-aimFlick:dx:dt:now:`
- `-anchorFor:`
- `-applyWeaponFace:`
- `-area`
- `-autoPoseOn`
- `-autoSpinOn`
- `-beginEditing`
- `-buildRing:symbols:`
- `-buttonAt:`
- `-buttonForDef:context:scale:`
- `-cancelAll`
- `-cardsStep:`
- `-chooseWheelSlot:`
- `-circle:alpha:border:`
- `-cityMinimapRect`
- `-clickAt:`
- `-closeActionWheel`
- `-configureTalkGestures`
- `-copyDeveloperCoordinates`
- `-defHidden:aiming:`
- `-documentPicker:didPickDocumentsAtURLs:`
- `-dragPage:`
- `-editFromLauncher:backdrop:done:`
- `-endEditing`
- `-endTouches:cancelled:`
- `-fillWheel:section:page:`
- `-flingPage:`
- `-gameRect`
- `-gyroGravityX:y:`
- `-hasRole:`
- `-hideMarkAt:`
- `-hidePoseKnobs`
- `-hitTest:withEvent:`
- `-holdMode`
- `-importLayoutData:`
- `-importLayoutFromClipboard`
- `-importLayoutFromFiles`
- `-initWithFrame:`
- `-keysMenu`
- `-layoutDeveloperCoordinates`
- `-layoutSessionRow`
- `-layoutSubviews`
- `-leavePage`
- `-lookHoldCheck`
- `-micRangeTapped:`
- `-micTalkHeld:`
- `-micTalkTapped:`
- `-minimapRect`
- `-mockLabel:`
- `-moveMicToPhone:`
- `-moveRightStickTo:base:`
- `-narrow`
- `-nearerHome:than:`
- `-onPage:`
- `-openActionWheel`
- `-pagePixelsPerPoint`
- `-phoneRect`
- `-pickContext:`
- `-pickCustom:`
- `-pickKey:slot:`
- `-pickOpacity:`
- `-pointFor:`
- `-pointWheelAt:moved:`
- `-pointerAt:type:nudge:`
- `-portrait`
- `-promptLingerCheck`
- `-promptLingers:`
- `-publish`
- `-refresh`
- `-releaseHiddenButtons`
- `-releasePoint`
- `-remoteAvailable`
- `-resetLayout`
- `-restrictedTrainerControl:`
- `-rightSideX`
- `-rightStickHintCenter`
- `-rightStickMode`
- `-rotateMode`
- `-runWheelAction:`
- `-sessionButtonsCheck`
- `-setContext:`
- `-setControllerPresent:`
- `-setFeatures:`
- `-setHidden:`
- `-setLookX:y:point:`
- `-setPromptText:`
- `-setShareSource:`
- `-setSoftKeyIcon:text:`
- `-setStickTargetsLeft:right:`
- `-setSuspended:`
- `-shareLayoutAsText:`
- `-shareSource`
- `-shootAims:`
- `-showChat`
- `-showCheats`
- `-showDeveloperX:y:z:heading:sampledAt:`
- `-showEmoteGroups`
- `-showEmotes:page:`
- `-showInventoryWheel`
- `-stanceCheck`
- `-stickHintCenter`
- `-stickHintShown`
- `-stickOn`
- `-stickZone`
- `-stopPage`
- `-styleWheel`
- `-suspended`
- `-talkAvailable`
- `-tell:message:`
- `-textButton:action:`
- `-toggleAutoPose`
- `-toggleAutoSpin`
- `-toggleDeveloperCoordinates`
- `-toggleGyro`
- `-toggleKeypad`
- `-toggleSteering`
- `-topController`
- `-touchWithRole:`
- `-touchesBegan:withEvent:`
- `-touchesCancelled:withEvent:`
- `-touchesEnded:withEvent:`
- `-touchesMoved:withEvent:`
- `-updateAutoPose`
- `-updateAutoSpin`
- `-updateGyro`
- `-updateLauncherBackdrop`
- `-updatePrompts`
- `-updateStickMode`
- `-updateTalkCircle`
- `-wheelGroupAt:`
- `-wheelInterrupted:`
- `-wheelMoreSlot:`
- `-wheelOnFoot`
- `-wheelRow:`
- `-wheelSlotEnabled:`

**`TCButton`** (27)

- `-.cxx_destruct`
- `-caption`
- `-clean`
- `-control`
- `-def`
- `-dropLabel`
- `-hideMark`
- `-initWithSize:control:symbol:glyph:label:badge:`
- `-inlineLabel`
- `-latched`
- `-letLabelSpill:`
- `-pressed`
- `-prompted`
- `-restAlpha`
- `-setCaption:`
- `-setClean:`
- `-setControl:`
- `-setDef:`
- `-setHideMark:`
- `-setInlineLabel:`
- `-setLatched:`
- `-setLogo:`
- `-setPressed:`
- `-setPrompted:`
- `-setRestAlpha:`
- `-setSymbol:label:`
- `-updateLook`

**`TCTouch`** (47)

- `-.cxx_destruct`
- `-axis`
- `-button`
- `-buttons`
- `-cardsAt`
- `-cardsBusy`
- `-cardsPress`
- `-cardsWant`
- `-flickSpent`
- `-flickX`
- `-keyVk`
- `-last`
- `-lastTime`
- `-lookHeld`
- `-lookMoved`
- `-moved`
- `-role`
- `-setAxis:`
- `-setButton:`
- `-setButtons:`
- `-setCardsAt:`
- `-setCardsBusy:`
- `-setCardsPress:`
- `-setCardsWant:`
- `-setFlickSpent:`
- `-setFlickX:`
- `-setKeyVk:`
- `-setLast:`
- `-setLastTime:`
- `-setLookHeld:`
- `-setLookMoved:`
- `-setMoved:`
- `-setRole:`
- `-setShootLook:`
- `-setSpeedX:`
- `-setSpeedY:`
- `-setStart:`
- `-setStartTime:`
- `-setSteering:`
- `-setTrigger:`
- `-shootLook`
- `-speedX`
- `-speedY`
- `-start`
- `-startTime`
- `-steering`
- `-trigger`

### macOS container

**`MacwinView`** (11)

- `-.cxx_destruct`
- `-hover:`
- `-initWithFrame:`
- `+layerClass`
- `-pinchSpan`
- `-pointerInteraction:styleForRegion:`
- `-touchAt:type:event:`
- `-touchesBegan:withEvent:`
- `-touchesCancelled:withEvent:`
- `-touchesEnded:withEvent:`
- `-touchesMoved:withEvent:`

**`MacwinViewController`** (10)

- `-canBecomeFirstResponder`
- `-loadView`
- `-motionEnded:withEvent:`
- `-preferredScreenEdgesDeferringSystemGestures`
- `-prefersHomeIndicatorAutoHidden`
- `-prefersPointerLocked`
- `-prefersStatusBarHidden`
- `-pressesBegan:withEvent:`
- `-supportedInterfaceOrientations`
- `-viewDidLayoutSubviews`

**`MacwinTicker`** (1)

- `-tick:`

**`MacwinSceneDelegate`** (8)

- `-.cxx_destruct`
- `-scene:willConnectToSession:options:`
- `-sceneDidBecomeActive:`
- `-sceneDidEnterBackground:`
- `-sceneWillEnterForeground:`
- `-sceneWillResignActive:`
- `-setWindow:`
- `-window`

**`MacwinAppDelegate`** (4)

- `-application:configurationForConnectingSceneSession:options:`
- `-application:didFinishLaunchingWithOptions:`
- `-application:supportedInterfaceOrientationsForWindow:`
- `-applicationDidReceiveMemoryWarning:`

**`CRShield`** (2)

- `-touchesBegan:withEvent:`
- `-touchesMoved:withEvent:`

**`CRPanel`** (37)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-buildRows`
- `-cancel`
- `-changed`
- `-choiceElements:`
- `-close:`
- `-initWithFrame:`
- `-interrupt`
- `-keyboardWillChange:`
- `-layoutName`
- `-layoutRows`
- `-layoutSubviews`
- `-lookChanged:`
- `-nameChanged`
- `-pick:row:`
- `-pill:action:primary:`
- `-previewName:female:`
- `-randomize`
- `-refreshValues`
- `-reloadFromGame:`
- `-resetFeature:`
- `-save`
- `-sexTapped:`
- `-showCreationPage`
- `-slid:`
- `-stepTapped:`
- `-styleButtons`
- `-tabTapped:`
- `-testMenus`
- `-testName`
- `-testPage:`
- `-testStep:by:`
- `-textFieldShouldReturn:`
- `-turnLeft`
- `-turnRight`
- `-viewTapped:`

### Protocols / misc

**`PlReader`** (5)

- `-.cxx_construct`
- `-.cxx_destruct`
- `-parser:didEndElement:namespaceURI:qualifiedName:`
- `-parser:didStartElement:namespaceURI:qualifiedName:attributes:`
- `-parser:foundCharacters:`

## All FiveInd* exports

```
0x2568c    _FiveIndFullTrainer
0x28a90    _FiveIndOpenAdminTrainer
0x28af0    _FiveIndOpenGraphics
0x28b58    _FiveIndOpenFPS
0x28bc0    _FiveIndOpenGuide
0x28c28    _FiveIndOpenEmotes
0x28c90    _FiveIndOpenReport
0x28cf8    _FiveIndCreatorLook
0x33200    _FiveIndCreatorVisible
0x34a80    _FiveIndCloseCreator
0x34ad0    _FiveIndInterruptAppearance
0x5d7c8    _FiveIndPlayChoice
0x5d7d8    _FiveIndPlayPressure
0x5d7e8    _FiveIndChooseProfile
0x5da40    _FiveIndSnowLevel
0x5da8c    _FiveIndRescueState
0x5dd44    _FiveIndSessionLocked
0x5dd58    _FiveIndSessionCycle
0x5dd68    _FiveIndCallPeer
0x66b78    _FiveIndCarrierSlot
0x6f0c4    _FiveIndCharacterLoadFailed
0x6f1e0    _FiveIndCityEarn
0x6f28c    _FiveIndLifePhase
0x6f29c    _FiveIndCarrying
0x6f2e0    _FiveIndReportDeath
0x6f4e4    _FiveIndInjuryPosition
0x6f55c    _FiveIndLifeTick
0x6f5bc    _FiveIndFinishRevive
0x6f61c    _FiveIndRescueSend
0x6f7cc    _FiveIndStreetMapPath
0x6f8f8    _FiveIndNearbyDownSlot
0x6f93c    _FiveIndCarry
0x6f9f0    _FiveIndPlayerReport
0x6fe00    _FiveIndPlayerAdmin
0x6fe1c    _FiveIndPresence
0x70038    _FiveIndNextEffect
0x70098    _FiveIndIsRoleplayActive
0x71210    _FiveIndCloseSpawnPicker
0x71264    _FiveIndOpenSpawnPicker
0x71dc0    _FiveIndSpawnSelection
0x98cfc    _FiveIndSuppressWorldNpcs
0xa3d4c    _FiveIndPlayGraphics
0xae0c8    _FiveIndRoleplayModRoot
0xc05b8    _FiveIndResourceReadout
0x178618   _FiveIndClearChatQueue
0x1aef1c   _FiveIndDeviceWalkVisible
0x1aef50   _FiveIndDeviceWalkRefresh
0x1aef9c   _FiveIndDeviceWalkKey
0x1af004   _FiveIndDeviceWalkReset
0x1af48c   _FiveIndPhotoCapturing
0x1af844   _FiveIndHomeAccess
0x1af8c8   _FiveIndHomeRequest
0x1af958   _FiveIndEnterHome
0x1aff64   _FiveIndShowNotice
0x1cf3e4   _FiveIndPointInput
0x1cf3f0   _FiveIndSelectEmote
0x1cf6a4   _FiveIndRequestedGesture
0x1cf6b4   _FiveIndFinishGesture
0x1d5fd8   _FiveIndCityCanUse
0x1e0b38   _FiveIndRequestPause
0x1e0bf8   _FiveIndCityUse
0x1e8d94   _FiveIndOpenPhone
0x1e8da0   _FiveIndCityOpen
0x1e8efc   _FiveIndInventoryVisible
0x1ed790   _FiveIndHUDAnchors
0x1ee168   _FiveIndHUDObstacles
0x1ee5d4   _FiveIndInventoryPreview
0x1ee5e8   _FiveIndPumpPanelVisible
0x1ee5fc   _FiveIndDoorNearby
0x1ee628   _FiveIndDoorUse
0x1ee980   _FiveIndRescueAim
0x1eea00   _FiveIndRescueTap
0x1ef770   _FiveIndRescueFrame
0x1f5804   _FiveIndStarterJob
0x1f5924   _FiveIndStarterCreated
0x1f5fc8   _FiveIndStarterFinished
0x1f65dc   _FiveIndTakeStarterKey
0x1f67ac   _FiveIndStoreResult
0x1f68cc   _FiveIndCabinKey
0x1f69f8   _FiveIndBorrowedVehicle
0x1f6b24   _FiveIndBrokenVehicle
0x1f6c34   _FiveIndFleet
0x1f7598   _FiveIndLockpickJob
0x1f75e8   _FiveIndLockpickResult
0x1f7850   _FiveIndRemoteJob
0x1f78a8   _FiveIndRemoteResult
0x1f7b78   _FiveIndScavengeTarget
0x1f8984   _FiveIndCityVitalsVisible
0x1f89b0   _FiveIndCityLoadout
0x1f8b50   _FiveIndCityShowingIds
0x1f8b98   _FiveIndCityPocket
0x1f8c08   _FiveIndCityRevealIds
0x1f8e10   _FiveIndTabletPresentation
0x1f8e20   _FiveIndClipSnapshot
0x204e30   _FiveIndOpenRadio
0x208dc4   _FiveIndCityFrame
0x20ed4c   _FiveIndCityKey
0x20f31c   _FiveIndCityAnnounce
0x20f4b8   _FiveIndCityTakeGun
0x2121c4   _FiveIndRadioVisible
0x2122b8   _FiveIndRadioSnapshot
0x215520   _FiveIndRadioAlert
0x2155e0   _FiveIndPublishCarKey
0x215774   _FiveIndTakeCarOpen
0x215888   _FiveIndTakeCarPermit
0x215954   _FiveIndCheckCarKey
0x21654c   _FiveIndTakeCarTap
0x218204   _FiveIndCarFrame
0x218800   _FiveIndTakePhoneWaypoint
0x218938   _FiveIndHandsetVoiceKeys
0x218a7c   _FiveIndPublishCoordinates
0x21ba5c   _FiveIndSessionNotice
0x2312ac   _FiveIndResumeRoleplayWindow
0x2313cc   _FiveIndReturnToRoleplayLobby
0x232f28   _FiveIndNetworkAllowed
0x236a08   _FiveIndSystemReadout
0x24c888   _FiveIndRadioPush
0x24cf48   _FiveIndRadioVoiceReset
0x24cfd4   _FiveIndRadioVoiceSync
0x24d434   _FiveIndRadioVoiceSettings
0x24d490   _FiveIndRadioTransmit
0x24d5cc   _FiveIndRadioLinked
0x24d7e8   _FiveIndRadioCanSend
0x24d9a0   _FiveIndRadioPacket
0x24dc00   _FiveIndRadioGain
0x24dde4   _FiveIndRadioTalking
0x253f24   _FiveIndRequestPause.cold.1
```

## All compat_* exports

```
0x7360     _compat_BootLogoProgress
0x74dc     _compat_BootLogo
0x7b18     _compat_TakeCheat
0x7c80     _compat_TakeTrainerCommand
0x7da8     _compat_TrainerQueueCommand
0x80b8     _compat_TrainerToggles
0x8128     _compat_SetTrainerVehicles
0x8174     _compat_SetTrainerInteriors
0x81c0     _compat_SetTrainerVehicleMods
0x83c8     _compat_SetTrainerClothes
0x8440     _compat_SetTrainerWeapon
0x84b8     _compat_SetTrainerGuards
0x8504     _compat_SetTrainerPeds
0x8774     _compat_TrainerSavePlace
0x353d0    _compat_TrainerOpenPage
0x35754    _compat_GameTextAsk
0x36020    _compat_GameTextResult
0x360a8    _compat_GameTextClose
0x36178    _compat_OnlineAskJoinPassword
0x5a580    _compat_DumpAllThreads
0x5a808    _compat_HitchStacks
0x5acc8    _compat_LogDir
0x5ad78    _compat_HangReport
0x5afe4    _compat_SetCrashContext
0x5b054    _compat_SetFatalMessage
0x5b098    _compat_ArmExitTrace
0x5b250    _compat_Uptime
0x5b2a8    _compat_TakeScreenshotRequest
0x5b2c8    _compat_RaiseFatal
0x72244    _compat_FallbackGlyph
0x728b0    _compat_FallbackOutline
0x72e20    _compat_FnLine
0x72ea0    _compat_FnPart
0x72f3c    _compat_FnOk
0x72f6c    _compat_FnSealedIn
0x799fc    _compat_GpuHasMeshShaders
0x79b04    _compat_HeistLoad
0x80af4    _compat_SetHudPanel
0x80f10    _compat_SetHudMinimap
0x80fc4    _compat_SetHudAbility
0x81664    _compat_MapZoomAdd
0x816f8    _compat_MapZoomTake
0x81790    _compat_StanceTap
0x817ac    _compat_StanceTake
0x817c4    _compat_SetStance
0x817d4    _compat_Stance
0x81844    _compat_JobParse
0x831f4    _compat_JobSetStatus
0x83378    _compat_fopen_utf8
0x8865c    _compat_CpuCount
0x89870    _compat_SetMemoryReport
0x91798    _compat_L10nInstall
0x932a4    _compat_L10nLanguages
0x93a34    _compat_L10nGame
0x948b0    _compat_L10nFolder
0x94910    _compat_L10nChoice
0x949a0    _compat_L10nInUse
0x949ac    _compat_L10nShowsChinese
0x94b9c    _compat_L10nChoose
0x94cc4    _compat_L10nPrepareFolder
0x98d0c    _compat_DetailedLog
0x9909c    _compat_NativeMetal
0x991f4    _compat_AppMemoryLimitMB
0x9928c    _compat_MemoryTier
0x99410    _compat_TierBudgets
0x99460    _compat_MemoryCaps
0x166fe8   _compat_ArtOk
0x167c1c   _compat_ControllerConnected
0x16afcc   _compat_MediaOpen
0x16b57c   _compat_MediaRead
0x16b8d0   _compat_MediaSeek
0x16b948   _compat_MediaPosition
0x16b974   _compat_MediaClose
0x16b9a8   _compat_ModNative
0x16d834   _compat_RoleplayAddon
0x16e654   _compat_ModAddon
0x173854   _compat_MovieOpen
0x17431c   _compat_MovieClose
0x174394   _compat_MovieDecode
0x174a24   _compat_MovieSeekAudio
0x174ac0   _compat_MovieReadAudio
0x17544c   _compat_OnlineMode
0x1755ac   _compat_OnlineFreemode
0x1755ec   _compat_OnlineFreemodeJoinTarget
0x175668   _compat_SetOnlineMode0x1756fc   _compat_SetOnlineFreemode
0x175790   _compat_OnlineJoinTarget
0x1757f4   _compat_OnlineDeviceSecret
0x1764bc   _compat_OnlineProfile
0x1777fc   _compat_OnlineNameColour
0x1778c4   _compat_OnlineWeaponRules
0x177968   _compat_OnlineWeaponRulesInEffect
0x177bd0   _compat_OnlineWorkRounds
0x178090   _compat_OnlineWorkAddRound
0x178560   _compat_OnlineSetWorkStatus
0x1786c8   _compat_OnlineSendChat
0x178acc   _compat_OnlineTakeChat
0x17929c   _compat_OnlineSetName
0x1798cc   _compat_OnlineNameGeneration
0x17a010   _compat_OnlineJoinProof
0x17a22c   _compat_OnlineHostProof
0x17a368   _compat_OnlineLoadCharacter
0x17af8c   _compat_OnlineSaveCharacter
0x17bea0   _compat_OnlineSaveOutfit
0x17cefc   _compat_OnlineSaveWeapons
0x17d784   _compat_OnlineSaveCash
0x17da40   _compat_OnlineLoadCash
0x17dbc4   _compat_OnlineLoadWeapons
0x17e4a0   _compat_OnlineSetCounts
0x17ea1c   _compat_OnlineSetTextures
0x17ea80   _compat_OnlineSetApparel
0x17f82c   _compat_OnlineCreatorOpen
0x17f974   _compat_OnlineCreatorTake
0x17f9dc   _compat_OnlineCreatorDone
0x17fa28   _compat_OnlineCreatorView
0x17fccc   _compat_OnlineSetSessionInfo
0x180698   _compat_OnlineTakeCommand
0x1817bc   _compat_OnlineCreatorAtStart
0x1817c8   _compat_OnlinePublicAddress
0x18b784   _compat_OnlineServerPlayerId
0x18bb54   _compat_P2pActive
0x18bbf0   _compat_P2pVirtualIp
0x18bcc8   _compat_P2pAttach
0x18c1dc   _compat_P2pDetach
0x18c2b0   _compat_P2pSend
0x18c8f4   _compat_P2pJoin
0x18e060   _compat_P2pLeave
0x18e098   _compat_P2pJoinNote
0x18e22c   _compat_P2pJoinStatus
0x18e53c   _compat_P2pWorldState
0x18e758   _compat_P2pRoomTarget
0x1a63a4   _compat_MapPlacements
0x1a9520   _compat_ThermalState
0x1a9578   _compat_LowPowerMode
0x1aa740   _compat_StatsInWorld
0x1cf6dc   _compat_TouchControlsShown
0x1cf704   _compat_TouchHasArrows
0x1cfb70   _compat_TouchScrollTake
0x1cfc8c   _compat_SetTouchPointerRect
0x1cfd5c   _compat_TouchLookTake
0x1cfdf8   _compat_TouchZoomTake
0x21b51c   _compat_SetTouchContext
0x21b59c   _compat_SetTouchFeatures
0x21b60c   _compat_SetTouchStickTargets
0x21ba64   _compat_TouchSetRadioStation
0x21bb58   _compat_SetTouchSoftKey
0x21bc30   _compat_SetTouchPrompts
0x22fafc   _compat_PortraitScreenSize
0x231274   _compat_PortraitMode
0x231290   _compat_PortraitFullscreen
0x231530   _compat_ReturnToLauncher
0x234a1c   _compat_AudioCategoryRefresh
0x237770   _compat_DisplayMaxFps
0x23bd54   _compat_TestKeysQueue
0x23bf60   _compat_TestMouseButtons
0x23bf70   _compat_GetMetalLayer
0x23bfa4   _compat_SetOverlayText
0x23bfa8   _compat_SetFrameRateLimit
0x23bfac   _compat_GetDisplayModes
0x23c05c   _compat_GetCurrentDisplayMode
0x23c278   _compat_GetPortraitDisplayModes
0x23ca8c   _compat_ScreenShapedMode
0x23cbe4   _compat_GetNSView
0x23cc18   _compat_GetClientSize
0x24048c   _compat_GameResponsive
0x2404c8   _compat_RunMainEventLoop
0x240874   _compat_post_device_change
0x24a808   _compat_VoiceMicOn
0x24aae0   _compat_VoiceMicLevel
0x24ab98   _compat_VoiceConfig
0x24aba4   _compat_VoiceDuck
0x24cbac   _compat_VoicePushToTalk
0x24cbc0   _compat_VoiceMicMode
0x24cbc8   _compat_VoiceMicGeneration
0x24cbd8   _compat_VoiceTalkMode
0x24cd50   _compat_VoiceTalkToggle
0x24cdc0   _compat_VoiceRange
0x24ce38   _compat_VoiceRangeRevision
0x24e024   _compat_VoiceTalkers
0x252830   _compat_TakeCheat.cold.1
0x25288c   _compat_TakeTrainerCommand.cold.1
0x2528e8   _compat_TakeTrainerCommand.cold.2
0x2528fc   _compat_TrainerToggles.cold.1
0x252a74   _compat_FnLine.cold.1
0x252a88   _compat_FnPart.cold.1
0x252a9c   _compat_FnOk.cold.1
0x252ab0   _compat_FnSealedIn.cold.1
0x252ac4   _compat_CpuCount.cold.1
0x252c90   _compat_L10nInstall.cold.1
0x252cb8   _compat_L10nGame.cold.1
0x252d18   _compat_L10nChoose.cold.1
0x2532d0   _compat_ArtOk.cold.1
0x2533e4   _compat_ModNative.cold.1
0x253430   _compat_ModNative.cold.2
0x2535c0   _compat_ModAddon.cold.1
0x253610   _compat_ModAddon.cold.2
0x253660   _compat_ModAddon.cold.3
0x2536b0   _compat_ModAddon.cold.4
0x253700   _compat_MovieOpen.cold.1
0x253748   _compat_MovieOpen.cold.2
0x2537dc   _compat_OnlineLoadWeapons.cold.1
0x253838   _compat_OnlineSetSessionInfo.cold.1
0x253934   _compat_OnlinePublicAddress.cold.1
0x253e8c   _compat_MapPlacements.cold.1
0x254150   _compat_VoiceMicOn.cold.1
```

---

## P2P join target contract (`gtavmp:2.`)

`compat_SetOnlineMode` (`0x175668`) and `compat_OnlineJoinTarget` (`0x175790`)
both store a raw `std::string` and later hand it to `ParseTarget` (`0x185810`).
A bare 12-char session code is **not** a valid value: `online_session_code`
(`0x176658`) parses with the same routine and yields `""`, after which
`p2p_game_session` (`0x1862bc`) takes the host branch and opens a private room.

### Grammar (verified against disassembly)

```
gtavmp:2.<12-char code>.<base64url-nopad payload>
```

- `strncmp(input, "gtavmp:2.", 9) == 0`
- code: bytes `+9 … +20` (12 chars)
- byte `+0x15` must be `'.'`
- payload: bytes from `+0x16`, decoded by the matching B64 routine

### Payload (written by `p2p_server_target`, `0x18b914`)

| Offset | Meaning |
|---|---|
| `0` | candidate count, clamped to 8; `0` = invalid |
| `1+` | per record: `b0` (bit0: 0 = IPv4 / 1 = IPv6; `b0 >> 1` = kind), addr bytes, port hi, port lo |

Kind **7** (`b0 = 0x0e` for IPv4) is the `p2p_server_target` kind.
`compat_P2pJoin` (`0x18c8f4`) only joins when a kind-7 candidate's address and
port equal the server descriptor at `0x446de0`, and requires a non-empty server
address at `0x446fb0`. It then calls `StartSession(serverCode, 1, rand)` at
`0x186c0c` — the non-host path.

### Encoder (`B64`, `0x185d5c`)

Alphabet at `0x2d2c9f`: `ABC…xyz0123456789-_`, 3 bytes → 4 / 3 / 2 chars for a
3 / 2 / 1 byte tail, **no** `=` padding. Equivalent to
`base64.urlsafe_b64encode(b).rstrip("=")`.

### Known-good value

`13.55.183.221:49625` + `NVSABAYRP001` → payload `01 0e 0d 37 b7 dd c1 d9`
→ `gtavmp:2.NVSABAYRP001.AQ4NN7fdwdk`.

### Dead slots (do not seed)

`0x446b70` is only read (`0x186d58`, `0x1876fc`, `0x19d518`) and cleared
(`0x186d70`, `0x19d504`). Seeding it from the session code has no effect on the
join path and was removed in build 11, together with the forced
`compat_OnlineSetSessionInfo("…host=1…")` call and the `0x446a08 → 0x446f90`
mirror.
