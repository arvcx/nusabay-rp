# TODO — NusaBay menuju FiveM-style Roleplay Server

Status: `[x]` sudah ada · `[~]` sebagian/minimal · `[ ]` belum ada
Fokus: QBCore-style roles, resource/event runtime, character & world persistence, dan parity gameplay utama FiveM. Bukan target clone 100% semua native FiveM.

---

## 0. Target arsitektur (acuan semua pekerjaan)

FiveM pada dasarnya = **resource runtime + event/state bus + entity sync + database + admin/txAdmin**.

```
iOS Client (RN + GTA Engine)
  ├─ Resource runtime: fxmanifest, client Lua/JS, NUI/WebView
  ├─ Event/state bus: TriggerServerEvent / TriggerClientEvent / StateBags
  └─ Engine bridge: spawn char, kendaraan, HUD, phone, inventory, voice
            │
            ▼  HTTP + event gateway (long-poll/WS) + UDP game server
Server Python (NusaBay)
  ├─ Auth/session + character/multichar
  ├─ Resource manager + Lua runtime + exports/callbacks/commands
  ├─ QBCore API + jobs/economy/inventory/vehicles/properties
  ├─ Persistence: SQLite/MySQL + oxmysql-compatible Lua bridge
  └─ Admin/txAdmin-like console, logs, backup, anti-cheat
```

**Prinsip:** server-authoritative untuk uang/item/vehicle/property; resource boleh punya script server+client; semua aksi penting lewat event/callback yang tercatat, bukan hanya JSON file.

---

## 1. SERVER — P0 (fondasi wajib)

### 1.1 Database & persistence
- [ ] Ganti sumber kebenaran dari `accounts.json` + `qb_players.json` ke database (`SQLite` dulu, siap migrasi MySQL).
- [ ] Tabel minimal: `accounts`, `characters`, `player_state`, `inventories`, `items`, `vehicles`, `vehicle_keys`, `properties`, `jobs`, `transactions`, `sessions`, `bans`, `audit_logs`, `resource_state`.
- [ ] Migrasi data lama (`accounts.json`, `qb_players.json`, `entitlements.json`) otomatis saat start + backup sebelum migrasi.
- [ ] Simpan `charinfo`, `metadata`, `position`, `job`, `gang`, `money`, `items`, `appearance`, `last_seen` per character.
- [ ] Autosave periodik + save saat disconnect/crash; transaksi atomik untuk transfer uang/item.
- [ ] Backup harian + endpoint admin download/restore backup.

### 1.2 Session & player lifecycle
- [ ] State machine pemain: `connecting → auth → char_select → loading → active → disconnected`.
- [ ] Heartbeat/lease timeout (mis. 30 detik), reconnect grace, duplicate login policy.
- [ ] Batas `sv_maxclients`, antrean/whitelist, kick/ban dengan alasan + expiry.
- [ ] Session mengikat `account`, `character_id`, `citizenid`, `lease`, `ticket`, `source` (server player id).
- [ ] Semua endpoint game memvalidasi kepemilikan sesi/character, bukan sekadar token akun.

### 1.3 Event & state gateway (pengganti `TriggerClientEvent` minimal)
- [ ] Tambah event gateway server: `GET /api/game-account/events?after=<cursor>` (long-poll) atau WebSocket `/ws`.
- [ ] Tambah upstream `POST /api/game-account/events` untuk event client → server (name, payload, nonce).
- [ ] Event format FiveM-style: `{ name, source, target, payload, ts, id }`; dukung broadcast, target satu pemain, dan queue saat belum ready.
- [ ] State bag player/entity: endpoint/broadcast `player:state`, `entity:<id>:state`, sinkronisasi sebagian (delta).
- [ ] Antrean event penting (login, spawn, job update, notif) dengan ack/retry; event non-penting boleh drop.
- [ ] Rate limit event per pemain; validasi nama event terdaftar.

