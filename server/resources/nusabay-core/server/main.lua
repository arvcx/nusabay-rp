-- NusaBay Core: API/event parity with FiveM-style server scripting, owned by NusaBay.
-- Global names stay 1:1 with FiveM so existing QBCore resources work unchanged;
-- the NusaBay namespace exposes the same surface explicitly (NusaBay.*).

local function log(...) print('[nusabay-core]', ...) end

-- Example state bag + global state (server-authoritative, synced via bridge)
GlobalState:set('serverName', 'NusaBay Roleplay')
GlobalState:set('whisperRange', 3)
GlobalState:set('normalRange', 10)
GlobalState:set('shoutRange', 25)

-- Example command: /id [source]
RegisterCommand('id', function(src, args)
  local target = tonumber(args[1]) or src
  local p = QBCore.Functions.GetPlayer(target)
  if not p then
    TriggerClientEvent('nusabay:notify', src, { text = 'Player tidak ditemukan', kind = 'error' })
    return
  end
  local pd = p.PlayerData
  TriggerClientEvent('nusabay:notify', src, {
    text = ('#%s %s · %s · %s'):format(tostring(target), pd.name, pd.citizenid, pd.job.label),
    kind = 'primary',
  })
end, 'Lihat identitas warga')

RegisterCommand('coords', function(src)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return end
  local pos = p.PlayerData.position or {}
  TriggerClientEvent('nusabay:notify', src, {
    text = ('Koordinat: %.1f, %.1f, %.1f'):format(tonumber(pos.x) or 0, tonumber(pos.y) or 0, tonumber(pos.z) or 0),
    kind = 'info',
  })
end, 'Tampilkan koordinat server')

RegisterCommand('nusabay', function(src)
  local players = GetPlayers()
  TriggerClientEvent('nusabay:notify', src, {
    text = ('NusaBay Lua %s · online %d · resource %s'):format(NusaBay.Version, #players, GetCurrentResourceName()),
    kind = 'success',
  })
end, 'Info runtime NusaBay')

-- Example callback: QBCore.Functions.TriggerCallback('nusabay:getPlayer', src, cb)
RegisterServerCallback('nusabay:getPlayer', function(src)
  local p = QBCore.Functions.GetPlayer(src)
  return p and p.PlayerData or nil
end)
RegisterServerCallback('nusabay:getTime', function()
  return GetGameTimer()
end)

-- Example net events from client -> server (gateway forwards whitelisted names)
RegisterNetEvent('nusabay:serverPing', function(payload)
  local src = source
  TriggerClientEvent('nusabay:pong', src, { at = GetGameTimer(), from = src })
  TriggerEvent('nusabay:serverPingLog', src, payload)
end)

RegisterNetEvent('nusabay:testExport', function()
  local core = exports['nusabay-core']:Info()
  TriggerClientEvent('nusabay:notify', source, { text = 'Export: ' .. json.encode(core), kind = 'info' })
end)

-- Example scheduler: periodic log via SetInterval
local bootAt = GetGameTimer()
SetTimeout(1000, function()
  log('runtime ready', os.date('%H:%M:%S'))
end)
local beats = 0
SetInterval(60000, function()
  beats = beats + 1
  if beats <= 3 then log('heartbeat', beats, 'players=' .. #GetPlayers()) end
end)

-- Exports (callable via exports['nusabay-core']:Fn(...))
exports('Info', function()
  return {
    version = NusaBay.Version, runtime = NusaBay.Runtime, resource = GetCurrentResourceName(),
    players = #GetPlayers(), startedAt = bootAt, up = GetGameTimer() - bootAt,
  }
end)
exports('GetPlayers', function() return GetPlayers() end)
exports('Notify', function(src, text, kind) return QBCore.Functions.Notify(src, text, kind) end)
exports('GetPlayer', function(src) return QBCore.Functions.GetPlayer(src) end)

-- SQL demo helper using oxmysql-compatible bridge
exports('CountCharacters', function()
  local res = MySQL.query('SELECT COUNT(*) AS n FROM characters')
  if res and res[1] then return tonumber(res[1].n) or 0 end
  return 0
end)

TriggerEvent('nusabay:core:started')
log('loaded')
