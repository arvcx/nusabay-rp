# Design: Night-Drive Cockpit

A precision telemetry cockpit for a neon night-city roleplay launcher: ink navy canvas, one electric cyan signal, warm amber only for caution, monospace micro-labels, oversized tactile play control. The interface should feel like a tuned car dashboard — calm, legible, fast to read at a red light, with motion that behaves mechanically and settles softly.

## Palette (max 3 hues)
- Dominant: `#050a11` (ink) / surfaces `#0d1828`, `#122135` (≈60% of surface)
- Neutral ramp: blue-tinted slate `#9db0c9` muted, `#6a7d96` dim, `#f2f7ff` text (≈30%) — never pure #000/#fff
- Accent: `#6fe3ff` electric cyan (≈10%, ONE accent per view)
- Semantic: success `#43e6a5`, warning `#ffc06b`, danger `#ff6d7d`, info = cyan (kept separate from brand hues; violet only for rare role tags)

## Type
- Display: system UI (SF Pro on iOS / Roboto on Android), weights 800–900, tight tracking on large numbers
- Body: system UI, 15–16px for prose/subtitles, line-height 1.45–1.6
- Scale ratio: 1.25 — 10 / 12 / 13 / 15 / 19 / 24 / 30
- Data/mono: `Menlo` (iOS) / `monospace`, tabular numerals for money, percentages, IDs, timers

## Form
- Radius scale: 8 (chips/small), 12 (inputs/buttons), 16 (data tiles), 20 (cards), 24 (modal)
- Spacing: 8pt grid with 4px half-step; screen gutter 18px, card padding 16–18px
- Elevation: separation via whitespace → surface shift → soft shadow only on hero/primary/overlay; borders are hairlines, never the default separator
- Borders: `rgba(164,204,255,0.10)` hairline; cyan hairline `rgba(111,227,255,0.42)` only for selected/focus

## Motion
- Personality: brisk mechanical with a soft settle — short fades, 8px rise, spring presses, no bouncy toys
- Durations: 140–260ms UI transitions; 320–600ms narrative/entrance; shimmer/progress loops linear or eased in-out
- All animation on the native driver for opacity/transform; reduced-motion (`AccessibilityInfo.isReduceMotionEnabled`) honored everywhere
- Backdrop ambient drift is slow and low-contrast; never animate layout properties in lists

## Composition
- Home focal point: the large cyan PLAY / LOGIN control; the profile strip supports it, metrics and menu recede
- Settings focal point: the active tab sheet (sticky tab rail + one clear save action at the end)
- Tension: oversized action + tiny mono labels; dense data in 2-col tiles against generous gutters

## This design will NOT use
- No gradients, glassmorphism/blur, or neon glow on every card
- No grid of identical 2-column bordered menu cards or emoji/unicode icon soup
- No purple-blue hero, centered marketing layout, or pure black/white surfaces
- No entrance animations replaying for every row on scroll; stagger only Top-level sections, download overlay, and tab sheets
