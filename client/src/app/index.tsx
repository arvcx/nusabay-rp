import { router } from 'expo-router';
import { Alert, Image, Linking, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { LoadingLogo } from '../components/LoadingLogo';
import { bytes, money } from '../format';
import { useApp } from '../store';
import { C, S, T } from '../theme';
import { Button, Notice, Panel, Progress, Row, Screen, Section, StatusDot, useRefresh, useWide } from '../ui';
import { MAX_SLOTS, spawnLabel, usePlay, type PlayStep } from '../usePlay';

function ServerStatus({ step }: { step: PlayStep }) {
  const app = useApp();
  const text =
    step === 'checking'
      ? 'Memeriksa server'
      : step === 'server-down'
        ? 'Server tidak merespons'
        : `${app.server?.players ?? 0}${app.server?.maxPlayers ? ` dari ${app.server.maxPlayers}` : ''} pemain online`;
  return (
    <View style={st.status} accessible accessibilityLabel={text}>
      <StatusDot color={step === 'checking' ? C.dim : step === 'server-down' ? C.danger : C.ok} />
      <Text style={T.sub}>{text}</Text>
    </View>
  );
}

function Hero() {
  const app = useApp();
  const { step, run } = usePlay();
  const character = app.token ? app.characters.find((c) => c.id === app.selectedCharacterId) : undefined;
  const job = character?.job;
  const accountName = app.profile?.displayName || app.profile?.username || app.accountName;

  const title = !app.token ? 'Masuk ke kota' : character?.name || (accountName ? `Halo, ${accountName}` : 'Siapkan karaktermu');
  const sub = !app.token
    ? 'Pakai akun Discord yang sudah bergabung di server NusaBay dan punya role warga.'
    : character
      ? `${job?.label || 'Warga'}${job?.grade?.name ? `, ${job.grade.name}` : ''}`
      : '';

  const pendingBytes = (app.resources?.packs || [])
    .filter((p) => !app.resourceState?.packs?.some((x) => x.key === p.key && x.etag === p.etag))
    .reduce((sum, p) => sum + (Number(p.bytes) || 0), 0);
  const gd = app.gameDownload;

  // One line on what is missing, and the one action that solves it.
  const next: Record<PlayStep, { action: string; why?: string }> = {
    checking: { action: 'Memeriksa server' },
    'server-down': {
      action: 'Hubungi lagi',
      why: 'Server NusaBay tidak merespons. Periksa internetmu, atau lihat kabarnya di Discord.',
    },
    login: { action: 'Masuk dengan Discord' },
    'no-engine': {
      action: 'Game tidak ada di versi ini',
      why: 'Aplikasi yang terpasang hanya berisi launcher. Tanyakan versi lengkapnya di Discord NusaBay.',
    },
    update: {
      action: 'Pasang pembaruan',
      why: `Data kota harus diperbarui sebelum main${pendingBytes ? ` (${bytes(pendingBytes)})` : ''}.`,
    },
    'game-vip': {
      action: 'Lihat paket VIP',
      why: 'Data game belum ada di perangkat ini. Unduhannya khusus member VIP.',
    },
    'game-missing': {
      action: 'Unduh data game',
      why: `Data game belum lengkap${app.gameCheck?.missingBytes ? `, kurang ${bytes(app.gameCheck.missingBytes)}` : ''}. Sebaiknya pakai Wi-Fi.`,
    },
    'game-downloading': { action: 'Jeda unduhan', why: 'Data game sedang diunduh.' },
    'game-paused': { action: 'Lanjutkan unduhan', why: gd.error || 'Unduhan data game dijeda.' },
    'no-character': {
      action: app.characters.length ? 'Pilih karakter' : 'Buat karakter',
      why: app.characters.length ? undefined : 'Kamu perlu satu karakter untuk masuk kota.',
    },
    ready: { action: 'Main' },
  };
  const { action, why } = next[step];
  const downloading = step === 'game-downloading';
  const showProgress = downloading || step === 'game-paused';

  return (
    <View style={{ gap: S.xl }}>
      <View style={{ gap: S.xs }}>
        <Text style={T.display} accessibilityRole="header" numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7}>
          {title}
        </Text>
        {sub ? <Text style={T.body}>{sub}</Text> : null}
        {character ? (
          <Text style={[T.sub, { fontVariant: ['tabular-nums'] }]}>
            Tunai {money(character.money?.cash)}, bank {money(character.money?.bank)}
          </Text>
        ) : null}
      </View>

      <View style={{ gap: S.md }}>
        {why ? <Text style={[T.sub, step === 'game-paused' && gd.error ? { color: C.danger } : null]}>{why}</Text> : null}
        {showProgress ? (
          <View style={{ gap: S.sm }}>
            <Progress percent={gd.percent} label="Unduhan data game" color={downloading ? C.accent : C.dim} />
            <Text style={[T.number, { color: C.muted }]}>
              {gd.percent}%, {bytes(gd.bytesDone)} dari {bytes(gd.bytesTotal)}
            </Text>
          </View>
        ) : null}
        {downloading && !app.nativeDownloads ? null : (
          <Button
            title={app.busy ? 'Menyiapkan' : action}
            large
            variant={downloading ? 'secondary' : 'primary'}
            onPress={() => void run()}
            loading={app.busy || step === 'checking'}
            disabled={step === 'no-engine'}
          />
        )}
        {app.busy && app.contentProgress ? <Text style={T.sub}>Mengambil data kota dari server.</Text> : null}
      </View>
    </View>
  );
}

