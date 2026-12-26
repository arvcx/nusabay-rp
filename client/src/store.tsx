import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState as RNAppState } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import {
  NusaApi,
  type Character,
  type CityData,
  type GameEvent,
  type GameDataManifest,
  type LauncherVersionData,
  type LifeData,
  type MembershipData,
  type ModsData,
  type PhoneData,
  type PlayData,
  type PresenceData,
  type Profile,
  type QbPlayer,
  type ResourceManifest,
  type StoreMeta,
  type StoreOrder,
  type StoreProduct,
  type TrainerData,
  type VipInfo,
  type VoucherCheck,
  type WelcomeData,
} from './api';
import { runDiscordAuth } from './discord';
import {
  aggregateGameJobs,
  buildGameJobs,
  GAME_JOB_PREFIX,
  gameDataFile,
  inspectGameData,
  isGameJobId,
  loadGameDataState,
  saveGameDataState,
  type GameDataCheck,
} from './gamedata';
import {
  clearNativeDownloads,
  getNativeDownloads,
  nativeDownloadAvailable,
  pauseNativeDownloads,
  resumeNativeDownloads,
  startNativeDownloads,
  subscribeDownloadStatus,
  updateLiveActivity,
  type DownloadStatus,
} from './downloader';
import { importManualResources as installManualResources, installManifest, loadResourceState, syncServerContent, type InstallProgress, type ResourceState } from './resources';
import {
  EMPTY_ROUTING,
  drainEngineEvents,
  eventText,
  forwardEventToEngine,
  gameBus,
  nextVoiceMode,
  normalizeRouting,
  type RadioState,
  type VoiceMode,
  type VoiceRouting,
} from './game';
import {
  creatorOpen,
  creatorWasOpened,
  creatorRead,
  creatorWrite,
  engineChatClose,
  engineChatCompose,
  engineChatPush,
  DEFAULTS,
  engineSpawnPicker,
  loadSettings,
  macportIni,
  resetSettings as resetStoredSettings,
  saveSettings as persistSettings,
  type ChatLine,
  type Settings,
} from './settings';
import { clearVoiceTx, setVoiceTx, startVoiceAudio, stopVoiceAudio } from './voiceAudio';

const ACCOUNT_KEY = 'nusabay.client.account.v1';

type Account = { token: string; profile: Profile };

export type LocalLog = { at: number; event: string; text: string };

// Server-driven notice rendered by the iOS UI. The server only sends content;
// the client owns placement, animation and lifetime.
export type GameNotice = {
  id: string;
  title: string;
  text: string;
  kind: string;
  icon: string;
  at: number;
  duration: number;
};

export type UpdateCheck = {
  resourceNeeded: boolean;
  gameDataNeeded: boolean;
  needed: boolean;
  resourceReady: boolean;
  gameDataReady: boolean;
  reasons: string[];
  checkedAt: number;
};

export type GameDownloadState = {
  active: boolean;
  paused: boolean;
  error: string;
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  doneCount: number;
  totalCount: number;
  currentDetail: string;
};

