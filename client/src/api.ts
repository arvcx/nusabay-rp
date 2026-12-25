export type Profile = {
  discord: string;
  username?: string;
  displayName?: string;
  name?: string;
  roles?: string[];
  membership?: string;
  avatar?: string | null;
  email?: string | null;
  guilds?: { id: string; name: string; icon?: string | null }[];
  discordTag?: string;
  guildId?: string;
  roleId?: string;
  roleVerified?: boolean;
};


export type Character = {
  id: number;
  slot: number;
  citizenid: string;
  name?: string;
  charinfo?: Record<string, any>;
  firstname?: string;
  lastname?: string;
  birthdate?: string;
  gender?: number;
  height?: number;
  nationality?: string;
  appearance?: Record<string, any>;
  job?: any;
  gang?: any;
  money?: { cash?: number; bank?: number; crypto?: number };
  position?: { x?: number; y?: number; z?: number };
  heading?: number;
  metadata?: Record<string, any>;
  phone?: string;
  xp?: number;
  level?: number;
  selected?: boolean;
  items?: any[];
  last_seen?: number;
};

export type CharactersData = {
  ok?: boolean;
  characters?: Character[];
  maxSlots?: number;
  selectedId?: number | null;
  character?: Character;
};

export type GameEvent = {
  id: number;
  name: string;
  source: number;
  target: number;
  payload: any;
  ts: number;
  important?: boolean;
};

export type EventsPoll = {
  ok?: boolean;
  events?: GameEvent[];
  cursor?: number;
  active?: boolean;
  session?: any;
  termination?: { message?: string; until?: number } | null;
  serverTime?: number;
};

export type UiFile = { path: string; bytes: number; sha256: string; url: string };
export type UiApp = { entry: string; overridden?: boolean; files?: UiFile[] };
export type UiManifest = {
  ok?: boolean;
  revision: string;
  apps: Record<string, UiApp>;
};

export type ModFile = { path: string; sha256?: string; bytes?: number; url: string };
export type ServerMod = {
  id: string;
  name: string;
  kind: string;
  version: string;
  enabled?: boolean;
  sha256?: string;
  bytes?: number;
  url?: string;
  meta?: Record<string, any>;
  files?: ModFile[];
  updatedAt?: number;
};

export type ModsManifest = {
  ok?: boolean;
  revision: string;
  count?: number;
  mods: ServerMod[];
  ui?: UiManifest;
  resourceRevision?: string;
  [key: string]: any;
};

export type QbPlayer = {
  citizenid?: string;
  cid?: number;
  name?: string;
  charinfo?: Record<string, any>;
  money?: { cash?: number; bank?: number; crypto?: number };
  job?: { name?: string; label?: string; grade?: { level?: number; name?: string; payment?: number }; onduty?: boolean };
  gang?: { name?: string; label?: string; grade?: { level?: number; name?: string } };
  items?: any[];
  metadata?: Record<string, any>;
  phone?: string;
  position?: { x?: number; y?: number; z?: number };
  xp?: number;
  level?: number;
  license?: string;
};

export type ResourcePack = {
  id: string;
  kind?: string;
  bytes: number;
  url: string;
  key: string;
  etag: string;
  sha256?: string;
  hidden?: boolean;
};

export type ResourceManifest = {
  revision: string;
  schema: number;
  urlTTLSeconds: number;
  packs: ResourcePack[];
};

export type PlayData = {
  id?: string;
  player?: string;
  ticket?: string;
  lease?: string;
  token?: string;
  version?: number;
  resourceRevision?: string;
  sessionCode?: string;
  profile?: Profile;
  qb?: QbPlayer;
  life?: any;
  progress?: any;
  character?: any;
  phone?: string;
  phoneNumber?: string;
  membership?: string;
  welcome?: string;
  /** Server-owned spawn identity (name only) and the resolved coordinates. */
  spawn?: string;
  spawnPoint?: { x: number; y: number; z: number; h: number };
  spawnLabel?: string;
  /** Enum slot (1...4) -> spawn name, for the engine's native picker. */
  spawnPickerMap?: Record<string, string>;
  /** Shared game room; absent when the server wants each phone to host its own. */
  p2pServer?: string;
  p2pPlayer?: string;
  p2pSecret?: string;
  /** Global UI theme document (colors / css / js / htmlOverrides). */
  theme?: Record<string, unknown>;
};