### 1.4 Resource manager + Lua runtime
- [ ] Parser `fxmanifest.lua` lengkap: `shared_script`, `server_script`, `client_script`, `files`, `ui_page`, `dependency`, `exports`, `provide`, `server_scripts {}`.
- [ ] Resource lifecycle nyata: `ensure`, `start`, `stop`, `restart`, `refresh`, status per resource, error log.
- [ ] Scheduler Lua berbasis coroutine: `CreateThread` + `Wait(ms)` benar-benar yield; `SetTimeout`, `SetInterval`; jangan jalankan semua script sekali jalan lalu mati.
- [ ] Bridge Lua ↔ Python: daftar pemain aktif, `GetPlayers`, `GetPlayerName`, `GetPlayerIdentifier` (license/discord/citizenid), `DropPlayer`, `GetPlayerPing`.
- [ ] `TriggerClientEvent` benar-benar masuk event gateway; `TriggerServerEvent`/`RegisterNetEvent` diproses dari client.
- [ ] `RegisterCommand` + parser chat `/command arg1 arg2` dengan izin/ACE; console command server.
- [ ] Exports & callback dua arah (`exports['res']:Fn`, `QBCore.Functions.CreateCallback`, `TriggerClientCallback`).
- [ ] Isolasi error per resource + auto-restart opsional; hot reload script tanpa restart seluruh server.
- [ ] `server.cfg`/`nusabay.cfg` parser: `ensure`, `set`, `sv_maxclients`, `add_ace`, `add_principal`, `exec`.

### 1.5 QBCore compatibility nyata
- [ ] `QBCore.Functions.GetPlayer`, `GetPlayerByCitizenId`, `GetPlayers`, `GetQBPlayers` membaca pemain aktif nyata (bukan table kosong).
- [ ] `CreatePlayer` memuat character dari DB; `SavePlayer` menulis balik; `PlayerLoaded`/`OnPlayerLoaded`/`OnPlayerUnload` event tepat waktu.
- [ ] Money: `AddMoney`, `RemoveMoney`, `SetMoney`, `GetMoney` + validasi saldo tidak negatif + log transaksi + event `OnMoneyChange`.
- [ ] Items: slot/weight/stack/metadata, `AddItem`, `RemoveItem`, `HasItem`, `GetItemByName`, `CreateUseableItem`, drop/give/steal.
- [ ] Job/gang: `SetJob`, `SetGang`, grade, `onduty`, `isboss`, paycheck periodik, `GetPlayersOnDuty`.
- [ ] Metadata: health, armor, hunger, thirst, stress, dead/laststand, phone, wallet; setter + event update.
- [ ] `QBCore.Functions.Notify` masuk event client (chat/toast), bukan no-op.
- [ ] `QBCore.Functions.Kick` benar-benar memutus sesi + pesan alasan.
- [ ] Event QBCore standar: `QBCore:Server:PlayerLoaded`, `OnJobUpdate`, `OnMoneyChange`, `OnItemUpdate`, `OnPlayerUnload`.

### 1.6 Character & multichar server
- [ ] Endpoint `GET /api/game-account/characters`, `POST /api/game-account/characters`, `POST /api/game-account/characters/:id/select`, `DELETE /api/game-account/characters/:id`.
- [ ] Schema character: `firstname`, `lastname`, `birthdate`, `gender`, `height`, `nationality`, `appearance` (face/hair/skin/clothes), `job`, `money`, `position`, `heading`, `metadata`.
- [ ] Slot maksimal (mis. 5) + aturan hapus (tidak bisa hapus char aktif, konfirmasi nama).
- [ ] `/play` mengembalikan character terpilih, bukan default `Citizen`; auto-create hanya jika belum punya char.
- [ ] Simpan hasil creator: min/max nama, umur, tinggi, gender, penampilan; validasi server-side.

### 1.7 Admin / observability
- [ ] Command admin: `/kick`, `/ban`, `/unban`, `/announce`, `/players`, `/setjob`, `/givemoney`, `/giveitem`, `/tp`, `/revive`, `/setweather`, `/settime`, `/ensure`, `/restart`.
- [ ] Role admin/owner/superadmin + ACE permission; audit setiap aksi admin.
- [ ] Web admin console (perluas `/store-admin` atau `/admin`): live player list, console output/input, resource start/stop/restart, ban/whitelist, backup.
- [ ] Structured log per kategori (`auth`, `resource`, `event`, `economy`, `admin`, `error`) + endpoint download.
- [ ] Health endpoint `/healthz` + metrics sederhana (online, tick, memory, error count).

---

## 2. SERVER — P1 (gameplay inti biar terasa RP)

### 2.1 Jobs & duty
- [ ] Job framework lengkap: unemployed, police, ambulance, mechanic; grade, gaji berkala, duty toggle, boss menu.
- [ ] Police: MDT/alert, cuffs, search, evidence, fines, jail, radar; blip & dispatch.
- [ ] EMS: revive, heal, stretcher/ambulance, hospital check-in, death/laststand state.
- [ ] Mechanic: repair, tow, sparepart, workshop; pembayaran otomatis dari pemain.
- [ ] Job blip/route, task progress, pembayaran dan log transaksi.

