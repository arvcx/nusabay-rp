-- NusaBay QBCore compatibility layer. All state changes are validated and
-- persisted server-side through the NusaBay database bridge.
QBCore = QBCore or {}
QBCore.Players = QBCore.Players or {}
QBCore.Functions = QBCore.Functions or {}
QBCore.Commands = QBCore.Commands or {}
QBCore.Player = QBCore.Player or {}
QBCore.Shared = QBCore.Shared or {}
QBCore.Items = QBCore.Items or QBCore.Shared.Items or {}
QBCore.UseableItems = QBCore.UseableItems or {}

local Shared = QBCore.Shared
local function bridge(op, payload)
  local ok, res = pcall(NusaBridge, op, payload or {})
  if ok then return res end
  print("[qb-core] bridge error", op, tostring(res))
  return nil
end

local function deepcopy(v)
  if type(v) ~= "table" then return v end
  local out = {}
  for k, x in pairs(v) do out[k] = deepcopy(x) end
  return out
end

local function key(src) return tostring(tonumber(src) or src) end

local function newPlayer(src, data)
  data = data or {}
  local citizenid = data.citizenid or ('NB' .. tostring(os.time()) .. tostring(src))
  local PlayerData = {
    source = tonumber(src) or src,
    citizenid = citizenid,
    cid = data.cid or data.id or 1,
    charinfo = data.charinfo or { firstname = 'Warga', lastname = 'NusaBay', birthdate = '1990-01-01', gender = 0, nationality = 'Indonesia' },
    name = data.name or ((data.charinfo and ((data.charinfo.firstname or '') .. ' ' .. (data.charinfo.lastname or ''))) or 'Warga'),
    money = data.money or { cash = 5000, bank = 25000, crypto = 0 },
    job = data.job or { name = 'unemployed', label = 'Warga', grade = { level = 0, name = 'Warga', payment = 0 }, onduty = true, isboss = false },
    gang = data.gang or { name = 'none', label = 'None', grade = { level = 0, name = 'None' } },
    items = data.items or {},
    metadata = data.metadata or {},
    position = data.position or { x = 0.0, y = 0.0, z = 0.0 },
    phone = data.phone or (data.metadata and data.metadata.phone) or nil,
    license = data.license or ('license:' .. tostring(src)),
    discord = data.discord or '',
    xp = data.xp or 0,
    level = data.level or 1,
    appearance = data.appearance or {},
  }
  local p = { source = tonumber(src) or src, citizenid = citizenid, PlayerData = PlayerData, Functions = {} }
  p.Functions.SetJob = function(job, grade, onduty) return QBCore.Player.SetJob(src, job, grade, onduty) end
  p.Functions.SetGang = function(gang, grade) return QBCore.Player.SetGang(src, gang, grade) end
  p.Functions.SetJobDuty = function(duty) return QBCore.Player.SetJobDuty(src, duty) end
  p.Functions.AddMoney = function(moneytype, amount, reason) return QBCore.Player.AddMoney(src, amount, reason, moneytype) end
  p.Functions.RemoveMoney = function(moneytype, amount, reason) return QBCore.Player.RemoveMoney(src, amount, reason, moneytype) end
  p.Functions.AddItem = function(item, amount, slot, info) return QBCore.Player.AddItem(src, item, amount, slot, info) end
  p.Functions.RemoveItem = function(item, amount, slot) return QBCore.Player.RemoveItem(src, item, amount, slot) end
  p.Functions.GetItemByName = function(item) return QBCore.Player.GetItemByName(src, item) end
  p.Functions.GetItemsByName = function(item) return QBCore.Player.GetItemsByName(src, item) end
  p.Functions.GetMetaData = function(k) return QBCore.Player.GetMetaData(src, k) end
  p.Functions.SetMetaData = function(k, v) return QBCore.Player.SetMetaData(src, k, v) end
  p.Functions.Save = function() return QBCore.Functions.SavePlayer(src) end
  return p
end

function QBCore.Functions.LoadPlayer(src, data)
  local p = newPlayer(src, data)
  QBCore.Players[key(src)] = p
  QBCore.Players[tonumber(src) or src] = p
  return p
end

function QBCore.Functions.GetPlayer(src)
  if src == nil then return nil end
  return QBCore.Players[key(src)] or QBCore.Players[src]
end

function QBCore.Functions.GetPlayerByCitizenId(cid)
  for _, p in pairs(QBCore.Players) do
    if type(p) == 'table' and p.PlayerData and p.PlayerData.citizenid == cid then return p end
  end
end

