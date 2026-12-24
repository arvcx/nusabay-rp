-- NusaBay Lua runtime prelude — FiveM-compatible API with NusaBay's own bridge.
-- Runs inside the NusaBay server Lua worker (Lua 5.4, stdlib only).
-- FiveM signatures are kept 1:1; NusaBay namespace exposes the same surface.

local MODE = arg[2] and "script" or "resources"
local resourcesDir = arg[1] or "."

local ARRAY_MT = { __jsontype = "array" }
local function array(...) return setmetatable({ ... }, ARRAY_MT) end
local function isArray(t) return getmetatable(t) == ARRAY_MT or (#t > 0 and next(t, #t) == nil) end

-- ------------------------------ JSON ---------------------------------
local function json_escape(s)
  s = tostring(s)
  s = s:gsub('[%z\1-\31\\"]', function(c)
    if c == '"' then return '\\"' elseif c == '\\' then return '\\\\'
    elseif c == '\n' then return '\\n' elseif c == '\r' then return '\\r'
    elseif c == '\t' then return '\\t' elseif c == '\b' then return '\\b'
    elseif c == '\f' then return '\\f' end
    return string.format('\\u%04x', c:byte())
  end)
  -- keep UTF-8 bytes intact
  return '"' .. s .. '"'
end

local function json_encode(v)
  local t = type(v)
  if v == nil then return "null"
  elseif t == "boolean" then return v and "true" or "false"
  elseif t == "number" then
    if v ~= v or v == math.huge or v == -math.huge then return "null" end
    if math.type(v) == "integer" then return tostring(v) end
    return string.format("%.14g", v)
  elseif t == "string" then return json_escape(v)
  elseif t == "table" then
    if getmetatable(v) == ARRAY_MT or (#v > 0 and next(v, #v) == nil) then
      local out = {}
      for i = 1, #v do out[i] = json_encode(v[i]) end
      return "[" .. table.concat(out, ",") .. "]"
    end
    local out = {}
    for k, val in pairs(v) do
      if type(val) ~= "function" and type(val) ~= "userdata" and type(val) ~= "thread" then
        out[#out + 1] = json_escape(tostring(k)) .. ":" .. json_encode(val)
      end
    end
    return "{" .. table.concat(out, ",") .. "}"
  end
  return "null"
end

local function json_decode(str)
  str = tostring(str or "")
  local pos = 1
  local function err(msg) error("json: " .. msg .. " at " .. pos) end
  local function skip() while pos <= #str and str:sub(pos, pos):match("%s") do pos = pos + 1 end end
  local parse
  local function parse_string()
    pos = pos + 1
    local out = {}
    while pos <= #str do
      local c = str:sub(pos, pos)
      if c == '"' then pos = pos + 1; return table.concat(out) end
      if c == '\\' then
        pos = pos + 1
        local e = str:sub(pos, pos)
        if e == '"' or e == '\\' or e == '/' then out[#out + 1] = e; pos = pos + 1
        elseif e == 'n' then out[#out + 1] = '\n'; pos = pos + 1
        elseif e == 'r' then out[#out + 1] = '\r'; pos = pos + 1
        elseif e == 't' then out[#out + 1] = '\t'; pos = pos + 1
        elseif e == 'b' then out[#out + 1] = '\b'; pos = pos + 1
        elseif e == 'f' then out[#out + 1] = '\f'; pos = pos + 1
        elseif e == 'u' then
          local hex = str:sub(pos + 1, pos + 4)
          local cp = tonumber(hex, 16) or 0
          pos = pos + 5
          if cp >= 0xD800 and cp <= 0xDBFF and str:sub(pos, pos + 1) == '\\u' then
            local lo = tonumber(str:sub(pos + 2, pos + 5), 16) or 0
            if lo >= 0xDC00 and lo <= 0xDFFF then
              cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00)
              pos = pos + 6
            end
          end
          if utf8 and utf8.char then out[#out + 1] = utf8.char(cp)
          else out[#out + 1] = string.char(cp % 256) end
        else out[#out + 1] = e; pos = pos + 1 end
      else
        out[#out + 1] = c; pos = pos + 1
      end
    end
    err("unterminated string")
  end
  parse = function()
    skip()
    local c = str:sub(pos, pos)
    if c == '"' then return parse_string()
    elseif c == '{' then
      pos = pos + 1; skip()
      local obj = {}
      if str:sub(pos, pos) == '}' then pos = pos + 1; return obj end
      while true do
        skip()
        if str:sub(pos, pos) ~= '"' then err("expected key") end
        local k = parse_string(); skip()
        if str:sub(pos, pos) ~= ':' then err("expected colon") end
        pos = pos + 1
        obj[k] = parse()
        skip()
        local d = str:sub(pos, pos)
        if d == ',' then pos = pos + 1
        elseif d == '}' then pos = pos + 1; return obj
        else err("expected , or }") end
      end
    elseif c == '[' then
      pos = pos + 1; skip()
      local arr = setmetatable({}, ARRAY_MT)
      if str:sub(pos, pos) == ']' then pos = pos + 1; return arr end
      while true do
        arr[#arr + 1] = parse(); skip()
        local d = str:sub(pos, pos)
        if d == ',' then pos = pos + 1
        elseif d == ']' then pos = pos + 1; return arr
        else err("expected , or ]") end
      end
    elseif str:sub(pos, pos + 3) == 'true' then pos = pos + 4; return true
    elseif str:sub(pos, pos + 4) == 'false' then pos = pos + 5; return false
    elseif str:sub(pos, pos + 3) == 'null' then pos = pos + 4; return nil
    end
    local num = str:match('^%-?%d+%.?%d*[eE]?[%+%-]?%d*', pos)
    if num and #num > 0 then pos = pos + #num; return tonumber(num) end
    err("unexpected character " .. c)
  end
  local ok, val = pcall(parse)
  if not ok then return nil end
  return val
end

json = {
  encode = json_encode,
  decode = json_decode,
  null = nil,
  array = array,
}

-- ---------------------------- runtime state ---------------------------
local currentResource = "resource"
local _players = {}          -- source(string/int) -> player table
local _resourceStates = {}
local _exports = {}          -- resource -> key -> fn
local _ev = {}
local _cmd = {}
local _resourceBindings = {}
local _evOwner = {}
local _callbacks = {}
local _threads = {}
local _timers = {}
local _started = false
local _out = {}
local _cmdId = 0
local _reqId = 0
local _bridgeOpen = true
local _lastError = {}
_G.source = 0

local function push(action) _out[#_out + 1] = action end
local function log(...)
  local parts = {}
  for i = 1, select("#", ...) do parts[#parts + 1] = tostring(select(i, ...)) end
  local line = table.concat(parts, "\t")
  io.stderr:write(line .. "\n"); io.stderr:flush()
  return line
end
_G.print = function(...) log(...) end

function NusaBridge(op, payload)
  if not _bridgeOpen then return nil end
  _reqId = _reqId + 1
  local rid = _reqId
  local req = { type = "req", rid = rid, op = op, payload = payload or {} }
  io.stdout:write(json_encode(req) .. "\n"); io.stdout:flush()
  while true do
    local line = io.read("*l")
    if not line then _bridgeOpen = false; error("NusaBridge closed") end
    local msg = json_decode(line)
    if msg and msg.type == "reply" and msg.rid == rid then
      if msg.ok then return msg.result end
      error(tostring(msg.error or ("bridge error: " .. tostring(op))))
    end
  end
end

-- --------------------------- citizens / threads -----------------------
_gameClock = 0
local function nowms() return _gameClock or 0 end

function GetGameTimer()
  return _gameClock or 0
end

function Wait(ms)
  local co = coroutine.running()
  if not co then error("Wait() harus dipanggil di dalam CreateThread") end
  _threads[co] = { wake = nowms() + (tonumber(ms) or 0), dead = false }
  coroutine.yield()
  _threads[co] = nil
end

function CreateThread(fn)
  if type(fn) ~= "function" then return end
  local co = coroutine.create(fn)
  local ok, err = coroutine.resume(co)
  if not ok then
    print("THREAD_ERROR", currentResource, tostring(err))
    push({ type = "log", level = "error", resource = currentResource, message = tostring(err) })
  elseif coroutine.status(co) ~= "dead" then
    _threads[co] = _threads[co] or { wake = 0 }
  end
  return co
end

function SetTimeout(ms, fn)
  if type(fn) ~= "function" then return end
  local token = {}
  _timers[token] = { at = nowms() + (tonumber(ms) or 0), fn = fn, repeatMs = nil, dead = false }
  return token
end

function SetInterval(ms, fn)
  if type(fn) ~= "function" then return end
  local token = {}
  _timers[token] = { at = nowms() + (tonumber(ms) or 0), fn = fn, repeatMs = math.max(17, tonumber(ms) or 100), dead = false }
  return token
end

function ClearTimeout(token) if token then _timers[token] = nil end end
ClearInterval = ClearTimeout

Citizen = {
  CreateThread = CreateThread,
  Wait = Wait,
  SetTimeout = SetTimeout,
  SetInterval = SetInterval,
  ClearTimeout = ClearTimeout,
  ClearInterval = ClearInterval,
  Trace = function(...) print(...) end,
  InvokeNative = function() end,
  Version = function() return "NusaBay Citizen 1.0" end,
}
Citizen.CreateThreadNow = CreateThread

function TickThreads(now)
  now = tonumber(now) or _gameClock or 0
  _gameClock = now
  local list = {}
  for token, t in pairs(_timers) do
    if t.at <= now then list[#list + 1] = { token = token, t = t } end
  end
  for _, item in ipairs(list) do
    local t = item.t
    if _timers[item.token] then
      if t.repeatMs then t.at = now + t.repeatMs else _timers[item.token] = nil end
      local co = coroutine.create(t.fn)
      local ok, err = coroutine.resume(co)
      if not ok then
        print("TIMER_ERROR", currentResource, tostring(err))
        push({ type = "log", level = "error", resource = currentResource, message = tostring(err) })
      elseif coroutine.status(co) ~= "dead" then
        _threads[co] = _threads[co] or { wake = 0 }
      end
    end
  end
  local wake = {}
  for co, t in pairs(_threads) do
    if t and t.wake and t.wake <= now then wake[#wake + 1] = co end
  end
  for _, co in ipairs(wake) do
    if coroutine.status(co) ~= "dead" then
      local ok, err = coroutine.resume(co)
      if not ok then
        _threads[co] = nil
        print("THREAD_ERROR", currentResource, tostring(err))
        push({ type = "log", level = "error", resource = currentResource, message = tostring(err) })
      end
    else _threads[co] = nil end
  end
end

-- ------------------------------- events -------------------------------
local function bindResource(kind, key, val)
  local b = _resourceBindings[currentResource]
  if not b then b = { events = {}, commands = {}, exports = {} }; _resourceBindings[currentResource] = b end
  b[kind] = b[kind] or {}
  b[kind][#b[kind] + 1] = { key = key, val = val }
end

local function addEvent(name, cb)
  if cb then
    _ev[name] = _ev[name] or {}
    table.insert(_ev[name], cb)
    _evOwner[tostring(cb)] = currentResource
    bindResource('events', name, cb)
  end
end
function RegisterNetEvent(name, cb) addEvent(name, cb) end
function AddEventHandler(name, cb) addEvent(name, cb) end
function RemoveEventHandler(name, cb)
  local list = _ev[name]
  if not list then return end
  for i = #list, 1, -1 do if list[i] == cb then table.remove(list, i) end end
end

function ClearResourceBindings(name)
  local b = _resourceBindings[tostring(name)]
  if not b then return end
  for _, item in ipairs(b.events or {}) do
    local list = _ev[item.key]
    if list then
      for i = #list, 1, -1 do if list[i] == item.val then table.remove(list, i) end end
    end
  end
  for _, item in ipairs(b.commands or {}) do
    local c = _cmd[item.key]
    if c and c.cb == item.val then _cmd[item.key] = nil end
  end
  for _, item in ipairs(b.exports or {}) do
    local ex = _exports[currentResource]
    if ex and ex[item.key] == item.val then ex[item.key] = nil end
  end
  _resourceBindings[tostring(name)] = nil
end
function TriggerEvent(name, ...)
  local list = _ev[name]
  if not list then return end
  local args = table.pack(...)
  local prev = currentResource
  for i = 1, #list do
    local fn = list[i]
    if fn then
      currentResource = _evOwner[tostring(fn)] or prev
      local ok, err = xpcall(function() return fn(table.unpack(args, 1, args.n)) end, debug.traceback)
      if not ok then
        print("EVENT_ERROR", currentResource, tostring(name), tostring(err))
        push({ type = "log", level = "error", resource = currentResource, message = tostring(name) .. ": " .. tostring(err) })
      end
    end
  end
  currentResource = prev
end

local function packArgs(...)
  local n = select("#", ...)
  local t = setmetatable({}, ARRAY_MT)
  for i = 1, n do
    local v = select(i, ...)
    if v ~= nil then t[i] = v end
  end
  -- preserve trailing nils via holes length where possible
  return t
end

function TriggerClientEvent(name, target, ...)
  push({ type = "client_event", name = tostring(name), target = tonumber(target) or -1, args = packArgs(...) })
end
function TriggerLatentClientEvent(name, target, _bytes, ...)
  return TriggerClientEvent(name, target, ...)
end
-- Server-driven iOS notification. The client only renders what the server
-- sends; kind is one of primary/info/success/warning/error/announce/money/item/phone/job.
function sendNotification(target, text, opts)
  if type(target) == "table" then
    local o = target
    target = o.target or o.src or -1
    text = o.text or o.message or ""
    opts = o
  end
  opts = type(opts) == "table" and opts or {}
  TriggerClientEvent("nusabay:notification", tonumber(target) or -1, {
    text = tostring(text or opts.text or opts.message or ""),
    title = tostring(opts.title or ""),
    kind = tostring(opts.kind or opts.type or "primary"),
    duration = tonumber(opts.duration or opts.length or 0) or 0,
    icon = tostring(opts.icon or ""),
    sound = opts.sound and true or false,
  })
end
SendNotification = sendNotification
function TriggerServerEvent(name, ...)
  -- Server context: FiveM treats this as local event dispatch.
  TriggerEvent(name, ...)
end
function TriggerClientCallback(src, name, cb, ...)
  local fn = _callbacks[name]
  if fn then
    local ok, res = pcall(fn, src, ...)
    if ok then if cb then cb(res) end; return res end
    print("CALLBACK_ERROR", currentResource, tostring(name), tostring(res))
  end
end

function RegisterServerCallback(name, cb) _callbacks[name] = cb end
function RegisterCallback(name, cb) _callbacks[name] = cb end
_G.__callbacks = _callbacks

function GetPlayers()
  local out = {}
  for src, _ in pairs(_players) do
    local n = tonumber(src)
    if n then out[#out + 1] = tostring(n) end
  end
  table.sort(out, function(a, b) return tonumber(a) < tonumber(b) end)
  return out
end
function GetPlayerName(src) local p = _players[tostring(src)]; return p and p.name or ("Warga " .. tostring(src)) end
function GetPlayerPing(src) local p = _players[tostring(src)]; return p and tonumber(p.ping) or 0 end
function GetPlayerIdentifier(src, i)
  local p = _players[tostring(src)]
  local ids = p and p.identifiers or { "license:nusabay:" .. tostring(src) }
  return ids[(tonumber(i) or 1)] or ids[1]
end
function GetPlayerIdentifiers(src)
  local p = _players[tostring(src)]
  return p and p.identifiers or { "license:nusabay:" .. tostring(src) }
end
function GetPlayerIdentifierByType(src, typ)
  local p = _players[tostring(src)]
  if p and p.byType and p.byType[typ] then return p.byType[typ] end
  return typ .. ":nusabay:" .. tostring(src)
end
function GetPlayerEndpoint(src) local p = _players[tostring(src)]; return p and p.endpoint or "127.0.0.1" end
function GetPlayerPed(src) local p = _players[tostring(src)]; return p and p.ped or 0 end
function GetPlayerFromServerId(src) return tonumber(src) or -1 end
function DropPlayer(src, reason)
  push({ type = "drop_player", src = tonumber(src) or 0, reason = tostring(reason or "Dropped") })
end
function GetHashKey(s)
  local h = 0
  for i = 1, #tostring(s) do h = (h * 31 + string.byte(s, i)) % 0xFFFFFFFF end
  return h
end
function GetConvar(name, default) return default or "" end
function GetConvarInt(name, default) return tonumber(default) or 0 end
function GetPlayerCount() return #GetPlayers() end
function GetPlayersOnDuty(job) return QBCore and QBCore.Functions and QBCore.Functions.GetPlayersOnDuty and QBCore.Functions.GetPlayersOnDuty(job) or {} end
function GetResourceMetadata(res, key, index) return nil end
function GetNumResourceMetadata(res, key) return 0 end
function CancelEvent() end
function SetConvar(name, value) push({ type = "convar", name = tostring(name), value = tostring(value) }) end
function GetResourcePath(res) return resourcesDir .. "/" .. tostring(res or currentResource) end
function LoadResourceFile(res, file)
  local f = io.open(GetResourcePath(res) .. "/" .. tostring(file), "r")
  if not f then return "" end
  local s = f:read("*a"); f:close(); return s or ""
end
function SaveResourceFile(res, file, data)
  local f = io.open(GetResourcePath(res) .. "/" .. tostring(file), "w")
  if not f then return false end
  f:write(tostring(data or "")); f:close(); return true
end
function GetResourceState(name)
  return _resourceStates[tostring(name)] or "started"
end
function GetCurrentResourceName() return currentResource end
function IsDuplicityVersion() return true end
function IsPlayerAceAllowed(src, ace)
  local p = _players[tostring(src)]
  if not p then return false end
  if p.admin then return true end
  for _, a in ipairs(p.aces or {}) do
    if a == ace or a == "*" then return true end
  end
  return false
end
function ExecuteCommand(command) push({ type = "console_command", command = tostring(command or "") }) end
function RegisterCommand(name, cb, help, restricted)
  local key = tostring(name):lower()
  _cmd[key] = { cb = cb, help = help, restricted = restricted, resource = currentResource }
  bindResource('commands', key, cb)
end
function AddAce(principal, ace) end

-- --------------------------- exports / callbacks -----------------------
local exports = setmetatable({}, {
  __call = function(_, name, fn)
    if type(name) == "function" and fn == nil then
      _exports[currentResource] = _exports[currentResource] or {}
      _exports[currentResource][name] = fn
      return
    end
    if type(fn) == "function" or type(fn) == "table" then
      _exports[currentResource] = _exports[currentResource] or {}
      _exports[currentResource][tostring(name)] = fn
      bindResource('exports', tostring(name), fn)
    elseif type(name) == "string" and fn == nil then
      return _exports[tostring(name)]
    end
  end,
  __index = function(_, res)
    return setmetatable({}, {
      __index = function(_, key)
        return function(self, ...)
          local tbl = _exports[tostring(res)]
          local fn = tbl and tbl[tostring(key)]
          if type(fn) == "function" then
            local prev = currentResource
            currentResource = tostring(res)
            local ok, res2 = pcall(fn, ...)
            currentResource = prev
            if not ok then print("EXPORT_ERROR", res, key, res2); return nil end
            return res2
          end
          return nil
        end
      end,
      __newindex = function(_, key, fn)
        _exports[tostring(res)] = _exports[tostring(res)] or {}
        _exports[tostring(res)][tostring(key)] = fn
      end,
    })
  end,
})
_G.exports = exports

-- ------------------------- state bags / entity -----------------------
function Player(src)
  local key = tostring(src)
  return {
    source = tonumber(src) or src,
    state = setmetatable({}, {
      __index = function(_, k)
        local v = NusaBridge("state_get", { key = "player:" .. key, field = k })
        return v
      end,
      __newindex = function(_, k, v)
        push({ type = "state_set", key = "player:" .. key, field = k, value = v })
        _players[key] = _players[key] or { source = tonumber(src), identifiers = {}, byType = {} }
        _players[key].state = _players[key].state or {}
        _players[key].state[k] = v
      end,
    }),
  }
end
function Entity(id)
  local key = tostring(id)
  return { state = setmetatable({}, {
    __index = function(_, k) return NusaBridge("state_get", { key = "entity:" .. key, field = k }) end,
    __newindex = function(_, k, v) push({ type = "state_set", key = "entity:" .. key, field = k, value = v }) end,
  }) }
end
GlobalState = setmetatable({
  set = function(self, k, v)
    push({ type = "state_set", key = "global", field = k, value = v })
  end,
  get = function(self, k) return NusaBridge("state_get", { key = "global", field = k }) end,
}, {
  __index = function(_, k) return NusaBridge("state_get", { key = "global", field = k }) end,
  __newindex = function(_, k, v) push({ type = "state_set", key = "global", field = k, value = v }) end,
})

-- --------------------------- SQL / oxmysql ----------------------------
local function sqlRun(kind, sql, params, cb)
  local ok, res = pcall(NusaBridge, "sql", { kind = kind, sql = tostring(sql), params = params or array() })
  if not ok then
    print("SQL_ERROR", tostring(sql), tostring(res))
    if cb then cb(nil) end
    return nil
  end
  if cb then cb(res) end
  return res
end
local function makeSqlFn(kind)
  local fn
  fn = setmetatable({}, {
    __call = function(_, sql, params, cb)
      if type(params) == "function" then cb = params; params = nil end
      return sqlRun(kind, sql, params, cb)
    end,
    __index = {
      await = function(sql, params, cb) return sqlRun(kind, sql, params, cb) end,
    },
  })
  return fn
end
MySQL = {
  query = makeSqlFn("query"),
  insert = makeSqlFn("insert"),
  update = makeSqlFn("update"),
  scalar = makeSqlFn("scalar"),
  single = makeSqlFn("single"),
  transaction = makeSqlFn("transaction"),
  ready = function(cb) if cb then cb() end; return true end,
  sync = { query = makeSqlFn("query"), insert = makeSqlFn("insert"), update = makeSqlFn("update"), scalar = makeSqlFn("scalar"), single = makeSqlFn("single") },
}
oxmysql = MySQL

-- ------------------------------- vectors ------------------------------
function vector2(x, y) return { x = x or 0, y = y or 0 } end
function vector3(x, y, z) return { x = x or 0, y = y or 0, z = z or 0 } end
function vector4(x, y, z, w) return { x = x or 0, y = y or 0, z = z or 0, w = w or 0 } end

-- ------------------------------ NusaBay API ---------------------------
NusaBay = {
  Version = "1.0.0",
  Runtime = "NusaBay Lua 5.4",
  GetPlayers = GetPlayers,
  GetPlayerName = GetPlayerName,
  GetPlayerIdentifiers = GetPlayerIdentifiers,
  TriggerClientEvent = TriggerClientEvent,
  TriggerEvent = TriggerEvent,
  RegisterNetEvent = RegisterNetEvent,
  AddEventHandler = AddEventHandler,
  RegisterCommand = RegisterCommand,
  CreateThread = CreateThread,
  Wait = Wait,
  SetTimeout = SetTimeout,
  SetInterval = SetInterval,
  Bridge = NusaBridge,
  Log = function(...) push({ type = "log", level = "info", resource = currentResource, message = select(1, ...) }) end,
  Notify = function(src, text, typ, length)
    push({ type = "notify", src = tonumber(src) or -1, text = tostring(text or ""), kind = tostring(typ or "info"), length = tonumber(length) or 4000 })
  end,
  HasResource = function(name) return _resourceStates[tostring(name)] == "started" end,
  GetResourceState = GetResourceState,
  Require = function(name) return _exports[tostring(name)] end,
  Player = Player,
  Entity = Entity,
  GlobalState = GlobalState,
  MySQL = MySQL,
  Exports = function(name) return exports[name] end,
  GetCurrentResourceName = GetCurrentResourceName,
  GetResourcePath = GetResourcePath,
  IsDuplicityVersion = IsDuplicityVersion,
  ClearResourceBindings = ClearResourceBindings,
}

-- --------------------------- fxmanifest loading ----------------------
local function load_manifest(dir)
  local mf = dir .. "/fxmanifest.lua"
  local f = io.open(mf, "r")
  if not f then mf = dir .. "/__resource.lua"; f = io.open(mf, "r") end
  if not f then return nil end
  local src = f:read("*a"); f:close()
  local env = setmetatable({}, { __index = _G })
  local function cap(name) return function(v) env[name] = v end end
  for _, k in ipairs({ 'fx_version', 'game', 'game_name', 'lua54', 'author', 'description', 'version', 'dependency', 'dependencies',
                      'files', 'file', 'client_scripts', 'client_script', 'shared_scripts', 'shared_script', 'server_scripts', 'server_script',
                      'ui_page', 'escrow_ignore', 'provide', 'this_is_a_map', 'loadscreen', 'export' }) do
    env[k] = cap(k)
  end
  local fn = load(src, "@" .. mf, "t", env)
  if fn then pcall(fn) end
  local scripts = {}
  local function add(list)
    if type(list) == "table" then for _, s in ipairs(list) do scripts[#scripts + 1] = tostring(s) end
    elseif type(list) == "string" then scripts[#scripts + 1] = list end
  end
  add(env.shared_scripts); add(env.server_scripts)
  if #scripts == 0 then scripts = { "server.lua" } end
  return scripts, env
end

local function run_resource(name, dir)
  currentResource = name
  local scripts = load_manifest(dir)
  if not scripts then
    local p = io.open(dir .. "/server.lua", "r")
    if p then p:close(); scripts = { "server.lua" } else return end
  end
  _resourceStates[name] = "started"
  for _, rel in ipairs(scripts) do
    local path = dir .. "/" .. tostring(rel)
    local f = io.open(path, "r")
    if f then
      f:close()
      local chunk, err = loadfile(path)
      if chunk then
        local ok, rerr = xpcall(chunk, debug.traceback)
        if not ok then
          print("RESOURCE_ERROR", name, rel, tostring(rerr))
          push({ type = "log", level = "error", resource = name, message = tostring(rerr) })
          _resourceStates[name] = "error"
        end
      else
        print("RESOURCE_LOAD", name, rel, tostring(err))
      end
    end
  end
end

local function start_resources(dir)
  local p = io.popen('ls -1 "' .. dir .. '" 2>/dev/null')
  local names = {}
  if p then for line in p:lines() do if line ~= "" then names[#names + 1] = line end end; p:close() end
  table.sort(names, function(a, b)
    if a == "qb-core" then return true elseif b == "qb-core" then return false end
    if a == "nusabay-core" then return true elseif b == "nusabay-core" then return false end
    return a < b
  end)
  for _, name in ipairs(names) do
    local probe = io.open(dir .. "/" .. name .. "/fxmanifest.lua", "r")
    if not probe then probe = io.open(dir .. "/" .. name .. "/__resource.lua", "r") end
    if not probe then probe = io.open(dir .. "/" .. name .. "/server.lua", "r") end
    if probe then probe:close(); run_resource(name, dir .. "/" .. name) end
  end
end

-- ----------------------------- command loop --------------------------
local function applyPlayers(list)
  _players = {}
  if type(list) == "table" then
    for _, p in ipairs(list) do
      _players[tostring(p.source)] = p
    end
  end
end

local function applyResources(list)
  _resourceStates = {}
  if type(list) == "table" then
    for _, r in ipairs(list) do _resourceStates[tostring(r.name)] = tostring(r.state or "started") end
  end
end

local function handleCommand(cmd)
  _cmdId = tonumber(cmd.id) or (_cmdId + 1)
  if cmd.now then _gameClock = tonumber(cmd.now) end
  _out = {}
  if cmd.resources then applyResources(cmd.resources) end
  if cmd.players then applyPlayers(cmd.players) end
  if cmd.type == "event" then
    local args = cmd.args or array()
    _G.source = tonumber(cmd.source) or 0
    TriggerEvent(tostring(cmd.name), table.unpack(args, 1, #args))
  elseif cmd.type == "command" then
    local c = _cmd[tostring(cmd.name or ""):lower()]
    if c and c.cb then
      local args = cmd.args or array()
      local src = tonumber(cmd.source) or 0
      local raw = tostring(cmd.raw or "")
      local prevRes = currentResource
      currentResource = c.resource or prevRes
      CreateThread(function() c.cb(src, args, raw) end)
      currentResource = prevRes
    end
  elseif cmd.type == "tick" then
    _G.source = 0
    TickThreads(cmd.now)
  elseif cmd.type == "console" then
    local c = _cmd[tostring(cmd.name or ""):lower()]
    if c and c.cb then
      local args = cmd.args or array()
      local raw = tostring(cmd.raw or "")
      local prevRes = currentResource
      currentResource = c.resource or prevRes
      CreateThread(function() c.cb(0, args, raw) end)
      currentResource = prevRes
    end
  elseif cmd.type == "resource" then
    local action = tostring(cmd.action or "")
    if action == "start" or action == "restart" or action == "refresh" then
      local name = tostring(cmd.name)
      ClearResourceBindings(name)
      local dir = resourcesDir .. "/" .. name
      local probe = io.open(dir .. "/fxmanifest.lua", "r")
      if not probe then probe = io.open(dir .. "/__resource.lua", "r") end
      if not probe then probe = io.open(dir .. "/server.lua", "r") end
      if probe then probe:close(); _ev = _ev or {}; run_resource(name, dir) else _resourceStates[name] = "missing" end
    elseif action == "stop" then
      ClearResourceBindings(tostring(cmd.name))
      _resourceStates[tostring(cmd.name)] = "stopped"
    end
  elseif cmd.type == "eval" then
    local fn, err = load(tostring(cmd.code or ""), "@eval", "t", setmetatable({}, { __index = _G }))
    if fn then local ok, val = pcall(fn); push({ type = "eval_result", ok = ok, result = val and tostring(val) or "" }) else push({ type = "log", level = "error", resource = "console", message = tostring(err) }) end
  end
  return { type = "res", id = _cmdId, actions = _out, ok = true }
end

if MODE == "script" then
  currentResource = tostring(arg[1]):match("([^/]+)/?$") or "resource"
  local chunk = assert(loadfile(arg[2]))
  chunk()
elseif not _started then
  _started = true
  _gameClock = 0
  start_resources(resourcesDir)
  local names = {}
  for n in pairs(_resourceStates) do names[#names + 1] = n end
  table.sort(names)
  local ready = {}
  for _, n in ipairs(names) do ready[#ready + 1] = { name = n, state = _resourceStates[n] } end
  io.stdout:write(json_encode({ type = "ready", resources = ready, actions = _out }) .. "\n"); io.stdout:flush()
  _out = {}
  while true do
    local line = io.read("*l")
    if not line then break end
    local cmd = json_decode(line)
    if cmd and cmd.type == "shutdown" then break end
    if cmd then
      local ok, res = pcall(handleCommand, cmd)
      if not ok then res = { type = "res", id = tonumber(cmd.id) or 0, ok = false, error = tostring(res), actions = _out } end
      io.stdout:write(json_encode(res) .. "\n"); io.stdout:flush()
    end
  end
end