### 2.2 Economy, inventory, shop, property
- [ ] Bank/ATM: transfer, cash↔bank, riwayat transaksi, limit, log anti-cheat.
- [ ] Inventory server-authoritative: hotbar, weight/slot, drop/pickup, give/steal, durability, item unik (ID card, SIM, phone).
- [ ] Toko NPC/shop: katalog, stok, harga jual/beli, buka/tutup; minimarket, toko baju, bengkel.
- [ ] Clothing & surgery/barber: simpan outfit/face/hair ke character, bayar, preview lalu commit.
- [ ] Property: rumah/rent, storage, wardrobe, furniture dasar, lock/unlock, kepemilikan.
- [ ] Licenses: SIM, senjata, bisnis; penerbitan oleh job/admin + expiry.

### 2.3 Vehicle
- [ ] Vehicle ownership: plate, model, warna, mods, fuel, damage, insurance.
- [ ] Garage/impound: spawn/despawn aman, cek slot, biaya tarik, valet.
- [ ] Keys: owner, shared key, lock/unlock, hotwire/lockpick, carjack.
- [ ] Fuel, seatbelt, helmet, engine damage, tow/repair; sinkron state antar pemain.
- [ ] Bicycle & motor Support layout touch spesifik.

### 2.4 Chat, phone, dispatch, voice
- [ ] Chat global/local/job/PM: `/me`, `/do`, `/try`, `/shout`, `/pm`, `/report`, `/911`.
- [ ] Phone: nomor, kontak, SMS, panggilan, riwayat; terhubung ke UI phone native/RN.
- [ ] Dispatch: alert police/EMS/mechanic, posisi, status, klaim unit.
- [ ] Voice server: channel proximity, radio, phone call, passenger; range per state (jalan, kendaraan, mati); signaling WebRTC di server.
- [ ] Mute/PTT per channel; radio channel milik job/frekuensi.

### 2.5 World sync & roleplay rules
- [ ] Weather/time/blackout server-authoritative, sinkron ke semua client.
- [ ] Routing bucket/instance untuk interior, rumah, event, race.
- [ ] Spawn point, last location, New Born, hospital/jail respawn.
- [ ] Death/laststand/revive/hospital + damage log & kill feed.
- [ ] PvP zone, safe zone, seatbelt/helmet, speed camera, vehicle lock.
- [ ] Sinkronisasi entity penting: pemain, kendaraan, ped/objek script, animation/PTFX dasar.

### 2.6 Keamanan & anti-cheat
- [ ] Server-authoritative uang/item/job/vehicle; client hanya request, bukan set nilai bebas.
- [ ] Rate limit + validasi range untuk event, movement teleport, speed, damage.
- [ ] Session ticket/lease sekali pakai untuk event sensitif; nonce replay protection.
- [ ] Cek integritas resource pack (etag/sha256), manifest signed/version pin.
- [ ] Sanity check koordinat/kecepatan; flag otomatis + log admin.
- [ ] Backup otomatis sebelum restart; resource crash tidak mematikan seluruh server.

---

## 3. SERVER — P2 (ekosistem & compatibility)

- [ ] `oxmysql`-compatible Lua API: `MySQL.query`, `insert`, `update`, `scalar`, `single`, `transaction`, `ready`.
- [ ] Lebih banyak export QBCore/ox_lib umum: `Notify`, `ProgressBar`, `Callback`, `GetClosestVehicle`, `GetPlayersFromCoords`.
- [ ] API resource template + generator (`create-resource`) + contoh resource lengkap (server+client+NUI+SQL).
- [ ] txAdmin-like: scheduled restart, announce, whitelist manager, live console, resource manager, player actions, metrics, chart.
- [ ] Full server list/lookup/relay/invite UDP protocol (opcode 4/7/9/11) + NAT relay agar join lintas jaringan.
- [ ] Delta resource update, rollback versi, channel stable/beta, signed pack.
- [ ] Test suite: bot client headless, integration test event/callback, test join/spawn, load test 64 pemain.
- [ ] Dokumentasi `server.cfg`, daftar event, matriks kompatibilitas QBCore.

---

## 4. CLIENT — P0 (fondasi wajib)

