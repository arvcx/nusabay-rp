import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useApp } from '../store';
import { C, S, T } from '../theme';
import { Button, Field, Notice, OptionRow, Panel, Row, Screen, Section } from '../ui';
import { SPAWNS } from '../usePlay';

type Errors = Partial<Record<'firstname' | 'lastname' | 'birthdate' | 'height', string>>;

// Same rules as validate_name / _valid_date / create_character on the server,
// checked here so a mistake is shown next to its field instead of after a request.
function cleanName(value: string): string {
  // The iOS keyboard types a curly apostrophe, which the server refuses.
  return value.trim().replace(/\s+/g, ' ').replace(/[\u2018\u2019]/g, "'");
}

function nameError(value: string): string | undefined {
  const name = cleanName(value);
  if (!name) return 'Wajib diisi.';
  if (name.length > 24) return 'Maksimal 24 huruf.';
  if (/[^A-Za-z\u00C0-\u024F\u1E00-\u1EFF '-]/.test(name)) return 'Hanya huruf, spasi, apostrof, dan tanda hubung.';
  return undefined;
}

function birthIso(day: string, month: string, year: string): string | null {
  const [d, m, y] = [Number(day), Number(month), Number(year)];
  const date = new Date(Date.UTC(y, m - 1, d));
  const real = date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  if (!real || y < 1900 || y > 2025 || date.getTime() >= Date.now()) return null;
  return date.toISOString().slice(0, 10);
}

export default function NewCharacterScreen() {
  const app = useApp();
  const { slot } = useLocalSearchParams<{ slot?: string }>();
  const [firstname, setFirstname] = useState('');
  const [lastname, setLastname] = useState('');
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [gender, setGender] = useState(0);
  const [height, setHeight] = useState('');
  const [nationality, setNationality] = useState('Indonesia');
  const [spawn, setSpawn] = useState(SPAWNS[0].value);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  const birthdate = birthIso(day, month, year);
  const cm = Number(height);
  const errors: Errors = {
    firstname: nameError(firstname),
    lastname: nameError(lastname),
    birthdate: birthdate ? undefined : day && month && year ? 'Tanggal ini tidak ada atau di luar 1900 sampai 2025.' : 'Isi tanggal, bulan, dan tahun.',
    height: Number.isInteger(cm) && cm >= 120 && cm <= 220 ? undefined : 'Isi angka 120 sampai 220.',
  };
  const invalid = Object.values(errors).some(Boolean);
  const show = (key: keyof Errors) => (tried ? errors[key] : undefined);

  const submit = async () => {
    setTried(true);
    if (invalid || saving) return;
    setSaving(true);
    app.setError('');
    const created = await app.createCharacter({
      ...(Number(slot) ? { slot: Number(slot) } : {}),
      firstname: cleanName(firstname),
      lastname: cleanName(lastname),
      birthdate,
      gender,
      height: cm,
      nationality: nationality.trim() || 'Indonesia',
      spawn,
      // Looks are chosen later in the in-game editor.
      appearance: { hairStyle: 1, hairColor: 1, skin: 0, clothes: 0 },
    });
    setSaving(false);
    if (created) router.dismissTo('/characters');
  };

  return (
    <Screen>
      <View style={{ gap: S.lg }}>
        <Field
          label="Nama depan"
          value={firstname}
          onChangeText={setFirstname}
          error={show('firstname')}
          autoCapitalize="words"
          autoCorrect={false}
          maxLength={24}
        />
        <Field
          label="Nama belakang"
          value={lastname}
          onChangeText={setLastname}
          error={show('lastname')}
          autoCapitalize="words"
          autoCorrect={false}
          maxLength={24}
        />
        <View style={{ gap: S.xs }}>
          <View style={st.date}>
            <Field label="Tanggal lahir" value={day} onChangeText={setDay} placeholder="TT" keyboardType="number-pad" maxLength={2} style={{ flex: 1.2 }} />
            <Field label="Bulan" value={month} onChangeText={setMonth} placeholder="BB" keyboardType="number-pad" maxLength={2} style={{ flex: 1 }} />
            <Field label="Tahun" value={year} onChangeText={setYear} placeholder="TTTT" keyboardType="number-pad" maxLength={4} style={{ flex: 1.2 }} />
          </View>
          {show('birthdate') ? <Text style={st.error}>{errors.birthdate}</Text> : null}
        </View>
        <Field
          label="Tinggi badan (cm)"
          value={height}
          onChangeText={setHeight}
          error={show('height')}
          hint="120 sampai 220"
          keyboardType="number-pad"
          maxLength={3}
        />
        <Field
          label="Kewarganegaraan"
          value={nationality}
          onChangeText={setNationality}
          autoCapitalize="words"
          maxLength={32}
        />
      </View>

      <Panel>
        <OptionRow
          title="Jenis kelamin"
          options={[
            { value: 0, label: 'Laki-laki' },
            { value: 1, label: 'Perempuan' },
          ]}
          value={gender}
          onChange={setGender}
        />
      </Panel>

      <Section title="Titik kedatangan pertama">
        <Panel>
          {SPAWNS.map((s) => (
            <Row key={s.value} title={s.label} detail={s.detail} selected={spawn === s.value} onPress={() => setSpawn(s.value)} />
          ))}
        </Panel>
      </Section>

      <View style={{ gap: S.md }}>
        {app.error ? <Notice tone="error" text={app.error} /> : null}
        {tried && invalid ? <Notice tone="error" text="Periksa lagi isian yang ditandai di atas." /> : null}
        <Text style={T.sub}>Wajah dan rambut diatur di dalam game setelah karakter ini masuk kota.</Text>
        <Button title="Buat karakter" large onPress={() => void submit()} loading={saving} disabled={!app.token} />
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  date: { flexDirection: 'row', gap: S.md },
  error: { ...T.caption, color: C.danger },
});