export type WelcomeData = { title?: string; message?: string; ok?: boolean; profile?: Profile };
export type LauncherVersionData = { version?: number; minimum?: number; latest?: number; ok?: boolean; required?: boolean; url?: string };
export type CityData = { ok?: boolean; weather?: string; time?: number; players?: number; maxPlayers?: number; announcements?: string[]; notifications?: string[]; mode?: string };
export type PhoneData = { ok?: boolean; messages?: any[]; contacts?: any[]; threads?: any[]; profile?: Profile };
export type TrainerData = { ok?: boolean; open?: boolean; options?: any[] };
export type PresenceData = { ok?: boolean; players?: any[]; online?: number; maxPlayers?: number; updated?: number };
export type LifeData = { ok?: boolean; down?: boolean; alive?: boolean; health?: number; armor?: number; revive?: boolean; hunger?: number; thirst?: number; qb?: QbPlayer };
export type ModsData = { ok?: boolean; count?: number; mods?: any[]; items?: any[]; [key: string]: any };

export type VipInfo = {
  active?: boolean;
  until?: number;
  tier?: string;
  plan?: string;
  daysLeft?: number;
  purchases?: number;
};

export type MembershipData = { active?: boolean; status?: string; until?: number; tier?: string; profile?: Profile; vip?: VipInfo };

export type StoreProduct = {
  id: string;
  name: string;
  description?: string;
  price: number;
  compareAtPrice?: number | null;
  currency?: string;
  kind?: string;
  durationDays?: number;
  badge?: string;
  features?: string[];
  active?: boolean;
  stock?: number | null;
  sort?: number;
};

export type StoreMeta = {
  storeName?: string;
  currency?: string;
  qrisEnabled?: boolean;
  qrisMode?: string;
  discordInvite?: string;
};

export type QrisPayment = {
  method?: string;
  status?: string;
  amount?: number;
  currency?: string;
  expiresAt?: number;
  qrPayload?: string;
  qrMatrix?: string[];
  qrImageUrl?: string;
  mode?: string;
  instructions?: string;
  checkoutUrl?: string;
  gateway?: Record<string, any> | null;
};

export type StoreOrder = {
  id: string;
  productId?: string;
  productName?: string;
  productKind?: string;
  durationDays?: number;
  discord?: string;
  buyerName?: string;
  currency?: string;
  originalAmount?: number;
  discount?: number;
  amount?: number;
  voucher?: string | null;
  status?: string;
  createdAt?: number;
  expiresAt?: number;
  paidAt?: number;
  granted?: boolean;
  payment?: QrisPayment | null;
  vip?: VipInfo;
};

export type VoucherCheck = {
  ok?: boolean;
  valid?: boolean;
  message?: string;
  code?: string;
  name?: string;
  type?: string;
  value?: number;
  expiresAt?: number | null;
  price?: number;
  discount?: number;
  finalPrice?: number;
};

export type GameDataFile = { path: string; url: string; bytes: number; sha256?: string };

export type GameDataManifest = {
  ok?: boolean;
  version?: number;
  label?: string;
  description?: string;
  estimatedBytes?: number;
  totalBytes?: number;
  fileCount?: number;
  requiredVip?: boolean;
  vip?: VipInfo;
  locked?: boolean;
  reason?: string;
  dest?: string;
  updatedAt?: number;
  available?: boolean;
  files?: GameDataFile[];
};

