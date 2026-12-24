import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { buildRoleplayLaunchInfo, engineAvailable, engineLaunch } from '../settings';
import { useApp } from '../store';
import { C, MONO } from '../theme';
import { Badge, Button, Card, EmptyState, Field, Reveal, Row, Screen, Section } from '../ui';

const JOB_LABEL = (job: any) => `${job?.label || 'Warga'}${job?.grade?.name ? ` · ${job.grade.name}` : ''}`;

export default function CharactersScreen() {
  const app = useApp();
  const s = app.settings;
  const [firstname, setFirstname] = useState('');
  const [lastname, setLastname] = useState('');
  const [birthdate, setBirthdate] = useState('1995-05-05');
  const [gender, setGender] = useState<'0' | '1'>('0');
  const [height, setHeight] = useState('175');
  const [nationality, setNationality] = useState('Indonesia');
  const [hair, setHair] = useState('1');
  const [skin, setSkin] = useState('0');
  const [clothes, setClothes] = useState('0');
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (app.token) void app.loadCharacters();
  }, [app.token]);

  const launch = async (characterId: number) => {
    if (!s) return;
    const pd = await app.connect(characterId);
    if (!pd) return;
    if (engineAvailable()) {
      const res = await engineLaunch(s, {
        roleplay: buildRoleplayLaunchInfo(pd, app.profile, app.qb, s.playerName, app.token),
        theme: (pd as any)?.theme ?? null,
      });
      if (res.ok) app.logLocal('engine', `Engine start · ${res.detail || ''}`);
      else {
        app.logLocal('engine-error', res.error || 'Engine gagal start');
        Alert.alert('Engine gagal start', res.error || 'Tidak diketahui');
      }
    } else {
      Alert.alert('Sesi siap', `Karakter ${pd.character?.name || '—'} siap masuk kota.\nTicket ${pd.ticket || '-'}`);
    }
  };

  const submitCreate = async () => {
    if (!app.token) {
      Alert.alert('Login dulu', 'Login dari Beranda sebelum membuat karakter.');
      return;
    }
    if (!firstname.trim() || !lastname.trim()) {
      Alert.alert('Nama wajib', 'Isi nama depan dan nama belakang.');
      return;
    }
    setCreating(true);
    const ch = await app.createCharacter({
      firstname: firstname.trim(),
      lastname: lastname.trim(),
      birthdate,
      gender: Number(gender),
      height: Number(height) || 175,
      nationality: nationality.trim() || 'Indonesia',
      appearance: {
        hairStyle: Number(hair) || 1,
        hairColor: Number(hair) || 1,
        skin: Number(skin) || 0,
        clothes: Number(clothes) || 0,
      },
    });
    setCreating(false);
    if (ch) {
      setFirstname('');
      setLastname('');
      app.logLocal('character', `Karakter ${ch.name} siap dipakai`);
    }
  };

  const remove = async (id: number) => {
    const ok = await app.deleteCharacter(id, deleteConfirm.trim());
    if (ok) {
      setDeleteId(null);
      setDeleteConfirm('');
    }
  };

  const chars = app.characters || [];
  const selected = app.selectedCharacterId;

  return (
    <Screen>
      <Reveal from={8} duration={240} style={{ gap: 14 }}>
        <Section title="Karakter" meta={`${chars.length}/5 slot`}>
          <Card style={{ gap: 9 }}>
            <View style={styles.rowBetween}>
              <Badge text={app.token ? 'AKUN TERHUBUNG' : 'BELUM LOGIN'} tone={app.token ? 'green' : 'amber'} />
              <Badge text={app.contentProgress || (app.play ? 'SESI AKTIF' : 'BELUM MAIN')} tone={app.play ? 'cyan' : 'muted'} />
            </View>
            {app.contentProgress ? <Text style={styles.progress}>{app.contentProgress}</Text> : null}
            {!app.token ? (
              <Button title="LOGIN" onPress={() => router.replace('/' as any)} small />
            ) : (
              <>
                <Button title={app.charactersLoading ? 'MEMUAT...' : 'MUAT ULANG KARAKTER'} variant="ghost" small onPress={() => app.loadCharacters()} loading={app.charactersLoading} />
                {chars.length === 0 && !app.charactersLoading ? (
                  <EmptyState title="Belum ada karakter" body="Buat karakter pertamamu di form bawah. Data tersimpan di server (SQLite)." />
                ) : null}
              </>
            )}
            {chars.map((ch) => {
              const isSelected = ch.id === selected;
              const info = ch.charinfo || {};
              return (
                <View key={ch.id} style={[styles.charCard, isSelected && styles.charCardOn]}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.name} numberOfLines={1}>{ch.name || `${info.firstname || ch.firstname || ''} ${info.lastname || ch.lastname || ''}`.trim() || `Slot ${ch.slot}`}</Text>
                      <Text style={styles.sub} numberOfLines={1}>{ch.citizenid} · {JOB_LABEL(ch.job)}</Text>
                    </View>
                    <Badge text={isSelected ? 'TERPILIH' : `SLOT ${ch.slot}`} tone={isSelected ? 'green' : 'muted'} />
                  </View>
                  <View style={styles.gridRow}>
                    <View style={styles.cell}><Text style={styles.cellLabel}>CASH</Text><Text style={styles.cellVal}>${Number(ch.money?.cash ?? 0).toLocaleString('id-ID')}</Text></View>
                    <View style={styles.cell}><Text style={styles.cellLabel}>BANK</Text><Text style={styles.cellVal}>${Number(ch.money?.bank ?? 0).toLocaleString('id-ID')}</Text></View>
                    <View style={styles.cell}><Text style={styles.cellLabel}>POSISI</Text><Text style={styles.cellVal}>{Number(ch.position?.x || 0).toFixed(0)}, {Number(ch.position?.y || 0).toFixed(0)}</Text></View>
                  </View>
                  <Row label="Lahir / gender" value={`${ch.birthdate || info.birthdate || '—'} · ${Number(ch.gender ?? info.gender ?? 0) === 1 ? 'Perempuan' : 'Laki-laki'}`} />
                  <Row label="Tinggi / asal" value={`${ch.height ?? info.height ?? 175} cm · ${ch.nationality || info.nationality || 'Indonesia'}`} last />
                  <View style={styles.actions}>
                    <Button title="PILIH" small variant={isSelected ? 'soft' : 'ghost'} onPress={() => app.selectCharacter(ch.id)} style={{ flex: 1 }} />
                    <Button title="MAIN" small onPress={() => launch(ch.id)} loading={app.busy} style={{ flex: 1.3 }} />
                    <Button
                      title={deleteId === ch.id ? 'BATAL' : 'HAPUS'}
                      small
                      variant="danger"
                      onPress={() => {
                        if (deleteId === ch.id) {
                          setDeleteId(null);
                          setDeleteConfirm('');
                        } else {
                          setDeleteId(ch.id);
                          setDeleteConfirm('');
                        }
                      }}
                      style={{ flex: 0.9 }}
                    />
                  </View>
                  {deleteId === ch.id ? (
                    <View style={{ gap: 7 }}>
                      <Text style={styles.hint}>Ketik nama karakter <Text style={{ color: C.cyan }}>{ch.name}</Text> untuk konfirmasi hapus{ch.selected ? ' (karakter aktif)' : ''}.</Text>
                      <Field label="Konfirmasi nama" value={deleteConfirm} onChangeText={setDeleteConfirm} placeholder={ch.name || ''} />
                      <Button title="KONFIRMASI HAPUS" small variant="danger" onPress={() => remove(ch.id)} />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </Card>
        </Section>

        <Section title="Buat Karakter Baru" meta="server-validated">
          <Card style={{ gap: 9 }}>
            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}><Field label="Nama depan" value={firstname} onChangeText={setFirstname} placeholder="Budi" autoCapitalize="words" /></View>
              <View style={{ flex: 1 }}><Field label="Nama belakang" value={lastname} onChangeText={setLastname} placeholder="Santoso" autoCapitalize="words" /></View>
            </View>
            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}><Field label="Tanggal lahir" value={birthdate} onChangeText={setBirthdate} placeholder="1995-05-05" /></View>
              <View style={{ flex: 1 }}><Field label="Tinggi (120-220 cm)" value={height} onChangeText={setHeight} keyboardType="number-pad" /></View>
            </View>
            <Field label="Kewarganegaraan" value={nationality} onChangeText={setNationality} placeholder="Indonesia" autoCapitalize="words" />
            <Text style={styles.label}>GENDER</Text>
            <View style={styles.chipRow}>
              <Pressable onPress={() => setGender('0')} style={[styles.chip, gender === '0' && styles.chipOn]}><Text style={[styles.chipText, gender === '0' && styles.chipTextOn]}>Laki-laki</Text></Pressable>
              <Pressable onPress={() => setGender('1')} style={[styles.chip, gender === '1' && styles.chipOn]}><Text style={[styles.chipText, gender === '1' && styles.chipTextOn]}>Perempuan</Text></Pressable>
            </View>
            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}><Field label="Hair style" value={hair} onChangeText={setHair} keyboardType="number-pad" /></View>
              <View style={{ flex: 1 }}><Field label="Skin" value={skin} onChangeText={setSkin} keyboardType="number-pad" /></View>
              <View style={{ flex: 1 }}><Field label="Outfit" value={clothes} onChangeText={setClothes} keyboardType="number-pad" /></View>
            </View>
            <Button
              title={creating ? 'MEMBUAT...' : 'BUAT KARAKTER'}
              subtitle="nama, umur, tinggi, gender, penampilan divalidasi server"
              onPress={submitCreate}
              loading={creating || app.charactersLoading}
              disabled={!app.token || chars.length >= 5}
            />
            {chars.length >= 5 ? <Text style={styles.hint}>Slot penuh (maksimal 5 karakter). Hapus salah satu untuk membuat baru.</Text> : null}
            <Text style={styles.hint}>Saldo awal, item, job, dan posisi ditentukan server. Client hanya mengirim data tampilan & identitas.</Text>
          </Card>
        </Section>

        <Section title="Sesi & Kota" meta={app.play?.sessionCode || 'NVSABAYRP001'}>
          <Card style={{ gap: 0 }}>
            <Row label="Karakter aktif" value={app.play?.character?.name || (selected ? chars.find((c) => c.id === selected)?.name || '—' : '—')} />
            <Row label="Phone" value={app.play?.phoneNumber || app.play?.phone || app.qb?.phone || '—'} mono />
            <Row label="Job" value={JOB_LABEL(app.qb?.job)} />
            <Row label="Uang" value={`$${Number(app.qb?.money?.cash ?? 0).toLocaleString('id-ID')} / bank $${Number(app.qb?.money?.bank ?? 0).toLocaleString('id-ID')}`} last />
            {app.error ? <Text style={styles.error}>{app.error}</Text> : null}
          </Card>
        </Section>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  progress: { color: C.cyan, fontSize: 12, fontWeight: '700' },
  charCard: { backgroundColor: C.bg2, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, gap: 6 },
  charCardOn: { borderColor: C.cyanLine, backgroundColor: C.cyanDim },
  name: { color: C.text, fontSize: 16, fontWeight: '900', fontFamily: MONO },
  sub: { color: C.muted, fontSize: 11.5, marginTop: 2 },
  gridRow: { flexDirection: 'row', gap: 6, marginTop: 4 },
  cell: { flex: 1, backgroundColor: C.panel2, borderRadius: 10, borderWidth: 1, borderColor: C.line, padding: 8 },
  cellLabel: { color: C.dim, fontSize: 8.5, fontWeight: '900', letterSpacing: 1.1 },
  cellVal: { color: C.text, fontSize: 12, fontWeight: '800', marginTop: 3, fontFamily: MONO },
  actions: { flexDirection: 'row', gap: 7, marginTop: 4 },
  hint: { color: C.muted, fontSize: 12, lineHeight: 17 },
  label: { color: C.cyan, fontSize: 9.5, fontWeight: '900', letterSpacing: 1.3 },
  twoCol: { flexDirection: 'row', gap: 8 },
  chipRow: { flexDirection: 'row', gap: 8 },
  chip: { flex: 1, borderWidth: 1, borderColor: C.line, borderRadius: 11, paddingVertical: 9, alignItems: 'center', backgroundColor: C.panel2 },
  chipOn: { backgroundColor: C.cyanDim, borderColor: C.cyanLine },
  chipText: { color: C.muted, fontSize: 12, fontWeight: '800' },
  chipTextOn: { color: C.cyan },
  error: { color: C.danger, fontSize: 12.5, fontWeight: '700', marginTop: 8 },
});
