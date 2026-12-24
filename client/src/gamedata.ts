import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import type { GameDataFile, GameDataManifest } from './api';
import type { DownloadJob, DownloadStatus } from './downloader';

const STATE_KEY = 'nusabay.client.gamedata.v1';
export const GAME_JOB_PREFIX = 'gd:';

export type GameDataState = {
  dest: string;
  version: number;
  updatedAt: number;
  completedAt?: number;
  completedPaths?: string[];
};

export type GameDataCheck = {
  dest: string;
  ready: boolean;
  commonReady: boolean;
  commonBytes: number;
  totalBytes: number;
  downloadedBytes: number;
  missingBytes: number;
  missingFiles: GameDataFile[];
  missingCount: number;
  fileCount: number;
  available: boolean;
  locked: boolean;
  requiredVip: boolean;
  checkedAt: number;
};

export function gameDataPath(uriOrPath: string): string {
  if (!uriOrPath.startsWith('file://')) return uriOrPath;
  const raw = uriOrPath.slice('file://'.length);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function gameDataFile(dest: string, relPath: string): File {
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
  const name = parts.pop() || 'file';
  const dir = new Directory(Paths.document, dest, ...parts);
  return new File(dir, name);
}

export async function loadGameDataState(): Promise<GameDataState | null> {
  try {
    const raw = await AsyncStorage.getItem(STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function saveGameDataState(state: GameDataState): Promise<void> {
  try {
    await AsyncStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {}
}

export async function inspectGameData(man: GameDataManifest | null): Promise<GameDataCheck> {
  const dest = man?.dest || 'GTAV';
  const common = gameDataFile(dest, 'common.rpf');
  let commonReady = false;
  let commonBytes = 0;
  try {
    if (common.exists) {
      commonBytes = Math.max(0, Number(common.size) || 0);
      commonReady = commonBytes > 0;
    }
  } catch {}
  const files = Array.isArray(man?.files) ? (man?.files || []) : [];
  const missing: GameDataFile[] = [];
  let downloaded = 0;
  let total = 0;
  let missingBytes = 0;
  let hasCommonInManifest = false;
  for (const f of files) {
    const size = Math.max(0, Number(f.bytes) || 0);
    total += size;
    const rel = String(f.path || '').replace(/\\/g, '/');
    if (!rel) continue;
    if (rel.toLowerCase() === 'common.rpf') hasCommonInManifest = true;
    let ok = false;
    let actual = 0;
    try {
      const file = gameDataFile(dest, rel);
      if (file.exists) {
        actual = Math.max(0, Number(file.size) || 0);
        ok = size > 0 ? actual === size : actual > 0;
      }
    } catch {}
    if (ok) downloaded += actual || size;
    else {
      missing.push(f);
      missingBytes += size;
    }
  }
  const localOnlyBytes = files.length ? 0 : commonBytes;
  const totalBytes = files.length ? total : Math.max(Number(man?.totalBytes) || 0, Number(man?.estimatedBytes) || 0);
  const downloadedBytes = files.length ? downloaded : localOnlyBytes;
  const ready = files.length ? missing.length === 0 && (commonReady || !hasCommonInManifest && commonReady) : commonReady;
  return {
    dest,
    ready,
    commonReady,
    commonBytes,
    totalBytes,
    downloadedBytes,
    missingBytes,
    missingFiles: missing,
    missingCount: missing.length,
    fileCount: files.length,
    available: Boolean(man?.available || files.length > 0),
    locked: Boolean(man?.locked),
    requiredVip: man?.requiredVip !== false,
    checkedAt: Date.now(),
  };
}

export function buildGameJobs(man: GameDataManifest, missing: GameDataFile[]): DownloadJob[] {
  const dest = man.dest || 'GTAV';
  const version = man.version || 1;
  return missing.map((f) => {
    const rel = String(f.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const file = gameDataFile(dest, rel);
    return {
      id: `${GAME_JOB_PREFIX}${version}:${rel}`,
      url: f.url,
      destination: file.uri,
      expectedBytes: Math.max(0, Number(f.bytes) || 0),
      title: 'GTA V Game Data',
      detail: rel,
    };
  });
}

export function isGameJobId(id: string): boolean {
  return id.startsWith(GAME_JOB_PREFIX);
}

export function aggregateGameJobs(statuses: DownloadStatus[]): {
  active: boolean;
  paused: boolean;
  error: string;
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  doneCount: number;
  totalCount: number;
  currentDetail: string;
} {
  const list = statuses.filter((s) => isGameJobId(s.id));
  let done = 0;
  let total = 0;
  let doneCount = 0;
  let active = false;
  let paused = false;
  let error = '';
  let detail = '';
  for (const s of list) {
    const t = Math.max(0, Number(s.bytesTotal) || Number(s.expectedBytes) || 0);
    const d = Math.max(0, Math.min(Number(s.bytesDone) || 0, t > 0 ? t : Number(s.bytesDone) || 0));
    total += t;
    done += d;
    if (s.status === 'done') doneCount += 1;
    if (s.status === 'downloading' || s.status === 'queued') {
      active = true;
      if (!detail && s.status === 'downloading') detail = s.detail || '';
    }
    if (s.status === 'paused') paused = true;
    if (s.status === 'error' && !error) error = s.error || 'Download gagal';
    if (!detail && s.status !== 'done') detail = s.detail || '';
  }
  const percent = total > 0 ? Math.max(0, Math.min(100, Math.floor((done / total) * 100))) : list.length && doneCount === list.length ? 100 : 0;
  return {
    active,
    paused: paused && !active,
    error,
    bytesDone: done,
    bytesTotal: total,
    percent,
    doneCount,
    totalCount: list.length,
    currentDetail: detail,
  };
}

export async function cleanupGameJobs(nativeClear?: (ids?: string[]) => Promise<any>): Promise<void> {
  try {
    await nativeClear?.();
  } catch {}
}

export async function deleteGameDataFiles(man: GameDataManifest | null, check: GameDataCheck): Promise<void> {
  const dest = man?.dest || check.dest || 'GTAV';
  for (const f of check.missingFiles || []) {
    try {
      const file = gameDataFile(dest, f.path);
      if (file.exists) file.delete();
    } catch {}
  }
}
