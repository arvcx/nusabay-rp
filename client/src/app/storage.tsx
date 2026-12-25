import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Linking, Text, View } from 'react-native';
import { bytes, date } from '../format';
import { useApp } from '../store';
import { C, S, T } from '../theme';
import { Button, Notice, Panel, Progress, Row, Screen, Section, useRefresh } from '../ui';
import { usePlay } from '../usePlay';

function GameData() {
  const app = useApp();
  const { downloadGame } = usePlay();
  const [busy, setBusy] = useState(false);
  const check = app.gameCheck;
  const dl = app.gameDownload;
  const locked = Boolean(app.gameData?.locked) || (app.gameData?.requiredVip !== false && !app.vipActive);
  const available = Boolean(app.gameData?.available || check?.fileCount);
  const started = dl.active || dl.paused || Boolean(dl.error);

  const act = async (job: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await job();
    } finally {
      setBusy(false);
    }
  };
  const cancel = () =>
    Alert.alert('Hentikan unduhan?', 'File yang sudah selesai tetap tersimpan. File yang sedang diunduh diulang dari awal.', [
      { text: 'Batal', style: 'cancel' },
      { text: 'Hentikan', style: 'destructive', onPress: () => void app.cancelGameDownload() },
    ]);

  if (check?.ready) {
    return (
      <Section title="Data game GTA V">
        <Panel>
          <Row title="Lengkap" value={bytes(check.downloadedBytes || check.commonBytes)} />
        </Panel>
        <Button title="Periksa file" variant="secondary" onPress={() => void act(app.refreshGameData)} loading={busy} />
      </Section>
    );
  }

  return (
    <Section title="Data game GTA V">
      {started ? (
        <>
          <Progress percent={dl.percent} label="Unduhan data game" color={dl.active ? C.accent : C.dim} />
          <Text style={[T.number, { color: C.muted }]}>
            {dl.percent}%, {bytes(dl.bytesDone)} dari {bytes(dl.bytesTotal)}
          </Text>
          <Text style={[T.sub, dl.error ? { color: C.danger } : null]}>
            {dl.error || (dl.active ? `File ${Math.min(dl.doneCount + 1, dl.totalCount)} dari ${dl.totalCount}` : 'Unduhan dijeda.')}
          </Text>
          <View style={{ flexDirection: 'row', gap: S.md }}>
            {dl.active ? (
              app.nativeDownloads ? (
                <Button title="Jeda" variant="secondary" onPress={() => void app.pauseGameDownload()} style={{ flex: 1 }} />
              ) : null
            ) : (
              <Button title="Lanjutkan" onPress={() => void app.resumeGameDownload()} style={{ flex: 1 }} />
            )}
            {app.nativeDownloads ? <Button title="Hentikan" variant="danger" onPress={cancel} style={{ flex: 1 }} /> : null}
          </View>
        </>
      ) : (
        <>
          <Text style={T.sub}>
            {check?.missingCount
              ? `Kurang ${check.missingCount} file, ${bytes(check.missingBytes)}. Tanpa data ini game tidak bisa dibuka.`
              : 'Belum terpasang. Tanpa data ini game tidak bisa dibuka.'}
          </Text>
          {!app.token ? (
            <Button title="Masuk dengan Discord" onPress={() => void app.login()} loading={app.busy} />
          ) : locked ? (
            <Button title="Lihat paket VIP" onPress={() => router.push('/store')} hint="Unduhan data game khusus member VIP" />
          ) : (
            <Button title="Unduh data game" onPress={() => void act(downloadGame)} loading={busy} disabled={!available} />
          )}
          {app.token && locked ? <Text style={T.caption}>Unduhan ini khusus member VIP.</Text> : null}
          {app.token && !locked && !available ? <Text style={T.caption}>Admin belum menyediakan data game di server.</Text> : null}
        </>
      )}
    </Section>
  );
}

function CityData() {
  const app = useApp();
  const packs = app.resources?.packs || [];
  const installed = app.resourceState?.packs || [];
  const missing = packs.filter((p) => !installed.some((x) => x.key === p.key && x.etag === p.etag));
  const size = (list: { bytes?: number }[]) => bytes(list.reduce((sum, p) => sum + (Number(p.bytes) || 0), 0));
  const known = packs.length > 0;
  const ready = known && app.updateCheck.resourceReady;

  const reinstall = () =>
    Alert.alert('Pasang ulang data kota?', `Semua data kota diunduh lagi (${size(packs)}). Lakukan ini kalau tampilan kota rusak atau kosong.`, [
      { text: 'Batal', style: 'cancel' },
      { text: 'Pasang ulang', onPress: () => void app.installResources(true) },
    ]);
  const importZip = async () => {
    const state = await app.importManualResources();
    if (state) Alert.alert('Data kota terpasang', 'File ZIP yang kamu simpan sudah dipakai.');
  };

  return (
    <>
      <Section title="Data kota" note="Tampilan HUD, ponsel, peta, dan isi kota. Diperbarui dari server.">
        <Panel>
          <Row title="Status" value={!known ? 'Belum bisa diperiksa' : ready ? 'Terbaru' : missing.length ? `Ada pembaruan, ${size(missing)}` : 'Ada pembaruan'} />
          {installed.length ? <Row title="Terpasang" value={size(installed)} /> : null}
          {app.resourceState?.installedAt ? (
            <Row title="Terakhir dipasang" value={date(app.resourceState.installedAt / 1000)} />
          ) : null}
        </Panel>
        {ready ? (
          <Button title="Pasang ulang" variant="secondary" onPress={reinstall} loading={app.busy} />
        ) : (
          <Button title="Pasang pembaruan" onPress={() => void app.installResources(false)} loading={app.busy} disabled={!known} />
        )}
      </Section>

      {!ready && missing.length ? (
        <Section title="Unduhan sering putus?">
          <Text style={T.sub}>
            Unduh file di bawah lewat Safari, simpan ke Files, iPhone Saya, NusaBay tanpa mengubah namanya, lalu kembali ke sini.
          </Text>
          <Panel>
            {missing.map((p) => (
              <Row key={p.key} title={p.key} value={bytes(p.bytes)} onPress={() => Linking.openURL(p.url).catch(() => {})} hint="Buka di Safari" />
            ))}
          </Panel>
          <Button title="Pasang file yang sudah disimpan" variant="secondary" onPress={() => void importZip()} loading={app.busy} />
        </Section>
      ) : null}
    </>
  );
}

export default function StorageScreen() {
  const app = useApp();
  const refreshControl = useRefresh(app.checkUpdates);
  useEffect(() => {
    void app.refreshGameData();
  }, []);

  return (
    <Screen refreshControl={refreshControl}>
      {app.error ? <Notice tone="error" text={app.error} action={{ title: 'Tutup', onPress: () => app.setError('') }} /> : null}
      <GameData />
      <CityData />
    </Screen>
  );
}
