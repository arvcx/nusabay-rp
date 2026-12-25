import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Image, Linking, StyleSheet, Text, View } from 'react-native';
import { date } from '../format';
import { useApp } from '../store';
import { C, S, T } from '../theme';
import { Button, Field, Notice, Panel, Row, Screen, Section, useRefresh } from '../ui';

/** Balance and job of the admin's own selected character; the server refuses anyone else. */
function AdminTools() {
  const app = useApp();
  const qb = app.qb;
  const [cash, setCash] = useState('');
  const [bank, setBank] = useState('');
  const [job, setJob] = useState('');

  useEffect(() => {
    setCash(String(qb?.money?.cash ?? 0));
    setBank(String(qb?.money?.bank ?? 0));
    setJob(qb?.job?.name || '');
  }, [qb?.money?.cash, qb?.money?.bank, qb?.job?.name]);

  const saveMoney = async () => {
    const ok = await app.saveMoney({ cash: Number(cash) || 0, bank: Number(bank) || 0, crypto: qb?.money?.crypto ?? 0 });
    if (ok) Alert.alert('Saldo disimpan');
  };
  const saveJob = async () => {
    if (await app.saveJob(job.trim().toLowerCase(), 0)) Alert.alert('Pekerjaan disimpan');
  };

  return (
    <Section title="Alat admin" note={`Berlaku untuk karaktermu sendiri${qb?.name ? `, ${qb.name}` : ''}.`}>
      <Panel padded>
        <View style={{ flexDirection: 'row', gap: S.md }}>
          <Field label="Tunai" value={cash} onChangeText={setCash} keyboardType="number-pad" style={{ flex: 1 }} />
          <Field label="Bank" value={bank} onChangeText={setBank} keyboardType="number-pad" style={{ flex: 1 }} />
        </View>
        <Button title="Simpan saldo" variant="secondary" onPress={() => void saveMoney()} />
        <Field
          label="Pekerjaan"
          value={job}
          onChangeText={setJob}
          hint="unemployed, police, ambulance, atau mechanic"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Button title="Simpan pekerjaan" variant="secondary" onPress={() => void saveJob()} disabled={!job.trim()} />
      </Panel>
    </Section>
  );
}

export default function AccountScreen() {
  const app = useApp();
  const refreshControl = useRefresh(app.refresh);
  const profile = app.profile;

  if (!app.token) {
    return (
      <Screen>
        <Text style={T.body}>Kamu belum masuk.</Text>
        <Button title="Masuk dengan Discord" onPress={() => void app.login()} loading={app.busy} />
        {app.error ? <Notice tone="error" text={app.error} /> : null}
      </Screen>
    );
  }

  const name = profile?.displayName || app.accountName || profile?.username || 'Warga';
  const tag = profile?.discordTag || profile?.username;
  const role = app.discordConfig?.roleName || 'warga';
  const until = date(app.vip?.until);

  const logout = () =>
    Alert.alert('Keluar dari akun?', 'Karakter dan progresmu tetap tersimpan di server.', [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Keluar',
        style: 'destructive',
        onPress: async () => {
          await app.logout();
          router.dismissTo('/');
        },
      },
    ]);

  return (
    <Screen refreshControl={refreshControl}>
      {app.error ? <Notice tone="error" text={app.error} action={{ title: 'Tutup', onPress: () => app.setError('') }} /> : null}

      <View style={st.profile}>
        {profile?.avatar ? <Image source={{ uri: profile.avatar }} style={st.avatar} accessibilityIgnoresInvertColors /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={T.title} numberOfLines={1}>
            {name}
          </Text>
          {tag && tag !== name ? (
            <Text style={T.sub} numberOfLines={1}>
              {tag}
            </Text>
          ) : null}
        </View>
      </View>

      <Panel>
        <Row title={`Role ${role}`} value={profile?.roleVerified ? 'Terverifikasi' : 'Belum terverifikasi'} />
        <Row
          title="VIP"
          value={app.vipActive ? (until ? `Sampai ${until}` : 'Aktif') : 'Belum aktif'}
          onPress={() => router.push('/store')}
        />
        <Row title="Discord NusaBay" onPress={() => Linking.openURL(app.effectiveDiscordInvite).catch(() => {})} />
        <Row title="Lapor masalah" onPress={() => router.push('/report')} />
      </Panel>

      {app.isAdmin ? <AdminTools /> : null}

      <Button title="Keluar" variant="danger" onPress={logout} />
    </Screen>
  );
}

const st = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: S.lg },
  avatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.raised },
});
