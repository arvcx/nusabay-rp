-- NusaBay roleplay verbs for FiveM-style scripts.
--
-- Every call funnels through NusaBridge('rp', ...) into server/rp.py, which is
-- the same validation and database path the HTTP and UDP transports use. A
-- resource can therefore trigger an arrest, a heal, a 911 call or a robbery
-- without ever touching money directly: the server decides, the server audits.
--
-- Verb shapes are identical to the wire protocol in rp.RP_VERBS:
--   role    { stars = 0..5, flags = 0..7 }
--   arrest  { target = <source>, stars = 0..5 }
--   heal    { target = <source> }
--   call911 { x = <number>, y = <number>, z = <number> }
--   rob     { target = <source>, amount = 1..100000 }
--   paid    { robber = <source>, amount = 0..100000 }
--
-- All functions return the server result table, or nil plus an error string.

QBCore = QBCore or {}
QBCore.RP = QBCore.RP or {}

local function call(src, verb, fields)
  local ok, res = pcall(NusaBridge, 'rp', { source = src, verb = verb, fields = fields or {} })
  if not ok then
    return nil, tostring(res)
  end
  if type(res) ~= 'table' then
    return nil, 'Jawaban server tidak valid.'
  end
  return res
end

local function source_of(target)
  local n = tonumber(target)
  if not n or n <= 0 then return nil, 'Target tidak valid.' end
  return math.floor(n)
end

--- Broadcast the local player's wanted stars and cuff state.
-- `flags` bitmask: 1 jailed, 2 cuffed.
function QBCore.RP.SetRole(src, stars, flags)
  return call(src, 'role', { stars = math.floor(tonumber(stars) or 0), flags = math.floor(tonumber(flags) or 0) })
end

--- Officer arrests a nearby player. Requires police-ish job, on duty, within 4 m.
function QBCore.RP.Arrest(src, target, stars)
  local t, err = source_of(target)
  if not t then return nil, err end
  return call(src, 'arrest', { target = t, stars = math.floor(tonumber(stars) or 1) })
end

--- Medic treats a nearby player. Requires medical job, on duty, within 4 m.
function QBCore.RP.Heal(src, target)
  local t, err = source_of(target)
  if not t then return nil, err end
  return call(src, 'heal', { target = t })
end

--- Civilian calls dispatch. 20 s per-source cooldown.
function QBCore.RP.Call911(src, x, y, z)
  return call(src, 'call911', {
    x = tonumber(x) or 0.0,
    y = tonumber(y) or 0.0,
    z = tonumber(z) or 0.0,
  })
end

--- Rob a nearby player. The server clamps `amount` to the victim's real cash.
function QBCore.RP.Rob(src, target, amount)
  local t, err = source_of(target)
  if not t then return nil, err end
  return call(src, 'rob', { target = t, amount = math.floor(tonumber(amount) or 0) })
end

--- Victim confirms the handover. Only the victim may call this for themselves.
function QBCore.RP.Paid(src, robber, amount)
  local r, err = source_of(robber)
  if not r then return nil, err end
  return call(src, 'paid', { robber = r, amount = math.floor(tonumber(amount) or 0) })
end

--- Convenience: read the current role state the server holds for a source.
-- Returns { stars = n, flags = n } or a zeroed table.
function QBCore.RP.GetRole(src)
  local res = call(src, 'role', { stars = 0, flags = 0 })
  if res and res.role then return res.role end
  return { stars = 0, flags = 0 }
end

-- Mirror the verbs onto QBCore.Functions so existing FiveM resources that
-- expect them there keep working.
QBCore.Functions = QBCore.Functions or {}
QBCore.Functions.Arrest = QBCore.RP.Arrest
QBCore.Functions.Heal = QBCore.RP.Heal
QBCore.Functions.Call911 = QBCore.RP.Call911
QBCore.Functions.Rob = QBCore.RP.Rob
QBCore.Functions.SetRole = QBCore.RP.SetRole

-- Exported for resources that use exports['qb-core']:RP().
local function rp_exports()
  return QBCore.RP
end

if type(exports) == 'table' and type(exports.__add) == 'function' then
  exports('RP', rp_exports)
end
