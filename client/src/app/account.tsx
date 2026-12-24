import { useEffect, useState } from 'react';
import { Alert, Image, Linking, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../store';
import { C } from '../theme';
import { Badge, Button, Card, EmptyState, Field, Reveal, Row, Screen, Section } from '../ui';

export default function AccountScreen() {
  const app = useApp();
  const qb = app.qb;
  const [cash, setCash] = useState('');
  const [bank, setBank] = useState('');
  const [crypto, setCrypto] = useState('');
  const [job, setJob] = useState('');

  useEffect(() => {
    const m = qb?.money;
    if (m) {
      setCash(String(m.cash ?? 0));
      setBank(String(m.bank ?? 0));
      setCrypto(String(m.crypto ?? 0));
    }
    if (qb?.job?.name) setJob(qb.job.name);
  }, [qb?.money?.cash, qb?.money?.bank, qb?.money?.crypto, qb?.job?.name]);

  const name = app.accountName || app.profile?.displayName || app.profile?.username || 'Warga';

  const saveMoney = async () => {
    await app.saveMoney({
      cash: Number(cash) || 0,
      bank: Number(bank) || 0,
      crypto: Number(crypto) || 0,
    });
    Alert.alert('Tersimpan', 'Saldo QBCore diperbarui ke server.');
  };

  const saveJob = async () => {
    const j = job.trim().toLowerCase();
    if (!j) return;
    await app.saveJob(j, 0);
    Alert.alert('Tersimpan', `Job diubah ke ${j} (grade 0).`);
  };

  const life = app.life;
  const phone = app.phone;
  const trainer = app.trainer;
  const presence = app.presence;
  const city = app.city;

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={app.busy} onRefresh={app.refresh} tintColor={C.cyan} />}
    >
      <Reveal from={8} duration={260} style={{ gap: 14 }}>
      <Section title="Profil NusaBay" meta={app.membership?.tier || app.profile?.membership || ''}>
        <Card>
          <View style={st.profileRow}>
            <View style={st.avatar}>
              {app.profile?.avatar ? <Image source={{ uri: app.profile.avatar }} style={st.avatarImg} /> : <Text style={st.avatarText}>{name.slice(0, 2).toUpperCase()}</Text>}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={st.name} numberOfLines={1}>{name}</Text>
              <Text style={st.sub} numberOfLines={1}>{app.profile?.discordTag || app.profile?.username || 'Belum login'}</Text>
              <View style={{ flexDirection: 'row', gap: 5, marginTop: 6, flexWrap: 'wrap' }}>
                {!app.token ? (
                  <Badge text="BELUM LOGIN" tone="muted" />
                ) : (
                  <Badge text={app.membership?.active === false ? 'EXPIRED' : 'MEMBERSHIP ACTIVE'} tone={app.membership?.active === false ? 'danger' : 'green'} />
                )}
                {(app.profile?.roles || []).slice(0, 2).map((r) => <Badge key={r} text={r.toUpperCase()} tone="violet" />)}
              </View>
            </View>
          </View>
          {!app.token ? (
            <Text style={st.loginHint}>Login dari Beranda untuk memuat profil, saldo, dan data kota terbaru.</Text>
          ) : null}
          <Row label="Discord ID" value={app.profile?.discord || '—'} mono />
          <Row label="Role Discord" value={app.profile?.roleVerified ? (app.discordConfig?.roleName || 'warga') : 'Belum terverifikasi'} />
          <Row label="Email" value={app.profile?.email || '—'} />
          <Button
            title="GABUNG DISCORD NUSABAY"
            small
            variant="soft"
            onPress={() => Linking.openURL(app.effectiveDiscordInvite).catch(() => {})}
          />
          <Row label="Membership sampai" value={app.membership?.until ? new Date(app.membership.until * 1000).toLocaleDateString('id-ID') : '—'} last />
          {(app.profile?.guilds || []).length ? (
            <View style={{ gap: 5 }}>
              <Text style={st.label}>DISCORD SERVER ({app.profile?.guilds?.length})</Text>
              <View style={st.guildWrap}>
                {(app.profile?.guilds || []).slice(0, 8).map((g) => (
                  <View key={g.id} style={st.guild}><Text style={st.guildText} numberOfLines={1}>{g.name}</Text></View>
                ))}
              </View>
            </View>
          ) : null}
        </Card>
      </Section>

      <Section title="QBCore Player" meta={qb?.citizenid}>
        <Card>
          <Row label="Citizen ID" value={qb?.citizenid || '—'} mono />
          <Row label="Nama karakter" value={qb?.name || (qb?.charinfo ? `${qb.charinfo.firstname || ''} ${qb.charinfo.lastname || ''}` : '—')} />
          <Row label="Job" value={`${qb?.job?.label || 'Warga'}${qb?.job?.grade?.name ? ` · ${qb.job.grade.name}` : ''}`} />
          <Row label="Gang" value={qb?.gang?.label || qb?.gang?.name || 'None'} />
          <Row label="XP / Level" value={`${qb?.xp ?? 0} / ${qb?.level ?? 1}`} />
          <Row label="Posisi" value={qb?.position ? `${(qb.position.x ?? 0).toFixed(1)}, ${(qb.position.y ?? 0).toFixed(1)}, ${(qb.position.z ?? 0).toFixed(1)}` : '—'} mono last />
          {app.isAdmin ? (
            <>
              <View style={st.grid2}>
                <View style={{ flex: 1 }}>
                  <Field label="Cash" value={cash} onChangeText={setCash} keyboardType="number-pad" />
                </View>
                <View style={{ flex: 1 }}>
                  <Field label="Bank" value={bank} onChangeText={setBank} keyboardType="number-pad" />
                </View>
              </View>
              <Field label="Crypto" value={crypto} onChangeText={setCrypto} keyboardType="number-pad" />
              <Button title="SIMPAN SALDO (ADMIN)" small onPress={saveMoney} />
              <Field label="Job (unemployed / police / ambulance / mechanic)" value={job} onChangeText={setJob} autoCapitalize="none" />
              <Button title="SIMPAN JOB (ADMIN)" small variant="soft" onPress={saveJob} />
            </>
          ) : (
            <Text style={st.loginHint}>Saldo & job bersifat server-authoritative. Client hanya request aksi (beli, transfer, gaji, duty); tidak bisa set nilai bebas.</Text>
          )}
          <Button title="SYNC PROGRESS KE SERVER" small variant="ghost" onPress={() => app.syncProgress()} />
        </Card>
      </Section>

      <Section title="Inventory" meta={`${qb?.items?.length ?? 0} item`}>
        <Card style={{ gap: 7 }}>
          {(qb?.items || []).length === 0 ? (
            <EmptyState title="Belum ada item" body="Item QBCore akan muncul setelah tersinkron." />
          ) : (
            (qb?.items || []).map((it: any, i: number) => (
              <View
                key={`${it?.name || i}-${i}`}
                style={[st.itemRow, i === (qb?.items?.length ?? 0) - 1 && { borderBottomWidth: 0 }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={st.itemName}>{it?.label || it?.name || 'Item'}</Text>
                  <Text style={st.itemSub}>{it?.name || '-'} · slot {it?.slot ?? i + 1} · {it?.weight ?? 0}g</Text>
                </View>
                <Badge text={`x${it?.amount ?? 1}`} tone="cyan" />
              </View>
            ))
          )}
        </Card>
      </Section>

      <Section title="Life, Phone & Trainer">
        <Card style={{ gap: 0 }}>
          <Row label="Life" value={life ? (life.alive === false || life.down ? 'Down' : 'Alive') : '—'} />
          <Row label="Health / Armor" value={life ? `${life.health ?? 100} / ${life.armor ?? 0}` : '—'} />
          <Row label="Hunger / Thirst" value={life ? `${life.hunger ?? 100} / ${life.thirst ?? 100}` : '—'} />
          <Row label="Phone" value={app.play?.phoneNumber || app.play?.phone || phone?.profile?.name || qb?.phone || '—'} mono />
          <Row label="Pesan / Kontak" value={phone ? `${phone.messages?.length ?? 0} pesan · ${phone.contacts?.length ?? 0} kontak` : '—'} />
          <Row label="Trainer" value={trainer ? `${trainer.open ? 'Terbuka' : 'Tertutup'} · ${trainer.options?.length ?? 0} opsi` : '—'} last />
          {(trainer?.options || []).length ? (
            <View style={{ gap: 4, marginTop: 8 }}>
              <Text style={st.label}>OPSI TRAINER</Text>
              {(trainer?.options || []).slice(0, 12).map((o: any, i: number) => (
                <Text key={i} style={st.announce}>• {typeof o === 'string' ? o : o?.label || o?.name || JSON.stringify(o)}</Text>
              ))}
            </View>
          ) : null}
          {(phone?.threads || []).length ? (
            <View style={{ gap: 5, marginTop: 8 }}>
              <Text style={st.label}>THREADS PESAN</Text>
              {(phone?.threads || []).slice(0, 8).map((t: any, i: number) => (
                <Text key={i} style={st.announce}>• {typeof t === 'string' ? t : t?.name || t?.title || JSON.stringify(t)}</Text>
              ))}
            </View>
          ) : null}
          {(phone?.contacts || []).length ? (
            <View style={{ gap: 5, marginTop: 8 }}>
              <Text style={st.label}>KONTAK</Text>
              {(phone?.contacts || []).slice(0, 12).map((c: any, i: number) => (
                <Text key={i} style={st.announce}>• {typeof c === 'string' ? c : c?.name || c?.label || JSON.stringify(c)}</Text>
              ))}
            </View>
          ) : null}
          {(phone?.messages || []).length ? (
            <View style={{ gap: 5, marginTop: 8 }}>
              <Text style={st.label}>PESAN</Text>
              {(phone?.messages || []).slice(-10).map((m: any, i: number) => (
                <Text key={i} style={st.announce}>• {typeof m === 'string' ? m : `${m?.from || m?.sender || ''}: ${m?.body || m?.text || m?.message || ''}`}</Text>
              ))}
            </View>
          ) : null}
        </Card>
      </Section>

      <Section title="Kota & Presence" meta={presence ? `${presence.online ?? 0} online` : undefined}>
        <Card style={{ gap: 0 }}>
          <Row label="Mode" value={city?.mode || 'roleplay'} />
          <Row label="Cuaca" value={city?.weather || '—'} />
          <Row label="Waktu kota" value={city ? `${Math.floor((city.time ?? 0) / 60)}:${String((city.time ?? 0) % 60).padStart(2, '0')}` : '—'} />
          <Row label="Pemain" value={presence ? `${presence.online ?? city?.players ?? 0} / ${presence.maxPlayers ?? city?.maxPlayers ?? 0}` : '—'} last />
          {(city?.announcements || []).length ? (
            <View style={{ gap: 5, marginTop: 8 }}>
              <Text style={st.label}>PENGUMUMAN</Text>
              {(city?.announcements || []).map((a, i) => (
                <Text key={i} style={st.announce}>• {String(a)}</Text>
              ))}
            </View>
          ) : null}
          {(presence?.players || []).length ? (
            <View style={{ gap: 5, marginTop: 8 }}>
              <Text style={st.label}>PEMAIN ONLINE</Text>
              {(presence?.players || []).slice(0, 20).map((p: any, i: number) => (
                <Text key={i} style={st.announce}>• {typeof p === 'string' ? p : p?.name || p?.displayName || JSON.stringify(p)}</Text>
              ))}
            </View>
          ) : null}
        </Card>
      </Section>

      <View style={{ flexDirection: 'row', gap: 9 }}>
        <Button title="REFRESH SEMUA" variant="soft" onPress={app.refresh} loading={app.busy} style={{ flex: 1 }} />
        <Button title="KELUAR" variant="danger" onPress={app.logout} style={{ flex: 1 }} />
      </View>
      </Reveal>
    </Screen>
  );
}

const st = StyleSheet.create({
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 58, height: 58, borderRadius: 16, backgroundColor: C.cyanDim, borderWidth: 1, borderColor: C.cyanLine, alignItems: 'center', justifyContent: 'center' },
  avatarImg: { width: 58, height: 58, borderRadius: 16 },
  avatarText: { color: C.cyan, fontWeight: '900', fontSize: 20 },
  name: { color: C.text, fontSize: 20, fontWeight: '900', letterSpacing: -0.3 },
  sub: { color: C.muted, fontSize: 12.5, marginTop: 2 },
  loginHint: { color: C.cyan, fontSize: 12.5, lineHeight: 18, backgroundColor: C.bg2, borderRadius: 12, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12, paddingVertical: 10 },
  label: { color: C.cyan, fontSize: 9.5, fontWeight: '800', letterSpacing: 1.3 },
  guildWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  guild: { backgroundColor: C.bg2, borderRadius: 9, borderWidth: 1, borderColor: C.line, paddingHorizontal: 9, paddingVertical: 6, maxWidth: '100%' },
  guildText: { color: C.text, fontSize: 11.5, fontWeight: '700' },
  grid2: { flexDirection: 'row', gap: 9 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  itemName: { color: C.text, fontSize: 14, fontWeight: '800' },
  itemSub: { color: C.muted, fontSize: 11.5, marginTop: 2 },
  announce: { color: C.muted, fontSize: 12.5, lineHeight: 18 },
});
