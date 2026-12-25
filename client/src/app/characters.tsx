import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Character } from '../api';
import { money } from '../format';
import { useApp } from '../store';
import { C, S, T } from '../theme';
import { Button, Check, Field, Notice, Panel, Row, Screen, useRefresh, useWide } from '../ui';
import { MAX_SLOTS, usePlay } from '../usePlay';

const jobOf = (ch: Character) => `${ch.job?.label || 'Warga'}${ch.job?.grade?.name ? `, ${ch.job.grade.name}` : ''}`;

function Person({ character, selected, onPress }: { character: Character; selected: boolean; onPress: () => void }) {
  const initials = [character.firstname, character.lastname].map((x) => x?.trim()[0] || '').join('') || character.name?.trim()[0] || '';
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [st.person, pressed && { backgroundColor: C.raised }]}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${character.name}, ${jobOf(character)}`}
    >
      <View style={st.initials}>
        <Text style={T.heading}>{initials.toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={T.label} numberOfLines={1}>
          {character.name}
        </Text>
        <Text style={T.sub} numberOfLines={1}>
          {jobOf(character)}
        </Text>
      </View>
      {selected ? <Check /> : null}
    </Pressable>
  );
}

function Delete({ character, onDone }: { character: Character; onDone: () => void }) {
  const app = useApp();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const target = character.name || '';
  // The iOS keyboard types a curly apostrophe; character names use a straight one.
  const typed = name.trim().replace(/[\u2018\u2019]/g, "'");
  const matches = typed === target;

  const remove = () =>
    Alert.alert(`Hapus ${target}?`, 'Uang, barang, dan progresnya ikut hilang dan tidak bisa dikembalikan.', [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Hapus',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          const ok = await app.deleteCharacter(character.id, typed);
          setBusy(false);
          if (ok) onDone();
        },
      },
    ]);

  return (
    <Panel padded>
      <Field
        label={`Ketik "${target}" untuk menghapus`}
        value={name}
        onChangeText={setName}
        autoCapitalize="words"
        autoCorrect={false}
        hint="Uang, barang, dan progres karakter ini ikut hilang."
      />
      <View style={{ flexDirection: 'row', gap: S.md }}>
        <Button title="Batal" variant="secondary" onPress={onDone} style={{ flex: 1 }} />
        <Button title="Hapus" variant="danger" onPress={remove} disabled={!matches} loading={busy} style={{ flex: 1 }} />
      </View>
    </Panel>
  );
}

export default function CharactersScreen() {
  const app = useApp();
  const wide = useWide();
  const { step, run } = usePlay();
  const [deleting, setDeleting] = useState(false);
  const refreshControl = useRefresh(app.loadCharacters);

  useEffect(() => {
    if (app.token) void app.loadCharacters();
  }, [app.token]);

  if (!app.token) {
    return (
      <Screen>
        <Text style={T.body}>Masuk dengan Discord dulu untuk melihat karaktermu.</Text>
        <Button title="Masuk dengan Discord" onPress={() => void app.login()} loading={app.busy} />
        {app.error ? <Notice tone="error" text={app.error} /> : null}
      </Screen>
    );
  }

  const chars = app.characters;
  const current = chars.find((c) => c.id === app.selectedCharacterId);
  const free = Array.from({ length: MAX_SLOTS }, (_, i) => i + 1).filter((slot) => !chars.some((c) => c.slot === slot));

  const pick = async (id: number) => {
    setDeleting(false);
    if (id !== app.selectedCharacterId) await app.selectCharacter(id);
  };

  return (
    <Screen wide={wide} refreshControl={refreshControl}>
      {app.error ? <Notice tone="error" text={app.error} action={{ title: 'Tutup', onPress: () => app.setError('') }} /> : null}

      <View style={wide ? st.columns : { gap: S.xl }}>
        <View style={[{ gap: S.sm }, wide && { flex: 1 }]} accessibilityRole="radiogroup">
          {app.charactersLoading && !chars.length ? (
            <ActivityIndicator color={C.accent} style={{ marginVertical: S.xl }} accessibilityLabel="Memuat karakter" />
          ) : (
            <Panel>
              {chars.map((ch) => (
                <Person key={ch.id} character={ch} selected={ch.id === app.selectedCharacterId} onPress={() => void pick(ch.id)} />
              ))}
              {free.length ? (
                <Row
                  title="Buat karakter baru"
                  value={`${free.length} slot kosong`}
                  onPress={() => router.push({ pathname: '/character-new', params: { slot: String(free[0]) } })}
                />
              ) : null}
            </Panel>
          )}
        </View>

        {current ? (
          <View style={[{ gap: S.lg }, wide && { flex: 1 }]}>
            <Panel>
              <Row title="Tunai" value={money(current.money?.cash)} />
              <Row title="Bank" value={money(current.money?.bank)} />
              {current.phone ? <Row title="Nomor telepon" value={current.phone} /> : null}
            </Panel>
            <Button
              title={step === 'ready' ? `Main sebagai ${current.firstname || current.name}` : 'Lanjut di beranda'}
              large
              onPress={() => (step === 'ready' ? void run(current.id) : router.dismissTo('/'))}
              loading={app.busy}
            />
            {deleting ? (
              <Delete key={current.id} character={current} onDone={() => setDeleting(false)} />
            ) : (
              <Button title="Hapus karakter ini" variant="danger" onPress={() => setDeleting(true)} />
            )}
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: S.xl },
  person: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: S.md, paddingHorizontal: S.lg, paddingVertical: S.md },
  initials: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: C.pressed },
});