### 4.1 Karakter & multichar UI
- [ ] Layar pilih karakter (slot 1–5): nama, job, uang, lokasi terakhir, tombol Play, Create, Delete.
- [ ] Form buat karakter: firstname, lastname, tanggal lahir, gender, tinggi, nationality; validasi sama dengan server.
- [ ] Preview penampilan: wajah/rambut/kulit/baju awal (pakai native creator `roleplay-loading/city/arrival` atau fallback RN).
- [ ] Hubungkan creator ke `FIAccount beginGame:` / engine agar nama, identity, spawn benar-benar dipakai.
- [ ] Hapus karakter dengan konfirmasi nama; tampilkan error server dengan jelas.
- [ ] Setelah pilih karakter, lanjut loading/spawn tanpa auto-create default.

### 4.2 Engine ↔ RN bridge
- [ ] Native module `NusaEngine`: `sendEvent(name, payload)`, listener `onEvent`, `executeCommand`, `getPlayerPosition`, `teleport`, `setPedAppearance`, `spawnVehicle`, `deleteVehicle`, `setWeather`, `setTime`.
- [ ] Event bus RN: terima event server lalu teruskan ke engine/ScriptHook/NUI; event engine dikirim balik ke server.
- [ ] Peta event yang rapi (type-safe TS) + logging event di `nusabay-engine.log`.
- [ ] State store global: `player`, `character`, `job`, `money`, `inventory`, `vehicles`, `world`, `phone`, `voice`.
- [ ] Command/chat input overlay di atas engine: buka dengan tombol/tombol keyboard, tidak merebut joystick; auto-complete command; riwayat.
- [ ] Toast/notification/alert overlay + badge unread.

### 4.3 Client resource runtime & NUI
- [ ] Tentukan runtime client script: Lua 5.4/JSC bridge atau JS resource runner; dukung `client_scripts` dari `fxmanifest`.
- [ ] `RegisterNetEvent`, `AddEventHandler`, `TriggerServerEvent`, `TriggerEvent`, `RegisterCommand` di client.
- [ ] NUI/WebView layer: `SendNUIMessage`, `RegisterNUICallback`, `SetNuiFocus`; jadikan `roleplay-loading/*` (arrival/hud/inventory/pause/radio/shop/clothes/surgery) resource NUI nyata.
- [ ] Exports client + native function wrapper penting (ped, vehicle, camera, blip, marker, notification).
- [ ] Hot reload resource client setelah update pack tanpa restart app.

### 4.4 Alur koneksi, loading, spawn
- [ ] State UI: connecting → auth → character select → downloading resource → loading → in-game; error/retry/cancel.
- [ ] Loading screen `roleplay-loading` progress nyata (`fiveindSetProgress`) untuk unduh pack + loading world + spawn.
- [ ] Spawn character di posisi terakhir/rumah, set heading, health/armor, job/duty, cuaca/waktu dari server.
- [ ] Heartbeat ke server, reconnect otomatis, pesan kick/ban, antrean server penuh.
- [ ] Server list/session browser: info server, jumlah pemain, ping, password, pilih community target.

### 4.5 HUD & gameplay overlay
- [ ] HUD RP: minimap/blip, cash/bank, job/duty, health/armor, hunger/thirst/stress, speedo/fuel, jam/cuaca.
- [ ] Phone UI nyata: kontak, SMS, panggilan, nomor; terhubung ke server.
- [ ] Inventory UI nyata: grid/slot, berat, hotbar, drag/use/drop/give; sesuai kontrol sentuh.
- [ ] Voice/radio nyata: mic permission, WebRTC/audio transport, proximity + radio + panggilan; indikator bicara; PTT tidak bentrok dengan kontrol.
- [ ] Touch controls/controller: dukung aksi baru (interact, hotbar, inventory, phone, command, vehicle lock, seatbelt, radio); layout tersimpan.

### 4.6 Settings, cache, update
- [x] Download pack paralel + native 6 worker + 8 koneksi/host.
- [x] Manual ZIP import via Files app.
- [x] Store/VIP/QRIS/voucher, Dynamic Island download, auto update check, Discord invite.
- [ ] Cache resource per-resource + delta patch + repair file korup (sha256/etag).
- [ ] Indikator versi resource/server + force update bila mismatch.
- [ ] Setting kualitas/performance tetap 60fps; mode hemat RAM saat loading banyak resource.

---

## 5. CLIENT — P1 (parity gameplay & NUI)

