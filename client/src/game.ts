import { requireNativeModule } from 'expo-modules-core';
import type { GameEvent } from './api';

// ---- Lua/FiveM parity event names used by client scripts ----
export const GAME_EVENTS = {
  playerLoaded: 'QBCore:Client:OnPlayerLoaded',
  money: 'QBCore:Client:OnMoneyChange',
  job: 'QBCore:Client:OnJobUpdate',
  items: 'QBCore:Client:OnItemUpdate',
  notify: 'nusabay:notify',
  chat: 'chat:addMessage',
  voiceRouting: 'nusabay:voiceRouting',
  radioState: 'nusabay:radioState',
  vehicleState: 'nusabay:vehicleState',
  fuelUpdate: 'nusabay:fuelUpdate',
  modsUpdated: 'nusabay:modsUpdated',
  uiUpdated: 'nusabay:uiUpdated',
  thread: 'nusabay:phoneThread',
  phoneMessage: 'nusabay:phoneMessage',
  world: 'nusabay:world',
  terminated: 'nusabay:terminated',
} as const;

type Listener = (ev: GameEvent) => void;

export class GameEventBus {
  private listeners = new Map<string, Set<Listener>>();
  private all = new Set<Listener>();
  recent: GameEvent[] = [];

  on(name: string, fn: Listener): () => void {
    const set = this.listeners.get(name) || new Set<Listener>();
    set.add(fn);
    this.listeners.set(name, set);
    return () => set.delete(fn);
  }

  onAny(fn: Listener): () => void {
    this.all.add(fn);
    return () => this.all.delete(fn);
  }

  emit(ev: GameEvent) {
    this.recent = [...this.recent, ev].slice(-200);
    const list = this.listeners.get(ev.name);
    if (list) for (const fn of Array.from(list)) {
      try { fn(ev); } catch {}
    }
    for (const fn of Array.from(this.all)) {
      try { fn(ev); } catch {}
    }
  }

  clear() {
    this.recent = [];
  }
}

export const gameBus = new GameEventBus();

export type EngineEvent = { name: string; payload: string; at?: number };

let nativeEngine: {
  sendEvent?: (name: string, payload: string) => Promise<void> | void;
  pushServerEvent?: (name: string, payload: string) => Promise<void> | void;
  drainEvents?: () => Promise<EngineEvent[]>;
} | null = null;
try {
  nativeEngine = requireNativeModule('NusaEngine') as {
    sendEvent?: (name: string, payload: string) => Promise<void> | void;
    pushServerEvent?: (name: string, payload: string) => Promise<void> | void;
    drainEvents?: () => Promise<EngineEvent[]>;
  };
} catch {}

export function forwardEventToEngine(name: string, payload: any) {
  try {
    // Never fall back to sendEvent: that queue is drained back into the
    // server, which would turn every server event into a client echo.
    const sent = nativeEngine?.pushServerEvent?.(name, JSON.stringify(payload ?? {}));
    if (sent && typeof (sent as any).catch === 'function') (sent as any).catch(() => {});
  } catch {}
}

export async function drainEngineEvents(): Promise<EngineEvent[]> {
  try {
    const out = await nativeEngine?.drainEvents?.();
    return Array.isArray(out) ? out : [];
  } catch {
    return [];
  }
}

// ---- Voice / radio (server-authoritative; client only renders) ----
export type VoiceMode = 'whisper' | 'normal' | 'shout';
export const VOICE_MODES: VoiceMode[] = ['whisper', 'normal', 'shout'];
export const VOICE_MODE_META: Record<VoiceMode, { label: string; meter: number; range: number; color: string }> = {
  whisper: { label: 'BISIK', meter: 1, range: 3, color: '#9db0c9' },
  normal: { label: 'NORMAL', meter: 2, range: 10, color: '#6fe3ff' },
  shout: { label: 'TERIAK', meter: 3, range: 25, color: '#ffc06b' },
};

export function nextVoiceMode(mode: VoiceMode): VoiceMode {
  const i = VOICE_MODES.indexOf(mode);
  return VOICE_MODES[(i + 1) % VOICE_MODES.length];
}

export const RADIO_BASE_MHZ = 462.5625;
export const RADIO_STEP_MHZ = 0.025;

export function radioChannelToMHz(channel: number): number {
  return Number((RADIO_BASE_MHZ + (Math.max(1, Math.min(999, Math.floor(channel))) - 1) * RADIO_STEP_MHZ).toFixed(4));
}

export function radioMHzToChannel(mhz: number): number {
  return Math.max(1, Math.min(999, Math.round((mhz - RADIO_BASE_MHZ) / RADIO_STEP_MHZ) + 1));
}

export function formatMHz(mhz?: number): string {
  if (!mhz || !Number.isFinite(Number(mhz))) return '—';
  return `${Number(mhz).toFixed(4)} MHz`;
}

export type VoiceRoutePeer = {
  id: number;
  name: string;
  mode?: VoiceMode;
  distance?: number;
  gain?: number;
  channel?: string | number;
  mhz?: number;
  kind?: 'proximity' | 'radio';
  transmitting?: boolean;
};

export type VoiceRouting = {
  proximity: VoiceRoutePeer[];
  radio: VoiceRoutePeer[];
  voice: { mode: VoiceMode; range: number; talking: boolean; ptt: boolean };
  radioState: RadioState;
  ranges?: Record<string, number>;
  isolated?: boolean;
};

export type RadioState = {
  id: number;
  name?: string;
  callsign?: string;
  revision?: number;
  powered: boolean;
  channel: number;
  mhz: number;
  frequency?: string;
  transmitting: boolean;
  members: Array<{ id: number; name: string; channel: number; mhz?: number; callsign?: string; talking?: boolean }>;
  listen: number[];
  favorites: Array<{ channel: number; label?: string }>;
  settings: Record<string, any>;
  panic?: any;
};

export const EMPTY_ROUTING: VoiceRouting = {
  proximity: [],
  radio: [],
  voice: { mode: 'normal', range: 10, talking: false, ptt: false },
  radioState: {
    id: 0, powered: false, channel: 0, mhz: 0, transmitting: false,
    members: [], listen: [], favorites: [], settings: {},
  },
  isolated: true,
};

export function normalizeRouting(payload: any): VoiceRouting {
  if (!payload || typeof payload !== 'object') return EMPTY_ROUTING;
  // Accept both the direct routing payload and the HTTP wrapper
  // {ok, voice, routes, radio} returned by /api/game-account/voice.
  const src = payload.routes && typeof payload.routes === 'object' ? payload.routes : payload;
  const voice = src.voice || payload.voice || {};
  const mode: VoiceMode = voice.mode === 'whisper' || voice.mode === 'shout' ? voice.mode : 'normal';
  return {
    proximity: Array.isArray(src.proximity) ? src.proximity : [],
    radio: Array.isArray(src.radio) ? src.radio : [],
    voice: {
      mode,
      range: Number(voice.range) || VOICE_MODE_META[mode].range,
      talking: Boolean(voice.talking),
      ptt: Boolean(voice.ptt),
    },
    radioState: src.radioState || payload.radio || EMPTY_ROUTING.radioState,
    ranges: src.ranges || payload.ranges,
    isolated: src.isolated !== false,
  };
}

export function eventPayload(ev: GameEvent): any {
  return ev?.payload ?? {};
}

export function eventText(payload: any, fallback = ''): string {
  if (typeof payload === 'string') return payload;
  if (payload && typeof payload === 'object') {
    return String(payload.text || payload.message || payload.body || payload.reason || fallback);
  }
  return fallback;
}
