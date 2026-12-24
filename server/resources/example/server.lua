-- Example resource. Runs at server start; replace with your gamemode hooks.
AddEventHandler("server:start", function()
  print("[" .. GetCurrentResourceName() .. "] server siap, max 64 pemain")
end)
TriggerEvent("server:start")