type AppState = {
  settings: Settings | null;
  token: string;
  profile: Profile | null;
  qb: QbPlayer | null;
  play: PlayData | null;
  characters: Character[];
  charactersLoading: boolean;
  selectedCharacterId: number | null;
  isAdmin: boolean;
  voiceRouting: VoiceRouting;
  radioState: RadioState;
  world: any;
  vehicles: Record<string, any>;
  contentProgress: string;
  server: any;
  /** False until the first status request answered or failed. */
  serverChecked: boolean;
  welcome: WelcomeData | null;
  membership: MembershipData | null;
  version: LauncherVersionData | null;
  accountName: string;
  city: CityData | null;
  phone: PhoneData | null;
  trainer: TrainerData | null;
  presence: PresenceData | null;
  life: LifeData | null;
  mods: ModsData | null;
  discordConfig: {
    clientId?: string;
    guildId?: string;
    inviteUrl?: string;
    redirectUri?: string;
    roleId?: string;
    roleName?: string;
    configured?: boolean;
  } | null;
  effectiveDiscordClientId: string;
  effectiveDiscordRedirectUri: string;
  resources: ResourceManifest | null;
  resourceState: ResourceState | null;
  resourceProgress: string;
  download: InstallProgress | null;
  updateCheck: UpdateCheck;
  updateChecking: boolean;
  storeProducts: StoreProduct[];
  storeMeta: StoreMeta | null;
  vip: VipInfo | null;
  vipActive: boolean;
  orders: StoreOrder[];
  storeLoading: boolean;
  gameData: GameDataManifest | null;
  gameCheck: GameDataCheck | null;
  gameDownload: GameDownloadState;
  gameJobs: DownloadStatus[];
  nativeDownloads: boolean;
  effectiveDiscordInvite: string;
  refreshStore: () => Promise<void>;
  refreshVip: () => Promise<void>;
  refreshGameData: () => Promise<GameDataManifest | null>;
  checkUpdates: () => Promise<UpdateCheck>;
  createStoreOrder: (productId: string, voucherCode?: string) => Promise<StoreOrder>;
  checkStoreVoucher: (code: string, productId: string) => Promise<VoucherCheck>;
  pollOrder: (orderId: string) => Promise<StoreOrder | null>;
  startGameDataDownload: () => Promise<boolean>;
  pauseGameDownload: () => Promise<void>;
  resumeGameDownload: () => Promise<void>;
  cancelGameDownload: () => Promise<void>;
  busy: boolean;
  error: string;
  localLogs: LocalLog[];
  notices: GameNotice[];
  dismissNotice: (id: string) => void;
  setError: (s: string) => void;
  updateSettings: (s: Settings) => Promise<void>;
  resetSettings: () => Promise<void>;
  login: () => Promise<void>;
  loginWithDiscord: () => Promise<void>;
  loginWithServer: () => Promise<void>;
  connect: (characterId?: number) => Promise<PlayData | null>;
  loadCharacters: () => Promise<Character[]>;
  createCharacter: (data: any) => Promise<Character | null>;
  selectCharacter: (id: number) => Promise<boolean>;
  deleteCharacter: (id: number, confirm?: string) => Promise<boolean>;
  syncContent: (force?: boolean) => Promise<void>;
  gameAction: (action: string, payload?: Record<string, any>) => Promise<any>;
  /** True once this character has saved its first-spawn creator looks. */
  creatorDone: boolean;
  /** Open the in-engine freemode creator (heritage, face, hair, overlays). */
  openCreator: () => Promise<{ ok: boolean; detail: string }>;
  /** Open the native spawn picker and commit the choice via `spawn.set`. */
  changeSpawn: () => Promise<{ ok: boolean; spawn?: string; cancelled?: boolean; error?: string }>;
  /** Raise the native chat composer, submit the line, echo it into the log. */
  sendChat: (placeholder?: string) => Promise<{ ok: boolean; text?: string; cancelled?: boolean; error?: string }>;
  /** Dismiss the native chat composer (another screen took focus). */
  closeChat: () => void;
  postGameEvent: (name: string, payload?: any) => Promise<any>;
  refreshVoice: () => Promise<void>;
  setVoiceMode: (mode: VoiceMode) => Promise<void>;
  cycleVoiceMode: () => Promise<void>;
  setVoiceTalking: (talking: boolean, ptt?: boolean) => Promise<void>;
  joinRadio: (target: { channel?: number; mhz?: number }) => Promise<any>;
  leaveRadio: () => Promise<any>;
  radioPower: (powered: boolean) => Promise<any>;
  radioPtt: (down: boolean) => Promise<any>;
  radioCommand: (action: string, payload?: Record<string, any>) => Promise<any>;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  installResources: (force?: boolean) => Promise<ResourceState | null>;
  importManualResources: () => Promise<ResourceState | null>;
  /** These three resolve true only when the server accepted the request. */
  saveMoney: (money: { cash?: number; bank?: number; crypto?: number }) => Promise<boolean>;
  saveJob: (job: string, grade?: number) => Promise<boolean>;
  syncProgress: (patch?: any) => Promise<void>;
  sendIssue: (title: string, body: string) => Promise<boolean>;
  logLocal: (event: string, text: string) => void;
  api: NusaApi | null;
  ini: string;
  xml: string;
};

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [token, setToken] = useState('');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [qb, setQb] = useState<QbPlayer | null>(null);
  const [play, setPlay] = useState<PlayData | null>(null);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [charactersLoading, setCharactersLoading] = useState(false);
  const [selectedCharacterId, setSelectedCharacterId] = useState<number | null>(null);
  const [voiceRouting, setVoiceRouting] = useState<VoiceRouting>(EMPTY_ROUTING);
  const [world, setWorld] = useState<any>(null);
  const [vehicles, setVehicles] = useState<Record<string, any>>({});
  const [contentProgress, setContentProgress] = useState('');
  const [server, setServer] = useState<any>(null);
  const [serverChecked, setServerChecked] = useState(false);
  const [welcome, setWelcome] = useState<WelcomeData | null>(null);
  const [membership, setMembership] = useState<MembershipData | null>(null);
  const [version, setVersion] = useState<LauncherVersionData | null>(null);
  const [accountName, setAccountName] = useState('');
  const [city, setCity] = useState<CityData | null>(null);
  const [phone, setPhone] = useState<PhoneData | null>(null);
  const [trainer, setTrainer] = useState<TrainerData | null>(null);
  const [presence, setPresence] = useState<PresenceData | null>(null);
  const [life, setLife] = useState<LifeData | null>(null);
  const [mods, setMods] = useState<ModsData | null>(null);
  const [discordConfig, setDiscordConfig] = useState<AppState['discordConfig']>(null);
  const [resources, setResources] = useState<ResourceManifest | null>(null);
  const [resourceState, setResourceState] = useState<ResourceState | null>(null);
  const [resourceProgress, setResourceProgress] = useState('');
  const [download, setDownload] = useState<InstallProgress | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [storeProducts, setStoreProducts] = useState<StoreProduct[]>([]);
  const [storeMeta, setStoreMeta] = useState<StoreMeta | null>(null);
  const [vip, setVip] = useState<VipInfo | null>(null);
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [storeLoading, setStoreLoading] = useState(false);
  const [gameData, setGameData] = useState<GameDataManifest | null>(null);
  const [gameCheck, setGameCheck] = useState<GameDataCheck | null>(null);
  const [gameJobs, setGameJobs] = useState<DownloadStatus[]>([]);
  const [fallbackGame, setFallbackGame] = useState<GameDownloadState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [localLogs, setLocalLogs] = useState<LocalLog[]>([]);
  const [notices, setNotices] = useState<GameNotice[]>([]);
  const noticeTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const tokenRef = useRef('');
  const playRef = useRef<PlayData | null>(null);
  const qbRef = useRef<QbPlayer | null>(null);
  const pollCursorRef = useRef<{ lease: string; cursor: number }>({ lease: '', cursor: 0 });
  const gameDataRef = useRef<GameDataManifest | null>(null);
  const gameJobsRef = useRef<DownloadStatus[]>([]);
  const gameFinalizedRef = useRef('');
  const resourceStateRef = useRef<ResourceState | null>(null);
  const [updateCheck, setUpdateCheck] = useState<UpdateCheck>({
    resourceNeeded: false,
    gameDataNeeded: false,
    needed: false,
    resourceReady: false,
    gameDataReady: false,
    reasons: [],
    checkedAt: 0,
  });

  const apiBase = settings?.apiBase || '';
  const api = useMemo(() => (apiBase ? new NusaApi(apiBase) : null), [apiBase]);
  useEffect(() => {
    if (api) api.baseUrl = apiBase.replace(/\/+$/, '');
  }, [api, apiBase]);
  useEffect(() => {
    tokenRef.current = token;
    if (api) api.token = token;
  }, [api, token]);
  useEffect(() => {
    playRef.current = play;
  }, [play]);
  useEffect(() => {
    qbRef.current = qb;
  }, [qb]);

  const logLocal = useCallback((event: string, text: string) => {
    setLocalLogs((prev) => [{ at: Date.now(), event, text }, ...prev].slice(0, 200));
  }, []);

  const dismissNotice = useCallback((id: string) => {
    const timer = noticeTimers.current[id];
    if (timer) {
      clearTimeout(timer);
      delete noticeTimers.current[id];
    }
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const pushNotice = useCallback((p: any, fallbackId?: number | string) => {
    const text = String(p?.text ?? p?.message ?? p?.body ?? '').trim();
    const title = String(p?.title ?? p?.heading ?? '').trim();
    if (!text && !title) return;
    const kind = String(p?.kind ?? p?.type ?? 'primary').toLowerCase();
    const rawDuration = Number(p?.duration ?? p?.length ?? 0);
    const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.min(30000, rawDuration) : 4200;
    const id = String(p?.id ?? fallbackId ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const notice: GameNotice = {
      id,
      title,
      text,
      kind,
      icon: String(p?.icon ?? ''),
      at: Date.now(),
      duration,
    };
    setNotices((prev) => {
      if (prev.some((n) => n.id === id)) return prev;
      // Announcements can arrive as both nusabay:announce and
      // nusabay:notification; do not stack the same text twice.
      if (prev.some((n) => n.text === notice.text && Math.abs(n.at - notice.at) < 900)) return prev;
      return [...prev, notice].slice(-4);
    });
    const old = noticeTimers.current[id];
    if (old) clearTimeout(old);
    noticeTimers.current[id] = setTimeout(() => {
      delete noticeTimers.current[id];
      setNotices((prev) => prev.filter((n) => n.id !== id));
    }, duration);
  }, []);

  useEffect(
    () => () => {
      for (const timer of Object.values(noticeTimers.current)) clearTimeout(timer);
      noticeTimers.current = {};
    },
    [],
  );

  const syncGameJobs = useCallback((all: DownloadStatus[]) => {
    const gd = all.filter((j) => isGameJobId(j.id));
    setGameJobs(gd);
    gameJobsRef.current = gd;
  }, []);

  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      setSettings(s);
      try {
        const raw = await AsyncStorage.getItem(ACCOUNT_KEY);
        if (raw) {
          const a: Account = JSON.parse(raw);
          if (a?.token) {
            tokenRef.current = a.token;
            setToken(a.token);
            setProfile(a.profile || null);
          }
        }
      } catch {}
      try {
        const rs = await loadResourceState();
        resourceStateRef.current = rs;
        setResourceState(rs);
      } catch {}
      try {
        await loadGameDataState();
        setGameCheck(await inspectGameData(null));
      } catch {}
    })();
  }, []);

  const saveAccount = async (a: Account | null) => {
    if (!a) await AsyncStorage.removeItem(ACCOUNT_KEY);
    else await AsyncStorage.setItem(ACCOUNT_KEY, JSON.stringify(a));
  };

  const updateSettings = useCallback(
    async (s: Settings) => {
      setSettings(s);
      await persistSettings(s);
    },
    [],
  );

  const resetSettings = useCallback(async () => {
    const s = await resetStoredSettings();
    setSettings(s);
  }, []);

  const applyAccount = useCallback(async (ex: any) => {
    const tok = String(ex?.token || '');
    if (!tok) throw new Error('Server tidak mengirim token login.');
    if (api) api.token = tok;
    tokenRef.current = tok;
    setToken(tok);
    setProfile(ex.profile || null);
    await saveAccount({ token: tok, profile: ex.profile || { discord: '' } });
    logLocal('login', `Login ${ex?.profile?.displayName || ex?.profile?.username || 'akun'} berhasil`);
  }, [api, logLocal]);

  const setGameManifest = useCallback(async (man: GameDataManifest | null) => {
    gameDataRef.current = man;
    setGameData(man);
    const check = await inspectGameData(man);
    setGameCheck(check);
    return check;
  }, []);

  const checkUpdates = useCallback(async (): Promise<UpdateCheck> => {
    setUpdateChecking(true);
    try {
      let man = gameDataRef.current;
      if (api) {
        try {
          man = await api.gameDataManifest(Boolean(tokenRef.current));
        } catch {}
      }
      const check = await setGameManifest(man);
      const currentResource = await loadResourceState();
      setResourceState(currentResource);
      await refreshStore();
      const resourceReady = Boolean(
        resources &&
          currentResource &&
          currentResource.revision === resources.revision &&
          (currentResource.packs?.length || 0) > 0,
      );
      const reasons: string[] = [];
      if (!resourceReady) reasons.push('resource');
      if (!check.ready) reasons.push('game-data');
      const result: UpdateCheck = {
        resourceNeeded: !resourceReady,
        gameDataNeeded: !check.ready,
        needed: !resourceReady || !check.ready,
        resourceReady,
        gameDataReady: check.ready,
        reasons,
        checkedAt: Date.now(),
      };
      setUpdateCheck(result);
      return result;
    } finally {
      setUpdateChecking(false);
    }
  }, [api, resources, setGameManifest]);

  const refreshStore = useCallback(async () => {
    if (!api) return;
    setStoreLoading(true);
    try {
      const [productsRes, meRes] = await Promise.allSettled([
        api.storeProducts(),
        tokenRef.current ? api.storeMe() : Promise.resolve(null),
      ]);
      if (productsRes.status === 'fulfilled' && productsRes.value) {
        setStoreProducts(productsRes.value.products || []);
        setStoreMeta(productsRes.value.meta || null);
      }
      if (meRes.status === 'fulfilled' && meRes.value) {
        setVip(meRes.value.vip || null);
        setOrders(meRes.value.orders || []);
      }
    } finally {
      setStoreLoading(false);
    }
  }, [api]);

  const refreshVip = useCallback(async () => {
    if (!api || !tokenRef.current) return;
    try {
      const me = await api.storeMe();
      setVip(me.vip || null);
      setOrders(me.orders || []);
    } catch {}
  }, [api]);

  const refreshGameData = useCallback(async () => {
    if (!api) return null;
    try {
      const man = await api.gameDataManifest(Boolean(tokenRef.current));
      await setGameManifest(man);
      const jobs = await getNativeDownloads();
      if (jobs.length) syncGameJobs(jobs);
      return man;
    } catch (e: any) {
      setError(e?.message || 'Gagal membaca data game');
      return null;
    }
  }, [api, setGameManifest]);

  const createStoreOrder = useCallback(
    async (productId: string, voucherCode = '') => {
      if (!api) throw new Error('Server belum siap');
      if (!tokenRef.current) throw new Error('Login dulu untuk membeli VIP');
      const res = await api.createOrder(productId, voucherCode);
      if (!res?.order) throw new Error('Order tidak valid');
      setOrders((prev) => [res.order!, ...prev.filter((o) => o.id !== res.order!.id)]);
      logLocal('store', `Order ${res.order.id} dibuat · Rp${Number(res.order.amount || 0).toLocaleString('id-ID')}`);
      return res.order;
    },
    [api, logLocal],
  );

  const checkStoreVoucher = useCallback(
    async (code: string, productId: string) => {
      if (!api) throw new Error('Server belum siap');
      return api.checkVoucher(code, productId);
    },
    [api],
  );

  const pollOrder = useCallback(
    async (orderId: string) => {
      if (!api) return null;
      try {
        const res = await api.getOrder(orderId);
        const order = res?.order || null;
        if (order) {
          setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
          if (order.status === 'paid') {
            await refreshVip();
            await refreshGameData();
            logLocal('store', `Pembayaran ${order.id} lunas · VIP aktif`);
          }
        }
        return order;
      } catch {
        return null;
      }
    },
    [api, refreshVip, refreshGameData, logLocal],
  );

  const refresh = useCallback(async () => {
    if (!api) return;
    setError('');
    try {
      const calls = await Promise.allSettled([
        api.serverInfo(),
        api.resources(),
        api.launcherVersion(),
        tokenRef.current ? api.accountName() : Promise.resolve(null),
        tokenRef.current ? api.membership() : Promise.resolve(null),
        tokenRef.current ? api.welcome() : Promise.resolve(null),
        tokenRef.current ? api.qbPlayer() : Promise.resolve(null),
        tokenRef.current ? api.city() : Promise.resolve(null),
        tokenRef.current ? api.phone() : Promise.resolve(null),
        tokenRef.current ? api.trainer() : Promise.resolve(null),
        tokenRef.current ? api.presence() : Promise.resolve(null),
        tokenRef.current && playRef.current?.lease ? api.life(playRef.current.lease) : Promise.resolve(null),
        tokenRef.current ? api.mods() : Promise.resolve(null),
        api.discordConfig(),
        api.storeProducts(),
        tokenRef.current ? api.storeMe() : Promise.resolve(null),
        api.gameDataManifest(Boolean(tokenRef.current)),
        tokenRef.current ? api.characters() : Promise.resolve(null),
      ]);
      const val = (i: number) => {
        const c = calls[i];
        return c.status === 'fulfilled' ? (c as PromiseFulfilledResult<any>).value : null;
      };
      setServer(val(0));
      setServerChecked(true);
      if (val(1)) setResources(val(1));
      if (val(2)) setVersion(val(2));
      if (val(3)?.name) setAccountName(val(3).name);
      if (val(4)) {
        setMembership(val(4));
        if (val(4).profile) setProfile(val(4).profile);
      }
      if (val(5)) setWelcome(val(5));
      if (val(6)?.qb) setQb(val(6).qb);
      if (val(7)) setCity(val(7));
      if (val(8)) setPhone(val(8));
      if (val(9)) setTrainer(val(9));
      if (val(10)) setPresence(val(10));
      if (val(11)) {
        setLife(val(11));
        if (val(11)?.qb) setQb(val(11).qb);
      }
      if (val(12)) setMods(val(12));
      if (val(13)) setDiscordConfig(val(13));
      if (val(14)) {
        setStoreProducts(val(14).products || []);
        setStoreMeta(val(14).meta || null);
      }
      if (val(15)) {
        setVip(val(15).vip || null);
        setOrders(val(15).orders || []);
      }
      if (val(17)?.characters) {
        const list = val(17).characters as Character[];
        setCharacters(list);
        const sel = val(17).selectedId ?? list.find((c) => c.selected)?.id ?? list[0]?.id ?? null;
        if (sel) setSelectedCharacterId(sel);
      }
      if (val(16)) {
        const check = await setGameManifest(val(16));
        const resourceReady = Boolean(
          val(1) &&
            resourceStateRef.current &&
            resourceStateRef.current.revision === val(1).revision &&
            (resourceStateRef.current.packs?.length || 0) > 0,
        );
        const reasons: string[] = [];
        if (!resourceReady) reasons.push('resource');
        if (!check.ready) reasons.push('game-data');
        setUpdateCheck({
          resourceNeeded: !resourceReady,
          gameDataNeeded: !check.ready,
          needed: !resourceReady || !check.ready,
          resourceReady,
          gameDataReady: check.ready,
          reasons,
          checkedAt: Date.now(),
        });
      }
    } catch (e: any) {
      setError(e?.message || 'Gagal membaca data');
    }
  }, [api, setGameManifest]);

  useEffect(() => {
    if (!api) return;
    refresh();
  }, [api, refresh]);

  const hadToken = useRef(false);
  useEffect(() => {
    if (api && token && !hadToken.current) {
      hadToken.current = true;
      refresh();
    }
    if (!token) hadToken.current = false;
  }, [api, token, refresh]);

  // The Discord app belongs to the server. Values an older build saved on the
  // phone are ignored, otherwise one stale ID would lock that player out.
  const effClientId = discordConfig?.clientId?.trim() || '';
  const effRedirect = discordConfig?.redirectUri?.trim() || DEFAULTS.discordRedirectUri;

  const loginWithServer = useCallback(async () => {
    setError('Login wajib memakai Discord NusaBay dan memiliki role warga.');
  }, []);

  /** Runs the Discord login. False when it was cancelled or refused. */
  const authorize = useCallback(async (): Promise<boolean> => {
    if (!api) return false;
    let clientId = effClientId;
    let redirectUri = effRedirect;
    if (!clientId) {
      // First launch without a connection: the config was never loaded.
      const cfg = await api.discordConfig();
      setDiscordConfig(cfg);
      clientId = String(cfg?.clientId || '').trim();
      redirectUri = String(cfg?.redirectUri || '').trim() || DEFAULTS.discordRedirectUri;
    }
    if (!clientId) {
      setError('Login Discord sedang tidak tersedia di server. Coba lagi nanti.');
      return false;
    }
    const res = await runDiscordAuth({ clientId, redirectUri });
    if (!res.ok) {
      if (!res.cancelled) setError(res.error);
      return false;
    }
    const ex = await api.discordExchange(res.code, res.verifier, res.redirectUri, clientId);
    await applyAccount(ex);
    return true;
  }, [api, effClientId, effRedirect, applyAccount]);

  const loginWithDiscord = useCallback(async () => {
    if (!api || !settings) return;
    setBusy(true);
    setError('');
    try {
      if (await authorize()) await refresh();
    } catch (e: any) {
      setError(e?.message || 'Login Discord gagal');
      logLocal('discord-error', e?.message || String(e));
    } finally {
      setBusy(false);
    }
  }, [api, settings, authorize, refresh, logLocal]);

  const login = useCallback(async () => {
    await loginWithDiscord();
  }, [loginWithDiscord]);

  const installResources = useCallback(
    async (force = false) => {
      if (!api) return null;
      setBusy(true);
      setError('');
      try {
        const man = await api.resources();
        setResources(man);
        const current = await loadResourceState();
        resourceStateRef.current = current;
        if (!force && current?.revision === man.revision && (current.packs?.length || 0) > 0) {
          setResourceState(current);
          setUpdateCheck((prev) => {
            const gameReady = Boolean(gameCheck?.ready);
            return {
              ...prev,
              resourceNeeded: false,
              gameDataNeeded: !gameReady,
              needed: !gameReady,
              resourceReady: true,
              gameDataReady: gameReady,
              reasons: gameReady ? [] : ['game-data'],
              checkedAt: Date.now(),
            };
          });
          return current;
        }
        setResourceProgress('Menyiapkan data kota');
        setDownload({
          index: 0,
          total: man.packs?.length ?? 0,
          label: 'Menyiapkan manifest...',
          received: 0,
          totalBytes: 0,
          bytesDone: 0,
          bytesTotal: 0,
          percent: 0,
          overallPercent: 0,
          phase: 'prepare',
        });
        const state = await installManifest(man, (p) => {
          setDownload({ ...p });
          const text = p.phase === 'download'
            ? `Mengunduh ${p.index}/${p.total} · ${p.label} · ${p.percent}%`
            : p.phase === 'extract'
              ? `Memasang ${p.index}/${p.total} · ${p.label}`
              : p.label;
          setResourceProgress(text);
          if (p.phase === 'done') {
            setTimeout(() => setDownload(null), 450);
          }
        }, force);
        resourceStateRef.current = state;
        setResourceState(state);
        setResourceProgress('');
        setUpdateCheck((prev) => {
          const gameReady = Boolean(gameCheck?.ready);
          return {
            ...prev,
            resourceNeeded: false,
            gameDataNeeded: !gameReady,
            needed: !gameReady,
            resourceReady: true,
            gameDataReady: gameReady,
            reasons: gameReady ? [] : ['game-data'],
            checkedAt: Date.now(),
          };
        });
        logLocal('resource', `Resource revision ${man.revision.slice(0, 12)} terpasang (${state.packs.length} pack)`);
        return state;
      } catch (e: any) {
        setResourceProgress('');
        setDownload(null);
        setError(e?.message || 'Data kota gagal diunduh. Coba lagi.');
        logLocal('resource-error', e?.message || String(e));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api, logLocal],
  );

  const importManualResources = useCallback(
    async (): Promise<ResourceState | null> => {
      if (!api) return null;
      setBusy(true);
      setError('');
      try {
        const man = await api.resources();
        setResources(man);
        setResourceProgress('Mengekstrak ZIP manual...');
        const state = await installManualResources(man, (p) => {
          setDownload({ ...p });
          setResourceProgress(p.phase === 'extract' ? `Memasang manual · ${p.label}` : p.label);
          if (p.phase === 'done') setTimeout(() => setDownload(null), 450);
        });
        resourceStateRef.current = state;
        setResourceState(state);
        setResourceProgress('');
        setDownload(null);
        setUpdateCheck((prev) => {
          const gameReady = Boolean(gameCheck?.ready);
          return {
            ...prev,
            resourceNeeded: false,
            gameDataNeeded: !gameReady,
            needed: !gameReady,
            resourceReady: true,
            gameDataReady: gameReady,
            reasons: gameReady ? [] : ['game-data'],
            checkedAt: Date.now(),
          };
        });
        logLocal('resource', `Import manual ${state.packs.length} pack`);
        return state;
      } catch (e: any) {
        const msg = e?.message || 'Gagal import manual';
        setResourceProgress('');
        setDownload(null);
        setError(msg);
        logLocal('resource-error', msg);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api, gameCheck, logLocal],
  );

  const startGameDataDownload = useCallback(async (): Promise<boolean> => {
    if (!api) return false;
    if (!tokenRef.current) {
      setError('Login dulu untuk mengunduh data game GTA V.');
      return false;
    }
    setError('');
    try {
      const man = await api.gameDataManifest(true);
      await setGameManifest(man);
      const check = await inspectGameData(man);
      setGameCheck(check);
      if (man.locked) {
        setError('Unduhan data game khusus member VIP. Paketnya ada di Toko VIP.');
        return false;
      }
      if (check.ready) {
        setFallbackGame(null);
        logLocal('gamedata', 'Data game GTA V sudah lengkap');
        return true;
      }
      if (!man.files?.length) {
        setError('Data game GTA V belum tersedia di server.');
        return false;
      }
      const jobs = buildGameJobs(man, check.missingFiles);
      if (!jobs.length) return true;
      gameFinalizedRef.current = '';
      if (nativeDownloadAvailable()) {
        updateLiveActivity({
          phase: 'downloading',
          title: 'GTA V Game Data',
          subtitle: `${jobs.length} file · ${(check.missingBytes / 1073741824).toFixed(2)} GB`,
          detail: jobs[0].detail || '',
        });
        const statuses = await startNativeDownloads(jobs, {
          title: 'GTA V Game Data',
          subtitle: `${jobs.length} file · ${(check.missingBytes / 1073741824).toFixed(2)} GB`,
          phase: 'downloading',
        });
        syncGameJobs(statuses);
        logLocal(
          'gamedata',
          `Download GTA V dimulai · ${jobs.length} file · ${(check.missingBytes / 1073741824).toFixed(2)} GB (lanjut dari ${(check.downloadedBytes / 1073741824).toFixed(2)} GB)`,
        );
        return true;
      }
      // Foreground fallback (native module unavailable)
      const dest = man.dest || 'GTAV';
      let bytesDone = check.downloadedBytes;
      const totalBytes = Math.max(check.totalBytes, bytesDone + check.missingBytes);
      setFallbackGame({
        active: true,
        paused: false,
        error: '',
        bytesDone,
        bytesTotal: totalBytes,
        percent: totalBytes > 0 ? Math.floor((bytesDone / totalBytes) * 100) : 0,
        doneCount: 0,
        totalCount: check.missingFiles.length,
        currentDetail: check.missingFiles[0]?.path || '',
      });
      for (let i = 0; i < check.missingFiles.length; i += 1) {
        const f = check.missingFiles[i];
        const parts = String(f.path).split('/');
        const fileName = parts.pop() || 'file';
        const dir = new Directory(Paths.document, dest, ...parts);
        if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
        const target = new File(dir, fileName);
        if (target.exists) target.delete();
        const task = File.createDownloadTask(f.url, target, {
          sessionType: 'background',
          onProgress: ({ bytesWritten }) => {
            const done = Math.min(bytesDone + bytesWritten, totalBytes);
            setFallbackGame((prev) => ({
              active: true,
              paused: false,
              error: '',
              bytesDone: done,
              bytesTotal: totalBytes,
              percent: totalBytes > 0 ? Math.floor((done / totalBytes) * 100) : 0,
              doneCount: i,
              totalCount: check.missingFiles.length,
              currentDetail: f.path,
            }));
          },
        });
        const downloaded = await task.downloadAsync();
        if (!downloaded) throw new Error('Unduhan dibatalkan');
        bytesDone += Math.max(0, Number(f.bytes) || 0);
        setFallbackGame((prev) => ({
          active: true,
          paused: false,
          error: '',
          bytesDone,
          bytesTotal: totalBytes,
          percent: totalBytes > 0 ? Math.floor((bytesDone / totalBytes) * 100) : 0,
          doneCount: i + 1,
          totalCount: check.missingFiles.length,
          currentDetail: f.path,
        }));
      }
      const fresh = await inspectGameData(man);
      setGameCheck(fresh);
      setFallbackGame(null);
      if (fresh.ready) {
        await saveGameDataState({ dest: fresh.dest, version: man.version || 1, updatedAt: Date.now(), completedAt: Date.now() });
        logLocal('gamedata', 'Data game GTA V selesai diunduh');
      }
      return fresh.ready;
    } catch (e: any) {
      setFallbackGame(null);
      setError(e?.message || 'Data game gagal diunduh. Coba lagi.');
      logLocal('gamedata-error', e?.message || String(e));
      return false;
    }
  }, [api, logLocal, setGameManifest, syncGameJobs]);

  const pauseGameDownload = useCallback(async () => {
    if (!nativeDownloadAvailable()) return;
    const ids = gameJobsRef.current.map((j) => j.id);
    const statuses = await pauseNativeDownloads(ids);
    syncGameJobs(statuses);
  }, [syncGameJobs]);

  const resumeGameDownload = useCallback(async () => {
    if (!nativeDownloadAvailable()) {
      await startGameDataDownload();
      return;
    }
    const ids = gameJobsRef.current.map((j) => j.id);
    const retryable = gameJobsRef.current.some((j) => j.status === 'paused' || j.status === 'error' || j.status === 'queued');
    if (retryable && ids.length) {
      updateLiveActivity({ phase: 'downloading', title: 'GTA V Game Data', subtitle: 'Melanjutkan download' });
      const statuses = await resumeNativeDownloads(ids);
      syncGameJobs(statuses);
    } else {
      await startGameDataDownload();
    }
  }, [startGameDataDownload, syncGameJobs]);

  const cancelGameDownload = useCallback(async () => {
    const ids = gameJobsRef.current.map((j) => j.id);
    if (ids.length) await clearNativeDownloads(ids);
    syncGameJobs([]);
    setFallbackGame(null);
    await refreshGameData();
  }, [refreshGameData, syncGameJobs]);

  useEffect(() => {
    const sub = subscribeDownloadStatus((st) => {
      if (!isGameJobId(st.id)) return;
      setGameJobs((prev) => {
        const idx = prev.findIndex((j) => j.id === st.id);
        const next = idx >= 0 ? prev.map((j, i) => (i === idx ? st : j)) : [...prev, st];
        gameJobsRef.current = next;
        return next;
      });
    });
    return () => sub();
  }, []);

  useEffect(() => {
    if (!nativeDownloadAvailable()) return;
    const timer = setInterval(async () => {
      const all = await getNativeDownloads();
      const gd = all.filter((j) => isGameJobId(j.id));
      if (gd.length || gameJobsRef.current.length) syncGameJobs(all);
    }, 1500);
    return () => clearInterval(timer);
  }, [syncGameJobs]);

  useEffect(() => {
    if (!gameJobs.length) return;
    const agg = aggregateGameJobs(gameJobs);
    if (!agg.totalCount || agg.doneCount !== agg.totalCount || agg.active || agg.error) return;
    const key = `${gameDataRef.current?.version || 0}:${agg.totalCount}:${agg.bytesTotal}`;
    if (gameFinalizedRef.current === key) return;
    gameFinalizedRef.current = key;
    (async () => {
      const check = await inspectGameData(gameDataRef.current);
      setGameCheck(check);
      if (check.ready) {
        await saveGameDataState({
          dest: check.dest,
          version: gameDataRef.current?.version || 1,
          updatedAt: Date.now(),
          completedAt: Date.now(),
        });
        updateLiveActivity({ phase: 'done', title: 'GTA V Game Data', subtitle: 'Data game siap', detail: 'Selesai', percent: 100 });
        logLocal('gamedata', 'Data game GTA V siap dipakai');
      }
      await clearNativeDownloads();
      syncGameJobs([]);
    })();
  }, [gameJobs, logLocal, syncGameJobs]);

  // ---------------- characters (multichar) ----------------
  const loadCharacters = useCallback(async (): Promise<Character[]> => {
    if (!api || !tokenRef.current) return [];
    setCharactersLoading(true);
    try {
      const res = await api.characters();
      const list = res.characters || [];
      setCharacters(list);
      const sel = res.selectedId ?? list.find((c) => c.selected)?.id ?? list[0]?.id ?? null;
      setSelectedCharacterId(sel);
      return list;
    } catch (e: any) {
      logLocal('character-error', e?.message || String(e));
      return [];
    } finally {
      setCharactersLoading(false);
    }
  }, [api, logLocal]);

  const selectCharacter = useCallback(
    async (id: number) => {
      if (!api || !tokenRef.current) return false;
      try {
        const res = await api.selectCharacter(id);
        setSelectedCharacterId(id);
        setCharacters((prev) => prev.map((c) => ({ ...c, selected: c.id === id })));
        if (res?.character) setCharacters((prev) => prev.map((c) => (c.id === id ? { ...c, ...res.character } : c)));
        logLocal('character', `Karakter dipilih: ${res?.character?.name || `#${id}`}`);
        return true;
      } catch (e: any) {
        setError(e?.message || 'Gagal memilih karakter');
        logLocal('character-error', e?.message || String(e));
        return false;
      }
    },
    [api, logLocal],
  );

  const createCharacter = useCallback(
    async (data: any): Promise<Character | null> => {
      if (!api || !tokenRef.current) return null;
      setCharactersLoading(true);
      try {
        const res = await api.createCharacter(data);
        const ch = res.character || null;
        if (ch?.id) {
          await api.selectCharacter(ch.id).catch(() => null);
          setSelectedCharacterId(ch.id);
        }
        const list = res.characters || (await loadCharacters());
        setCharacters(list.map((c) => ({ ...c, selected: ch?.id ? c.id === ch.id : c.selected })));
        if (ch?.id) setSelectedCharacterId(ch.id);
        logLocal('character', `Karakter dibuat: ${ch?.name || '-'} (${ch?.citizenid || '-'})`);
        return ch;
      } catch (e: any) {
        setError(e?.message || 'Gagal membuat karakter');
        logLocal('character-error', e?.message || String(e));
        return null;
      } finally {
        setCharactersLoading(false);
      }
    },
    [api, loadCharacters, logLocal],
  );

  const deleteCharacter = useCallback(
    async (id: number, confirm = '') => {
      if (!api || !tokenRef.current) return false;
      try {
        const res = await api.deleteCharacter(id, confirm);
        const list = res.characters || [];
        setCharacters(list);
        if (selectedCharacterId === id) setSelectedCharacterId(list[0]?.id ?? null);
        logLocal('character', `Karakter dihapus #${id}`);
        return true;
      } catch (e: any) {
        setError(e?.message || 'Gagal menghapus karakter');
        logLocal('character-error', e?.message || String(e));
        return false;
      }
    },
    [api, selectedCharacterId, logLocal],
  );

  // ---------------- server UI overrides + mods sync ----------------
  const syncContent = useCallback(
    async (force = false) => {
      if (!api || !api.baseUrl) return;
      try {
        setContentProgress('Menyiapkan data kota');
        const man = await api.modsManifest();
        const ui = man.ui || (await api.uiManifest());
        const state = await syncServerContent(
          api.baseUrl,
          tokenRef.current,
          man,
          ui,
          (label, pct) => setContentProgress(`${label} ${pct}%`),
          force,
        );
        setMods(man as any);
        setContentProgress('');
        logLocal(
          'content',
          `Konten server siap · mods ${man.mods?.length ?? 0} · UI ${state.uiApps.join(', ') || 'default'}`,
        );
      } catch (e: any) {
        setContentProgress('');
        logLocal('content-error', e?.message || String(e));
      }
    },
    [api, logLocal],
  );

  // ---------------- gameplay actions (server-authoritative) ----------------
  const refreshVoice = useCallback(async () => {
    const p = playRef.current;
    if (!api || !p?.lease || !tokenRef.current) return;
    try {
      const res = await api.voiceState(p.lease);
      setVoiceRouting(normalizeRouting(res));
    } catch {}
  }, [api]);

  const gameAction = useCallback(
    async (action: string, payload: Record<string, any> = {}) => {
      const p = playRef.current;
      if (!api || !p?.lease || !tokenRef.current) throw new Error('Belum masuk sesi.');
      const res = await api.action(p.lease, action, payload, p.ticket || '');
      if (res?.qb) setQb(res.qb);
      if (res?.money) setQb((prev) => (prev ? { ...prev, money: res.money } : prev));
      if (res?.items) setQb((prev) => (prev ? { ...prev, items: res.items } : prev));
      if (res?.job) setQb((prev) => (prev ? { ...prev, job: res.job } : prev));
      if (res?.radio) setVoiceRouting((prev) => ({ ...prev, radioState: res.radio }));
      if (res?.routes) {
        const raw = res.routes;
        setVoiceRouting((prev) =>
          normalizeRouting({
            ...raw,
            radioState: res.radio || raw.radioState || prev.radioState,
          }),
        );
      } else if (res?.radio) {
        void refreshVoice();
      }
      return res;
    },
    [api, refreshVoice],
  );

  // Character creator sync. The engine's creator writes Online/character.json
  // when the player finishes; the server keeps a sanitised copy per character
  // and hands it back on /play, so the looks follow the character.
  const [creatorDone, setCreatorDone] = useState(false);
  const creatorSyncedRef = useRef('');
  const creatorOpenedRef = useRef(false);

  useEffect(() => {
    const p = playRef.current;
    if (!p?.lease) return;
    creatorOpenedRef.current = false;
    setCreatorDone(Boolean(p.character?.creatorDone));
    const serverCreator = p.character?.creator;
    if (serverCreator && typeof serverCreator === 'object') {
      const json = JSON.stringify(serverCreator);
      creatorWrite(json);
      creatorSyncedRef.current = json;
    } else {
      // No saved looks: remove any file left by another character on this device.
      creatorWrite('');
      creatorSyncedRef.current = '';
    }
  }, [play?.lease]);

  useEffect(() => {
    if (!play?.lease || creatorDone) return;
    let stopped = false;
    const timer = setInterval(async () => {
      // In game the HUD opens the creator natively, so ask native as well.
      if (stopped || !(creatorOpenedRef.current || creatorWasOpened())) return;
      const raw = creatorRead();
      if (!raw || raw === creatorSyncedRef.current) return;
      let parsed: any;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      creatorSyncedRef.current = raw;
      try {
        await gameAction('appearance.creator', { creator: parsed });
        if (!stopped) setCreatorDone(true);
        logLocal('creator', 'Penampilan karakter disimpan ke server.');
      } catch (e: any) {
        creatorSyncedRef.current = '';
        logLocal('creator', 'Gagal menyimpan penampilan: ' + (e?.message || String(e)));
      }
    }, 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [play?.lease, creatorDone, gameAction, logLocal]);

  const openCreator = useCallback(async () => {
    creatorOpenedRef.current = true;
    const res = await creatorOpen(false);
    logLocal('creator', res.ok ? 'Creator dibuka.' : 'Creator gagal dibuka: ' + res.detail);
    return res;
  }, [logLocal]);

  // Native spawn picker -> server. The engine writes a SpawnChoice enum, we map it
  // to a server spawn name through `spawnPickerMap`, then commit it with `spawn.set`
  // so the position stays server-authoritative (the client never sends x/y/z).
  const changeSpawn = useCallback(async () => {
    const p = playRef.current;
    if (!api || !p?.lease || !tokenRef.current) {
      return { ok: false, error: 'Belum masuk sesi.' };
    }
    const picked = await engineSpawnPicker(p.spawnPickerMap);
    if (!picked.ok || !picked.spawn) {
      return { ok: false, cancelled: picked.cancelled, error: picked.error };
    }
    try {
      await gameAction('spawn.set', { spawn: picked.spawn });
      setPlay((prev) => (prev ? { ...prev, spawn: picked.spawn } : prev));
      logLocal('spawn', `Titik spawn diubah ke ${picked.spawn}`);
      return { ok: true, spawn: picked.spawn };
    } catch (e: any) {
      const message = e?.message || String(e);
      logLocal('spawn-error', message);
      return { ok: false, error: message };
    }
  }, [api, gameAction, logLocal]);

  // In-game chat. Native owns the composer + scrollback; the server owns what a
  // line means (`/me`, `/do`, `/ooc`, `/911`, plain say). We only carry the
  // submitted text to `chat:message`, then echo it locally so the player sees
  // their own line even before the server's fan-out lands.
  const sendChat = useCallback(
    async (placeholder?: string) => {
      const p = playRef.current;
      if (!api || !p?.lease || !tokenRef.current) {
        return { ok: false, error: 'Belum masuk sesi.' };
      }
      const composed = await engineChatCompose(placeholder);
      if (!composed.ok) return { ok: false, cancelled: true, error: composed.reason };
      const text = composed.text;
      const me = String(qbRef.current?.name || p?.character?.name || 'Kamu');
      const kind = text.startsWith('/')
        ? /^\/(me|do|try|shout)\b/i.test(text)
          ? (text.split(/\s+/)[0].slice(1).toLowerCase() as string)
          : 'command'
        : 'chat';
      const body = kind === 'command' ? text : text.replace(/^\/(me|do|try|shout)\s+/i, '');
      engineChatPush({ text: body, kind, author: kind === 'command' ? '' : me, at: Date.now() });
      try {
        const res = await gameAction('chat:message', { text });
        if (res?.ok === false) {
          const message = String(res.error || 'Pesan ditolak server.');
          engineChatPush({ text: message, kind: 'system', author: '', at: Date.now() });
          return { ok: false, error: message };
        }
        return { ok: true, text };
      } catch (e: any) {
        const message = e?.message || String(e);
        engineChatPush({ text: message, kind: 'system', author: '', at: Date.now() });
        return { ok: false, error: message };
      }
    },
    [api, gameAction],
  );

  const closeChat = useCallback(() => {
    engineChatClose();
  }, []);

  const postGameEvent = useCallback(
    async (name: string, payload: any = {}) => {
      const p = playRef.current;
      if (!api || !p?.lease || !tokenRef.current) return null;
      return api.postEvent(p.lease, name, payload, p.ticket || '');
    },
    [api],
  );

  const setVoiceMode = useCallback(
    async (mode: VoiceMode) => {
      try {
        await gameAction('voice.state', { mode });
      } catch (e: any) {
        logLocal('voice-error', e?.message || String(e));
      }
    },
    [gameAction, logLocal],
  );

  const cycleVoiceMode = useCallback(async () => {
    await setVoiceMode(nextVoiceMode(voiceRouting.voice.mode));
  }, [setVoiceMode, voiceRouting.voice.mode]);

  const setVoiceTalking = useCallback(
    async (talking: boolean, ptt = false) => {
      // Mic uplink follows PTT immediately; the server only relays frames once
      // the authoritative voice.state says talking=true.
      setVoiceTx('prox', talking);
      try {
        const res = await gameAction('voice.state', { talking, ptt });
        if (!res?.ok) setVoiceTx('prox', false);
      } catch {
        setVoiceTx('prox', false);
      }
    },
    [gameAction],
  );

  const joinRadio = useCallback(
    async (target: { channel?: number; mhz?: number }) => {
      try {
        return await gameAction('radio.join', target);
      } catch (e: any) {
        setError(e?.message || 'Gagal gabung radio');
        return null;
      }
    },
    [gameAction],
  );

  const leaveRadio = useCallback(async () => {
    setVoiceTx('radio', false);
    try {
      return await gameAction('radio.leave', {});
    } catch {
      return null;
    }
  }, [gameAction]);

  const radioPower = useCallback(
    async (powered: boolean) => {
      if (!powered) setVoiceTx('radio', false);
      try {
        return await gameAction('radio.power', { powered });
      } catch {
        return null;
      }
    },
    [gameAction],
  );

  const radioPtt = useCallback(
    async (down: boolean) => {
      setVoiceTx('radio', down);
      try {
        const res = await gameAction('radio.ptt', { down });
        if (!res?.ok) setVoiceTx('radio', false);
        return res;
      } catch {
        setVoiceTx('radio', false);
        return null;
      }
    },
    [gameAction],
  );

  const radioCommand = useCallback(
    async (action: string, payload: Record<string, any> = {}) => {
      try {
        return await gameAction(action, payload);
      } catch (e: any) {
        setError(e?.message || String(e));
        return null;
      }
    },
    [gameAction],
  );

  // ---------------- event gateway pump (events + heartbeat) ----------------
  const handleGameEvent = useCallback(
    (ev: GameEvent) => {
      const p: any = ev?.payload && typeof ev.payload === 'object' ? ev.payload : {};
      const name = ev.name;
      if (name === 'QBCore:Client:OnPlayerLoaded' || name === 'nusabay:characterSelected') {
        const q = p.qb || (p.citizenid ? p : null);
        if (q) setQb(q);
        if (q?.phone) setPhone((prev) => (prev ? { ...prev, number: q.phone } : { ok: true, number: q.phone, messages: [], contacts: [] }));
        if (p.character) setPlay((prev) => (prev ? { ...prev, character: p.character } : prev));
      } else if (name === 'QBCore:Client:OnMoneyChange') {
        if (p.account && typeof p.delta === 'number') {
          setQb((prev) => {
            if (!prev) return prev;
            const money = { ...(prev.money || {}) } as any;
            money[p.account] = Number(money[p.account] || 0) + Number(p.delta || 0);
            return { ...prev, money };
          });
        }
        if (p.money) setQb((prev) => (prev ? { ...prev, money: p.money } : prev));
      } else if (name === 'nusabay:money') {
        if (p.money) setQb((prev) => (prev ? { ...prev, money: p.money } : prev));
      } else if (name === 'QBCore:Client:OnItemUpdate') {
        if (Array.isArray(p.items)) setQb((prev) => (prev ? { ...prev, items: p.items } : prev));
      } else if (name === 'QBCore:Client:OnJobUpdate') {
        const job = p.name ? p : p.job;
        if (job) setQb((prev) => (prev ? { ...prev, job } : prev));
      } else if (name === 'QBCore:Client:UpdateMetaData') {
        const key = p.key || p.args?.[0];
        const value = p.value !== undefined ? p.value : p.args?.[1];
        if (key) {
          setQb((prev) => (prev ? { ...prev, metadata: { ...(prev.metadata || {}), [key]: value } } : prev));
          setLife((prev) => (prev ? { ...prev } : prev));
        }
      } else if (name === 'nusabay:life' || name === 'QBCore:Client:OnPlayerUnload') {
        const md = p.metadata || {};
        setLife((prev) => ({
          ...(prev || { ok: true }),
          health: md.health ?? prev?.health ?? 100,
          armor: md.armor ?? prev?.armor ?? 0,
          hunger: md.hunger ?? prev?.hunger ?? 100,
          thirst: md.thirst ?? prev?.thirst ?? 100,
          down: Boolean(md.isdead ?? md.inlaststand ?? (p.revive ? false : prev?.down)),
          alive: !Boolean(md.isdead ?? md.inlaststand),
          revive: Boolean(p.revive),
        }));
        if (Object.keys(md).length) {
          setQb((prev) => (prev ? { ...prev, metadata: { ...(prev.metadata || {}), ...md } } : prev));
        }
      } else if (name === 'nusabay:voiceRouting') {
        if (p.proximity || p.voice || p.radioState) {
          setVoiceRouting((prev) => normalizeRouting({ ...p, radioState: p.radioState || prev.radioState }));
        }
      } else if (name === 'nusabay:radioState') {
        setVoiceRouting((prev) => ({ ...prev, radioState: p as RadioState }));
      } else if (name === 'nusabay:vehicleState') {
        if (p.plate) setVehicles((prev) => ({ ...prev, [p.plate]: p }));
      } else if (name === 'nusabay:fuelUpdate') {
        if (p.plate) {
          setVehicles((prev) => {
            const cur = prev[p.plate] || {};
            const next = p.vehicle ? p.vehicle : { ...cur, fuel: p.fuel || cur.fuel };
            next.plate = p.plate;
            return { ...prev, [p.plate]: next };
          });
        }
      } else if (name === 'nusabay:world') {
        if (p && typeof p === 'object') setWorld(p);
      } else if (name === 'nusabay:modsUpdated' || name === 'nusabay:uiUpdated') {
        logLocal('content', name === 'nusabay:uiUpdated' ? 'UI server diperbarui, sinkron ulang...' : 'Mod server diperbarui, sinkron ulang...');
        void syncContent(false);
      } else if (name === 'nusabay:notification' || name === 'nusabay:notify' || name === 'QBCore:Notify' || name === 'nusabay:announce') {
        const np = p && typeof p === 'object' ? p : { text: eventText(p, '') };
        const text = eventText(np, np.text || '');
        pushNotice(name === 'nusabay:announce' && !np.title ? { ...np, title: 'Pengumuman', kind: np.kind || 'announce' } : np, ev.id);
        if (text) logLocal('notify', text);
      } else if (name === 'chat:addMessage' || name === 'nusabay:chat') {
        const txt = eventText(p, '') || (Array.isArray(p.args) ? p.args.map((a: any) => (typeof a === 'string' ? a : a?.args ? a.args.join(' ') : '')).join(' ') : '');
        if (txt) logLocal('chat', txt);
        // Mirror into the native scrollback and the WebView HUD. The server is
        // the only thing that decides what a line says; this only routes it.
        const chatLine: ChatLine = {
          text: String(p?.display || p?.text || txt || ''),
          kind: String(p?.kind || (name === 'chat:addMessage' ? 'chat' : 'chat')),
          author: String(p?.author || ''),
          at: Number(p?.at) || Date.now(),
        };
        if (chatLine.text) engineChatPush(chatLine);
      } else if (name === 'nusabay:phoneMessage') {
        setPhone((prev) =>
          prev
            ? { ...prev, messages: [...(prev.messages || []), { peer: p.from || '', direction: 'in', body: p.body || '', at: p.at || Date.now() }] }
            : { ok: true, messages: [{ peer: p.from || '', direction: 'in', body: p.body || '', at: p.at || Date.now() }], contacts: [] },
        );
      } else if (name === 'nusabay:terminated') {
        const reason = eventText(p, p.reason || 'Sesi berakhir');
        setError(reason);
        logLocal('session', reason);
        setPlay(null);
      }
      forwardEventToEngine(name, p);
      gameBus.emit(ev);
    },
    [logLocal, pushNotice, syncContent],
  );

  useEffect(() => {
    if (!api || !play?.lease || !tokenRef.current) return;
    const lease = play.lease;
    const token = play.token || '';
    let stopped = false;
    if (pollCursorRef.current.lease !== lease) pollCursorRef.current = { lease, cursor: 0 };
    const pump = async () => {
      while (!stopped) {
        try {
          const after = pollCursorRef.current.lease === lease ? pollCursorRef.current.cursor : 0;
          const res = await api.pollEvents(lease, after, 8, token);
          if (stopped) break;
          const events = res.events || [];
          if (events.length) {
            for (const ev of events) {
              if (stopped) break;
              handleGameEvent(ev);
            }
          }
          if (typeof res.cursor === 'number') pollCursorRef.current = { lease, cursor: res.cursor };
          if (res.active === false || res.termination) {
            const reason = res.termination?.message || 'Sesi berakhir';
            setError(reason);
            setPlay(null);
            break;
          }
        } catch (e: any) {
          if (stopped) break;
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    };
    void pump();
    const hb = setInterval(async () => {
      if (stopped) return;
      try {
        const res = await api.heartbeat(lease);
        if (res?.active === false) {
          setError('Sesi berakhir');
          setPlay(null);
        }
      } catch {}
    }, 12000);
    return () => {
      stopped = true;
      clearInterval(hb);
    };
  }, [api, play?.lease, play?.token, handleGameEvent]);

  // Engine/ScriptHook events -> authoritative server (position, fuel, voice).
  useEffect(() => {
    if (!api || !play?.lease || !tokenRef.current) return;
    let stopped = false;
    const timer = setInterval(async () => {
      if (stopped || !playRef.current?.lease) return;
      const queued = await drainEngineEvents();
      if (!queued.length || stopped) return;
      // Coalesce engine position samples: only the newest one matters, otherwise
      // burst/queued frames look like impossible speed to the server anti-cheat.
      let lastPosition: any = null;
      const others: Array<{ name: string; payload: any }> = [];
      for (const ev of queued.slice(-40)) {
        let payload: any = {};
        try {
          payload = ev.payload ? JSON.parse(ev.payload) : {};
        } catch {
          payload = { value: ev.payload };
        }
        const nm = String(ev.name || '').toLowerCase();
        if (nm.includes('position') || (payload && typeof payload.x === 'number' && typeof payload.y === 'number')) {
          lastPosition = payload;
        } else if (nm.includes('fuel')) {
          others.push({ name: 'fuel:refuel', payload });
        } else if (nm.startsWith('radio:') || nm.startsWith('nusabay:radio')) {
          others.push({ name: 'nusabay:radio', payload });
        } else if (nm.startsWith('chat')) {
          others.push({ name: 'chat:message', payload });
        } else if (nm.startsWith('nusabay:') || nm.startsWith('vehicle:') || nm.startsWith('voice:')) {
          others.push({ name: ev.name, payload });
        }
      }
      try {
        if (lastPosition) await postGameEvent('nusabay:position', lastPosition);
      } catch {}
      for (const item of others.slice(-20)) {
        try {
          await postGameEvent(item.name, item.payload);
        } catch {}
      }
    }, 700);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [api, play?.lease, play?.token, postGameEvent]);

  // Real voice audio transport: start UDP voice session whenever a play lease
  // is active and voice chat is enabled. Native AVAudioEngine captures/plays,
  // server routes proximity/radio frames (whisper/normal/shout + isolated MHz).
  useEffect(() => {
    if (!api || !play?.lease || !token || settings?.voiceChat === false) {
      clearVoiceTx();
      stopVoiceAudio();
      return;
    }
    let cancelled = false;
    const lease = play.lease;
    const ticket = play.ticket || '';
    startVoiceAudio(api, lease, ticket).then((res) => {
      if (cancelled) return;
      if (res.ok) logLocal('voice', 'Voice audio aktif · proximity + radio terisolasi');
      else if (res.reason && res.reason !== 'native-voice-unavailable') {
        logLocal('voice-error', `Voice audio: ${res.reason}`);
      }
    });
    return () => {
      cancelled = true;
      clearVoiceTx();
      stopVoiceAudio();
    };
  }, [api, play?.lease, play?.ticket, token, settings?.voiceChat, logLocal]);

  const connect = useCallback(async (characterId?: number) => {
    if (!api || !settings) return null;
    setBusy(true);
    setError('');
    try {
      if (!tokenRef.current && !(await authorize())) return null;
      const man = await api.resources();
      setResources(man);
      const current = await loadResourceState();
      if (!current || current.revision !== man.revision) {
        const st = await installResources(false);
        if (st) logLocal('play', `Resource terpasang ${st.revision.slice(0, 12)}`);
      }
      // Sync protected UI overrides + server mods before joining so all
      // players render the exact same HTML/CSS/JS and hair/clothes/cars/weapons.
      await syncContent(false);
      const chosen = characterId ?? selectedCharacterId ?? undefined;
      const pd = await api.play({
        resourceRevision: man.revision,
        serverHost: settings.serverHost,
        communityServer: settings.useCommunityServer ? settings.communityServer : '',
        serverPassword: settings.serverPassword,
        sessionPassword: settings.sessionPassword,
        voiceChat: settings.voiceChat,
        characterId: chosen,
      });
      if (pd?.lease) pollCursorRef.current = { lease: pd.lease, cursor: 0 };
      setPlay(pd);
      if (pd.qb) setQb(pd.qb);
      if ((pd as any).world) setWorld((pd as any).world);
      if ((pd as any).character?.id) {
        setSelectedCharacterId((pd as any).character.id);
        setCharacters((prev) => prev.map((c) => ({ ...c, selected: c.id === (pd as any).character.id })));
      }
      if (pd.phone || pd.phoneNumber) {
        const sess = await api.session({ lease: pd.lease, phone: pd.phone || pd.phoneNumber });
        logLocal('session', `Sesi aktif ${pd.ticket || pd.lease || ''} · phone ${sess?.phone || pd.phone || '-'}`);
      }
      await refreshVoice();
      await refresh();
      logLocal('play', `Play siap · ticket ${pd.ticket || '-'} · revision ${String(pd.resourceRevision || man.revision).slice(0, 12)}`);
      return pd;
    } catch (e: any) {
      setError(e?.message || 'Gagal masuk ke kota. Coba lagi.');
      logLocal('play-error', e?.message || String(e));
      return null;
    } finally {
      setBusy(false);
    }
  }, [api, settings, authorize, installResources, refresh, refreshVoice, syncContent, logLocal, selectedCharacterId]);

  const logout = useCallback(async () => {
    try {
      if (api?.token) await api.logout();
    } catch {}
    if (api) api.token = '';
    tokenRef.current = '';
    setToken('');
    setProfile(null);
    setQb(null);
    setPlay(null);
    setCharacters([]);
    setSelectedCharacterId(null);
    setVoiceRouting(EMPTY_ROUTING);
    setVehicles({});
    setWorld(null);
    pollCursorRef.current = { lease: '', cursor: 0 };
    setWelcome(null);
    setMembership(null);
    setAccountName('');
    setCity(null);
    setPhone(null);
    setTrainer(null);
    setPresence(null);
    setLife(null);
    setMods(null);
    setVip(null);
    setOrders([]);
    await saveAccount(null);
    logLocal('logout', 'Keluar dari akun');
  }, [api, logLocal]);

  const saveMoney = useCallback(
    async (money: { cash?: number; bank?: number; crypto?: number }) => {
      if (!api || !tokenRef.current) return false;
      setError('');
      try {
        const res = await api.setMoney(money);
        if (res?.qb) setQb(res.qb);
        logLocal('qb', `Money disimpan: ${JSON.stringify(money)}`);
        return true;
      } catch (e: any) {
        setError(e?.message || 'Gagal menyimpan saldo');
        return false;
      }
    },
    [api, logLocal],
  );

  const saveJob = useCallback(
    async (job: string, grade = 0) => {
      if (!api || !tokenRef.current) return false;
      setError('');
      try {
        const res = await api.setJob(job, grade);
        if (res?.qb) setQb(res.qb);
        logLocal('qb', `Job disimpan: ${job} grade ${grade}`);
        return true;
      } catch (e: any) {
        setError(e?.message || 'Gagal menyimpan pekerjaan');
        return false;
      }
    },
    [api, logLocal],
  );

  const syncProgress = useCallback(
    async (patch: any = {}) => {
      const p = playRef.current;
      if (!api || !tokenRef.current || !p?.lease) {
        setError('Masuk ke kota dulu sebelum menyimpan progres.');
        return;
      }
      setError('');
      try {
        const res = await api.progress({ lease: p.lease, version: 2, qb, ...patch });
        if (res?.qb) setQb(res.qb);
        logLocal('progress', 'Progress tersinkron ke server');
      } catch (e: any) {
        setError(e?.message || 'Progres gagal disimpan. Coba lagi.');
      }
    },
    [api, qb, logLocal],
  );

  const sendIssue = useCallback(
    async (title: string, body: string) => {
      if (!api) return false;
      try {
        await api.sendIssue({
          title,
          body,
          profile,
          qb,
          settings: { ...settings, serverPassword: undefined, sessionPassword: undefined },
          at: Math.floor(Date.now() / 1000),
        });
        logLocal('issue', `Laporan terkirim: ${title}`);
        return true;
      } catch (e: any) {
        setError(e?.message || 'Gagal mengirim laporan');
        return false;
      }
    },
    [api, profile, qb, settings, logLocal],
  );

  useEffect(() => {
    if (!api) return;
    const sub = RNAppState.addEventListener('change', (state) => {
      if (state === 'active') {
        (async () => {
          if (nativeDownloadAvailable()) {
            const all = await getNativeDownloads();
            if (all.length || gameJobsRef.current.length) syncGameJobs(all);
          }
          if (tokenRef.current) refresh();
          else {
            await refreshStore();
            const gd = await api.gameDataManifest(false).catch(() => null);
            if (gd) await setGameManifest(gd);
          }
        })();
      }
    });
    return () => sub.remove();
  }, [api, refresh, refreshStore, setGameManifest, syncGameJobs]);

  const vipActive = Boolean(vip?.active || membership?.vip?.active || membership?.tier === 'VIP');
  const effectiveDiscordInvite =
    discordConfig?.inviteUrl?.trim() ||
    storeMeta?.discordInvite?.trim() ||
    'https://discord.gg/hkQ7gGzcyA';

  const computedUpdateCheck = useMemo<UpdateCheck>(() => {
    const resourceReady = resources
      ? Boolean(resourceState && resourceState.revision === resources.revision && (resourceState.packs?.length || 0) > 0)
      : Boolean(resourceState?.packs?.length);
    const gameDataReady = Boolean(gameCheck?.ready);
    const reasons: string[] = [];
    if (!resourceReady) reasons.push('resource');
    if (!gameDataReady) reasons.push('game-data');
    return {
      resourceNeeded: !resourceReady,
      gameDataNeeded: !gameDataReady,
      needed: !resourceReady || !gameDataReady,
      resourceReady,
      gameDataReady,
      reasons,
      checkedAt: updateCheck.checkedAt || gameCheck?.checkedAt || 0,
    };
  }, [resources, resourceState, gameCheck, updateCheck.checkedAt]);

  const gameDownload = useMemo<GameDownloadState>(() => {
    if (fallbackGame) return fallbackGame;
    const agg = aggregateGameJobs(gameJobs);
    if (agg.totalCount > 0) {
      const total = Math.max(agg.bytesTotal, gameCheck?.totalBytes || 0);
      const prior = Math.max(0, gameCheck?.downloadedBytes || 0);
      const done = Math.max(agg.bytesDone, Math.min(total, prior + agg.bytesDone));
      const percent = total > 0 ? Math.max(0, Math.min(100, Math.floor((done / total) * 100))) : agg.percent;
      return {
        active: agg.active,
        paused: agg.paused && !agg.active,
        error: agg.error,
        bytesDone: done,
        bytesTotal: total,
        percent,
        doneCount: agg.doneCount,
        totalCount: agg.totalCount,
        currentDetail: agg.currentDetail,
      };
    }
    const checkDone = gameCheck?.downloadedBytes || 0;
    const checkTotal = gameCheck?.totalBytes || 0;
    return {
      active: false,
      paused: false,
      error: '',
      bytesDone: checkDone,
      bytesTotal: checkTotal,
      percent: checkTotal > 0 ? Math.max(0, Math.min(100, Math.floor((checkDone / checkTotal) * 100))) : 0,
      doneCount: 0,
      totalCount: 0,
      currentDetail: '',
    };
  }, [fallbackGame, gameJobs, gameCheck]);

  const isAdmin = useMemo(() => {
    const roles = ((profile?.roles || []) as string[]).map((r) => String(r).toLowerCase());
    return roles.some((r) => ['admin', 'owner', 'superadmin', 'developer', 'dev', 'staff'].includes(r));
  }, [profile?.roles]);

  const value: AppState = {
    settings,
    token,
    profile,
    qb,
    play,
    characters,
    charactersLoading,
    selectedCharacterId,
    isAdmin,
    voiceRouting,
    radioState: voiceRouting.radioState,
    world,
    vehicles,
    contentProgress,
    server,
    serverChecked,
    welcome,
    membership,
    version,
    accountName,
    city,
    phone,
    trainer,
    presence,
    life,
    mods,
    discordConfig,
    effectiveDiscordClientId: effClientId,
    effectiveDiscordRedirectUri: effRedirect,
    resources,
    resourceState,
    resourceProgress,
    download,
    updateCheck: computedUpdateCheck,
    updateChecking,
    storeProducts,
    storeMeta,
    vip,
    vipActive,
    orders,
    storeLoading,
    gameData,
    gameCheck,
    gameDownload,
    gameJobs,
    nativeDownloads: nativeDownloadAvailable(),
    effectiveDiscordInvite,
    refreshStore,
    refreshVip,
    refreshGameData,
    checkUpdates,
    createStoreOrder,
    checkStoreVoucher,
    pollOrder,
    startGameDataDownload,
    pauseGameDownload,
    resumeGameDownload,
    cancelGameDownload,
    busy,
    error,
    localLogs,
    notices,
    dismissNotice,
    setError,
    updateSettings,
    resetSettings,
    login,
    loginWithDiscord,
    loginWithServer,
    connect,
    loadCharacters,
    createCharacter,
    selectCharacter,
    deleteCharacter,
    syncContent,
    gameAction,
    creatorDone,
    openCreator,
    changeSpawn,
    sendChat,
    closeChat,
    postGameEvent,
    refreshVoice,
    setVoiceMode,
    cycleVoiceMode,
    setVoiceTalking,
    joinRadio,
    leaveRadio,
    radioPower,
    radioPtt,
    radioCommand,
    refresh,
    logout,
    installResources,
    importManualResources,
    saveMoney,
    saveJob,
    syncProgress,
    sendIssue,
    logLocal,
    api,
    ini: settings ? macportIni(settings) : '',
    xml: '',
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}
