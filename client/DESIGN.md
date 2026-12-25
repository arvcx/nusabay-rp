# Design: NusaBay RP launcher

## Design read

A player opens this app on an iPhone for one reason: to get into the city. Everything on screen either
starts the game, says exactly what is stopping it, or gets out of the way. The owner asked for the look of
iOS itself: simple, calm, expensive. True black page, grey rounded groups, system type, a lot of empty space.
The in-game screens keep the louder FiveM style; the orange N ties the two together.

Dials (1 is quiet, 3 is loud):

- **Energy 1.** One white capsule per screen is the only loud thing on it. Orange is a small mark, never a surface.
- **Rhythm 2.** Layout follows content: a city photo on Home, a list of people for characters, a price list in the store, grouped rows in settings. Screens are not built from one repeated card.
- **Motion 1.** Things move only when a state changes. Players wait on downloads here; decoration that loops makes waiting feel longer.

## Tokens (`src/theme.ts`)

| Token | Value | Use |
|---|---|---|
| `C.bg` / `panel` / `raised` / `pressed` | `#000000` / `#1c1c1e` / `#2c2c2e` / `#3a3a3c` | page, groups, segmented track, touch feedback |
| `C.fill` | grey at 26% | fields and quiet buttons, readable on the page and inside a group |
| `C.text` / `muted` / `dim` | `#ffffff` / `#aeaeb2` / `#98989f` | content, supporting text, captions |
| `C.action` with `onAction` | `#ffffff` with `#000000` | the main action |
| `C.accent` | `#ff7a1a` | logo, checkmark, switch that is on, progress. Nothing else |
| `C.ok` / `warn` / `danger` | `#43e6a5` / `#ffd34d` / `#ff6b6b` | a real state, always next to words |

- Every text and surface pair above is at least 4.5:1. No text sits on orange.
- Type `T` follows iOS text styles: display 40, title 22, heading, body and label 17, sub 15, caption 13. System font (SF Pro). Size makes hierarchy, not weight. Numbers use tabular figures.
- Spacing `S`: 4, 8, 12, 16, 24, 32. Radii `R`: 12 for controls, 22 for groups, a capsule only for the main button, all with `borderCurve: 'continuous'`. Touch targets are at least 44pt (`HIT`).
- `MONO` is for log text in the developer screen only.

## Components (`src/ui.tsx`)

- `Screen`: safe areas on all four sides, keyboard insets, reading width. `wide` lets a screen use two columns when `useWide()` is true (phone in landscape).
- Navigation: native iOS large title that shrinks on scroll. `Screen` leaves the top inset to UIKit there.
- `Section`: sentence-case heading, content, optional note.
- `Panel`: one flat surface. Children are separated by hairlines. Panels are not nested.
- `Row`: label, optional detail and value. With `onPress` it shows a chevron; with `selected` it becomes a choice marked by a checkmark.
- `ToggleRow`, `OptionRow`: a switch, and a segmented control. Keep options few enough to fit one line at 390pt.
- `Button`: `primary` (one per view), `secondary`, `danger`. `large` is for the main action of a screen.
- `Field`: label above, hint or error below. Errors appear next to the field that caused them.
- `Notice`, `Progress`, `StatusDot`: message with an action, a real percentage, a state colour beside its text.

Style a component here, not in a screen. A screen only adds layout that belongs to its own content.

## Screens

| Route | Job |
|---|---|
| `/` | Selected character, one button that is always the next useful step, server status, menu. `usePlay` decides the step. In-city actions appear only during a session. |
| `/characters` | Your people, a row to create one while a slot is free, details of the selected one, play, delete |
| `/character-new` | Create form with the same rules as the server, first arrival point |
| `/store` | Package, voucher, total, QRIS payment, order history |
| `/settings` | Graphics, voice, touch controls |
| `/storage` | GTA V data and city data: size, status, download, repair |
| `/account` | Discord identity, role, VIP, log out. Admin tools only for admins |
| `/report` | Send a problem to the team |
| `/developer` | Logs, renderer, connection info. Opened by tapping the version in Settings seven times |

## Home photo

`assets/home-portrait.jpg` and `home-landscape.jpg` are the Davis loading-screen photo in black and white, so the page keeps
one accent. The fade to black is baked in and only exists to keep the text on it readable (measured, 4.5:1 or more).

## Rules for settings

A setting ships only if its value reaches something that reads it. Trace it first:

- `macport.ini` is read by the engine when it starts: `metalfx`, `taa`, `autofps`, `drawdistance`.
- `NSUserDefaults` is read by the in-game touch overlay: see `src/touchSettings.ts`.
- `voiceChat` is read by the app's own voice connection and sent with `/play`.

Host, API address, and Discord application come from `CONNECTION` in `src/settings.ts` and from the server.
They are never editable in the app; a wrong value locks the player out.

## Writing

- Indonesian, "kamu", sentence case. Say what happened and what to do next.
- Words a player would use. Lease, ticket, token, revision, ETag, and engine internals stay in the developer screen.
- No em dash, no emoji, no invented numbers. If a value is unknown, say so or leave it out.
- A button names its result: "Unduh data game", not "Lanjut".

## Motion

- Press feedback, switch and progress changes, modal fade, native stack transitions. Nothing loops except a system spinner while a request runs.
- With Reduce Motion on, progress jumps to its value.

## Not used

Glow, coloured gradients, a second accent colour, big areas of orange, coloured edge stripes, tracked uppercase labels, monospace as decoration, numbered menus,
grids of identical metric tiles, badges that repeat the title, placeholder people.
