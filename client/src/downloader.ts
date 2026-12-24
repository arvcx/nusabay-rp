import { requireNativeModule } from 'expo-modules-core';

export type DownloadJob = {
  id: string;
  url: string;
  destination: string;
  expectedBytes?: number;
  headers?: Record<string, string>;
  title?: string;
  detail?: string;
};

export type DownloadStatus = {
  id: string;
  url: string;
  destination: string;
  expectedBytes: number;
  bytesTotal: number;
  bytesDone: number;
  status: 'queued' | 'downloading' | 'paused' | 'done' | 'error' | string;
  error: string;
  title: string;
  detail: string;
  updatedAt: number;
  retryCount: number;
};

type NativeDownloadModule = {
  startDownloads?: (payload: string) => Promise<{ ok?: boolean; jobs?: DownloadStatus[] }>;
  resumeDownloads?: (payload: string) => Promise<{ ok?: boolean; jobs?: DownloadStatus[] }>;
  pauseDownloads?: (payload: string) => Promise<{ ok?: boolean; jobs?: DownloadStatus[] }>;
  getDownloads?: () => Promise<{ ok?: boolean; jobs?: DownloadStatus[] }>;
  clearDownloads?: (payload: string) => Promise<{ ok?: boolean; jobs?: DownloadStatus[] }>;
  updateLiveActivity?: (payload: string) => boolean;
  addListener?: (event: string, listener: (ev: any) => void) => { remove: () => void };
};

let native: NativeDownloadModule | null = null;
try {
  native = requireNativeModule('NusaDownload') as NativeDownloadModule;
} catch {}

const listeners = new Set<(status: DownloadStatus) => void>();
if (native?.addListener) {
  try {
    native.addListener('onDownload', (ev: any) => {
      const job = (ev?.job ?? null) as DownloadStatus | null;
      if (!job?.id) return;
      listeners.forEach((fn) => {
        try {
          fn(job);
        } catch {}
      });
    });
  } catch {}
}

export function nativeDownloadAvailable(): boolean {
  return Boolean(native?.startDownloads);
}

export function subscribeDownloadStatus(fn: (status: DownloadStatus) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function toNativePath(uriOrPath: string): string {
  if (!uriOrPath.startsWith('file://')) return uriOrPath;
  const raw = uriOrPath.slice('file://'.length);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function startNativeDownloads(
  jobs: DownloadJob[],
  meta: { title?: string; subtitle?: string; phase?: string } = {},
): Promise<DownloadStatus[]> {
  if (!native?.startDownloads) throw new Error('Native downloader tidak tersedia');
  const normalized = jobs.map((j) => ({ ...j, destination: toNativePath(j.destination) }));
  const res = await native.startDownloads(
    JSON.stringify({
      jobs: normalized,
      title: meta.title || 'NusaBay Download',
      subtitle: meta.subtitle || '',
      phase: meta.phase || 'downloading',
    }),
  );
  return res?.jobs || [];
}

export async function resumeNativeDownloads(ids?: string[]): Promise<DownloadStatus[]> {
  if (!native?.resumeDownloads) return [];
  const res = await native.resumeDownloads(JSON.stringify({ ids: ids || [] }));
  return res?.jobs || [];
}

export async function pauseNativeDownloads(ids?: string[]): Promise<DownloadStatus[]> {
  if (!native?.pauseDownloads) return [];
  const res = await native.pauseDownloads(JSON.stringify({ ids: ids || [] }));
  return res?.jobs || [];
}

export async function getNativeDownloads(): Promise<DownloadStatus[]> {
  if (!native?.getDownloads) return [];
  try {
    const res = await native.getDownloads();
    return res?.jobs || [];
  } catch {
    return [];
  }
}

export async function clearNativeDownloads(ids?: string[]): Promise<DownloadStatus[]> {
  if (!native?.clearDownloads) return [];
  const res = await native.clearDownloads(JSON.stringify({ ids: ids || [] }));
  return res?.jobs || [];
}

export function updateLiveActivity(payload: {
  phase?: string;
  title?: string;
  subtitle?: string;
  detail?: string;
  percent?: number;
}) {
  try {
    native?.updateLiveActivity?.(JSON.stringify(payload));
  } catch {}
}

export async function nativeDownloadSingle(
  job: DownloadJob,
  meta: { title?: string; subtitle?: string } = {},
  onStatus?: (s: DownloadStatus) => void,
): Promise<DownloadStatus> {
  if (!native?.startDownloads) throw new Error('Native downloader tidak tersedia');
  let latest: DownloadStatus | null = null;
  let settled = false;
  let resolveFn: ((s: DownloadStatus) => void) | null = null;
  let rejectFn: ((e: Error) => void) | null = null;
  const handle = (s: DownloadStatus) => {
    if (s.id !== job.id || settled) return;
    latest = s;
    onStatus?.(s);
    if (s.status === 'done') {
      settled = true;
      unsub();
      resolveFn?.(s);
    } else if (s.status === 'error') {
      settled = true;
      unsub();
      rejectFn?.(new Error(s.error || 'Download gagal'));
    }
  };
  const unsub = subscribeDownloadStatus(handle);
  const result = await startNativeDownloads([job], meta);
  const initial = result.find((s) => s.id === job.id);
  if (initial) handle(initial);
  if (settled && latest) return latest;
  return new Promise<DownloadStatus>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
    if (latest) handle(latest);
    const poll = async () => {
      if (settled) return;
      const jobs = await getNativeDownloads();
      const s = jobs.find((j) => j.id === job.id);
      if (s) {
        handle(s);
        if (settled) return;
      }
      setTimeout(poll, 500);
    };
    setTimeout(poll, 300);
  });
}
