import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { requireNativeModule } from 'expo-modules-core';

export type Renderer = 'metal' | 'metal4' | 'dxmt';
export type Upscaler = 'sharpen' | 'metalfx';
export type ToggleMode = 'off' | 'on' | 'half';

export type Settings = {
  // Server / account
  apiBase: string;
  serverHost: string;
  resourceHost: string;
  playerName: string;
  discordClientId: string;
  discordRedirectUri: string;
  discordGuildId: string;
  discordInviteUrl: string;

  // Session / P2P
  useCommunityServer: boolean;
  communityServer: string;
  serverPassword: string;
  sessionPassword: string;
  listHostedSessions: boolean;
  voiceChat: boolean;
  voiceTalkMode: 'hold' | 'toggle';
  voiceRange: number;
  otherAppMusic: 'play' | 'stop';

  // Renderer / display
  renderer: Renderer;
  metalFX: boolean;
  metalFXFactor: number;
  upscaling: boolean;
  upscaler: Upscaler;
  upscaleFactor: number;
  fpsCounter: boolean;
  metalHud: boolean;
  fpsLimit: number;
  vsync: ToggleMode;
  resolution: string;
  aspectRatio: string;
  screenType: 'fullscreen' | 'windowed' | 'borderless';
  verticalMode: 0 | 1 | 2;
  frameScaling: string;
  directX: 10 | 11;
  lowerFpsWhenHot: boolean;
  detailedLogging: boolean;
  lowMemory: 'auto' | 'off' | '4gb' | '2gb';
  textureCache: string;
  streamingMemory: string;
  ignoreSuggestedLimits: boolean;
  pauseOnFocusLoss: boolean;

  // Graphics
  textureQuality: string;
  shaderQuality: string;
  shadowQuality: string;
  softShadows: string;
  reflectionQuality: string;
  reflectionMsaa: string;
  waterQuality: string;
  particlesQuality: string;
  grassQuality: string;
  postFx: string;
  msaa: string;
  taa: boolean;
  fxaa: boolean;
  anisotropic: boolean;
  tessellation: boolean;
  ao: boolean;
  populationDensity: string;
  populationVariety: string;
  distanceScaling: string;
  extendedDistanceScaling: string;
  detailDistance: string;
  pedDetailDistance: string;
  vehicleDetailDistance: string;
  drawDistance: string;
  /** Draw distance in metres; 0 keeps the engine's own value. */
  viewDistance: number;
  longShadows: boolean;
  highResShadows: boolean;
  highDetailFlying: boolean;
  motionBlur: string;
  dof: boolean;
  volumetricFog: boolean;
  particleShadows: boolean;
  smallObjectShadows: boolean;
  reflectionBlur: boolean;

  // HUD & controls
  touchControlsEnabled: boolean;
  touchLookSensitivity: number;
  steering: 'stick' | 'arrows';
  touchOpacity: number;
  staticJoystick: boolean;
  gyroSteering: boolean;
  slideToAim: boolean;
  vibration: boolean;
  minimapTopLeft: boolean;
  minimap3D: boolean;
  minimapLanes: boolean;
  cutsceneBars: boolean;
  cutsceneDof: boolean;
  fpsAimFov: number;
  touchHideTags: boolean;
  xboxPrompts: boolean;
  rdr2Movement: boolean;
  weaponWheelVignette: boolean;
  sprintMode: 'hold' | 'toggle' | 'auto';
};

