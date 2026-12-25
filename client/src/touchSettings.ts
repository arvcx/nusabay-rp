import { Settings as Defaults } from 'react-native';

// Touch control preferences. The engine's overlay (TCOverlay in libgtacompat)
// reads these keys from NSUserDefaults, and its in-game "Edit controls" menu
// writes some of the same ones. NSUserDefaults is therefore the only copy: the
// app reads it when the screen opens and writes a key only when the player
// changes it, so it never undoes a change made inside the game.
export type TouchSettings = {
  /** Button opacity, 0.2 to 1. */
  touchOpacity: number;
  /** Camera turn multiplier, 1 = normal. */
  touchLookSensitivity: number;
  /** 0 = stick, 1 = arrows. */
  vehicleSteering: number;
  /** 0 = hold, 1 = tap to toggle, 2 = automatic. */
  touchSprintMode: number;
  staticJoystick: boolean;
  fireSlideAims: boolean;
  gyroSteering: boolean;
  touchHideTags: boolean;
  phoneVibration: boolean;
};

// What the engine does when a key was never written.
export const TOUCH_DEFAULTS: TouchSettings = {
  touchOpacity: 1,
  touchLookSensitivity: 1,
  vehicleSteering: 0,
  touchSprintMode: 0,
  staticJoystick: false,
  fireSlideAims: true,
  gyroSteering: false,
  touchHideTags: false,
  phoneVibration: true,
};

/** Rumble strength the engine uses when `phoneVibration` was never set. */
const VIBRATION_ON = 0.75;

export function readTouchSettings(): TouchSettings {
  const out: Record<string, number | boolean> = { ...TOUCH_DEFAULTS };
  for (const key of Object.keys(TOUCH_DEFAULTS) as (keyof TouchSettings)[]) {
    const raw = Defaults.get(key);
    if (raw === undefined || raw === null) continue;
    const n = Number(raw);
    if (!Number.isFinite(n)) continue;
    if (typeof TOUCH_DEFAULTS[key] === 'boolean') out[key] = n > 0;
    // The overlay treats an unset or zero multiplier as 1.
    else if (n > 0 || key === 'vehicleSteering' || key === 'touchSprintMode') out[key] = Math.round(n * 100) / 100;
  }
  return out as TouchSettings;
}

export function writeTouchSettings(patch: Partial<TouchSettings>): void {
  const { phoneVibration, ...rest } = patch;
  Defaults.set({
    ...rest,
    ...(phoneVibration === undefined ? {} : { phoneVibration: phoneVibration ? VIBRATION_ON : 0 }),
  });
}