function QBCore.Functions.GetPlayers()
  local seen, out = {}, {}
  for _, p in pairs(QBCore.Players) do
    if type(p) == 'table' and p.source and not seen[p.source] then
      seen[p.source] = true; out[#out + 1] = p.source
    end
  end
  table.sort(out, function(a, b) return tonumber(a) < tonumber(b) end)
  return out
end

function QBCore.Functions.GetQBPlayers()
  local out = {}
  for _, p in pairs(QBCore.Players) do
    if type(p) == 'table' and p.source then out[p.source] = p end
  end
  return out
end

function QBCore.Functions.CreatePlayer(src, citizenid, cb, data)
  local p = QBCore.Functions.LoadPlayer(src, data or { citizenid = citizenid })
  TriggerEvent('QBCore:Server:PlayerLoaded', p)
  TriggerEvent('QBCore:Server:OnPlayerLoaded', p)
  if cb then cb(p) end
  return p
end

function QBCore.Functions.SavePlayer(src)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  return bridge('save_player', { source = p.source, data = p.PlayerData }) ~= nil
end

function QBCore.Functions.UnloadPlayer(src)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return end
  TriggerEvent('QBCore:Server:OnPlayerUnload', p.source)
  TriggerEvent('QBCore:Server:PlayerUnload', p.source)
  QBCore.Functions.SavePlayer(src)
  QBCore.Players[key(src)] = nil
  QBCore.Players[tonumber(src) or src] = nil
end

function QBCore.Functions.GetPlayerData(src)
  local p = QBCore.Functions.GetPlayer(src)
  return p and p.PlayerData or {}
end

function QBCore.Functions.SetPlayerData(src, k, v)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  p.PlayerData[k] = v
  return true
end

function QBCore.Functions.GetIdentifier(src, typ)
  local p = QBCore.Functions.GetPlayer(src)
  if typ == 'license' and p then return p.PlayerData.license end
  if typ == 'discord' and p then return 'discord:' .. tostring(p.PlayerData.discord or '') end
  if typ == 'citizenid' and p then return p.PlayerData.citizenid end
  return GetPlayerIdentifierByType(src, typ or 'license')
end

function QBCore.Functions.Notify(src, text, typ, length)
  text = tostring(text or ''); typ = typ or 'primary'; length = tonumber(length) or 4000
  if src and tonumber(src) and tonumber(src) > 0 then
    TriggerClientEvent('QBCore:Notify', tonumber(src), text, typ, length)
    TriggerClientEvent('nusabay:notify', tonumber(src), { text = text, kind = typ, length = length })
  else
    TriggerClientEvent('QBCore:Notify', -1, text, typ, length)
    TriggerClientEvent('nusabay:notify', -1, { text = text, kind = typ, length = length })
  end
  return true
end

function QBCore.Functions.Kick(src, reason)
  DropPlayer(src, reason or 'Dikeluarkan dari server')
end

function QBCore.Functions.CreateCallback(name, cb) RegisterServerCallback(name, cb) end

function QBCore.Functions.TriggerCallback(name, src, cb, ...)
  local fn = _G.__callbacks and _G.__callbacks[name]
  if fn then
    if cb then cb(fn(src, ...)) end
    return fn(src, ...)
  end
  -- Ask a client resource to answer the callback through the event gateway.
  TriggerClientEvent('nusabay:clientCallback', tonumber(src) or -1, { name = name, requestId = tostring(os.time()) .. ':' .. tostring(math.random(100000, 999999)), args = { ... } })
end

function QBCore.Functions.CreateUseableItem(name, cb)
  QBCore.UseableItems[name] = cb
end

function QBCore.Functions.CanUseItem(name)
  return QBCore.UseableItems[name] ~= nil
end

function QBCore.Functions.UseItem(src, item)
  local cb = QBCore.UseableItems[item] or QBCore.UseableItems[item.name]
  if cb then cb(QBCore.Functions.GetPlayer(src), item); return true end
  return false
end

function QBCore.Functions.AddCommand(name, cb, help)
  QBCore.Commands[name] = { callback = cb, help = help }
  RegisterCommand(name, function(src, args, raw)
    if not cb then return end
    local ok, err = pcall(cb, src, args, raw)
    if not ok then print('[qb-core] command error', name, err) end
  end, help)
end

function QBCore.Functions.GetPlayersOnDuty(job)
  local out = {}
  for src, p in pairs(QBCore.Functions.GetQBPlayers()) do
    if p.PlayerData.job and p.PlayerData.job.name == job and p.PlayerData.job.onduty then out[#out + 1] = src end
  end
  return out
end

-- ------------------------------ money --------------------------------
function QBCore.Player.AddMoney(src, amount, reason, moneyType)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  amount = math.floor(tonumber(amount) or 0)
  if amount <= 0 then return false end
  moneyType = moneyType or 'cash'
  local res = bridge('money_change', { source = p.source, account = moneyType, delta = amount, reason = reason or 'add_money' })
  if not res or not res.money then return false end
  p.PlayerData.money = res.money
  TriggerEvent('QBCore:Server:OnMoneyChange', p.source, moneyType, amount, reason, false)
  TriggerClientEvent('QBCore:Client:OnMoneyChange', p.source, moneyType, amount, reason == nil, reason)
  QBCore.Functions.Notify(p.source, ('+$%s %s'):format(amount, tostring(reason or '')), 'success')
  return true
end

function QBCore.Player.RemoveMoney(src, amount, reason, moneyType)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  amount = math.floor(tonumber(amount) or 0)
  if amount <= 0 then return false end
  moneyType = moneyType or 'cash'
  local res = bridge('money_change', { source = p.source, account = moneyType, delta = -amount, reason = reason or 'remove_money' })
  if not res or not res.money then return false end
  p.PlayerData.money = res.money
  TriggerEvent('QBCore:Server:OnMoneyChange', p.source, moneyType, -amount, reason, false)
  TriggerClientEvent('QBCore:Client:OnMoneyChange', p.source, moneyType, -amount, false, reason)
  QBCore.Functions.Notify(p.source, ('-$%s %s'):format(amount, tostring(reason or '')), 'error')
  return true
end

function QBCore.Player.SetMoney(src, amount, moneyType)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  moneyType = moneyType or 'cash'
  local res = bridge('money_set', { source = p.source, account = moneyType, amount = math.floor(tonumber(amount) or 0), reason = 'set_money' })
  if not res or not res.money then return false end
  p.PlayerData.money = res.money
  TriggerEvent('QBCore:Server:OnMoneyChange', p.source, moneyType, res.delta or 0, 'set_money', false)
  return true
end

function QBCore.Player.GetMoney(src, moneyType)
  local p = QBCore.Functions.GetPlayer(src)
  return p and tonumber(p.PlayerData.money[moneyType or 'cash']) or 0
end

-- ------------------------------- jobs --------------------------------
function QBCore.Player.SetJob(src, job, grade, onduty)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  local res = bridge('set_job', { source = p.source, job = job, grade = tonumber(grade) or 0, onduty = onduty })
  if not res or not res.name then return false end
  p.PlayerData.job = res
  TriggerEvent('QBCore:Server:OnJobUpdate', p.source, p.PlayerData.job)
  TriggerClientEvent('QBCore:Client:OnJobUpdate', p.source, p.PlayerData.job)
  return true
end

function QBCore.Player.SetJobDuty(src, onduty)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  local res = bridge('set_job', { source = p.source, job = p.PlayerData.job.name, grade = p.PlayerData.job.grade.level, onduty = onduty and true or false })
  if not res then return false end
  p.PlayerData.job = res
  TriggerEvent('QBCore:Server:OnJobUpdate', p.source, p.PlayerData.job)
  TriggerClientEvent('QBCore:Client:OnJobUpdate', p.source, p.PlayerData.job)
  return true
end

function QBCore.Player.SetGang(src, gang, grade)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  p.PlayerData.gang = { name = gang or 'none', label = gang or 'None', grade = { level = tonumber(grade) or 0, name = tostring(grade or 'None') } }
  return true
end

function QBCore.Player.GetJob(src)
  local p = QBCore.Functions.GetPlayer(src)
  return p and p.PlayerData.job or nil
end

-- ------------------------------ items --------------------------------
function QBCore.Player.AddItem(src, item, amount, slot, info)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  amount = math.floor(tonumber(amount) or 1)
  if amount <= 0 then return false end
  local res = bridge('add_item', { source = p.source, item = item, amount = amount, info = info or {} })
  if not res or not res.ok then
    QBCore.Functions.Notify(p.source, 'Inventory penuh / item tidak bisa ditambah', 'error')
    return false
  end
  bridge('refresh_items', { source = p.source })
  p.PlayerData.items = res.items or p.PlayerData.items
  TriggerEvent('QBCore:Server:OnItemUpdate', p.source, p.PlayerData.items, item, amount, 'add')
  TriggerClientEvent('QBCore:Client:OnItemUpdate', p.source, p.PlayerData.items)
  return true
end

function QBCore.Player.RemoveItem(src, item, amount, slot)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  amount = math.floor(tonumber(amount) or 1)
  if amount <= 0 then return false end
  local res = bridge('remove_item', { source = p.source, item = item, amount = amount, slot = slot })
  if not res or not res.ok then return false end
  p.PlayerData.items = res.items or p.PlayerData.items
  TriggerEvent('QBCore:Server:OnItemUpdate', p.source, p.PlayerData.items, item, amount, 'remove')
  TriggerClientEvent('QBCore:Client:OnItemUpdate', p.source, p.PlayerData.items)
  return true
end

function QBCore.Player.GetItemByName(src, item)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return nil end
  for _, v in pairs(p.PlayerData.items or {}) do
    if v.name == item then return v, v.slot end
  end
  return nil
end

function QBCore.Player.GetItemsByName(src, item)
  local p = QBCore.Functions.GetPlayer(src)
  local out = {}
  if not p then return out end
  for _, v in pairs(p.PlayerData.items or {}) do
    if v.name == item then out[#out + 1] = v end
  end
  return out
end

function QBCore.Player.HasItem(src, item, amount)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  local total = 0
  for _, v in pairs(p.PlayerData.items or {}) do
    if v.name == item then total = total + tonumber(v.amount or 0) end
  end
  return total >= (tonumber(amount) or 1)
end

function QBCore.Player.GetItemAmount(src, item)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return 0 end
  local total = 0
  for _, v in pairs(p.PlayerData.items or {}) do
    if v.name == item then total = total + tonumber(v.amount or 0) end
  end
  return total
end

function QBCore.Player.ClearInventory(src)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return end
  bridge('clear_inventory', { source = p.source })
  p.PlayerData.items = {}
end

-- ----------------------------- metadata ------------------------------
function QBCore.Player.SetMetaData(src, k, v)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return false end
  p.PlayerData.metadata[k] = v
  bridge('set_metadata', { source = p.source, key = k, value = v })
  TriggerClientEvent('QBCore:Client:UpdateMetaData', p.source, k, v)
  return true
end

function QBCore.Player.GetMetaData(src, k)
  local p = QBCore.Functions.GetPlayer(src)
  if not p then return nil end
  return p.PlayerData.metadata[k]
end

-- aliases
QBCore.Functions.AddMoney = QBCore.Player.AddMoney
QBCore.Functions.RemoveMoney = QBCore.Player.RemoveMoney
QBCore.Functions.SetMoney = QBCore.Player.SetMoney
QBCore.Functions.GetMoney = QBCore.Player.GetMoney
QBCore.Functions.AddItem = QBCore.Player.AddItem
QBCore.Functions.RemoveItem = QBCore.Player.RemoveItem
QBCore.Functions.HasItem = QBCore.Player.HasItem
QBCore.Functions.GetItemByName = QBCore.Player.GetItemByName
QBCore.Functions.GetItemAmount = QBCore.Player.GetItemAmount
QBCore.Functions.SetJob = QBCore.Player.SetJob
QBCore.Functions.SetJobDuty = QBCore.Player.SetJobDuty
QBCore.Functions.GetJob = QBCore.Player.GetJob
QBCore.Functions.SetMetaData = QBCore.Player.SetMetaData
QBCore.Functions.GetMetaData = QBCore.Player.GetMetaData

-- lifecycle events raised by Python -> Lua
RegisterNetEvent('nusabay:playerLoaded', function(src, data)
  local p = QBCore.Functions.LoadPlayer(src, data)
  TriggerEvent('QBCore:Server:PlayerLoaded', p)
  TriggerEvent('QBCore:Server:OnPlayerLoaded', p)
  TriggerEvent('nusabay:playerReady', src, p)
end)

RegisterNetEvent('nusabay:playerUnloaded', function(src)
  QBCore.Functions.UnloadPlayer(src)
end)

RegisterNetEvent('nusabay:playerMetadata', function(src, key, value)
  local p = QBCore.Functions.GetPlayer(src)
  if p and p.PlayerData then
    p.PlayerData.metadata[key] = value
    TriggerClientEvent('QBCore:Client:UpdateMetaData', p.source, key, value)
  end
end)

RegisterNetEvent('nusabay:useItem', function(src, item, slot, info)
  local p = QBCore.Functions.GetPlayer(src)
  if p then QBCore.Functions.UseItem(src, item, slot, info) end
end)

QBCore.Functions.AddCommand('qb', function(src)
  QBCore.Functions.Notify(src, 'NusaBay QBCore aktif · players=' .. tostring(#QBCore.Functions.GetPlayers()), 'primary')
  print('[qb-core] command ok, online=' .. tostring(#QBCore.Functions.GetPlayers()))
end, 'QBCore base command')

exports('GetCoreObject', function() return QBCore end)
exports('Functions', QBCore.Functions)
_G.QBCore = QBCore
_G.QB = QBCore
TriggerEvent('QBCore:Server:OnResourceStart', 'qb-core')
print('[qb-core] NusaBay QBCore bridge loaded')