export const DEFAULTS: Settings = {
  apiBase: 'https://nusabayrp.growtopia.loc.cc',
  serverHost: '13.55.183.221',
  resourceHost: '13.55.183.221',
  playerName: 'Warga',
  discordClientId: '',
  discordRedirectUri: 'https://nusabayrp.growtopia.loc.cc/cb',
  discordGuildId: '',
  discordInviteUrl: '',

  useCommunityServer: false,
  communityServer: '13.55.183.221:49625',
  serverPassword: '',
  sessionPassword: '',
  listHostedSessions: true,
  voiceChat: true,
  voiceTalkMode: 'hold',
  voiceRange: 20,
  otherAppMusic: 'play',

  renderer: 'metal',
  metalFX: false,
  metalFXFactor: 1.5,
  upscaling: false,
  upscaler: 'sharpen',
  upscaleFactor: 1.5,
  fpsCounter: false,
  metalHud: false,
  fpsLimit: 60,
  vsync: 'on',
  resolution: 'Auto',
  aspectRatio: 'Auto',
  screenType: 'fullscreen',
  verticalMode: 0,
  frameScaling: '1.0',
  directX: 11,
  lowerFpsWhenHot: true,
  detailedLogging: false,
  lowMemory: 'auto',
  textureCache: 'Auto',
  streamingMemory: 'Full',
  ignoreSuggestedLimits: false,
  pauseOnFocusLoss: true,

  textureQuality: 'High',
  shaderQuality: 'High',
  shadowQuality: 'High',
  softShadows: 'Soft',
  reflectionQuality: 'High',
  reflectionMsaa: 'Off',
  waterQuality: 'High',
  particlesQuality: 'High',
  grassQuality: 'High',
  postFx: 'High',
  msaa: 'Off',
  taa: true,
  fxaa: true,
  anisotropic: true,
  tessellation: true,
  ao: true,
  populationDensity: 'Normal',
  populationVariety: 'Normal',
  distanceScaling: '100%',
  extendedDistanceScaling: '0%',
  detailDistance: '50%',
  pedDetailDistance: '50%',
  vehicleDetailDistance: '50%',
  drawDistance: '50%',
  viewDistance: 0,
  longShadows: true,
  highResShadows: false,
  highDetailFlying: false,
  motionBlur: 'Off',
  dof: true,
  volumetricFog: true,
  particleShadows: true,
  smallObjectShadows: true,
  reflectionBlur: true,

  touchControlsEnabled: true,
  touchLookSensitivity: 50,
  steering: 'stick',
  touchOpacity: 70,
  staticJoystick: false,
  gyroSteering: false,
  slideToAim: true,
  vibration: true,
  minimapTopLeft: false,
  minimap3D: true,
  minimapLanes: true,
  cutsceneBars: true,
  cutsceneDof: true,
  fpsAimFov: 45,
  touchHideTags: false,
  xboxPrompts: true,
  rdr2Movement: false,
  weaponWheelVignette: true,
  sprintMode: 'hold',
};

const KEY = 'nusabay.client.settings.v2';
const OLD_KEY = 'nusabay.client.settings.v1';

// Where the app connects is fixed by the build. Older versions let players edit
// these fields, so a saved value is ignored: a wrong one would lock them out and
// there is no field left to correct it.
const CONNECTION = {
  apiBase: DEFAULTS.apiBase,
  serverHost: DEFAULTS.serverHost,
  resourceHost: DEFAULTS.resourceHost,
  discordClientId: DEFAULTS.discordClientId,
  discordRedirectUri: DEFAULTS.discordRedirectUri,
  discordGuildId: DEFAULTS.discordGuildId,
  discordInviteUrl: DEFAULTS.discordInviteUrl,
  useCommunityServer: DEFAULTS.useCommunityServer,
  communityServer: DEFAULTS.communityServer,
  serverPassword: DEFAULTS.serverPassword,
  sessionPassword: DEFAULTS.sessionPassword,
} satisfies Partial<Settings>;

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = (await AsyncStorage.getItem(KEY)) || (await AsyncStorage.getItem(OLD_KEY));
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw), ...CONNECTION };
  } catch {
    return { ...DEFAULTS };
  }
}

