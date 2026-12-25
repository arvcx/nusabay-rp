import { router } from 'expo-router';
import { Alert } from 'react-native';
import { buildRoleplayLaunchInfo, engineAvailable, engineLaunch } from './settings';
import { useApp } from './store';

/** Character slots per account, enforced by the server. */
export const MAX_SLOTS = 5;

/** Server spawn names (SPAWN_POINTS) with the labels players know. */
export const SPAWNS = [
  { value: 'legion', label: 'Legion Square', detail: 'Pusat kota Los Santos' },
  { value: 'alta', label: 'Alta Street', detail: 'Dalam kota' },
  { value: 'garage', label: 'Garasi Kota', detail: 'Dekat Legion Square' },
  { value: 'airport', label: 'Bandara LS', detail: 'Selatan kota' },
  { value: 'sandy', label: 'Sandy Shores', detail: 'Kota kecil di gurun' },
  { value: 'paleto', label: 'Paleto Bay', detail: 'Ujung utara peta' },
];

export function spawnLabel(name?: string): string {
  return SPAWNS.find((s) => s.value === name)?.label || name || '';
}

export type PlayStep =
  | 'checking'
  | 'server-down'
  | 'login'
  | 'no-engine'
  | 'update'
  | 'game-vip'
  | 'game-downloading'
  | 'game-paused'
  | 'game-missing'
  | 'no-character'
  | 'ready';

/** What stands between the player and the city, and the one action that moves on. */
export function usePlay() {
  const app = useApp();
  const locked = Boolean(app.gameData?.locked) || (app.gameData?.requiredVip !== false && !app.vipActive);

  let step: PlayStep = 'ready';
  if (!app.server) step = app.serverChecked ? 'server-down' : 'checking';
  else if (!app.token) step = 'login';
  else if (!engineAvailable()) step = 'no-engine';
  else if (app.updateCheck.resourceNeeded) step = 'update';
  else if (app.updateCheck.gameDataNeeded) {
    if (app.gameDownload.active) step = 'game-downloading';
    else if (app.gameDownload.paused || app.gameDownload.error) step = 'game-paused';
    else step = locked ? 'game-vip' : 'game-missing';
  } else if (!app.selectedCharacterId) step = 'no-character';

  const launch = async (characterId?: number) => {
    const s = app.settings;
    if (!s) return;
    const pd = await app.connect(characterId);
    if (!pd) return;
    const res = await engineLaunch(s, {
      roleplay: buildRoleplayLaunchInfo(pd, app.profile, app.qb, s.playerName, app.token),
      theme: (pd as any)?.theme ?? null,
    });
    if (res.ok) {
      app.logLocal('engine', `Engine start · ${res.detail || ''}`);
      return;
    }
    app.logLocal('engine-error', res.error || 'Engine gagal start');
    Alert.alert('Game gagal dibuka', res.error || 'Tutup aplikasi, buka lagi, lalu coba sekali lagi.');
  };

  const downloadGame = async () => {
    const fresh = await app.refreshGameData();
    if ((fresh?.files?.length || 0) > 0 || app.gameCheck?.fileCount) {
      await app.startGameDataDownload();
      return;
    }
    app.setError('Data game belum tersedia di server. Tanyakan ke admin di Discord.');
  };

  const run = async (characterId = app.selectedCharacterId || undefined) => {
    switch (step) {
      case 'server-down':
        return app.refresh();
      case 'login':
        return app.login();
      case 'update':
        await app.installResources(false);
        return;
      case 'game-vip':
        return router.push('/store');
      case 'game-downloading':
        return app.pauseGameDownload();
      case 'game-paused':
        return app.resumeGameDownload();
      case 'game-missing':
        return downloadGame();
      case 'no-character':
        return router.push(app.characters.length ? '/characters' : '/character-new');
      case 'ready':
        return launch(characterId);
      default:
        return;
    }
  };

  return { step, run, downloadGame };
}
