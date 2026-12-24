import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ControlId, TouchLayout } from './types';

export const TOUCH_LAYOUT_KEY = 'nusabay.touch.layout.v1';

export type SafeBox = { top: number; bottom: number; left: number; right: number };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function safeBoxFromInsets(insets: {
  top: number;
  bottom: number;
  left: number;
  right: number;
}, options?: { topInset?: number; bottomInset?: number }): SafeBox {
  return {
    top: options?.topInset ?? insets.top,
    bottom: options?.bottomInset ?? insets.bottom,
    left: insets.left,
    right: insets.right,
  };
}

/**
 * Default control centers in points. They are anchored to the bottom corners so
 * they keep a comfortable spacing in both portrait and landscape orientation.
 * Users can drag any control in edit mode; committed positions are stored as
 * normalized screen coordinates.
 */
export function defaultCenter(
  id: ControlId,
  width: number,
  height: number,
  safe: SafeBox,
): { x: number; y: number } {
  const right = width - safe.right;
  const bottom = height - safe.bottom;
  const landscape = width >= height;

  // Joystick / steering base: bottom-left, clear of the action cluster.
  const narrow = !landscape && width < 350;
  const joystick = narrow
    ? { x: safe.left + 82, y: bottom - 98 }
    : { x: safe.left + 92, y: bottom - 104 };

  let c1: number;
  let c2: number;
  let c3: number;
  let c4: number;
  let c5: number;
  let rowA: number;
  let rowB: number;
  let rowC: number;
  let rowD: number;

  if (landscape) {
    c1 = right - 50;
    c2 = right - 128;
    c3 = right - 206;
    c4 = right - 284;
    c5 = right - 362;
    rowC = Math.max(safe.top + 96 + 30, bottom - 186);
    rowB = rowC + 74;
    rowA = bottom - 42;
    rowD = rowC; // landscape uses more columns instead of a 4th row
  } else if (narrow) {
    c1 = right - 44;
    c2 = right - 124;
    c3 = right - 192;
    c4 = c3;
    c5 = c2;
    rowA = bottom - 44;
    rowB = bottom - 118;
    rowC = bottom - 192;
    rowD = bottom - 266;
  } else {
    c1 = right - 50;
    c2 = right - 128;
    c3 = right - 204;
    c4 = c3;
    c5 = c2;
    rowA = bottom - 44;
    rowB = bottom - 118;
    rowC = bottom - 192;
    rowD = bottom - 266;
  }

  switch (id) {
    case 'joystick':
      return joystick;
    case 'attack':
      return { x: c1, y: rowB };
    case 'jump':
      return { x: c2, y: rowB };
    case 'sprint':
      return landscape ? { x: c3, y: rowB } : { x: c3, y: rowC };
    case 'aim':
      return { x: c1, y: rowC };
    case 'lock':
      return { x: c2, y: rowC };
    case 'interact':
      return landscape ? { x: c5, y: rowC } : { x: c1, y: rowD };
    case 'swim':
      return landscape ? { x: c4, y: rowC } : { x: c2, y: rowD };
    case 'weaponPrev':
      return landscape ? { x: c4, y: rowA } : { x: c1, y: rowA };
    case 'weaponNext':
      return landscape ? { x: c5, y: rowA } : { x: c2, y: rowA };
    case 'gas':
      return { x: c1, y: rowB };
    case 'brake':
      return { x: c2, y: rowB };
    case 'handbrake':
      return landscape ? { x: c3, y: rowB } : { x: c3, y: rowC };
    case 'horn':
      return { x: c1, y: rowC };
    case 'radio':
      return { x: c2, y: rowC };
    case 'driveByLeft':
      return landscape ? { x: c3, y: rowC } : { x: c3, y: rowD };
    case 'driveByRight':
      return landscape ? { x: c4, y: rowB } : { x: c2, y: rowD };
    case 'pedal':
      return { x: c1, y: rowB };
    default:
      return { x: width / 2, y: height / 2 };
  }
}

export function clampCenter(
  center: { x: number; y: number },
  size: number,
  width: number,
  height: number,
  safe: SafeBox,
): { x: number; y: number } {
  const half = size / 2;
  const minX = safe.left + half + 8;
  const maxX = width - safe.right - half - 8;
  // Leave the top strip free for the separate voice PTT / indicator module.
  const minY = safe.top + 100 + half;
  const maxY = height - safe.bottom - half - 8;
  return {
    x: clamp(center.x, Math.min(minX, maxX), Math.max(minX, maxX)),
    y: clamp(center.y, Math.min(minY, maxY), Math.max(minY, maxY)),
  };
}

export async function loadTouchLayout(): Promise<TouchLayout> {
  try {
    const raw = await AsyncStorage.getItem(TOUCH_LAYOUT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: TouchLayout = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue;
      const x = Number((value as { x?: unknown }).x);
      const y = Number((value as { y?: unknown }).y);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        out[key as ControlId] = { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export async function saveTouchLayout(layout: TouchLayout): Promise<void> {
  try {
    await AsyncStorage.setItem(TOUCH_LAYOUT_KEY, JSON.stringify(layout));
  } catch {}
}

export async function clearTouchLayout(): Promise<void> {
  try {
    await AsyncStorage.removeItem(TOUCH_LAYOUT_KEY);
  } catch {}
}

export function usePersistentTouchLayout() {
  const [layout, setLayout] = useState<TouchLayout>({});
  const [ready, setReady] = useState(false);
  const layoutRef = useRef<TouchLayout>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      const loaded = await loadTouchLayout();
      if (!alive) return;
      layoutRef.current = loaded;
      setLayout(loaded);
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const setControlCenter = useCallback(
    (id: ControlId, center: { x: number; y: number }, width: number, height: number) => {
      if (width <= 0 || height <= 0) return;
      const normalized = {
        x: clamp(center.x / width, 0, 1),
        y: clamp(center.y / height, 0, 1),
      };
      const next: TouchLayout = { ...layoutRef.current, [id]: normalized };
      layoutRef.current = next;
      setLayout(next);
      saveTouchLayout(next).catch(() => {});
    },
    [],
  );

  const resetLayout = useCallback(async () => {
    layoutRef.current = {};
    setLayout({});
    await clearTouchLayout();
  }, []);

  return { layout, ready, setControlCenter, resetLayout };
}