/** Actions that only exist while this phone has a session in the city. */
function InCity() {
  const app = useApp();
  if (!app.play) return null;

  const chat = async () => {
    const res = await app.sendChat('Tulis pesan atau /perintah');
    if (!res.ok && !res.cancelled) Alert.alert('Pesan tidak terkirim', res.error || 'Coba lagi.');
  };
  const spawn = async () => {
    const res = await app.changeSpawn();
    if (res.cancelled) return;
    if (!res.ok) Alert.alert('Titik kedatangan tidak berubah', res.error || 'Coba lagi.');
    else Alert.alert('Titik kedatangan disimpan', `Kamu muncul di ${spawnLabel(res.spawn)} saat respawn berikutnya.`);
  };
  const looks = async () => {
    const res = await app.openCreator();
    if (!res.ok) Alert.alert('Editor belum bisa dibuka', 'Tunggu sampai karaktermu sudah berdiri di kota, lalu coba lagi.');
  };

  return (
    <Section title="Sedang di kota">
      <Panel>
        {app.creatorDone ? null : (
          <Row title="Atur wajah dan rambut" detail="Sekali untuk tiap karakter" onPress={() => void looks()} />
        )}
        <Row title="Titik kedatangan" value={spawnLabel(app.play.spawn)} onPress={() => void spawn()} />
        <Row title="Tulis obrolan" onPress={() => void chat()} />
      </Panel>
    </Section>
  );
}

function Menu() {
  const app = useApp();
  const vip = app.vipActive ? (app.vip?.daysLeft ? `Sisa ${app.vip.daysLeft} hari` : 'Aktif') : app.token ? 'Belum aktif' : undefined;
  return (
    <>
      <Panel>
        {app.token ? (
          <Row title="Karakter" value={`${app.characters.length} dari ${MAX_SLOTS} slot`} onPress={() => router.push('/characters')} />
        ) : null}
        <Row title="Toko VIP" value={vip} onPress={() => router.push('/store')} />
      </Panel>
      <Panel>
        <Row title="Pengaturan" onPress={() => router.push('/settings')} />
        {app.token ? <Row title="Akun" onPress={() => router.push('/account')} /> : null}
        <Row title="Discord NusaBay" onPress={() => Linking.openURL(app.effectiveDiscordInvite).catch(() => {})} />
      </Panel>
    </>
  );
}

/**
 * The Davis photo from the loading screen, in black and white so the page keeps one accent. The fade into
 * the page colour is baked into the file, so text below it sits on plain background.
 */
function City({ wide }: { wide: boolean }) {
  const { width } = useWindowDimensions();
  return (
    <Image
      source={wide ? require('../../assets/home-landscape.jpg') : require('../../assets/home-portrait.jpg')}
      style={{ position: 'absolute', top: 0, left: 0, width, height: wide ? (width * 800) / 1900 : (width * 1333) / 1170 }}
      resizeMode="cover"
      accessible={false}
      accessibilityElementsHidden
      accessibilityIgnoresInvertColors
    />
  );
}

export default function Home() {
  const app = useApp();
  const wide = useWide();
  const { step } = usePlay();
  const refreshControl = useRefresh(app.refresh);

  if (!app.settings) {
    return (
      <View style={st.loading}>
        <LoadingLogo />
      </View>
    );
  }

  return (
    <Screen top wide={wide} refreshControl={refreshControl} backdrop={<City wide={wide} />}>
      <View style={st.top}>
        <Image source={require('../../assets/nusabay-logo-n.png')} style={st.logo} accessibilityLabel="NusaBay RP" accessibilityIgnoresInvertColors />
        <View style={{ flexGrow: 1 }} />
        <ServerStatus step={step} />
      </View>

      {app.error ? <Notice tone="error" text={app.error} action={{ title: 'Tutup', onPress: () => app.setError('') }} /> : null}

      <View style={wide ? st.columns : st.stack}>
        <View style={wide ? { flex: 1.1 } : null}>
          <Hero />
        </View>
        <View style={[{ gap: S.xl }, wide && { flex: 1 }]}>
          <InCity />
          <Menu />
        </View>
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg },
  top: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: S.md, rowGap: S.xs },
  logo: { width: 36, height: 36, borderRadius: 9 },
  status: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
  // Leaves the skyline visible between the status line and the character.
  stack: { gap: S.xxl, marginTop: 180 },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: S.xxl },
});