- [ ] Integrasikan `roleplay-loading/city/hud` (HUD) ke state server.
- [ ] Integrasikan `city/inventory` (inventory, shop, clothes, surgery) ke server + engine preview.
- [ ] Integrasikan `city/arrival` (creator/register) ke endpoint character.
- [ ] Integrasikan `city/pause` + `city/radio` (pause menu, radio kendaraan).
- [ ] Notifikasi/alert dispatch, marker/blip job, route GPS, waypoint.
- [ ] Job UI: police MDT, EMS revive, mechanic repair; progress bar & timer.
- [ ] Vehicle UI: kunci, bahan bakar, seatbelt, radio, bagasi/glovebox.
- [ ] Chat roleplay: `/me /do /try /shout` ditampilkan di bubble/overlay + log; PM.
- [ ] Phone calls + radio audio jalan nyata, mute per channel.
- [ ] Touch HUD/tombol kontekstual (interact prompt) muncul dari server/script.

## 6. CLIENT — P2

- [ ] Dev overlay F8-like: log, event monitor, state inspector, coordinates, resource list, reload resource.
- [ ] Admin client actions dari UI (kick/teleport/give/spawn) dengan permission.
- [ ] Beta/stable channel, rollback server target, custom server URL.
- [ ] Offline/single-player fallback saat server down (opsional).
- [ ] Kontroler fisik + layout kendaraan terspesialisasi.
- [ ] Optimasi memori/GPU dan instrumentation FPS/drop frame.

---

## 7. Urutan sprint yang disarankan

### Sprint 1 — Fondasi join & karakter (server + client)
1. DB `accounts/characters` + migrasi file JSON.
2. Endpoint multichar + pilih karakter; `/play` kirim character nyata.
3. Client layar karakter + creator (minimal RNA form atau native arrival) + `beginGame` dari char terpilih.
4. Session state machine + heartbeat + kick/ban dasar.

**Acceptance:** pemain baru bisa buat char, pilih char, masuk kota dengan nama/position/job dari DB; restart server data tetap ada.

### Sprint 2 — Event gateway + QBCore nyata
1. Event long-poll/WS server + event bus RN + bridge engine.
2. Lua scheduler + resource manager + player registry + command/chat.
3. QBCore player/money/item/job membaca/menulis DB; `Notify` dan `TriggerClientEvent` sampai client.
4. Admin command dasar + audit log.

**Acceptance:** `/qb`, `/me`, `/announce` jalan; script resource bisa kirim event ke client; perubahan uang/item tersimpan dan terlihat di client.

### Sprint 3 — Gameplay RP pertama
1. Inventory & shop + hotbar.
2. Job police/EMS/mechanic dasar (duty, paycheck, revive/repair/alert).
3. Garage/vehicle ownership basic + fuel/keys.
4. Chat/phone/dispatch; voice nyata basic.

**Acceptance:** minimal satu loop RP (beli item → kerja → gaji → beli/repair kendaraan) berjalan penuh lewat server.

### Sprint 4 — Parity & operasional
1. txAdmin-like panel, backup, metrics, resource restart.
2. NUI resources terintegrasi (hud/inventory/phone/pause/radio/shop).
3. Anti-cheat, rate limit, resource integrity, load test 64 pemain.
4. Delta update/resource hot reload.

---

## 8. File utama yang akan disentuh

Server: `server/server.py`, `server/store_api.py`, `server/lua_prelude.lua`, `server/resources/qb-core/**`, `server/admin.html`, `server/accounts.json`, `server/qb_players.json`.
Client: `client/src/store.tsx`, `client/src/api.ts`, `client/src/resources.ts`, `client/src/gamedata.ts`, `client/src/app/*`, `client/modules/nusa-engine/ios/NusaEngineModule.swift`, `client/modules/nusa-download/ios/NusaDownloadManager.swift`, `client/components/touch/*`, `client/components/voice/*`, `server/resources/roleplay-loading/city/**`.

---

## 9. Catatan status saat ini (jujur)

