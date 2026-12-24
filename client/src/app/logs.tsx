import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../store';
import { readEngineLog } from '../resources';
import { C, MONO } from '../theme';
import { Badge, Button, Card, Field, Reveal, Screen, Section } from '../ui';

export default function Logs() {
  const app = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tab, setTab] = useState<'server' | 'local'>('server');
  const [engineLog, setEngineLog] = useState('');

  const reload = useCallback(async () => {
    if (!app.api) return;
    setBusy(true);
    try {
      const t = await app.api.logs();
      const lines = t.trim().split('\n');
      setText(lines.slice(-240).join('\n'));
    } catch (e: any) {
      setText(`Gagal ambil log: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  }, [app.api]);

  useEffect(() => {
    reload();
    readEngineLog().then((t) => setEngineLog(t.trim().split('\n').slice(-160).join('\n')));
  }, [reload]);

  const localText = `[ENGINE]\n${engineLog || '(belum ada)'}\n\n[CLIENT]\n` + app.localLogs
    .map((l) => `${new Date(l.at).toLocaleTimeString('id-ID')} [${l.event}] ${l.text}`)
    .join('\n');

  const copy = async () => {
    const engineNow = await readEngineLog().catch(() => engineLog);
    setEngineLog(engineNow.trim().split('\n').slice(-160).join('\n'));
    await Clipboard.setStringAsync(`=== NusaBay log server ===\n${text}\n\n=== NusaBay client ===\n${localText}`);
    Alert.alert('Disalin', 'Log server + client disalin ke clipboard.');
  };

  const send = async () => {
    if (!title.trim() || !body.trim()) {
      Alert.alert('Lengkapi', 'Isi judul dan deskripsi masalah.');
      return;
    }
    await app.sendIssue(title.trim(), body.trim());
    await app.api?.sendLog('issue', { title: title.trim() }).catch(() => {});
    setTitle('');
    setBody('');
    Alert.alert('Terkirim', 'Laporan masuk ke nusabay.log server.');
    reload();
  };

  return (
    <Screen>
      <Reveal from={8} duration={260} style={{ gap: 14 }}>
      <Section title="Log Server & Client" meta={busy ? 'memuat...' : 'nusabay.log'}>
        <Card>
          <View style={st.rowBetween}>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Pressable onPress={() => setTab('server')} style={[st.tab, tab === 'server' && st.tabOn]}>
                <Text style={[st.tabText, tab === 'server' && st.tabTextOn]}>SERVER</Text>
              </Pressable>
              <Pressable onPress={() => setTab('local')} style={[st.tab, tab === 'local' && st.tabOn]}>
                <Text style={[st.tabText, tab === 'local' && st.tabTextOn]}>CLIENT ({app.localLogs.length})</Text>
              </Pressable>
            </View>
            <Badge text={`${app.api?.baseUrl?.replace(/^https?:\/\//, '') || '-'}`} tone="muted" />
          </View>
          <View style={st.buttons}>
            <Button title={busy ? 'MEMUAT...' : 'REFRESH LOG'} small onPress={reload} style={{ flex: 1 }} />
            <Button title="SALIN" small variant="soft" onPress={copy} style={{ flex: 1 }} />
          </View>
          <View style={st.box}>
            {busy && !text && tab === 'server' ? (
              <ActivityIndicator color={C.cyan} style={{ marginTop: 18 }} />
            ) : (
              <Text style={st.log} selectable>
                {(tab === 'server' ? text : localText) || 'Log kosong.'}
              </Text>
            )}
          </View>
        </Card>
      </Section>

      <Section title="Laporan Masalah">
        <Card>
          <Field label="Judul" value={title} onChangeText={setTitle} placeholder="Contoh: Main stuck di preparing" autoCapitalize="sentences" />
          <Field label="Deskripsi" value={body} onChangeText={setBody} placeholder="Ceritakan langkah + apa yang terjadi" autoCapitalize="sentences" />
          <Button title="KIRIM LAPORAN" onPress={send} />
          <Text style={st.help}>Laporan dikirim ke /issue/v1 dan tercatat di nusabay.log server beserta profil/QB kamu.</Text>
        </Card>
      </Section>
      </Reveal>
    </Screen>
  );
}

const st = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  buttons: { flexDirection: 'row', gap: 9 },
  tab: { borderWidth: 1, borderColor: C.line, borderRadius: 9, paddingHorizontal: 12, minHeight: 34, justifyContent: 'center', backgroundColor: C.bg2 },
  tabOn: { borderColor: C.cyanLine, backgroundColor: C.cyanDim },
  tabText: { color: C.muted, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.7, fontFamily: MONO },
  tabTextOn: { color: C.cyan },
  box: { backgroundColor: C.black, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 13, minHeight: 260 },
  log: { color: '#c5e9ff', fontSize: 11, fontFamily: MONO, lineHeight: 17 },
  help: { color: C.muted, fontSize: 12.5, lineHeight: 18 },
});
