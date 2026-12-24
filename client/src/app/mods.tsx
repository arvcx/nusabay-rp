import { Alert, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../store';
import { C, MONO } from '../theme';
import { Badge, Button, Card, EmptyState, Reveal, Row, Screen, Section } from '../ui';

function fmtBytes(n: number): string {
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export default function ModsScreen() {
  const app = useApp();
  const man = app.resources;
  const stt = app.resourceState;
  const mods = app.mods;
  const modList: any[] = mods?.mods || mods?.items || [];
  const ready = Boolean(man && stt && man.revision === stt.revision);

  return (
    <Screen>
      <Reveal from={8} duration={260} style={{ gap: 14 }}>
      <Section title="Resource Roleplay" meta={man?.revision ? man.revision.slice(0, 12) : 'BELUM SYNC'}>
        <Card>
          <View style={st.rowBetween}>
            <Badge text={ready ? 'SIAP' : 'PERLU UPDATE'} tone={ready ? 'green' : 'amber'} />
            <Text style={st.dim}>schema {man?.schema ?? '—'}</Text>
          </View>
          <Row label="Revision server" value={man?.revision || '—'} mono />
          <Row label="Revision terpasang" value={stt?.revision || '—'} mono />
          <Row label="Terpasang" value={stt ? new Date(stt.installedAt).toLocaleString('id-ID') : '—'} />
          <Row label="Pack" value={`${stt?.packs?.length ?? 0} / ${man?.packs?.length ?? 0}`} last />
          <Button
            title={ready ? 'INSTALL ULANG RESOURCE' : 'INSTALL / UPDATE RESOURCE'}
            onPress={() => app.installResources(true)}
            loading={app.busy}
          />
          <Button
            title="EKSTRAK ZIP MANUAL"
            variant="soft"
            onPress={async () => {
              const st = await app.importManualResources();
              if (st) {
                Alert.alert('Resource siap', `${st.packs.length} pack berhasil diekstrak manual.`);
              } else {
                Alert.alert('Import manual gagal', app.error || 'Cek file ZIP di folder NusaBay.');
              }
            }}
            loading={app.busy}
          />
          {app.resourceProgress ? <Text style={st.progress}>{app.resourceProgress}</Text> : null}
          <Text style={st.help}>
            Manual: download resource-pack.zip, metal-shaders.zip, GTAV-ScriptHook-Pack.zip dari cdn.growtopia.loc.cc lewat Safari, lalu pilih Save to Files → On My iPhone → NusaBay. Balik ke sini dan tekan EKSTRAK ZIP MANUAL (tanpa download ulang di app).
            Atau ekstrak sendiri ke Documents/Rockstar Games/GTA V. Pack disimpan per revisi; update server cukup sync ulang tanpa rebuild IPA.
          </Text>
        </Card>
      </Section>

      <Section title="Pack dari Server" meta={`${man?.packs?.length ?? 0} pack`}>
        <Card style={{ gap: 9 }}>
          {(man?.packs || []).length === 0 ? (
            <EmptyState title="Belum ada katalog resource" body="Login / refresh untuk mengambil manifest resource." />
          ) : (
            (man?.packs || []).map((p) => {
              const installed = stt?.packs?.find((x) => x.key === p.key && x.etag === p.etag);
              return (
                <View key={p.key} style={st.pack}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={st.rowBetween}>
                      <Text style={st.packTitle} numberOfLines={1}>{p.key}</Text>
                      <Badge text={installed ? 'TERPASANG' : 'BELUM'} tone={installed ? 'green' : 'amber'} />
                    </View>
                    <Text style={st.packSub}>{p.kind || 'resource'} · {fmtBytes(p.bytes)} · etag {p.etag.slice(0, 10)}</Text>
                    <Text style={st.packUrl} numberOfLines={1}>{p.url.replace(/\?.*/, '')}</Text>
                  </View>
                </View>
              );
            })
          )}
        </Card>
      </Section>

      <Section title="Mods / Lua" meta={mods ? `${mods.count ?? modList.length} item` : undefined}>
        <Card style={{ gap: 8 }}>
          {mods?.renderer ? <Row label="Renderer" value={String(mods.renderer)} /> : null}
          {mods?.version ? <Row label="Versi mods" value={String(mods.version)} /> : null}
          {modList.length === 0 ? (
            <EmptyState title="Tidak ada mod dari server" body="Mod ScriptHook dan resource QBCore tetap dimuat dari pack resource." />
          ) : (
            modList.map((m: any, i: number) => (
              <View key={i} style={st.pack}>
                <View style={{ flex: 1 }}>
                  <Text style={st.packTitle}>{typeof m === 'string' ? m : m?.name || m?.id || `Mod ${i + 1}`}</Text>
                  {typeof m === 'object' ? (
                    <Text style={st.packSub}>
                      {m?.version ? `v${m.version} · ` : ''}{m?.enabled === false ? 'nonaktif' : m?.kind || m?.type || 'aktif'}
                      {Array.isArray(m?.files) ? ` · ${m.files.length} file` : ''}
                      {m?.sha256 ? ` · sha ${String(m.sha256).slice(0, 8)}` : ''}
                    </Text>
                  ) : null}
                </View>
              </View>
            ))
          )}
          {mods && Object.keys(mods).filter((k) => !['ok', 'mods', 'items', 'count'].includes(k)).length ? (
            <View style={{ gap: 2 }}>
              {Object.entries(mods)
                .filter(([k]) => !['ok', 'mods', 'items', 'count'].includes(k))
                .map(([k, v]) => (
                  <Row key={k} label={k} value={typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : String(v)} />
                ))}
            </View>
          ) : null}
          {app.contentProgress ? <Text style={st.progress}>{app.contentProgress}</Text> : null}
          <Button title="SINKRON MOD & UI DARI SERVER" small onPress={() => app.syncContent(true)} loading={app.busy} />
          <Button title="REFRESH MODS" small variant="ghost" onPress={app.refresh} loading={app.busy} />
        </Card>
      </Section>

      <Section title="UI HTML/CSS/JS (Server Override)" meta={mods?.ui?.revision ? String(mods.ui.revision).slice(0, 10) : 'default'}>
        <Card style={{ gap: 8 }}>
          <Text style={st.help}>
            Phone, Inventory, Radio, dan Speedometer dirender dari file HTML/CSS/JS yang diunduh dari server.
            Dev mengganti file di server (ui-overrides/&lt;app&gt; atau admin panel) dan client hanya render — file penting tersembunyi di App Support.
          </Text>
          {['phone', 'inventory', 'radio', 'speedometer'].map((appName) => {
            const info = mods?.ui?.apps?.[appName];
            return (
              <Row
                key={appName}
                label={appName}
                value={`${info?.overridden ? 'override server' : 'default pack'} · ${info?.files?.length ?? 0} file`}
                mono
              />
            );
          })}
          <Button title="SYNC ULANG UI + MOD" small variant="soft" onPress={() => app.syncContent(true)} loading={app.busy} />
        </Card>
      </Section>

      <Section title="QBCore Resource & Jobs">
        <Card style={{ gap: 8 }}>
          <Text style={st.help}>
            Server menjalankan resource Lua qb-core (kompatibel FiveM-style exports/events) di Lua runtime NusaBay.
            Jobs: unemployed, police, ambulance, mechanic. SQLite adalah sumber kebenaran; uang/item/job/posisi diverifikasi server.
          </Text>
          <Row label="Lua runtime" value="qb-core loaded" />
          <Row label="API" value="/api/game-account/qb · /job · /money · /progress" mono last />
        </Card>
      </Section>
      </Reveal>
    </Screen>
  );
}

const st = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dim: { color: C.dim, fontSize: 10.5, fontWeight: '700', fontFamily: MONO },
  progress: { color: C.cyan, fontSize: 12.5, fontWeight: '700' },
  help: { color: C.muted, fontSize: 12.5, lineHeight: 18 },
  pack: { backgroundColor: C.bg2, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, flexDirection: 'row', gap: 8 },
  packTitle: { color: C.text, fontSize: 13.5, fontWeight: '800' },
  packSub: { color: C.muted, fontSize: 11.5, marginTop: 2 },
  packUrl: { color: C.dim, fontSize: 9.5, marginTop: 4, fontFamily: MONO },
});