### Sudah berjalan (server + client)
- **SQLite source of truth** (`server/nusabay.db`, `db.py`): accounts, tokens, characters (multichar 5 slot), inventory/items, vehicles/keys, jobs, transactions, sessions, state bags, mods, UI/phone tables, bans, audit, backups. Migrasi otomatis `accounts.json`/`qb_players.json`/`entitlements.json` + backup `backups/pre-sqlite-*`.
- **Lua 5.4 worker** (`lua_bridge.py` + `lua_prelude.lua` + `resources/qb-core` + `resources/nusabay-core`): event net, command `/id /coords /nusabay` + slash RP `/me /do /try /shout /pm` + admin command, callback, exports, state bag, scheduler coroutine, MySQL/oxmysql bridge ke SQLite, QBCore DB-backed (money/item/job/metadata/notify/kick), `server.cfg` parser + resource `start/stop/restart/refresh`. Dokumentasi: `server/LUA_API.md`.
- **Event gateway**: long-poll `GET /api/game-account/events?after=&wait=`, upstream `POST /api/game-account/events`, cursor + ack/retry event penting, validasi prefix + rate limit + nonce, broadcast `nusabay:*` / `QBCore:*`.
- **Anti-cheat server-side**: uang/item/job/vehicle hanya berubah lewat action/Lua/admin; `position.update` divalidasi AntiCheat (speed/teleport/vehicle_teleport, teleport ditolak dan posisi terakhir dipertahankan), biaya kendaraan dari katalog server, refuel cek saldo+kapasitas, nonce replay + ticket sesi + rate limit event/action. Legacy `/money` `/job` `/progress` read-only untuk non-admin.
- **Character**: endpoint list/create/select/delete + form RN `characters.tsx`; `/play` memakai karakter terpilih; create mengabaikan money/metadata/posisi dari client.
- **Phone / Inventory / Radio / Speedometer custom NUI HTML/CSS/JS**: server `ui-overrides/<app>/...` + admin endpoint & tab UI HTML; manifest `/api/game-account/ui` + `/file/...`; client sync ke hidden `ui/<app>` (App Support) dan live `roleplay-loading/city/<app>`; phone overlay via inventory iframe `../phone/index.html`; speedometer hook `SetSpeedo` → `FiveIndCustomSpeedo`.
- **Server mods**: `mods_store/<id>` + DB `mods`/`mod_files`; admin install JSON/`files`/`zipBase64`, toggle, delete; manifest `/api/game-account/mods` + `/file/...` + event `nusabay:modsUpdated`; client download paralel/etag/sha256 ke hidden `live/mods/<id>` + `mods.json` + per-mod `mod.json`; user graphic mods tetap bebas di `Documents/.../user-mods`.
- **Resource penting tersembunyi**: resource pack + UI override + mods diekstrak ke `<AppSupport>/5rp3/hidden` (tidak tampil di Files app); live runtime di `<AppSupport>/5rp3/live`; native `prepareStreamedUi` overlay hidden UI per app.
- **Voice/radio routing**: proximity whisper 3 m / normal 10 m / shout 25 m; radio channel 1–999 ↔ MHz `462.5625 + (ch-1)*0.025`, join via channel atau MHz, power/PTT/callsign/monitor 4 channel/favorit/panic; isolasi radio: hanya pemain powered di channel yang sama (atau monitor channel pengirim) yang menerima rute; broadcast route di-coalesce ~5 Hz.
- **Fuel + speedometer**: konsumsi server-side dari jarak tervalidasi `0.08 L/km`; refuel server-side cek saldo/kapasitas; event `nusabay:vehicleState`/`nusabay:fuelUpdate` di-throttle; HUD custom speedometer + gauge bensin (L/kWh, low fuel, engine/lock/lights/damage).
- **Streaming/optimasi**: download resource paralel + native 6 worker, background resume + Dynamic Island, verifikasi sha256, fast-path revision untuk UI/mod sync (skip unduhan bila revisi sama), broadcast kendaraan/voice di-throttle, hidden path.
- **Admin panel** (`/store-admin`): tab Mods (install JSON/single file/ZIP), UI HTML/CSS/JS (upload/reset), Players & Console (command/eval Lua, kick/ban, backup) selain tab store yang sudah ada.
- **City NUI bridge** `/api/game-account/city`: state kota lengkap, near, phone, inventory actions (use/buy/drop/pickup/give/giveCash/deposit/withdraw/refuel/equip), appearance/toggle/surgery, bandage, lockpick, civic, starterClaim/starterKey/store, remote actions, pump fields (`vehicle: model/plate`, `rate` integer, `pumpNet`/`pumpToken` integer).
- **Multichar + hidden sync + update client** sudah di-commit & push; server sudah di-deploy ke VPS (`/healthz` healthy, Lua resources=3, migrasi JSON sukses).
- **Wardrobe server-authoritative (batch ini)**: `WEAR_SLOTS`/`WEAR_PRICES` sekarang mencakup `hair` (FIParts 6, harga 35) sehingga barber fallback `city.js` bisa membeli rambut; pembelian memakai lokasi toko yang terakhir dilaporkan server (`VOICE.ensure(src)["place"]`), bukan `place` bebas dari body; retry nonce yang sama hanya diterima bila `style`+`texture`+`arms` identik; `db.purchase_appearance` tetap atomik (debit + appearance + transaksi).
- **Movement/presence (batch ini)**: `/presence` meneruskan `heading` native ke `position.update` (sebelumnya heading tidak pernah berubah), anti-cheat di-seed dari spawn saat login agar source id yang dipakai ulang tidak memicu teleport palsu, dan event sinkron ped (`nusabay:playerMoved/Joined/Left`) tidak lagi dikirim ke native pulse (native tidak punya op tersebut; RN tetap menerimanya lewat `/events`).
- **Bridge event loop diperbaiki**: `NusaEngine.sendEvent` (engine→server) dan `NusaEngine.pushServerEvent` (server→native audit) kini antrean terpisah; `forwardEventToEngine` tidak lagi menulis ke antrean yang di-drain balik ke server, sehingga tidak ada lagi server→RN→server echo dan antrean 256 event tidak menendang sampel posisi.
- **Notifikasi server-driven**: helper `send_notification(target, text, title, kind, duration, icon, sound, ...)` mem-publish `nusabay:notification` dengan payload `{text,message,title,kind,duration,icon,sound,at,ts,source}`; semua `nusabay:notify` lama (Lua notify, item give, announce, gaji) sudah diarahkan ke helper ini. UI tidak lagi hardcode teks: RN punya `NoticeHost` (toast saat pra-game) dan native iOS punya banner `NusaNoticeTapShim`/`presentNextServerNotice` di atas engine saat `started=true` (antre, warna per `kind`, auto-dismiss, tap untuk tutup, hanya menampilkan sekali untuk teks yang sama). Endpoint admin `POST /api/store/admin/notify` (`X-Admin-Token`, target source/citizenid/all) dan command `/notify [all|id] <teks>` sudah tersedia. Smoke test: endpoint 200, event `nusabay:notification` muncul di `/events` dan `/presence` dengan `op=notify`, targeted notify hanya diterima target.
- **Gate Discord login (wajib join + role warga)**: server default `guild_id=1561291084942942280` (invite `https://discord.gg/hkQ7gGzcyA`), `role_id=1585375188378329283`, `role_name=warga` (bisa dioverride lewat `discord.json`/env). OAuth client meminta scope `identify email guilds guilds.members.read`; `discord_me()` mengambil `/users/@me/guilds/{guild}/member` untuk cek role; `profile_for_discord()` menolak (403) jika belum join atau belum punya role warga. Login non-Discord `/api/game-account/exchange` diblokir kecuali `NUSABAY_ALLOW_LOCAL_LOGIN=1`; tombol "LOGIN SERVER" di client dihapus dan fallback server di `login()`/`connect()` dicabut. Profil Discord (avatar CDN + display name/username) sudah dikembalikan server dan ditampilkan di Beranda/Akun (`profile.avatar`, `displayName`, `discordTag`), plus refresh profil dari `/membership`. `discord.json` belum berisi `client_id`/`client_secret` — menunggu kredensial app Discord dari user; tanpa itu tombol login menampilkan error yang jelas.
- **Verifikasi batch ini**: `python3 -m py_compile server.py db.py gameplay.py test_movement.py test_wardrobe.py`, `python3 test_movement.py`, `python3 test_wardrobe.py`, `npx tsc --noEmit`, plus smoke HTTP nyata ke server sementara: `/play` → `/city` state (`caps` 15, `wearPrices.hair=35`) → `/presence` (`x/heading` tersimpan) → beli `top` (texture 2, arms 3) → retry nonce sama tidak menagih dua kali → retry dengan warna beda ditolak → beli `hair` tanpa `place` di body tetap lolos karena lokasi diingat server → `toggle` hair → state persist.

