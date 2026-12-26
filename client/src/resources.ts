import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { requireNativeModule } from 'expo-modules-core';
import { Directory, File, Paths } from 'expo-file-system';
import { unzipSync } from 'fflate';
import type { ModsManifest, ResourceManifest, ResourcePack, UiManifest } from './api';
import { clearNativeDownloads, nativeDownloadAvailable, nativeDownloadSingle, updateLiveActivity } from './downloader';

const STATE_KEY = 'nusabay.client.resources.v1';
const CONTENT_KEY = 'nusabay.client.content.v1';

export type ResourceState = {
  revision: string;
  installedAt: number;
  packs: { key: string; kind?: string; etag: string; bytes: number; files: number }[];
};

export type InstallProgress = {
  index: number;
  total: number;
  label: string;
  received: number;
  totalBytes: number;
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  overallPercent: number;
  phase: 'prepare' | 'download' | 'extract' | 'done';
};

export function userDir(): Directory {
  return new Directory(Paths.document, 'Rockstar Games', 'GTA V');
}

export type EnginePaths = {
  documents: string;
  appSupport: string;
  hiddenRoot: string;
  liveRoot: string;
  userDir: string;
  userMods: string;
};

let nativeEnginePaths: { getPaths?: () => EnginePaths } | null = null;
try {
  nativeEnginePaths = requireNativeModule('NusaEngine') as { getPaths?: () => EnginePaths };
} catch {}

export function getEnginePaths(): EnginePaths | null {
  try {
    const p = nativeEnginePaths?.getPaths?.();
    if (p && p.hiddenRoot && p.liveRoot) return p;
  } catch {}
  return null;
}

function dirFromPath(path: string): Directory {
  const uri = path.startsWith('file://') ? path : `file://${path}`;
  return new Directory(uri);
}

// Protected resource/UI pack lives in Application Support, invisible to the
// Files app. User graphics mods stay in Documents/Rockstar Games/GTA V/user-mods.
export function hiddenBaseDir(): Directory {
  const paths = getEnginePaths();
  if (paths?.hiddenRoot) {
    const dir = dirFromPath(paths.hiddenRoot);
    ensureDir(dir);
    return dir;
  }
  const dir = new Directory(Paths.document, '.nusabay', 'hidden');
  ensureDir(dir);
  return dir;
}

export function liveBaseDir(): Directory {
  const paths = getEnginePaths();
  if (paths?.liveRoot) {
    const dir = dirFromPath(paths.liveRoot);
    ensureDir(dir);
    return dir;
  }
  const dir = new Directory(Paths.document, '.nusabay', 'live');
  ensureDir(dir);
  return dir;
}

export function userModsDir(): Directory {
  const paths = getEnginePaths();
  if (paths?.userMods) {
    const dir = dirFromPath(paths.userMods);
    ensureDir(dir);
    return dir;
  }
  return new Directory(userDir(), 'user-mods');
}


export function resourceDir(): Directory {
  return new Directory(userDir(), 'resources');
}

