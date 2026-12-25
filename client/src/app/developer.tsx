import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { readEngineLog } from '../resources';
import { engineAvailable, type Renderer } from '../settings';
import { useApp } from '../store';
import { C, MONO, R, S } from '../theme';
import { Button, OptionRow, Panel, Row, Screen, Section } from '../ui';

// Opened by tapping the version seven times in Settings. Nothing here can change
// which server the app talks to; the host rows are read-only.
type Source = 'app' | 'engine' | 'server';

export default function DeveloperScreen() {
  const app = useApp();
  const s = app.settings;
  const [source, setSource] = useState<Source>('app');
  const [engine, setEngine] = useState('');
  const [server, setServer] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [e, r] = await Promise.allSettled([readEngineLog(), app.api ? app.api.logs() : Promise.resolve('')]);
    const tail = (text: string, lines: number) => text.trim().split('\n').slice(-lines).join('\n');
    setEngine(e.status === 'fulfilled' ? tail(e.value, 200) : `Gagal dibaca: ${e.reason?.message || e.reason}`);
    setServer(r.status === 'fulfilled' ? tail(String(r.value), 240) : `Gagal diambil: ${r.reason?.message || r.reason}`);
    setLoading(false);
  }, [app.api]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!s) return <View />;

  const local = app.localLogs.map((l) => `${new Date(l.at).toLocaleTimeString('id-ID')} [${l.event}] ${l.text}`).join('\n');
  const text = { app: local, engine, server }[source];

  const copy = async () => {
    await Clipboard.setStringAsync(`== app ==\n${local}\n\n== engine ==\n${engine}\n\n== server ==\n${server}`);
    Alert.alert('Ketiga log disalin');
  };

  return (
    <Screen>
      <Section title="Log">
        <Panel>
          <OptionRow
            title="Sumber"
            options={[
              { value: 'app' as Source, label: 'Aplikasi' },
              { value: 'engine' as Source, label: 'Engine' },
              { value: 'server' as Source, label: 'Server' },
            ]}
            value={source}
            onChange={setSource}
          />
        </Panel>
        <ScrollView style={st.log} contentContainerStyle={{ padding: S.md }} nestedScrollEnabled>
          {loading ? (
            <ActivityIndicator color={C.accent} />
          ) : (
            <Text style={st.logText} selectable>
              {text || 'Kosong.'}
            </Text>
          )}
        </ScrollView>
        <View style={{ flexDirection: 'row', gap: S.md }}>
          <Button title="Muat ulang" variant="secondary" onPress={() => void load()} disabled={loading} style={{ flex: 1 }} />
          <Button title="Salin semua" variant="secondary" onPress={() => void copy()} style={{ flex: 1 }} />
        </View>
      </Section>

      <Section title="Engine" note="Berlaku saat game dibuka berikutnya. Metal adalah bawaan; dua lainnya untuk pengujian.">
        <Panel>
          <Row title="Modul engine" value={engineAvailable() ? 'Ada' : 'Tidak ada'} />
          <OptionRow
            title="Renderer"
            options={[
              { value: 'metal' as Renderer, label: 'Metal' },
              { value: 'metal4' as Renderer, label: 'Metal 4' },
              { value: 'dxmt' as Renderer, label: 'DXMT' },
            ]}
            value={s.renderer}
            onChange={(renderer) => void app.updateSettings({ ...s, renderer })}
          />
        </Panel>
      </Section>

      <Section title="Sambungan">
        <Panel>
          <Row title="API" value={s.apiBase.replace(/^https?:\/\//, '')} />
          <Row title="Host game" value={s.serverHost} />
          <Row title="Revisi data server" value={(app.resources?.revision || '').slice(0, 12) || 'Belum ada'} />
          <Row title="Revisi terpasang" value={(app.resourceState?.revision || '').slice(0, 12) || 'Belum ada'} />
          <Row title="Sesi aktif" value={app.play?.sessionCode || 'Tidak ada'} />
        </Panel>
        <Button title="Sinkronkan UI dan mod" variant="secondary" onPress={() => void app.syncContent(true)} loading={Boolean(app.contentProgress)} />
      </Section>
    </Screen>
  );
}

const st = StyleSheet.create({
  log: { height: 320, backgroundColor: C.panel, borderRadius: R.panel },
  logText: { color: C.muted, fontFamily: MONO, fontSize: 13, lineHeight: 18 },
});