### Sebagian / butuh verifikasi perangkat
- Voice audio transport nyata sudah diimplementasikan: server UDP relay (`NVX1` frame, token per sesi, relay proximity sesuai range/mode + gain, radio hanya channel/MHz yang sama atau monitor, ping keepalive) sudah diuji otomatis dengan 4 klien simulasi (normal/whisper/shout, radio isolation, monitor, radio off, mute). Native iOS `NusaVoiceTransport.swift` (AVAudioEngine capture 16 kHz mono -> GMLAW u-law 20 ms via UDP, playback pool 24 player node, AVAudioSession voiceChat + speaker/mixWithOthers, keepalive) + wrapper `src/voiceAudio.ts` + auto start/stop & TX flags di `src/store.tsx`; perilaku audio nyata/mic permission perlu verifikasi di perangkat setelah build.
- UI override parsial diperbaiki: manifest UI server sekarang menggabungkan file default + override (mis. dev hanya upload `phone.js`, `index.html`/`style.css` default tetap ikut), dan client menghapus file override lama di hidden/live saat ganti/reset UI agar tidak ada file basi. Diuji lokal: upload partial override → manifest berisi 3 file efektif, fetch js override + html/css default OK, reset mengembalikan revisi default.
- Integrasi native `libgtacompat` perlu diuji di perangkat nyata. Kontrak native sudah diimplementasikan server-side: `POST /presence` (native pulse: posisi/HP + `events` schema native `{id,op,text,actor,position}` + `city` snapshot HUD/inventory/radio + `life` + `phoneHint`/`trainerRole`), `POST /city` (state/near/action merge keys + `fuel.vehicle=model/plate` + pump fields), `POST /phone` (state/send/thread/call/contact), `POST /progress` (echo `version` + journal `changes`), `POST /life` (revive/EMS/carry/patients + field native), `POST /session` (`active/phone/afterSMS/termination`).
- Banner notifikasi native (`presentNextServerNotice` di `NusaEngineModule.swift`) perlu verifikasi perangkat: tampil di atas engine (bukan di belakang Metal view), antre maksimal 8, auto-dismiss sesuai `duration`, tap menutup, dan tidak dobel dengan `NoticeHost` RN saat pra-game. `send_notification`/`/api/store/admin/notify`/`/notify` sudah lolos smoke HTTP di server sementara.
- Audio transport voice (mic/WebRTC) belum ada dependency native; saat ini routing/state/PTT/UI server-authoritative.
- Native character creator (`roleplay-loading/city/arrival`) belum dihubungkan; client memakai form RN `/characters`.
- Mods live mounting oleh engine/ScriptHook perlu verifikasi device (layout `live/mods/<id>/{mod.json,assets}` sudah disiapkan).
- Custom phone/speedometer/radio UI perlu verifikasi render WKWebView di perangkat setelah build berikutnya.