export async function loadResourceState(): Promise<ResourceState | null> {
  try {
    const raw = await AsyncStorage.getItem(STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function saveResourceState(state: ResourceState): Promise<void> {
  await AsyncStorage.setItem(STATE_KEY, JSON.stringify(state));
}

function safeName(name: string): string | null {
  const clean = name.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..')) return null;
  if (clean.startsWith('__MACOSX/')) return null;
  return clean;
}

function ensureDir(dir: Directory) {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
}

async function extractEntries(bytes: Uint8Array, root: Directory): Promise<number> {
  const entries = unzipSync(bytes);
  let files = 0;
  for (const [rawName, data] of Object.entries(entries)) {
    const name = safeName(rawName);
    if (!name || name.endsWith('/')) continue;
    const parts = name.split('/');
    const fileName = parts.pop()!;
    if (!fileName) continue;
    const dir = new Directory(root, ...parts);
    ensureDir(dir);
    const target = new File(dir, fileName);
    await target.write(data);
    files += 1;
  }
  return files;
}

function manualMarkers(kind?: string): string[] {
  if (kind === 'resource') return ['qb-core/fxmanifest.lua'];
  if (kind === 'engine') return ['metal_shaders.pack'];
  if (kind === 'scripthook') return ['mod.json', 'scripts'];
  return [];
}

export function hasManualExtractedFiles(kind?: string): boolean {
  const markers = manualMarkers(kind);
  if (!markers.length) return false;
  for (const root of [hiddenBaseDir(), userDir()]) {
    const ok = markers.every((rel) => {
      try {
        const parts = rel.split('/');
        const name = parts.pop()!;
        return new File(new Directory(root, ...parts), name).exists;
      } catch {
        return false;
      }
    });
    if (ok) return true;
  }
  return false;
}

export async function importManualResources(
  manifest: ResourceManifest,
  onProgress?: (p: InstallProgress) => void,
): Promise<ResourceState> {
  const packs = manifest.packs || [];
  const root = hiddenBaseDir();
  ensureDir(root);
  const docs = Paths.document;
  const previous = await loadResourceState();
  const prevByKey = new Map((previous?.packs || []).map((p) => [p.key, p]));
  const bytesTotal = sumPackBytes(packs);
  let bytesDone = 0;
  const installed: ResourceState['packs'] = [];
  const missing: string[] = [];
  for (let i = 0; i < packs.length; i += 1) {
    const pack = packs[i];
    const packBytes = Math.max(0, Number(pack.bytes) || 0);
    const prev = prevByKey.get(pack.key);
    if (prev && prev.etag === pack.etag && Number(prev.bytes) === packBytes) {
      bytesDone += packBytes;
      installed.push({ key: pack.key, kind: pack.kind, etag: pack.etag, bytes: prev.bytes, files: prev.files });
      continue;
    }
    const zip = new File(docs, pack.key);
    if (zip.exists) {
      onProgress?.(computeProgress(manifest, i + 1, pack.key, 0, Math.max(packBytes, 1), bytesDone, 'extract'));
      const bytes = await zip.bytes();
      const files = await extractEntries(bytes, root);
      try { if (zip.exists) zip.delete(); } catch {}
      bytesDone += packBytes;
      installed.push({ key: pack.key, kind: pack.kind, etag: pack.etag, bytes: packBytes || bytes.byteLength, files });
      onProgress?.(computeProgress(manifest, i + 1, pack.key, packBytes, Math.max(packBytes, 1), bytesDone, 'extract'));
      continue;
    }
    if (hasManualExtractedFiles(pack.kind)) {
      bytesDone += packBytes;
      installed.push({ key: pack.key, kind: pack.kind, etag: pack.etag, bytes: packBytes, files: 0 });
      continue;
    }
    missing.push(pack.key);
  }
  if (missing.length) {
    throw new Error(`File ini belum ada di folder NusaBay: ${missing.join(', ')}. Simpan ke Files, iPhone Saya, NusaBay tanpa mengubah namanya.`);
  }
  const state: ResourceState = { revision: manifest.revision, installedAt: Date.now(), packs: installed };
  await saveResourceState(state);
  updateLiveActivity({ phase: 'done', title: 'Resource NusaBay', subtitle: 'Resource siap', detail: 'Manual import selesai', percent: 100 });
  onProgress?.({
    index: packs.length,
    total: packs.length,
    label: 'Resource siap (manual)',
    received: bytesDone,
    totalBytes: Math.max(bytesDone, bytesTotal),
    bytesDone,
    bytesTotal: Math.max(bytesDone, bytesTotal),
    percent: 100,
    overallPercent: 100,
    phase: 'done',
  });
  return state;
}

function sumPackBytes(packs: ResourcePack[]): number {
  return packs.reduce((acc, p) => acc + Math.max(0, Number(p.bytes) || 0), 0);
}

function computeProgress(manifest: ResourceManifest, index: number, label: string, received: number, totalBytes: number, bytesDone: number, phase: InstallProgress['phase']): InstallProgress {
  const packs = manifest.packs || [];
  const total = packs.length;
  const bytesTotal = sumPackBytes(packs);
  const pct = totalBytes > 0 ? Math.min(100, Math.floor((received / totalBytes) * 100)) : 0;
  const overall = bytesTotal > 0 ? Math.min(100, Math.floor(((bytesDone + received) / bytesTotal) * 100)) : 0;
  return {
    index,
    total,
    label,
    received,
    totalBytes,
    bytesDone: bytesDone + received,
    bytesTotal,
    percent: pct,
    overallPercent: overall,
    phase,
  };
}

export async function installPack(
  pack: ResourcePack,
  manifest: ResourceManifest,
  index: number,
  bytesBefore: number,
  onProgress?: (p: InstallProgress) => void,
): Promise<{ files: number; bytes: number }> {
  const root = hiddenBaseDir();
  ensureDir(root);
  const cache = Paths.cache;
  const zip = new File(cache, `${pack.key.replace(/[^a-zA-Z0-9_.-]/g, '_')}.zip`);
  if (zip.exists) zip.delete();
  const label = pack.kind === 'scripthook' ? 'GTAV-ScriptHook-Pack.zip' : pack.key;
  const totalBytes = Math.max(0, Number(pack.bytes) || 0);
  let lastEmitAt = 0;
  let lastSignature = '';
  const emit = (p: InstallProgress) => {
    const now = Date.now();
    const signature = `${p.phase}:${p.index}:${p.percent}:${p.overallPercent}`;
    if (p.phase === 'download') {
      if (now - lastEmitAt < 50) return;
      if (signature === lastSignature && now - lastEmitAt < 200) return;
    }
    lastEmitAt = now;
    lastSignature = signature;
    onProgress?.(p);
  };
  emit(computeProgress(manifest, index, label, 0, totalBytes, bytesBefore, 'download'));
  let finalSize = 0;
  let bytes: Uint8Array;
  if (nativeDownloadAvailable()) {
    if (zip.exists) zip.delete();
    const status = await nativeDownloadSingle(
      {
        id: `res:${pack.key}`,
        url: pack.url,
        destination: zip.uri,
        expectedBytes: totalBytes,
        title: 'Resource NusaBay',
        detail: label,
      },
      { title: 'Resource NusaBay', subtitle: `Pack ${index}/${manifest.packs?.length ?? 0}` },
      (st) => {
        const total = st.bytesTotal > 0 ? st.bytesTotal : totalBytes;
        emit(computeProgress(manifest, index, label, st.bytesDone, total, bytesBefore, 'download'));
      },
    );
    finalSize = status.bytesDone;
    if (!zip.exists) throw new Error('File download tidak ditemukan');
    bytes = await zip.bytes();
    finalSize = bytes.byteLength;
  } else {
    const task = File.createDownloadTask(pack.url, zip, {
      sessionType: 'foreground',
      onProgress: ({ bytesWritten, totalBytes: reportedTotal }) => {
        const total = reportedTotal > 0 ? reportedTotal : totalBytes;
        emit(computeProgress(manifest, index, label, bytesWritten, total, bytesBefore, 'download'));
      },
    });
    const downloaded = await task.downloadAsync();
    if (!downloaded) throw new Error('Unduhan dibatalkan');
    bytes = await downloaded.bytes();
    finalSize = bytes.byteLength;
  }
  if (pack.sha256) {
    try {
      const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes as any);
      const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
      if (hex && hex !== pack.sha256) {
        throw new Error(`Integrity pack ${pack.key} gagal (sha256 tidak cocok)`);
      }
    } catch (e: any) {
      if (String(e?.message || e).includes('sha256')) throw e;
    }
  }
  emit(computeProgress(manifest, index, label, finalSize, Math.max(finalSize, totalBytes), bytesBefore, 'extract'));
  const files = await extractEntries(bytes, root);
  try {
    if (zip.exists) zip.delete();
  } catch {}
  return { files, bytes: finalSize };
}

export async function installManifest(
  manifest: ResourceManifest,
  onProgress?: (p: InstallProgress) => void,
  force = false,
): Promise<ResourceState> {
  const packs = manifest.packs || [];
  const total = packs.length;
  const totalBytes = sumPackBytes(packs);
  const previous = force ? null : await loadResourceState();
  const prevByKey = new Map((previous?.packs || []).map((p) => [p.key, p]));
  onProgress?.({
    index: 0,
    total,
    label: 'Menyiapkan manifest...',
    received: 0,
    totalBytes,
    bytesDone: 0,
    bytesTotal: totalBytes,
    percent: 0,
    overallPercent: 0,
    phase: 'prepare',
  });

  const installed: (ResourceState['packs'][number] | undefined)[] = new Array(total);
  const jobs: { pack: ResourcePack; index: number; packBytes: number }[] = [];
  let bytesSkipped = 0;
  for (let i = 0; i < total; i += 1) {
    const pack = packs[i];
    const prev = prevByKey.get(pack.key);
    const packBytes = Math.max(0, Number(pack.bytes) || 0);
    if (!force && prev && prev.etag === pack.etag && Number(prev.bytes) === packBytes) {
      bytesSkipped += packBytes;
      installed[i] = { key: pack.key, kind: pack.kind, etag: pack.etag, bytes: prev.bytes, files: prev.files };
      continue;
    }
    jobs.push({ pack, index: i, packBytes });
  }

  type LivePack = { index: number; label: string; received: number; totalBytes: number; phase: InstallProgress['phase']; done: boolean };
  const live = new Map<number, LivePack>();
  for (const j of jobs) {
    live.set(j.index, {
      index: j.index + 1,
      label: j.pack.key,
      received: 0,
      totalBytes: Math.max(j.packBytes, 1),
      phase: 'download',
      done: false,
    });
  }
  let lastEmitAt = 0;
  const emitAggregate = (forceEmit = false) => {
    let bytesDone = bytesSkipped;
    let active: LivePack | null = null;
    for (const j of jobs) {
      const lp = live.get(j.index);
      if (!lp) continue;
      bytesDone += Math.min(lp.received, Math.max(j.packBytes, lp.totalBytes));
      if (!lp.done && (!active || (lp.phase === 'extract' && active.phase !== 'extract'))) active = lp;
    }
    const allDone = jobs.every((j) => live.get(j.index)?.done);
    const phase: InstallProgress['phase'] = allDone ? 'done' : active?.phase || 'download';
    const current = active || live.values().next().value || null;
    const currentReceived = current?.received || 0;
    const currentTotal = Math.max(current?.totalBytes || 0, 1);
    const percent = current?.phase === 'extract' ? 100 : Math.min(100, Math.floor((currentReceived / currentTotal) * 100));
    const clampDone = totalBytes > 0 ? Math.min(bytesDone, totalBytes) : bytesDone;
    const overall = totalBytes > 0 ? Math.min(100, Math.floor((clampDone / totalBytes) * 100)) : 0;
    const now = Date.now();
    if (!forceEmit && now - lastEmitAt < 50) return;
    lastEmitAt = now;
    onProgress?.({
      index: current?.index || 0,
      total,
      label: current?.label || 'Menyiapkan manifest...',
      received: currentReceived,
      totalBytes: currentTotal,
      bytesDone: clampDone,
      bytesTotal: totalBytes,
      percent,
      overallPercent: overall,
      phase,
    });
  };

  await Promise.all(
    jobs.map(async ({ pack, index, packBytes }) => {
      const res = await installPack(pack, manifest, index + 1, 0, (p) => {
        const totalForPack = Math.max(p.totalBytes, packBytes, 1);
        live.set(index, {
          index: index + 1,
          label: p.label,
          received: p.phase === 'extract' ? totalForPack : p.received,
          totalBytes: totalForPack,
          phase: p.phase,
          done: false,
        });
        emitAggregate();
      });
      live.set(index, {
        index: index + 1,
        label: pack.key,
        received: Math.max(res.bytes, packBytes),
        totalBytes: Math.max(res.bytes, packBytes, 1),
        phase: 'done',
        done: true,
      });
      installed[index] = {
        key: pack.key,
        kind: pack.kind,
        etag: pack.etag,
        bytes: res.bytes || pack.bytes,
        files: res.files,
      };
      emitAggregate();
    }),
  );

  const state: ResourceState = {
    revision: manifest.revision,
    installedAt: Date.now(),
    packs: installed.filter(Boolean) as ResourceState['packs'],
  };
  await saveResourceState(state);
  updateLiveActivity({ phase: 'done', title: 'Resource NusaBay', subtitle: 'Resource siap', detail: 'Selesai', percent: 100 });
  clearNativeDownloads(packs.map((p) => `res:${p.key}`)).catch(() => {});
  const finalDone = Math.max(bytesSkipped, totalBytes);
  onProgress?.({
    index: total,
    total,
    label: 'Resource siap',
    received: finalDone,
    totalBytes: Math.max(finalDone, totalBytes),
    bytesDone: finalDone,
    bytesTotal: Math.max(finalDone, totalBytes),
    percent: 100,
    overallPercent: 100,
    phase: 'done',
  });
  return state;
}

export async function readInstalledFile(relPath: string): Promise<string | null> {
  for (const root of [hiddenBaseDir(), userDir()]) {
    try {
      const f = new File(root, ...relPath.split('/'));
      if (f.exists) return await f.text();
    } catch {}
  }
  return null;
}

export async function readEngineLog(): Promise<string> {
  try {
    const f = new File(Paths.document, 'nusabay-engine.log');
    if (!f.exists) return '';
    return await f.text();
  } catch {
    return '';
  }
}

export type ContentSyncState = {
  revision: string;
  modsRevision?: string;
  uiRevision?: string;
  mods: string[];
  uiApps: string[];
  files?: Record<string, string>;
  syncedAt: number;
};

export async function loadContentState(): Promise<ContentSyncState | null> {
  try {
    const raw = await AsyncStorage.getItem(CONTENT_KEY);
    return raw ? (JSON.parse(raw) as ContentSyncState) : null;
  } catch {
    return null;
  }
}

async function fetchBytes(url: string, token = ''): Promise<Uint8Array> {
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) throw new Error(`Unduhan ditolak server (kode ${res.status}). Coba lagi nanti.`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Add-on packs and anything over 8 MB skip the JS memory path. */
function isBigModFile(f: { path: string; bytes?: number }): boolean {
  return /\.rpf$/i.test(f.path) || Number(f.bytes || 0) > 8 * 1024 * 1024;
}

async function downloadModFile(
  base: Directory, f: { path: string; bytes?: number }, url: string, token: string, title: string,
): Promise<void> {
  const clean = safeName(f.path);
  if (!clean) return;
  const parts = clean.split('/');
  const name = parts.pop()!;
  const dir = new Directory(base, ...parts);
  ensureDir(dir);
  const target = new File(dir, name);
  if (target.exists) target.delete();
  const expected = Number(f.bytes || 0);
  if (nativeDownloadAvailable()) {
    await nativeDownloadSingle(
      {
        id: `mod:${clean}:${expected}`, url, destination: target.uri,
        expectedBytes: expected || undefined,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        title: 'Mod NusaBay', detail: `${title} · ${clean}`,
      },
      { title: 'Mod NusaBay', subtitle: title },
    );
  } else {
    await File.downloadFileAsync(url, target, { headers: token ? { Authorization: `Bearer ${token}` } : {}, idempotent: true });
  }
  if (!target.exists) throw new Error(`Mod ${title} gagal diunduh. Coba lagi.`);
  if (expected && target.size !== expected) {
    target.delete();
    throw new Error(`Mod ${title} terunduh tidak lengkap. Coba lagi.`);
  }
}

async function writeAt(base: Directory, rel: string, data: Uint8Array): Promise<void> {
  const clean = safeName(rel);
  if (!clean) return;
  const parts = clean.split('/');
  const file = parts.pop()!;
  const dir = new Directory(base, ...parts);
  ensureDir(dir);
  await new File(dir, file).write(data);
}

function existsAt(base: Directory, rel: string): boolean {
  try {
    const clean = safeName(rel);
    if (!clean) return false;
    const parts = clean.split('/');
    const file = parts.pop()!;
    return new File(new Directory(base, ...parts), file).exists;
  } catch {
    return false;
  }
}

function removeDir(dir: Directory) {
  try {
    if (dir.exists) dir.delete();
  } catch {}
}

/**
 * Sync protected server UI overrides + server mods into hidden storage.
 * - Dev changes HTML/CSS/JS in server ui-overrides -> downloaded -> rendered by client.
 * - Server mods (hair, clothes, vehicles, weapons, textures) are installed for all
 *   players and pushed into the live hidden runtime, then announced through events.
 */
export async function syncServerContent(
  baseUrl: string,
  token: string,
  modsManifest: ModsManifest,
  uiManifest: UiManifest | undefined,
  onProgress?: (label: string, percent: number) => void,
  force = false,
): Promise<ContentSyncState> {
  const base = baseUrl.replace(/\/+$/, '');
  const previous = await loadContentState();
  const hidden = hiddenBaseDir();
  const live = liveBaseDir();
  const uiRef = uiManifest || modsManifest.ui;
  const targetRevision = `${modsManifest.revision}:${uiRef?.revision || 'ui'}`;
  // Fast path: unchanged manifest revision -> no network downloads/streaming.
  if (!force && previous && previous.revision === targetRevision && previous.syncedAt > 0) {
    return previous;
  }
  const abs = (u: string) => (u.startsWith('http://') || u.startsWith('https://') ? u : `${base}${u.startsWith('/') ? '' : '/'}${u}`);

  // UI overrides: write to hidden/ui/<app> (re-applied by native on next launch)
  // and directly into live/roleplay-loading/city/<app> for immediate render.
  const nextFiles: Record<string, string> = {};
  const uiApps: string[] = [];
  const ui = uiRef;
  const allApps = ['phone', 'inventory', 'radio', 'speedometer'];
  const uiChanged = force || previous?.uiRevision !== ui?.revision;
  for (const app of allApps) {
    const info = ui?.apps?.[app];
    const shouldWrite = Boolean(info?.overridden);
    const hiddenUiDir = new Directory(hidden, 'ui', app);
    const liveUiDir = new Directory(live, 'roleplay-loading', 'city', app);
    if (!shouldWrite) {
      removeDir(hiddenUiDir);
      // Reset override while app is running: restore full default files into live.
      if (previous?.uiApps?.includes(app) || force) {
        removeDir(liveUiDir);
        const hiddenDefaultDir = new Directory(hidden, 'roleplay-loading', 'city', app);
        removeDir(hiddenDefaultDir);
        for (const f of info?.files || []) {
          const bytes = await fetchBytes(abs(f.url), token);
          await writeAt(liveUiDir, f.path, bytes);
          await writeAt(hiddenDefaultDir, f.path, bytes);
        }
      }
      continue;
    }
    uiApps.push(app);
    // If this app's override revision changed, clear stale files first.
    if (uiChanged) {
      removeDir(hiddenUiDir);
      removeDir(liveUiDir);
      removeDir(new Directory(hidden, 'roleplay-loading', 'city', app));
    }
    const files = info?.files || [];
    for (let i = 0; i < files.length; i += 1) {
      const f = files[i];
      const sig = f.sha256 || `${f.bytes}`;
      const key = `ui:${app}:${f.path}`;
      nextFiles[key] = sig;
      const canSkip = !uiChanged && previous?.files?.[key] === sig &&
        existsAt(hiddenUiDir, f.path) && existsAt(liveUiDir, f.path);
      onProgress?.(`UI ${app} · ${f.path}`, Math.round(((i + 1) / Math.max(1, files.length)) * 100));
      if (canSkip) continue;
      const bytes = await fetchBytes(abs(f.url), token);
      await writeAt(hiddenUiDir, f.path, bytes);
      await writeAt(liveUiDir, f.path, bytes);
    }
  }

  // Server mods: live/mods/<id>/... + mods/mods.json
  const mods = (modsManifest.mods || []).filter((m) => m.enabled !== false);
  const modIds = new Set(mods.map((m) => m.id));
  const hiddenMods = new Directory(hidden, 'mods');
  ensureDir(hiddenMods);
  for (const old of previous?.mods || []) {
    if (!modIds.has(old)) {
      removeDir(new Directory(live, 'mods', old));
      removeDir(new Directory(hidden, 'mods', old));
    }
  }
  const modsRoot = new Directory(live, 'mods');
  ensureDir(modsRoot);
  const modsSummary: any[] = [];
  const totalFiles = Math.max(1, mods.reduce((n, m) => n + (m.files?.length || 0), 0));
  let doneFiles = 0;
  for (const mod of mods) {
    const files = mod.files || [];
    const prevPrefix = `mod:${mod.id}:`;
    const prevPaths = Object.keys(previous?.files || {})
      .filter((k) => k.startsWith(prevPrefix))
      .map((k) => k.slice(prevPrefix.length))
      .sort();
    const curPaths = files.map((f) => f.path).sort();
    if (force || prevPaths.join('|') !== curPaths.join('|')) {
      removeDir(new Directory(live, 'mods', mod.id));
      removeDir(new Directory(hidden, 'mods', mod.id));
    }
    for (const f of files) {
      doneFiles += 1;
      const sig = f.sha256 || `${f.bytes}`;
      const key = `mod:${mod.id}:${f.path}`;
      nextFiles[key] = sig;
      const big = isBigModFile(f);
      const skip = !force && previous?.files?.[key] === sig &&
        existsAt(new Directory(live, 'mods', mod.id), f.path) &&
        (big || existsAt(new Directory(hidden, 'mods', mod.id), f.path));
      onProgress?.(`Mod ${mod.name} · ${f.path}`, Math.round((doneFiles / totalFiles) * 100));
      if (skip) continue;
      if (big) {
        // Add-on packs (dlc.rpf) can be hundreds of MB: the native downloader writes
        // them straight to disk, and only the copy the engine reads is kept.
        await downloadModFile(new Directory(live, 'mods', mod.id), f, abs(f.url), token, mod.name);
        continue;
      }
      const bytes = await fetchBytes(abs(f.url), token);
      await writeAt(new Directory(live, 'mods', mod.id), f.path, bytes);
      await writeAt(new Directory(hidden, 'mods', mod.id), f.path, bytes);
    }
    modsSummary.push({
      id: mod.id, name: mod.name, kind: mod.kind, version: mod.version,
      meta: mod.meta || {}, files: files.map((f) => f.path), sha256: mod.sha256 || '',
    });
    // Per-mod manifest so ScriptHook/engine loaders can discover the mod and
    // map its asset paths without parsing the global mods.json.
    const modMeta = JSON.stringify({
      id: mod.id, name: mod.name, kind: mod.kind, version: mod.version,
      sha256: mod.sha256 || '', meta: mod.meta || {}, files: files.map((f) => f.path),
      revision: modsManifest.revision,
    }, null, 2);
    await new File(new Directory(live, 'mods', mod.id), 'mod.json').write(modMeta);
    await new File(new Directory(hidden, 'mods', mod.id), 'mod.json').write(modMeta);
  }
  const manifestJson = JSON.stringify({
    revision: modsManifest.revision,
    generatedAt: Date.now(),
    mods: modsSummary,
  }, null, 2);
  await new File(modsRoot, 'mods.json').write(manifestJson);
  await new File(hiddenMods, 'mods.json').write(manifestJson);
  const state: ContentSyncState = {
    revision: `${modsManifest.revision}:${ui?.revision || uiManifest?.revision || 'ui'}`,
    modsRevision: modsManifest.revision,
    uiRevision: ui?.revision || uiManifest?.revision,
    mods: [...modIds],
    uiApps,
    files: nextFiles,
    syncedAt: Date.now(),
  };
  await AsyncStorage.setItem(CONTENT_KEY, JSON.stringify(state));
  return state;
}
