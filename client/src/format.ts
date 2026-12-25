export function money(value: unknown): string {
  return `$${Math.round(Number(value) || 0).toLocaleString('id-ID')}`;
}

export function rupiah(value: unknown): string {
  return `Rp${Math.max(0, Math.round(Number(value) || 0)).toLocaleString('id-ID')}`;
}

export function bytes(value: unknown): string {
  const n = Math.max(0, Number(value) || 0);
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(1).replace('.', ',')} GB`;
  if (n >= 1048576) return `${Math.round(n / 1048576)} MB`;
  return `${Math.max(n > 0 ? 1 : 0, Math.round(n / 1024))} KB`;
}

/** Server timestamps are in seconds. */
export function date(seconds: unknown): string {
  const n = Number(seconds) || 0;
  return n ? new Date(n * 1000).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
}

export function dateTime(seconds: unknown): string {
  const n = Number(seconds) || 0;
  return n ? new Date(n * 1000).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
}