export function settingsXml(s: Settings): string {
  const opt = (v: string) => `value="${v}"`;
  const text = (name: string, value: string) => `<${name} ${opt(value)} />`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Settings>
  <version ${opt('1')} />
  <configSource>SMC_AUTO</configSource>
  ${text('graphics', s.renderer === 'dxmt' ? 'DXMT' : 'Metal')}
  ${text('DirectX_Version', String(s.directX))}
  ${text('Tessellation', s.tessellation ? '1' : '0')}
  ${text('MSAA', s.msaa)}
  ${text('TXAA', s.taa ? '1' : '0')}
  ${text('FXAA', s.fxaa ? '1' : '0')}
  ${text('Anisotropic', s.anisotropic ? '1' : '0')}
  ${text('TextureQuality', s.textureQuality)}
  ${text('ShaderQuality', s.shaderQuality)}
  ${text('ShadowQuality', s.shadowQuality)}
  ${text('ReflectionQuality', s.reflectionQuality)}
  ${text('WaterQuality', s.waterQuality)}
  ${text('ParticleQuality', s.particlesQuality)}
  ${text('GrassQuality', s.grassQuality)}
  ${text('PostFX', s.postFx)}
  ${text('PopulationDensity', s.populationDensity)}
  ${text('PopulationVariety', s.populationVariety)}
  ${text('LodScale', s.distanceScaling)}
  ${text('ExtendedDistanceScaling', s.extendedDistanceScaling)}
  ${text('PedVarietyMultiplier', s.populationVariety)}
  ${text('VehicleVarietyMultiplier', s.populationVariety)}
  ${text('MotionBlurStrength', s.motionBlur)}
  ${text('DOF', s.dof ? '1' : '0')}
  ${text('VSync', s.vsync === 'on' ? '1' : '0')}
  ${text('PauseOnFocusLoss', s.pauseOnFocusLoss ? '1' : '0')}
  ${text('IgnoreSuggestedLimits', s.ignoreSuggestedLimits ? '1' : '0')}
  ${text('VideoCardDescription', s.renderer.toUpperCase())}
  ${text('Resolution', s.resolution)}
  ${text('FrameScaling', s.frameScaling)}
</Settings>
`;
}

export function macportIni(s: Settings): string {
  const lines = [
    `dxmt=${s.renderer === 'dxmt' ? 1 : 0}`,
    `metal=${s.renderer !== 'dxmt' ? 1 : 0}`,
    `metal4=${s.renderer === 'metal4' ? 1 : 0}`,
    `renderer=${s.renderer}`,
    `metalfx=${s.metalFX ? 1 : 0}`,
    `metalfxFactor=${s.metalFXFactor}`,
    `upscaling=${s.upscaling ? 1 : 0}`,
    `upscaler=${s.upscaler}`,
    `upscaleFactor=${s.upscaleFactor}`,
    `fpscounter=${s.fpsCounter ? 1 : 0}`,
    `metalhud=${s.metalHud ? 1 : 0}`,
    `fpsLimit=${s.fpsLimit}`,
    `vsync=${s.vsync === 'on' ? 1 : s.vsync === 'half' ? 2 : 0}`,
    `resolution=${s.resolution}`,
    `aspect=${s.aspectRatio}`,
    `screenType=${s.screenType}`,
    `verticalMode=${s.verticalMode}`,
    `frameScaling=${s.frameScaling}`,
    `directX=${s.directX}`,
    `lowerFpsWhenHot=${s.lowerFpsWhenHot ? 1 : 0}`,
    `detailedLogging=${s.detailedLogging ? 1 : 0}`,
    `lowMemory=${s.lowMemory}`,
    `textureCache=${s.textureCache}`,
    `streamingMemory=${s.streamingMemory}`,
    `pauseOnFocusLoss=${s.pauseOnFocusLoss ? 1 : 0}`,
    `ignoreSuggestedLimits=${s.ignoreSuggestedLimits ? 1 : 0}`,
    `textureQuality=${s.textureQuality}`,
    `shaderQuality=${s.shaderQuality}`,
    `shadowQuality=${s.shadowQuality}`,
    `softShadows=${s.softShadows}`,
    `reflectionQuality=${s.reflectionQuality}`,
    `reflectionMsaa=${s.reflectionMsaa}`,
    `waterQuality=${s.waterQuality}`,
    `particlesQuality=${s.particlesQuality}`,
    `grassQuality=${s.grassQuality}`,
    `postFx=${s.postFx}`,
    `msaa=${s.msaa}`,
    `taa=${s.taa ? 1 : 0}`,
    `fxaa=${s.fxaa ? 1 : 0}`,
    `anisotropic=${s.anisotropic ? 1 : 0}`,
    `tessellation=${s.tessellation ? 1 : 0}`,
    `ao=${s.ao ? 1 : 0}`,
    `populationDensity=${s.populationDensity}`,
    `populationVariety=${s.populationVariety}`,
    `distanceScaling=${s.distanceScaling}`,
    `extendedDistanceScaling=${s.extendedDistanceScaling}`,
    `detailDistance=${s.detailDistance}`,
    `pedDetailDistance=${s.pedDetailDistance}`,
    `vehicleDetailDistance=${s.vehicleDetailDistance}`,
    `drawDistance=${s.drawDistance}`,
    `longShadows=${s.longShadows ? 1 : 0}`,
    `highResShadows=${s.highResShadows ? 1 : 0}`,
    `highDetailFlying=${s.highDetailFlying ? 1 : 0}`,
    `motionBlur=${s.motionBlur}`,
    `dof=${s.dof ? 1 : 0}`,
    `volumetricFog=${s.volumetricFog ? 1 : 0}`,
    `particleShadows=${s.particleShadows ? 1 : 0}`,
    `smallObjectShadows=${s.smallObjectShadows ? 1 : 0}`,
    `reflectionBlur=${s.reflectionBlur ? 1 : 0}`,
    `touchLookSensitivity=${s.touchLookSensitivity}`,
    `steering=${s.steering}`,
    `touchOpacity=${s.touchOpacity}`,
    `staticJoystick=${s.staticJoystick ? 1 : 0}`,
    `gyroSteering=${s.gyroSteering ? 1 : 0}`,
    `slideToAim=${s.slideToAim ? 1 : 0}`,
    `vibration=${s.vibration ? 1 : 0}`,
    `minimapTopLeft=${s.minimapTopLeft ? 1 : 0}`,
    `minimap3D=${s.minimap3D ? 1 : 0}`,
    `minimapLanes=${s.minimapLanes ? 1 : 0}`,
    `cutsceneBars=${s.cutsceneBars ? 1 : 0}`,
    `cutsceneDof=${s.cutsceneDof ? 1 : 0}`,
    `fpsAimFov=${s.fpsAimFov}`,
    `touchHideTags=${s.touchHideTags ? 1 : 0}`,
    `xboxPrompts=${s.xboxPrompts ? 1 : 0}`,
    `rdr2Movement=${s.rdr2Movement ? 1 : 0}`,
    `weaponWheelVignette=${s.weaponWheelVignette ? 1 : 0}`,
    `sprintMode=${s.sprintMode}`,
    `voiceChat=${s.voiceChat ? 1 : 0}`,
    `voiceTalkMode=${s.voiceTalkMode}`,
    `voiceRange=${s.voiceRange}`,
    `otherAppMusic=${s.otherAppMusic}`,
    `useCommunityServer=${s.useCommunityServer ? 1 : 0}`,
    `communityServer=${s.communityServer}`,
    `serverPassword=${s.serverPassword}`,
    `sessionPassword=${s.sessionPassword}`,
    `listHostedSessions=${s.listHostedSessions ? 1 : 0}`,
    `serverHost=${s.serverHost}`,
    `resourceHost=${s.resourceHost}`,
    `playerName=${s.playerName}`,
    // The engine matches keys case-sensitively and parses with atoi:
    // `autofps` (CGame::Update) and `drawdistance` in metres, 0 = engine default
    // (MacportDrawDistance).
    `autofps=${s.lowerFpsWhenHot ? 1 : 0}`,
    `drawdistance=${s.viewDistance}`,
    '',
  ];
  return lines.join('\n');
}

async function writeEngineFiles(s: Settings): Promise<void> {
  const userDir = new Directory(Paths.document, 'Rockstar Games', 'GTA V');
  if (!userDir.exists) userDir.create({ intermediates: true, idempotent: true });
  const ini = new File(userDir, 'macport.ini');
  await ini.write(macportIni(s));
  const xml = new File(userDir, 'settings.xml');
  await xml.write(settingsXml(s));
  const cfg = new File(userDir, 'nusabay-client.json');
  await cfg.write(JSON.stringify({
    apiBase: s.apiBase,
    serverHost: s.serverHost,
    resourceHost: s.resourceHost,
    communityServer: s.useCommunityServer ? s.communityServer : '',
    discordClientId: s.discordClientId,
    discordRedirectUri: s.discordRedirectUri,
    updatedAt: Date.now(),
  }, null, 2));
}

export async function saveSettings(s: Settings): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(s));
  try {
    await writeEngineFiles(s);
  } catch {}
  // Native bridge menulis konfigurasi tambahan / launch engine jika modul tersedia.
  try {
    nusaEngine?.writeConfig?.(macportIni(s), settingsXml(s));
  } catch {}
}

export async function resetSettings(): Promise<Settings> {
  const s = { ...DEFAULTS };
  await saveSettings(s);
  return s;
}

export type CompatCall = {
  offset: number;
  arg0?: number;
  arg1?: number;
  arg2?: number;
};

export type CompatCallResult = {
  ok: boolean;
  result?: number;
  error?: string;
};

export type EngineLaunchResult = {
  ok: boolean;
  error?: string;
  detail?: string;
  engine?: string;
  compat?: string;
};

export type RoleplayLaunchInfo = {
  discord: string;
  name: string;
  first?: string;
  last?: string;
  roleplayName?: string;
  player?: string;
  token?: string;
  lease?: string;
  sessionCode?: string;
  /** Server-owned spawn identity name. Never raw coordinates from the client. */
  spawn?: string;
  /** Coordinates the server resolved for `spawn`; fallback for the ped position. */
  spawnPoint?: { x: number; y: number; z: number; h: number };
  /** Shared room on the server (UDP): `host:port`, this player's id and signing key. */
  p2pServer?: string;
  p2pPlayer?: string;
  p2pSecret?: string;
  /** Let the engine open its own private room instead of joining the shared one. */
  hostLocal?: boolean;
};

export const DEFAULT_SESSION_CODE = 'NVSABAYRP001';

export function buildRoleplayLaunchInfo(
  play: any,
  fallbackProfile: any,
  fallbackQb: any,
  fallbackName: string,
  fallbackToken = '',
): RoleplayLaunchInfo {
  const profile = play?.profile || fallbackProfile;
  const progress = play?.progress || {};
  const character = play?.character || progress.character || {};
  const identity = character.identity || {};
  const qb = play?.qb || fallbackQb;
  const name = String(profile?.displayName || profile?.name || profile?.username || character.name || qb?.name || fallbackName || 'Warga');
  const first = String(identity.first || qb?.charinfo?.firstname || name);
  const last = String(identity.last || qb?.charinfo?.lastname || 'NusaBay');
  const roleplayName = String(character.roleplayName || progress.roleplayName || character.name || name);
  const rawCode = String(play?.sessionCode || '').trim().toUpperCase();
  const spawn = String(play?.spawn || character.spawn || '').trim().toLowerCase();
  const rawPoint = play?.spawnPoint || character.spawnPoint || null;
  const spawnPoint = rawPoint && typeof rawPoint === 'object'
    ? {
        x: Number(rawPoint.x) || 0,
        y: Number(rawPoint.y) || 0,
        z: Number(rawPoint.z) || 0,
        h: Number(rawPoint.h) || 0,
      }
    : undefined;
  // The server decides: without all three (old server, or `set p2p_join 0`) the
  // engine hosts a private room, where the city loads but other players are absent.
  const p2pServer = String(play?.p2pServer || '');
  const p2pPlayer = String(play?.p2pPlayer || '').toLowerCase();
  const p2pSecret = String(play?.p2pSecret || '');
  const shared = p2pServer.length >= 23 && /^[0-9a-f]{16}$/.test(p2pPlayer) && p2pSecret !== '';
  return {
    discord: String(profile?.discord || qb?.discord || ''),
    name: roleplayName || name,
    first,
    last,
    roleplayName: roleplayName || name,
    player: String(play?.player || play?.id || ''),
    token: String(play?.token || fallbackToken || ''),
    lease: String(play?.lease || ''),
    sessionCode: rawCode || DEFAULT_SESSION_CODE,
    ...(spawn ? { spawn } : {}),
    ...(spawnPoint ? { spawnPoint } : {}),
    ...(shared ? { p2pServer, p2pPlayer, p2pSecret } : {}),
    hostLocal: !shared,
  };
}

export type EngineLaunchOptions = {
  compatPreStart?: CompatCall[];
  compatPostStart?: CompatCall[];
  roleplay?: RoleplayLaunchInfo;
  /** Global UI theme document (colors / css / js / htmlOverrides), server-owned. */
  theme?: Record<string, unknown> | null;
};

type NativeNusaEngine = {
  launch?: (payload: string) => Promise<unknown> | unknown;
  callCompat?: (offset: number, arg0?: number, arg1?: number, arg2?: number, onMain?: boolean) => Promise<number>;
  writeConfig?: (ini: string, xml: string) => boolean;
  /** Native UIKit spawn picker; resolves with the raw SpawnChoice enum. */
  openSpawnPicker?: (timeoutMs?: number) => Promise<unknown>;
  /** Append one line to the native chat scrollback (and the WebView transcript). */
  chatPush?: (payload: string) => Promise<unknown> | unknown;
  /** Replace the native chat scrollback wholesale. */
  chatReset?: (payload: string) => Promise<unknown> | unknown;
  /** Read the native chat scrollback oldest-first. */
  chatHistory?: () => Promise<unknown> | unknown;
  /** Native composer; resolves `{ok, text}` or `{ok:false, cancelled:true}`. */
  openChat?: (placeholder?: string) => Promise<unknown>;
  /** Dismiss the composer if it is up. */
  closeChat?: () => void;
  /** Engine creator file (Online/character.json); null when absent. */
  readCreatorJson?: () => string | null;
  /** Write the creator file; an empty string deletes it. */
  writeCreatorJson?: (json: string) => boolean;
  /** Open the in-engine freemode character creator. */
  openCreator?: (edit?: boolean) => Promise<string>;
};

let nusaEngine: NativeNusaEngine | null = null;
try {
  nusaEngine = requireNativeModule('NusaEngine') as NativeNusaEngine;
} catch {}
if (!nusaEngine) {
  try {
    nusaEngine = (NativeModules?.NusaEngine as NativeNusaEngine | undefined) ?? null;
  } catch {}
}

const toUInt = (value: number | undefined): number => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(n));
};

export async function engineLaunch(
  settings: Settings,
  options: EngineLaunchOptions = {},
): Promise<EngineLaunchResult> {
  if (!nusaEngine?.launch) return { ok: false, error: 'Native module NusaEngine belum terpasang.' };
  try {
    await saveSettings(settings);
    const payload = JSON.stringify({
      apiBase: settings.apiBase,
      serverHost: settings.serverHost,
      resourceHost: settings.resourceHost,
      renderer: settings.renderer,
      playerName: settings.playerName,
      communityServer: settings.useCommunityServer ? settings.communityServer : '',
      compatPreStart: options.compatPreStart ?? [],
      compatPostStart: options.compatPostStart ?? [],
      roleplay: options.roleplay ?? null,
      theme: options.theme ?? null,
    });
    const raw = await nusaEngine.launch(payload);
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed as EngineLaunchResult;
      } catch {}
      return { ok: true, detail: raw };
    }
    if (raw && typeof raw === 'object') return raw as EngineLaunchResult;
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

export async function engineCallCompat(
  offset: number,
  arg0 = 0,
  arg1 = 0,
  arg2 = 0,
  onMain = false,
): Promise<CompatCallResult> {
  if (!nusaEngine?.callCompat) {
    return { ok: false, error: 'Native callCompat belum tersedia.' };
  }
  try {
    const result = await nusaEngine.callCompat(
      toUInt(offset),
      toUInt(arg0),
      toUInt(arg1),
      toUInt(arg2),
      Boolean(onMain),
    );
    const numeric = typeof result === 'number' ? result : Number(result);
    if (!Number.isFinite(numeric)) return { ok: false, error: 'callCompat mengembalikan nilai tidak valid.' };
    return { ok: true, result: numeric };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

export async function engineCallCompatMany(
  calls: CompatCall[],
  onMain = false,
): Promise<CompatCallResult[]> {
  const results: CompatCallResult[] = [];
  for (const call of calls) {
    results.push(await engineCallCompat(call.offset, call.arg0 ?? 0, call.arg1 ?? 0, call.arg2 ?? 0, onMain));
  }
  return results;
}

export type SpawnPickerResult = {
  ok: boolean;
  /** Server spawn name the chosen enum maps to, when a choice was made. */
  spawn?: string;
  /** Raw `SpawnChoice` enum from the engine (1...4). */
  choice?: number;
  /** True when the player closed the panel without picking (timeout). */
  cancelled?: boolean;
  error?: string;
};

/**
 * Open the engine's native spawn picker and translate its answer.
 *
 * The native side resolves with the raw `SpawnChoice` enum (1...4, grid order) —
 * see `SpawnButton`'s block at libgtacompat `0x721e4`, which CASes the enum into
 * the latch at `0x4108a0`. The server sends `spawnPickerMap` so the enum is turned
 * into one of `SPAWN_POINTS` here, in JS, which means the order can change without
 * a new IPA. A slot the server does not map is reported as `cancelled` rather than
 * guessed, so an unknown button can never teleport a player somewhere unintended.
 */
export async function engineSpawnPicker(
  spawnPickerMap: Record<string, string> | undefined,
  timeoutMs = 45_000,
): Promise<SpawnPickerResult> {
  if (!nusaEngine?.openSpawnPicker) {
    return { ok: false, error: 'Native openSpawnPicker belum tersedia.' };
  }
  try {
    const raw = await nusaEngine.openSpawnPicker(timeoutMs);
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const result = (parsed ?? {}) as Record<string, unknown>;
    const choice = Number(result.choice ?? 0);
    if (!Number.isFinite(choice) || choice <= 0) {
      return { ok: false, cancelled: true, choice: 0 };
    }
    const spawn = spawnPickerMap?.[String(choice)];
    if (!spawn) {
      return { ok: false, cancelled: true, choice, error: `Slot spawn ${choice} belum dipetakan.` };
    }
    return { ok: true, spawn, choice };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

export function engineAvailable(): boolean {
  return Boolean(nusaEngine?.launch);
}

// ---- In-game chat -----------------------------------------------------------
//
// The server is authoritative for what a line means (plain say, `/me`, `/do`,
// `/ooc`, `/911`, …). Native owns the composer and the scrollback so the
// keyboard and the transcript behave like the rest of the game UI, and JS
// mirrors every line back into the WebView HUD so the transcript is visible
// while the composer is closed.

export type ChatLine = {
  text: string;
  /** `chat` | `me` | `do` | `ooc` | `system` | `command` */
  kind: string;
  author?: string;
  at?: number;
};

export type ChatComposerResult = { ok: true; text: string } | { ok: false; cancelled?: boolean; reason?: string };

/** Push one line into the native transcript. No-op when the engine is absent. */
export function engineChatPush(line: ChatLine | string): void {
  if (!nusaEngine?.chatPush) return;
  const payload = typeof line === 'string' ? JSON.stringify({ text: line, kind: 'chat' }) : JSON.stringify(line);
  try {
    const out = nusaEngine.chatPush(payload);
    if (out && typeof (out as any).catch === 'function') (out as any).catch(() => {});
  } catch {}
}

/** Replace the whole native transcript (after a rejoin or a server resync). */
export function engineChatReset(lines: ChatLine[]): void {
  if (!nusaEngine?.chatReset) return;
  try {
    const out = nusaEngine.chatReset(JSON.stringify(lines));
    if (out && typeof (out as any).catch === 'function') (out as any).catch(() => {});
  } catch {}
}

/** Read the native transcript, oldest first. */
export async function engineChatHistory(): Promise<ChatLine[]> {
  if (!nusaEngine?.chatHistory) return [];
  try {
    const raw = await nusaEngine.chatHistory();
    const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(list)) return [];
    return list
      .map((row: any) => ({
        text: String(row?.text ?? ''),
        kind: String(row?.kind ?? 'chat'),
        author: row?.author ? String(row.author) : '',
        at: Number(row?.at ?? 0) || undefined,
      }))
      .filter((line) => line.text.length > 0);
  } catch {
    return [];
  }
}

/**
 * Raise the native composer and wait for the player to submit or dismiss it.
 * Resolves `{ok:false, cancelled:true}` when the engine is not running, so the
 * caller can fall back to a WebView text field without losing the keystroke.
 */
export async function engineChatCompose(placeholder?: string): Promise<ChatComposerResult> {
  if (!nusaEngine?.openChat) return { ok: false, cancelled: true, reason: 'native-chat-unavailable' };
  try {
    const raw = await nusaEngine.openChat(placeholder);
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const result = (parsed ?? {}) as Record<string, unknown>;
    if (result.ok === true) {
      const text = String(result.text ?? '').trim();
      if (text) return { ok: true, text };
    }
    return { ok: false, cancelled: true, reason: String(result.reason ?? 'cancelled') };
  } catch (e: any) {
    return { ok: false, cancelled: true, reason: e?.message || String(e) };
  }
}

/** Dismiss the native composer (used when another screen takes focus). */
export function engineChatClose(): void {
  try {
    nusaEngine?.closeChat?.();
  } catch {}
}

/** Character creator file: the engine's own record of the ped's looks. */
export function creatorRead(): string | null {
  try {
    const raw = nusaEngine?.readCreatorJson?.();
    return typeof raw === 'string' && raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

export function creatorWrite(json: string): boolean {
  try {
    return Boolean(nusaEngine?.writeCreatorJson?.(json));
  } catch {
    return false;
  }
}

export async function creatorOpen(edit = false): Promise<{ ok: boolean; detail: string }> {
  if (!nusaEngine?.openCreator) return { ok: false, detail: 'Creator native belum tersedia.' };
  try {
    const detail = String(await nusaEngine.openCreator(edit));
    return { ok: detail === 'opened', detail };
  } catch (e: any) {
    return { ok: false, detail: e?.message || String(e) };
  }
}
