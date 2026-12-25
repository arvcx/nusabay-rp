# NusaBay HUD overlay contract

The engine's own HUD page is never fed: in every recorded session native made zero
`POST /presence` calls. So we draw our own HUD, a transparent `WKWebView` owned by
`NusaEngine` (Swift) that loads `roleplay-loading/nusa-hud/index.html` from the server
resource pack. Look and layout change on the server, without a new IPA.

```
server  GET /api/game-account/hud ── 1 s poll ──> Swift ── NusaHUD.update(state) ──> page
server  events (nusabay:*) ── RN gateway ──> Swift ── NusaHUD.event(name, payload) ──> page
page    messageHandlers.nusaHud ──> Swift ── POST /api/game-account/action ──> server
```

## `GET /api/game-account/hud`

Auth like the other session endpoints: `Authorization: Bearer <token>` plus
`X-Session-Lease`. Read only: it never changes needs or money, however often it is polled.

```json
{
  "ok": true, "serverNow": 1798228684000,
  "id": 12, "name": "Test Char", "online": 3, "maxPlayers": 64,
  "money": {"cash": 500, "bank": 5000},
  "job": {"name": "police", "label": "Polisi", "grade": "Cadet", "onduty": true},
  "vitals": {"health": 100, "armor": 0, "hunger": 82, "thirst": 74, "stress": 0,
             "dead": false, "laststand": false},
  "voice": {"mode": "normal", "range": 10, "talking": false},
  "radio": {"powered": false, "channel": null},
  "vehicle": null,
  "clock": {"h": 12, "m": 9}, "weather": "CLEAR",
  "progress": null,
  "tasks": [{"id": "courier", "label": "Antar paket", "seconds": 20, "pay": 180}],
  "quickItems": [{"name": "water", "label": "Air Mineral", "amount": 2}],
  "shop": {"near": false, "label": "24/7 Strawberry", "distance": 230, "bearing": 45}
}
```

- `vitals.*` are 0..100. `vehicle` is `null` or `{"kmh","fuel","plate","label","locked"}`.
- `progress` is `null` or `{"id","label","startedAt","endsAt","cancellable","ready"}` in
  server milliseconds. The page animates with `serverNow`, never the phone clock.
- `shop` is `null` without a live position. Inside a minimarket it is
  `{"near":true,"label","distance","items":[{"name","label","price"}]}`.
- `POST /hud` takes the same auth plus `{x,y,z,heading,speed,hp,maxHp}` read from the
  engine. `hp` is a percentage (GTA counts 100 of 200 as dead) and can only lower health.
- Fields may be added. The page must ignore unknown fields and survive missing ones.

## Actions (page to server, through Swift)

`POST /api/game-account/action` with `{"lease","action",...payload}`:

| action | payload | effect |
|---|---|---|
| `job.start` | `{"task":"courier"}` | starts a timed task, returns `progress` |
| `job.cancel` | `{"runId"}` | cancels it |
| `job.claim` | `{"runId"}` | pays once, only after `endsAt` |
| `job.duty` | `{"onduty":true}` | existing verb |
| `item.use` | `{"name":"water"}` | existing verb, raises thirst or hunger |
| `shop.buy` | `{"name":"water","qty":1}` | buys, only inside a minimarket (live position) |
| `voice.state` | `{"mode","talking","ptt"}` | existing verb |
| `chat:message` | `{"text":"/me ..."}` | existing verb |
