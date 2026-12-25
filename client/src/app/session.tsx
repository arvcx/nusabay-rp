import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { buildRoleplayLaunchInfo, engineAvailable, engineLaunch } from '../settings';
import { useApp } from '../store';
import { C } from '../theme';
import { Badge, Button, Card, Field, Reveal, Row, Screen, Section } from '../ui';

export default function SessionScreen() {
  const app = useApp();
  const s = app.settings;
  const [serverPassword, setServerPassword] = useState(s?.serverPassword || '');
  const [sessionPassword, setSessionPassword] = useState(s?.sessionPassword || '');
  const [community, setCommunity] = useState(s?.communityServer || '');
  if (!s) return <View style={st.wrap} />;

  const savePasswords = async () => {
    await app.updateSettings({ ...s, serverPassword, sessionPassword, communityServer: community.trim() });
    Alert.alert('Tersimpan', 'Pengaturan sesi disimpan.');
  };

  const play = async () => {
    const pd = await app.connect(app.selectedCharacterId || undefined);
    if (!pd) return;
    if (engineAvailable()) {
      const res = await engineLaunch(s, {
        roleplay: buildRoleplayLaunchInfo(pd, app.profile, app.qb, s.playerName, app.token),
        theme: (pd as any)?.theme ?? null,
      });
      if (res.ok) {
        app.logLocal('engine', `Engine start · ${res.detail || ''}`);
      } else {
        app.logLocal('engine-error', res.error || 'Engine gagal start');
        Alert.alert('Engine gagal start', res.error || 'Tidak diketahui');
      }
    } else {
      Alert.alert('Sesi siap', `Player ${pd.player || '-'}\nTicket ${pd.ticket || '-'}\nLease ${pd.lease || '-'}\n\nEngine belum terpasang di build ini.`);
    }
  };

  const pd = app.play;

  // Opens the engine's own 2x2 spawn panel, then commits the choice through
  // `spawn.set`. The engine hands back an enum, the server turns it into a real
  // position — the client never sends coordinates.
  const pickSpawn = async () => {
    if (!pd) {
      Alert.alert('Belum masuk kota', 'Mulai sesi dulu sebelum memilih titik spawn.');
      return;
    }
    const res = await app.changeSpawn();
    if (res.cancelled) return;
    if (!res.ok) {
      Alert.alert('Spawn gagal', res.error || 'Tidak diketahui');
      return;
    }
    Alert.alert('Titik spawn', `Spawn aktif: ${res.spawn}. Berlaku saat respawn berikutnya.`);
  };

  // Native composer, same as the engine's own chat box but wired to the RP
  // server. The server decides what the line means; nothing is interpreted here.
  const openChat = async () => {
    if (!pd) {
      Alert.alert('Belum masuk kota', 'Mulai sesi dulu sebelum membuka obrolan.');
      return;
    }
    const res = await app.sendChat('Tulis pesan atau /perintah');
    if (!res.ok && !res.cancelled) {
      Alert.alert('Chat gagal', res.error || 'Tidak diketahui');
    }
  };

  // First-spawn character creator: the engine's own freemode editor (heritage,
  // face, hair, overlays). Free once per character; after that the barber and
  // clinic change looks for a fee, so the button hides itself.
  const openCreator = async () => {
    if (!pd) {
      Alert.alert('Belum masuk kota', 'Mulai sesi dulu sebelum membuka kustomisasi karakter.');
      return;
    }
    const res = await app.openCreator();
    if (!res.ok) {
      Alert.alert('Kustomisasi gagal dibuka', res.detail || 'Engine belum siap. Tunggu sampai masuk kota.');
    }
  };

  return (
    <Screen>
      <Reveal from={8} duration={260} style={{ gap: 14 }}>
      <Section title="Play / Sesi Aktif" meta={pd ? 'AKTIF' : 'BELUM MAIN'}>
        <Card>
          <View style={st.rowBetween}>
            <Badge text={pd ? 'SESSION READY' : app.token ? 'SIAP MAIN' : 'BELUM LOGIN'} tone={pd ? 'green' : app.token ? 'amber' : 'muted'} />
            <Badge text={engineAvailable() ? 'ENGINE NATIVE' : 'ENGINE STUB'} tone={engineAvailable() ? 'cyan' : 'muted'} />
          </View>
          <Button title={app.busy ? 'MENYIAPKAN...' : 'MAIN'} subtitle="sync resource + play + session" big onPress={play} loading={app.busy} />
          <Button title="PILIH / BUAT KARAKTER" small variant="soft" onPress={() => { app.loadCharacters(); Alert.alert('Karakter', 'Buka menu Karakter di Beranda untuk memilih atau membuat karakter.'); }} />
          {app.error ? <Text style={st.error}>{app.error}</Text> : null}
          <Row label="Player ID" value={pd?.player || pd?.id || '-'} mono />
          <Row label="Ticket" value={pd?.ticket || '-'} mono />
          <Row label="Lease" value={pd?.lease || '-'} mono />
          <Row label="Token sesi" value={pd?.token ? `${pd.token.slice(0, 14)}...` : '-'} mono />
          <Row label="Phone" value={pd?.phoneNumber || pd?.phone || app.qb?.phone || '-'} mono />
          <Row label="Resource revision" value={pd?.resourceRevision ? pd.resourceRevision.slice(0, 16) : '-'} mono />
          <Row label="Membership" value={pd?.membership || '-'} />
          <Row label="Titik spawn" value={pd?.spawnLabel || pd?.spawn || '-'} />
          <Button
            title="UBAH SPAWN"
            subtitle="buka panel pilih titik kedatangan"
            small
            variant="soft"
            onPress={pickSpawn}
          />
          <Button
            title="OBROLAN"
            subtitle="kirim pesan atau /perintah ke kota"
            small
            variant="soft"
            onPress={openChat}
          />
          {app.creatorDone ? null : (
            <Button
              title="KUSTOM KARAKTER"
              subtitle="buka editor wajah, rambut, dan kulit di game (sekali)"
              small
              variant="soft"
              onPress={openCreator}
            />
          )}
          <Row label="Penampilan" value={app.creatorDone ? 'Tersimpan di server' : 'Belum diatur'} />
          <Row label="Welcome" value={pd?.welcome || '-'} last />
          <Row label="Karakter" value={pd?.character?.name || app.qb?.name || '-'} />
          <Row label="Karakter terpilih" value={app.characters.find((c) => c.id === app.selectedCharacterId)?.name || '-'} />
          <Row label="Konten" value={app.contentProgress || 'siap'} />
        </Card>
      </Section>

      <Section title="Koneksi & P2P">
        <Card style={{ gap: 0 }}>
          <Row label="Server API" value={s.apiBase.replace(/^https?:\/\//, '')} />
          <Row label="Server host" value={s.serverHost} />
          <Row label="Resource host" value={s.resourceHost} />
          <Row label="Community server" value={s.useCommunityServer ? s.communityServer : 'Off (DHT)'} />
          <Row label="Pemain online" value={app.server ? `${app.server.players ?? 0}/${app.server.maxPlayers ?? 64}` : '-'} />
          <Row label="Presence" value={app.presence ? `${app.presence.online ?? 0} online · ${app.presence.updated ? new Date(app.presence.updated * 1000).toLocaleTimeString('id-ID') : '-'}` : '-'} last />
        </Card>
      </Section>

      <Section title="Quick Session Settings">
        <Card>
          <Field label="Community Server" value={community} onChangeText={setCommunity} placeholder="13.55.183.221:49625" />
          <Field label="Server Password" value={serverPassword} onChangeText={setServerPassword} secureTextEntry />
          <Field label="Session Password" value={sessionPassword} onChangeText={setSessionPassword} secureTextEntry />
          <Button title="SIMPAN" small onPress={savePasswords} />
          <Button title="RESET SESI (PLAY ULANG)" small variant="ghost" onPress={() => { app.refresh(); }} />
        </Card>
      </Section>

      <Section title="Data Sesi">
        <Card style={{ gap: 0 }}>
          <Row label="Account name" value={app.accountName || '-'} />
          <Row label="Profile" value={app.profile?.displayName || app.profile?.username || '-'} />
          <Row label="Character" value={pd?.character?.name || app.qb?.name || '-'} />
          <Row label="Job" value={`${app.qb?.job?.label || 'Warga'}${app.qb?.job?.grade?.name ? ` · ${app.qb.job.grade.name}` : ''}`} />
          <Row label="Cash / Bank" value={`$${app.qb?.money?.cash ?? 0} / $${app.qb?.money?.bank ?? 0}`} last />
        </Card>
      </Section>
      </Reveal>
    </Screen>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: C.bg },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  error: { color: C.danger, fontSize: 12.5, fontWeight: '700', lineHeight: 17 },
});
