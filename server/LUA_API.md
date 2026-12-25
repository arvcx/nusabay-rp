# NusaBay Lua API (FiveM-compatible, NusaBay-owned runtime)

Runtime: Lua 5.4 worker long-lived (`server/lua_bridge.py` + `server/lua_prelude.lua`).
Global names stay 1:1 with FiveM; `NusaBay.*` exposes the same API explicitly.

## Events / net
- `RegisterNetEvent(name, cb)`, `AddEventHandler(name, cb)`, `RemoveEventHandler(name, cb)`
- `TriggerEvent(name, ...)`, `TriggerClientEvent(name, target, ...)`, `TriggerLatentClientEvent`
- `TriggerServerEvent(name, ...)` (local dispatch in server context)
- Server `source` global is set for client -> server events.
- Client -> server events are accepted through `POST /api/game-account/events` (prefix whitelist: `QBCore:Server:`, `nusabay:`, `voice:`, `radio:`, `fuel:`, `vehicle:`, `inventory:`, `player:`, `chat:`, `phone:`, `job:`, `ui:`, `mods:`, `world:`, `police:`, `ems:`, `mechanic:`).
- Server -> client events are polled from `GET /api/game-account/events?lease=...&after=<cursor>&wait=<sec>`; payload `{id,name,source,target,payload,ts}`.

## Threads / timers
`CreateThread(fn)`, `Wait(ms)` (coroutine yield + scheduler tick), `SetTimeout(ms, fn)`,
`SetInterval(ms, fn)`, `ClearTimeout(t)`, `ClearInterval(t)`, `Citizen.*` aliases.

## Players / identifiers
`GetPlayers()`, `GetPlayerName(src)`, `GetPlayerPing(src)`, `GetPlayerIdentifier(src, i)`,
`GetPlayerIdentifiers(src)`, `GetPlayerIdentifierByType(src, type)` (`license`/`discord`/`citizenid`),
`GetPlayerEndpoint`, `GetPlayerPed`, `GetPlayerFromServerId`, `DropPlayer(src, reason)`.

## Commands / console
`RegisterCommand(name, cb, help, restricted)`; chat `/command args` and console commands are
dispatched to Lua. `ExecuteCommand(command)`, `GetConvar`, `SetConvar`, `IsPlayerAceAllowed`.

## Exports / callbacks
`exports('Name', value)` and `exports['resource']:Name(...)`; `exports['res'] = {}` style.
`RegisterServerCallback(name, cb)`, `QBCore.Functions.TriggerCallback(name, src, cb, ...)`.
Server callbacks can also be invoked from client resources via `nusabay:clientCallback`.

## State bags
`Player(src).state.key`, `Entity(id).state.key`, `GlobalState.key` / `GlobalState:set(key, value)`.
Persisted in SQLite state table and broadcast as `nusabay:stateBag`.

## SQL (oxmysql-compatible)
`MySQL.query / insert / update / scalar / single / transaction / ready / sync.*`
(`oxmysql` alias). Uses the same SQLite database as NusaBay (`nusabay.db`).

## QBCore
`QBCore.Functions.GetPlayer`, `GetPlayerByCitizenId`, `GetPlayers`, `GetQBPlayers`,
`CreatePlayer`, `SavePlayer`, `UnloadPlayer`, `Notify`, `Kick`, `CreateCallback`,
`CreateUseableItem`, `AddCommand`, `GetPlayersOnDuty`.
`QBCore.Player` / `QBCore.Functions`: `AddMoney`, `RemoveMoney`, `SetMoney`, `GetMoney`,
`AddItem`, `RemoveItem`, `HasItem`, `GetItemByName`, `GetItemAmount`, `SetJob`, `SetJobDuty`,
`SetGang`, `SetMetaData`, `GetMetaData`, `ClearInventory` — all persisted server-side.

## Events lifecycle
Server emits `nusabay:playerLoaded` / `QBCore:Server:PlayerLoaded` on join,
`nusabay:playerUnloaded` on disconnect/kick, `nusabay:useItem` on item use.
`QBCore:Client:OnPlayerLoaded`, `OnMoneyChange`, `OnJobUpdate`, `OnItemUpdate`,
`QBCore:Notify`, `nusabay:notify`, `nusabay:notification`, `nusabay:vehicleState`, `nusabay:fuelUpdate`,
`nusabay:voiceRouting`, `nusabay:radioState`, `nusabay:modsUpdated`, `nusabay:uiUpdated`.

