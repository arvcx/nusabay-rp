import { Platform, type TextStyle } from 'react-native';

// iOS dark surfaces: true black page, grey groups. White is the main action.
// Orange belongs to the logo, the current choice and progress; green / yellow /
// red only ever mean a real state.
export const C = {
  bg: '#000000',
  panel: '#1c1c1e',
  raised: '#2c2c2e',
  pressed: '#3a3a3c',
  /** Fields and quiet buttons: translucent, so they read on the page and inside a group. */
  fill: 'rgba(118,118,128,0.26)',
  thumb: '#636366',
  line: 'rgba(84,84,88,0.65)',
  text: '#ffffff',
  muted: '#aeaeb2',
  dim: '#98989f',
  accent: '#ff7a1a',
  action: '#ffffff',
  actionPressed: '#d1d1d6',
  onAction: '#000000',
  ok: '#43e6a5',
  warn: '#ffd34d',
  danger: '#ff6b6b',
  dangerTint: 'rgba(255,77,77,0.12)',
  scrim: 'rgba(0,0,0,0.72)',
};

// 4pt spacing steps.
export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };

// Controls, groups, and the capsule kept for a screen's one main button.
export const R = { control: 12, panel: 22, capsule: 27 };

/** Smallest touch target (Apple HIG). */
export const HIT = 44;

/** Reading width cap for iPad and landscape. */
export const MAX_WIDTH = 640;

export const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

const type = <K extends string>(styles: Record<K, TextStyle>) => styles;

// iOS text styles in the system font (SF Pro). Weight stays low; size does the work.
export const T = type({
  display: { color: C.text, fontSize: 40, lineHeight: 46, fontWeight: '700', letterSpacing: -0.8 },
  title: { color: C.text, fontSize: 22, lineHeight: 28, fontWeight: '600', letterSpacing: -0.3 },
  heading: { color: C.text, fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.4 },
  body: { color: C.text, fontSize: 17, lineHeight: 23, letterSpacing: -0.4 },
  label: { color: C.text, fontSize: 17, lineHeight: 22, letterSpacing: -0.4 },
  sub: { color: C.muted, fontSize: 15, lineHeight: 20, letterSpacing: -0.2 },
  caption: { color: C.dim, fontSize: 13, lineHeight: 18 },
  number: { color: C.text, fontSize: 17, lineHeight: 22, letterSpacing: -0.4, fontVariant: ['tabular-nums'] },
});
