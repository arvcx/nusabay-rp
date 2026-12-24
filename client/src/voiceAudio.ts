import { requireNativeModule } from 'expo-modules-core';
import type { NusaApi } from './api';

type NativeVoice = {
  voiceStart?: (configJSON: string) => Promise<string> | string;
  voiceStop?: () => void;
  voiceSetTx?: (prox: boolean, radio: boolean) => void;
  voiceStatus?: () => Record<string, any>;
};

let native: NativeVoice | null = null;
try {
  native = requireNativeModule('NusaEngine') as NativeVoice;
} catch {
  native = null;
}

let startSeq = 0;
let active = false;
let txProx = false;
let txRadio = false;

export function voiceNativeAvailable(): boolean {
  return Boolean(native?.voiceStart);
}

export async function startVoiceAudio(
  api: NusaApi,
  lease: string,
  ticket = '',
): Promise<{ ok: boolean; reason?: string }> {
  if (!native?.voiceStart) return { ok: false, reason: 'native-voice-unavailable' };
  const seq = ++startSeq;
  try {
    const reg = await api.voiceRegister(lease, ticket);
    if (seq !== startSeq) return { ok: false, reason: 'cancelled' };
    if (!reg?.host || !reg?.token) return { ok: false, reason: 'voice-register-invalid' };
    const config = JSON.stringify({
      host: String(reg.host),
      port: Number(reg.port || 49625),
      token: String(reg.token),
      source: Number(reg.source || 0),
      sampleRate: Number(reg.sampleRate || 16000),
      frameMs: Number(reg.frameMs || 20),
    });
    const raw = await native.voiceStart(config);
    if (seq !== startSeq) return { ok: false, reason: 'cancelled' };
    let res: any = {};
    try {
      res = typeof raw === 'string' ? JSON.parse(raw) : raw || {};
    } catch {
      res = { ok: false, error: String(raw) };
    }
    if (!res?.ok) return { ok: false, reason: String(res?.error || 'voice-start-failed') };
    active = true;
    txProx = false;
    txRadio = false;
    try {
      native.voiceSetTx?.(false, false);
    } catch {}
    return { ok: true };
  } catch (e: any) {
    return { ok: false, reason: e?.message || String(e) };
  }
}

export function stopVoiceAudio(): void {
  startSeq += 1;
  active = false;
  txProx = false;
  txRadio = false;
  try {
    native?.voiceSetTx?.(false, false);
    native?.voiceStop?.();
  } catch {}
}

export function setVoiceTx(kind: 'prox' | 'radio', value: boolean): void {
  if (kind === 'prox') txProx = value;
  else txRadio = value;
  try {
    native?.voiceSetTx?.(txProx, txRadio);
  } catch {}
}

export function clearVoiceTx(): void {
  txProx = false;
  txRadio = false;
  try {
    native?.voiceSetTx?.(false, false);
  } catch {}
}

export function voiceAudioStatus(): Record<string, any> {
  let nativeStatus: Record<string, any> = {};
  try {
    nativeStatus = native?.voiceStatus?.() || {};
  } catch {}
  return { active, txProx, txRadio, nativeAvailable: voiceNativeAvailable(), ...nativeStatus };
}