## Server-driven notifications
Use `send_notification(target, text, title="", kind="primary", duration=0, icon="", sound=False,
source=0, important=False)` (Python) or publish `nusabay:notification`. The payload is
`{text, message, title, kind, duration(ms), icon, sound, at, ts, source}`; the iOS overlay owns
placement/animation and auto-dismiss. `kind` is one of `primary`, `info`, `success`, `warning`,
`error`, `announce`, `money`, `item`, `phone`, `job`. `target` is a source id or `-1` for everyone.
Lua can call `sendNotification(target, text, {title=,kind=,duration=,icon=,sound=})` (alias
`SendNotification`) or emit the event via `TriggerClientEvent('nusabay:notification', target, {...})`.
Admin: `POST /api/store/admin/notify` with `{text,title,kind,duration,target|citizenid}` and the
`X-Admin-Token` header, or in-game `/notify [all|id] <text>`.

## Server-authoritative actions (`POST /api/game-account/action`)
Session lease required (`X-Session-Lease` or body `lease`), nonce replay protection + rate limit.
Actions: `money.transfer`, `money.deposit`, `money.withdraw`, `item.use`, `item.buy`,
`item.drop`, `item.pickup`, `item.give`, `job.duty`, `job.set` (admin), `job.start/cancel/claim`, `vehicle.create/list/spawn/lock/despawn/state/shareKey`,
`vehicle.refuel` / `fuel.get`, `position.update`, `voice.state`, `radio.join/leave/power/ptt/settings/callsign/favorites/listen/monitor/panic`,
`phone.send/list`, `character.appearance/metadata`, `world.get`.
NUI city/inventory/phone requests: `POST /api/game-account/city` with `action` (`state`, `use`, `buy`, `drop`, `pickup`, `give`, `giveCash`, `deposit`, `withdraw`, `refuel`, `phone` off/state/send/addContact/thread/call).

## HUD, needs and timed work
Page and endpoint contract: `reports/HUD-CONTRACT.md`.
- `GET /api/game-account/hud` returns the whole HUD state. `POST` returns the same and accepts an optional live
  sample `{x,y,z,heading,speed(m/s),vehicle:"model/PLATE",hp,maxHp}`; the reply then has
  `live: {position: bool, error}`. `hp` can only lower the stored health.
- `needs.py` lowers hunger and thirst while a character is connected and alive. `nusabay:needs`
  `{hunger,thirst,stress,health}` goes to that player when a whole number changes.
- `jobs.py` holds the task catalogue behind `job.start`, `job.cancel` and `job.claim`. `nusabay:jobProgress`
  `{progress,runId,reason}` goes to that player when a task starts, ends or is cancelled.

Settings in `nusabay.cfg`, as `set <key> <number>` (0 switches a duration, the cap or the leash off):

| key | default | meaning |
|---|---|---|
| `needs_hunger_minutes` | 100 | hunger 100 to 0 |
| `needs_thirst_minutes` | 75 | thirst 100 to 0 |
| `needs_stress_minutes` | 50 | stress 100 to 0 while not working |
| `needs_starve_minutes` | 25 | health 100 to 0 with one need at 0, twice as fast with both |
| `needs_health_floor` | 10 | starvation stops here; 0 makes it lethal (`isdead`) |
| `needs_rob_stress` | 8 | stress for robber and victim |
| `jobs_hourly_cap` | 4000 | task pay per character per rolling hour |
| `jobs_leash` | 1 | cancel a task when a fresh live position is too far from its start |

## Admin HTTP (header `X-Admin-Token`)
`GET/POST /api/store/admin/mods` (payload `{id,name,kind,version,files|zipBase64,meta}`),
`POST /api/store/admin/mods/:id/toggle`, `DELETE /api/store/admin/mods/:id`.
`GET /api/store/admin/ui`, `POST /api/store/admin/ui/:app` (`{files:{path:{encoding:'text'|'base64',content}}}`),
`DELETE /api/store/admin/ui/:app` (reset).
`GET /api/store/admin/players`, `POST /api/store/admin/console` (`{command}`),
`GET /api/store/admin/audit`, `POST /api/store/admin/backup`, `POST /api/store/admin/backup/:name/restore`,
`GET /api/store/admin/resources`, `POST /api/store/admin/resources/:name/:action` (start/stop/restart/refresh).

