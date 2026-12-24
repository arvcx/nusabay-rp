# NusaBay Client (React Native / Expo)

Custom iOS client untuk NusaBay Roleplay yang memakai API + data 5IVEIND/VPROT.
Bundle ID: `com.nusabay.client` · URL scheme: `nusabay` · callback OAuth: `nusabay://oauth`.

## Fitur yang sudah diport
- Login Discord OAuth2 (Authorization Code + PKCE), fallback login server.
- Profil Discord, membership, welcome, account-name, launcher-version.
- Resource manifest + unduh/unzip `resource-pack.zip` & `GTAV-ScriptHook-Pack.zip` ke `Documents/Rockstar Games/GTA V`.
- Play / session: `/play`, `/session`, ticket, lease, token, phone, resource revision.
- QBCore: player, citizenid, charinfo, money/cash/bank/crypto, job/grade, items, metadata, gang, XP/level, position.
- Edit saldo, job, sync progress; life/health/armor/hunger/thirst; city/weather/announcements; phone/contacts/messages; trainer; presence; mods/Lua.
- Settings lengkap: renderer Metal 3 / Metal 4 / DXMT, MetalFX, upscaling, layar, FPS, VSync, grafis, populasi, HUD, kontrol sentuh, audio/voice, session password, community server.
- Menulis `macport.ini`, `settings.xml`, dan `nusabay-client.json` ke folder engine.
- Logs server `nusabay.log`, log lokal client, kirim issue report `/issue/v1`.
- GitHub Actions build unsigned IPA + upload GitHub Release + upload ke Cloudflare R2.

## Discord OAuth setup
1. Discord Developer Portal → Application → OAuth2.
2. Tambahkan Redirect URI: `https://nusabayrp.growtopia.loc.cc/cb`
   (atau custom scheme lain; lalu ubah juga di Settings → Akun → Redirect URI).
3. Scopes: `identify`, `email`, `guilds`.
4. Isi Client ID di Settings → Akun, atau taruh konfigurasi di server:
   `/opt/fiveind/discord.json`:
   ```json
   {
     "client_id": "APP_ID_KAMU",
     "client_secret": "CLIENT_SECRET_KAMU",
     "guild_id": "GUILD_ID_KAMU",
     "invite_url": "https://discord.gg/xxxx",
     "redirect_uri": "https://nusabayrp.growtopia.loc.cc/cb"
   }
   ```
   Jika `client_id`/`client_secret` ada di server, app otomatis memakai konfigurasi server tanpa rebuild IPA.
5. `guild_id` opsional: kalau diisi, login wajib sudah join server Discord tersebut.

## Build
Push ke branch `main`; workflow `.github/workflows/ios-ipa.yml` build unsigned IPA di macOS runner,
upload artifact/release, lalu upload ke `https://cdn.growtopia.loc.cc/NusaBayClient-unsigned.ipa`.
Secrets repo yang dipakai: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`, `R2_BUCKET`.

## Engine 5IVEIND / VPORT
Workflow mengunduh `NusaBay-Engine.zip` dari R2 lalu menanam engine ke `NusaBay.app`:
- `GTA5Engine.dylib` (binary `GTA5` 5IVEIND dikonversi ke dylib, `UIApplicationMain` & `CloseHandle` dipatch agar bisa hidup di proses RN)
- `Frameworks/*.dylib` (libgtacompat, ScriptHookV, Metal, Mono, dll)
- resource engine (`metal_shaders.pack`, `roleplay-loading/`, launcher JSON, dll)

Native module `modules/nusa-engine` (`NusaEngine`):
- dipanggil dari tombol `MAIN` setelah `/play` + `/session` + resource terpasang
- load `GTA5Engine.dylib`, jalankan engine thread 5IVEIND, present `MacwinViewController`, panggil `StartGame()`, paksa orientasi landscape
- menulis `macport.ini` + `settings.xml` ke `Documents/Rockstar Games/GTA V`

Data dasar GTA V (`common.rpf` dkk) diletakkan di `Documents/GTAV` (Files > On My iPhone > NusaBay > GTAV) atau set `GTA5_DATA_DIR`; resource roleplay diunduh ke `Documents/Rockstar Games/GTA V`.
