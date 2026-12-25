import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[b0 >> 2];
    out += B64[((b0 & 3) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += B64[((b1 & 15) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) out += B64[b2 & 63];
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64ToBase64Url(s: string): string {
  return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function makePkce() {
  const verifier = base64Url(Crypto.getRandomBytes(48));
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    verifier,
    { encoding: Crypto.CryptoEncoding.BASE64 },
  );
  return { verifier, challenge: base64ToBase64Url(digest), state: Crypto.randomUUID().replace(/-/g, '') };
}

export function parseQuery(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const q = url.includes('?') ? url.slice(url.indexOf('?') + 1).split('#')[0] : '';
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = decodeURIComponent((i >= 0 ? part.slice(0, i) : part).replace(/\+/g, ' '));
    const v = i >= 0 ? decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' ')) : '';
    out[k] = v;
  }
  return out;
}

export function discordAuthorizeUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
  guildId?: string;
}): string {
  const q = {
    client_id: opts.clientId.trim(),
    redirect_uri: opts.redirectUri.trim(),
    response_type: 'code',
    scope: 'identify email guilds guilds.members.read',
    state: opts.state,
    code_challenge: opts.challenge,
    code_challenge_method: 'S256',
    prompt: 'consent',
  };
  const query = Object.entries(q)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return `https://discord.com/oauth2/authorize?${query}`;
}

export type DiscordAuthResult =
  | { ok: true; code: string; state: string; redirectUri: string; verifier: string }
  | { ok: false; cancelled?: boolean; error: string };

export async function runDiscordAuth(opts: {
  clientId: string;
  redirectUri: string;
  callbackUrl?: string;
}): Promise<DiscordAuthResult> {
  const redirectUri = opts.redirectUri.trim();
  const callbackUrl = opts.callbackUrl || 'nusabay://oauth';
  if (!opts.clientId.trim()) return { ok: false, error: 'Login Discord sedang tidak tersedia di server.' };
  const pkce = await makePkce();
  const url = discordAuthorizeUrl({
    clientId: opts.clientId,
    redirectUri,
    state: pkce.state,
    challenge: pkce.challenge,
  });
  try {
    const result = await WebBrowser.openAuthSessionAsync(url, callbackUrl, {
      showInRecents: true,
      preferEphemeralSession: false,
    });
    if (result.type === 'cancel' || result.type === 'dismiss') {
      return { ok: false, cancelled: true, error: 'Login Discord dibatalkan.' };
    }
    if (result.type !== 'success') return { ok: false, error: `Login gagal: ${result.type}` };
    const parsed = parseQuery(result.url);
    const err = parsed.error;
    if (err) {
      return {
        ok: false,
        error: parsed.error_description || err,
      };
    }
    const code = parsed.code;
    const state = parsed.state || '';
    if (!code) return { ok: false, error: 'Discord tidak menyelesaikan login. Coba lagi.' };
    if (state && state !== pkce.state) return { ok: false, error: 'Login ini sudah kedaluwarsa. Coba lagi.' };
    return { ok: true, code, state, redirectUri, verifier: pkce.verifier };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}