export class NusaApi {
  baseUrl: string;
  token = '';

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async request(
    path: string,
    method = 'POST',
    body?: any,
    auth = true,
    timeoutMs = 25000,
    extraHeaders?: Record<string, string>,
  ): Promise<any> {
    const headers: Record<string, string> = { Accept: 'application/json', ...(extraHeaders || {}) };
    if (method !== 'GET') headers['Content-Type'] = 'application/json';
    if (auth && this.token) headers.Authorization = `Bearer ${this.token}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
        signal: controller.signal,
      });
    } catch (e: any) {
      clearTimeout(timer);
      throw new Error(e?.name === 'AbortError' ? 'Server terlalu lama merespons. Coba lagi.' : 'Tidak bisa terhubung ke server. Periksa koneksi internetmu.');
    }
    clearTimeout(timer);
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      const msg = data?.error || data?.message || `Server menolak permintaan (kode ${res.status}). Coba lagi.`;
      throw new Error(String(msg));
    }
    return data;
  }

  serverInfo() {
    return this.request('/', 'GET', undefined, false);
  }

  storeProducts(): Promise<{ ok?: boolean; products: StoreProduct[]; meta: StoreMeta }> {
    return this.request('/api/store/products', 'GET', undefined, false);
  }

  storeMe(): Promise<{ ok?: boolean; vip: VipInfo; orders: StoreOrder[]; profile?: Profile }> {
    return this.request('/api/store/me', 'GET');
  }

  storeOrders(): Promise<{ ok?: boolean; orders: StoreOrder[] }> {
    return this.request('/api/store/orders', 'GET');
  }

  getOrder(id: string): Promise<{ ok?: boolean; order: StoreOrder }> {
    return this.request(`/api/store/orders/${encodeURIComponent(id)}`, 'GET');
  }

  checkVoucher(code: string, productId: string): Promise<VoucherCheck> {
    return this.request('/api/store/voucher/check', 'POST', { code, productId });
  }

  createOrder(productId: string, voucherCode = ''): Promise<{ ok?: boolean; order: StoreOrder }> {
    return this.request('/api/store/orders', 'POST', { productId, voucherCode });
  }

  gameDataManifest(auth = true): Promise<GameDataManifest> {
    return this.request('/api/game-data/manifest', 'GET', undefined, auth);
  }

  adminRequest(path: string, method = 'GET', body?: any, adminToken = '') {
    const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (adminToken) headers['X-Admin-Token'] = adminToken;
    return fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    }).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`);
      return d;
    });
  }

  async logs(): Promise<string> {
    const res = await fetch(`${this.baseUrl}/nusabay.log`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  }

  startLogin() {
    return this.request('/start', 'POST', {}, false);
  }

  exchange(code: string, verifier: string, name?: string) {
    return this.request('/exchange', 'POST', { code, verifier, name }, false);
  }

  discordExchange(code: string, codeVerifier: string, redirectUri: string, clientId = '') {
    return this.request('/api/game-account/discord/exchange', 'POST', { code, codeVerifier, redirectUri, clientId }, false);
  }

  discordVerify(accessToken: string) {
    return this.request('/api/game-account/discord/verify', 'POST', { accessToken }, false);
  }

  discordConfig() {
    return this.request('/api/game-account/discord/config', 'GET', undefined, false);
  }

  logout() {
    return this.request('/api/game-account/logout', 'POST', {});
  }

  welcome(): Promise<WelcomeData> {
    return this.request('/api/game-account/welcome', 'GET');
  }

  membership(): Promise<MembershipData> {
    return this.request('/api/game-account/membership', 'GET');
  }

  launcherVersion(): Promise<LauncherVersionData> {
    return this.request('/api/game-account/launcher-version', 'GET');
  }

  accountName() {
    return this.request('/api/game-account/account-name', 'GET');
  }

  resources(): Promise<ResourceManifest> {
    return this.request('/api/game-account/resources', 'GET');
  }

  play(body: any = {}): Promise<PlayData> {
    return this.request('/api/game-account/play', 'POST', body);
  }

  session(body: any = {}) {
    return this.request('/api/game-account/session', 'POST', body);
  }

  city(): Promise<CityData> {
    return this.request('/api/game-account/city', 'GET');
  }

  phone(): Promise<PhoneData> {
    return this.request('/api/game-account/phone', 'GET');
  }

  trainer(): Promise<TrainerData> {
    return this.request('/api/game-account/trainer', 'GET');
  }

  presence(): Promise<PresenceData> {
    return this.request('/api/game-account/presence', 'GET');
  }

  progress(body: any = {}) {
    return this.request('/api/game-account/progress', 'POST', body, true, 25000,
      body?.lease ? { 'X-Session-Lease': body.lease } : undefined);
  }

  life(lease: string): Promise<LifeData> {
    return this.request('/api/game-account/life', 'GET', undefined, true, 25000,
      { 'X-Session-Lease': lease });
  }

  mods(): Promise<ModsData> {
    return this.request('/api/game-account/mods', 'GET');
  }

  qbPlayer() {
    return this.request('/api/game-account/qb', 'GET');
  }

  setJob(job: string, grade = 0) {
    return this.request('/api/game-account/job', 'POST', { job, grade });
  }

  setMoney(money: any) {
    return this.request('/api/game-account/money', 'POST', money);
  }


  characters(): Promise<CharactersData> {
    return this.request('/api/game-account/characters', 'GET');
  }

  createCharacter(data: any): Promise<CharactersData> {
    return this.request('/api/game-account/characters', 'POST', data);
  }

  selectCharacter(id: number): Promise<CharactersData> {
    return this.request(`/api/game-account/characters/${encodeURIComponent(String(id))}/select`, 'POST', {});
  }

  deleteCharacter(id: number, confirm = ''): Promise<CharactersData> {
    return this.request(`/api/game-account/characters/${encodeURIComponent(String(id))}`, 'DELETE', { confirm });
  }

  pollEvents(lease: string, after: number, wait = 0, token = ''): Promise<EventsPoll> {
    const q = `?lease=${encodeURIComponent(lease)}&after=${Math.max(0, Math.floor(after || 0))}&wait=${Math.max(0, Math.min(20, wait || 0))}`;
    return this.request(`/api/game-account/events${q}`, 'GET', undefined, true, 28000, token ? { 'X-Session-Lease': lease, 'X-Session-Token': token } : { 'X-Session-Lease': lease });
  }

  postEvent(lease: string, name: string, payload: any = {}, ticket = ''): Promise<any> {
    const header: Record<string, string> = { 'X-Session-Lease': lease };
    if (ticket) header['X-Session-Ticket'] = ticket;
    return this.request('/api/game-account/events', 'POST', { lease, name, payload, nonce: `${Date.now()}-${Math.random().toString(36).slice(2)}`, ticket }, true, 25000, header);
  }

  action(lease: string, action: string, payload: any = {}, ticket = ''): Promise<any> {
    const header: Record<string, string> = { 'X-Session-Lease': lease };
    if (ticket) header['X-Session-Ticket'] = ticket;
    return this.request('/api/game-account/action', 'POST', { lease, action, ticket, ...payload }, true, 25000, header);
  }

  heartbeat(lease: string): Promise<any> {
    return this.request('/api/game-account/heartbeat', 'POST', { lease }, true, 15000, { 'X-Session-Lease': lease });
  }

  command(text: string, lease: string): Promise<any> {
    return this.request('/api/game-account/command', 'POST', { lease, text }, true, 20000, { 'X-Session-Lease': lease });
  }

  voiceState(lease: string): Promise<any> {
    return this.request(`/api/game-account/voice?lease=${encodeURIComponent(lease)}`, 'GET', undefined, true, 15000, { 'X-Session-Lease': lease });
  }

  voiceRegister(lease: string, ticket = ''): Promise<any> {
    const header: Record<string, string> = { 'X-Session-Lease': lease };
    if (ticket) header['X-Session-Ticket'] = ticket;
    return this.request('/api/game-account/voice/register', 'POST', { lease, ticket }, true, 15000, header);
  }

  uiManifest(): Promise<UiManifest> {
    return this.request('/api/game-account/ui', 'GET', undefined, false);
  }

  modsManifest(): Promise<ModsManifest> {
    return this.request('/api/game-account/mods', 'GET', undefined, false);
  }

  sendLog(event: string, values: any = {}) {
    return this.request(
      '/log/v1',
      'POST',
      { event, values, mode: 'NusaBay Client', kind: 'log', at: Math.floor(Date.now() / 1000) },
      false,
    );
  }

  sendIssue(body: any) {
    return this.request('/issue/v1', 'POST', body, false);
  }
}