## UI override + hidden resources
Protected files are extracted to `<AppSupport>/5rp3/hidden` (not visible in Files app).
Server UI overrides live in `server/ui-overrides/<phone|inventory|radio|speedometer>/...`;
manifests: `GET /api/game-account/ui` and `/api/game-account/mods`.
Dev can replace `city/phone/index.html|style.css|phone.js`, `city/speedometer/*`,
`city/radio/*`, `city/inventory/*`; client renders downloaded files.
Server mods (hair/clothing/vehicle/weapon/texture/other) live in `server/mods_store/<id>`,
are announced via `nusabay:modsUpdated`, downloaded by clients into hidden `live/mods/<id>`
+ `mods.json`, and used by all players. User graphics mods remain in
`Documents/Rockstar Games/GTA V/user-mods` so user files cannot collide with protected content.

## Native libgtacompat HTTP compatibility
Beyond the RN app endpoints, the server speaks the native engine contract:
- `POST /api/game-account/presence`: native pulse; request carries `lease`, `x/y/z`, `hp/maxHp`, `vehicle`, `after`, `city` context; response carries `events` (native schema `{id, op, text, actor, position}`), `city` snapshot (HUD/inventory/radio state), `life`, `phoneHint`, `trainerRole`, `cursor`.
- `POST /api/game-account/progress`: echoes submitted `version`, stores bounded `changes` journal in session data, applies allowed metadata/position.
- `POST /api/game-account/life`: actions `revive/accept`, `callEMS/ems`, `cancelEMS`, `finishEMS`, `carry`, `rescue`, `load/save/state`; returns native life fields (`down`, `incident`, revival timer, carry, ems, patients, money, inventory, version, etc.).
- `POST /api/game-account/city`: state/near/use/buy/drop/pickup/give/giveCash/deposit/withdraw/refuel, appearance/toggle/surgery, bandage/lockpick/civic/starter/remote actions; refuel returns valid `fuel` (`vehicle: model/plate`, `litres`, `capacity`, `rate`, `type`).
- `POST /api/game-account/phone`: state/send/thread/call/addContact/accept/hangup; returns `number,name,messages,contacts,threads,online,call`.
- `POST /api/game-account/session`: `active`, `phone`, `afterSMS`, `termination {message, until}`.

## Voice UDP transport (proximity + isolated radio audio)
- `POST /api/game-account/voice/register` (Bearer + `lease`/`ticket` or `X-Session-Lease`) returns `{token, host, port, sampleRate:16000, frameMs:20, codec:"pcmu", source, proximity, radio}`. Host can be forced with `set voice_host <ip/domain>` in `nusabay.cfg`; default is `resource_host` (public VPS IP) so UDP bypasses HTTP proxies.
- Client sends u-law 16 kHz mono 20 ms frames to the same UDP port as the P2P relay (`--udp-port`, default `49625`):
  - Client -> server: `"NVX1"` + `type:u8` (1=ping, 2=proximity, 3=radio) + `flags:u8` + `seq:u16` + `token:u64` + payload.
  - Server -> client: `"NVX1"` + `0x11` + `kind:u8` (0=proximity,1=radio) + `seq:u16` + `source:u32` + `gain:u8` + 3 pad + payload.
- The server only relays proximity frames when the speaker's authoritative voice state is `talking=true`, and only to players within the speaker's mode range (`whisper` 3 m, `normal` 10 m, `shout` 25 m) with distance-based gain.
- Radio frames are relayed only when the speaker has `radio.powered && radio.transmitting`; recipients must be powered and tuned to the same channel/MHz or monitoring that channel. Other channels and powered-off radios receive nothing.
- Native iOS transport lives in `modules/nusa-engine/ios/NusaVoiceTransport.swift` (AVAudioEngine capture, converter, GMLAW encode/decode, UDP socket, 24-player playback pool, keepalive ping). JS wrapper: `src/voiceAudio.ts`, auto-started/stopped by `src/store.tsx` when a play lease is active and `voiceChat` is enabled; PTT/radio TX flags are sent via `NusaEngine.voiceSetTx`.