### Belum / blocker eksternal
- 21 GB data GTA V belum diupload (`/api/game-data/manifest` masih kosong; VIP gate belum berisi data).
- Kredensial QRIS gateway belum ada (masih manual/static), config Discord OAuth/guild/invite VPS belum diisi (`discord.example.json`).
- Build native iOS via GitHub Actions (macos-15, Xcode 26.3) sukses untuk commit final `d4b46ca` (run `51343996606` attempt 2, setelah retry karena DNS CDN transient): `Pods`, `Download engine bundle`, `Build unsigned app`, `Embed engine`, `Package IPA`, dan `Upload to R2` semua success. Log memuat `SwiftCompile ... NusaEngineModule.swift, NusaVoiceTransport.swift` dan `** BUILD SUCCEEDED **`.
- Download resource pack fixed tanpa rebuild IPA: CDN `resource-pack.zip` ternyata stale (26,145,823 B vs manifest 26,162,784 B, selisih 16,961 B) sehingga native downloader menganggap file kurang lalu retry/Range 416 dan gagal di ~99%. Server sekarang memecah `resource.zip` jadi 4 part ZIP valid ~6.4 MB (parallel 4 koneksi, masing-masing punya sha256/bytes/etag sendiri), menambah HTTP Range/resume di `/bkt-...`, versi cache di URL (`?v=md5`), dan workflow `upload-packs.yml` upload semua key manifest ke R2. Terverifikasi: 4 part + shader + scripthook di CDN cocok bytes/sha256/ETag, Range `bytes 100-199` mengembalikan 206, gabungan 603 file resource identik dengan zip asli. Revision pack berubah (`83877b826ca5`) jadi client lama otomatis download ulang lewat manifest baru tanpa update app.
- Artefak IPA final terverifikasi: `https://cdn.growtopia.loc.cc/NusaBayClient-unsigned.ipa` (51,043,588 bytes, sha256 `1087eb29b90a86138870ed38521ee1e647759e67510fea63de4360fba15b34e0`), Info.plist `com.nusabay.client` + `NSMicrophoneUsageDescription`, binary memuat simbol `NusaVoiceTransport`/`NVX1`/`loc.nusabay.voice.audio`, `main.jsbundle` memuat `voice/register`/`voiceStart`/`voiceSetTx`/`voiceRegister`, Frameworks engine lengkap (`GTA5Engine.dylib`, `libgtacompat.dylib`, `ScriptHookV.dylib`, `libcorlib-aot.dylib`, `libmonosgen-2.0.dylib`), dan `roleplay-loading/` tidak dibundel (streamed).
- Belum uji join/P2P, voice mic/audio nyata, endpoint native `/presence`/`/city`/`/life`, render UI custom, & streaming mods di perangkat fisik (perlu sideload IPA ke iPhone).
