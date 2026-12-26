import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { readViewDistance, writeViewDistance, type Settings } from '../settings';
import { useApp } from '../store';
import { HIT, S, T } from '../theme';
import { readTouchSettings, TOUCH_DEFAULTS, writeTouchSettings, type TouchSettings } from '../touchSettings';
import { Button, OptionRow, Panel, Row, Screen, Section, ToggleRow, useWide, type Option } from '../ui';

const VIEW_DISTANCE: Option<number>[] = [
  { value: 0, label: 'Bawaan' },
  { value: 350, label: '350 m' },
  { value: 600, label: '600 m' },
  { value: 1000, label: '1 km' },
];

const OPACITY: Option<number>[] = [
  { value: 0.2, label: '20%' },
  { value: 0.4, label: '40%' },
  { value: 0.6, label: '60%' },
  { value: 0.8, label: '80%' },
  { value: 1, label: '100%' },
];

const LOOK: Option<number>[] = [
  { value: 0.5, label: '0,5x' },
  { value: 0.75, label: '0,75x' },
  { value: 1, label: '1x' },
  { value: 1.5, label: '1,5x' },
  { value: 2, label: '2x' },
];

const STEERING: Option<number>[] = [
  { value: 0, label: 'Stik' },
  { value: 1, label: 'Tombol panah' },
];

const SPRINT: Option<number>[] = [
  { value: 0, label: 'Tahan' },
  { value: 1, label: 'Sekali ketuk' },
  { value: 2, label: 'Otomatis' },
];

const TAPS_TO_UNLOCK = 7;

function Version() {
  const taps = useRef({ count: 0, last: 0 });
  const version = Constants.expoConfig?.version;
  const onPress = () => {
    const now = Date.now();
    taps.current = { count: now - taps.current.last < 1500 ? taps.current.count + 1 : 1, last: now };
    if (taps.current.count < TAPS_TO_UNLOCK) return;
    taps.current = { count: 0, last: 0 };
    router.push('/developer');
  };
  return (
    <Pressable onPress={onPress} style={st.version} accessibilityRole="text">
      <Text style={T.caption}>NusaBay RP{version ? ` versi ${version}` : ''}</Text>
    </Pressable>
  );
}

export default function SettingsScreen() {
  const app = useApp();
  const wide = useWide();
  const s = app.settings;
  const [touch, setTouch] = useState<TouchSettings>(TOUCH_DEFAULTS);
  const [view, setView] = useState(0);
  // Read again on every visit: the menu inside the game changes the same values.
  useFocusEffect(
    useCallback(() => {
      setTouch(readTouchSettings());
      if (s) setView(readViewDistance(s));
    }, [s]),
  );

  if (!s) return <View />;

  const set = (patch: Partial<Settings>) => void app.updateSettings({ ...s, ...patch });
  const setDistance = (metres: number) => {
    writeViewDistance(metres);
    setView(metres);
  };
  const setControl = (patch: Partial<TouchSettings>) => {
    writeTouchSettings(patch);
    setTouch((prev) => ({ ...prev, ...patch }));
  };

  const reset = () =>
    Alert.alert('Kembalikan semua pengaturan?', 'Gambar, kontrol, dan suara kembali seperti awal. Akun dan karaktermu tidak berubah.', [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Kembalikan',
        style: 'destructive',
        onPress: () => {
          void app.resetSettings();
          setDistance(0);
          setControl(TOUCH_DEFAULTS);
        },
      },
    ]);

  return (
    <Screen wide={wide}>
      <View style={wide ? st.columns : { gap: S.xl }}>
        <View style={[{ gap: S.xl }, wide && { flex: 1 }]}>
          <Section title="Gambar" note="Berlaku saat game dibuka berikutnya. Setelan grafis lengkap ada di menu dalam game.">
            <Panel>
              <OptionRow
                title="Jarak pandang"
                detail="Makin pendek, makin ringan dan makin hemat memori."
                options={VIEW_DISTANCE}
                value={view}
                onChange={setDistance}
              />
              <ToggleRow
                title="Turunkan FPS saat iPhone panas"
                detail="Turun ke 40 atau 30 FPS, lalu naik lagi setelah dingin."
                value={s.lowerFpsWhenHot}
                onChange={(lowerFpsWhenHot) => set({ lowerFpsWhenHot })}
              />
              <ToggleRow
                title="Pertajam gambar"
                detail="Memakai sampai 100 MB memori tambahan. Mati: lebih lembut, sedikit lebih ringan."
                value={s.metalFX}
                onChange={(metalFX) => set({ metalFX })}
              />
              <ToggleRow
                title="Haluskan garis tipis"
                detail="Kabel, tiang, dan pagar tidak berkedip. Sedikit lebih lembut saat bergerak."
                value={s.taa}
                onChange={(taa) => set({ taa })}
              />
            </Panel>
          </Section>

          <Section title="Suara">
            <Panel>
              <ToggleRow
                title="Obrolan suara"
                detail="Matikan untuk masuk kota tanpa mikrofon dan tanpa mendengar pemain lain."
                value={s.voiceChat}
                onChange={(voiceChat) => set({ voiceChat })}
              />
            </Panel>
          </Section>
        </View>

        <View style={[{ gap: S.xl }, wide && { flex: 1 }]}>
          <Section title="Kontrol sentuh" note="Letak tombol diatur di dalam game: menu, Kontrol, lalu Posisi dan ukuran tombol.">
            <Panel>
              <OptionRow
                title="Opasitas tombol"
                options={OPACITY}
                value={touch.touchOpacity}
                onChange={(touchOpacity) => setControl({ touchOpacity })}
              />
              <OptionRow
                title="Sensitivitas kamera"
                options={LOOK}
                value={touch.touchLookSensitivity}
                onChange={(touchLookSensitivity) => setControl({ touchLookSensitivity })}
              />
              <OptionRow
                title="Kemudi kendaraan"
                options={STEERING}
                value={touch.vehicleSteering}
                onChange={(vehicleSteering) => setControl({ vehicleSteering })}
              />
              <ToggleRow
                title="Kemudi giroskop"
                detail="Miringkan iPhone untuk berbelok."
                value={touch.gyroSteering}
                onChange={(gyroSteering) => setControl({ gyroSteering })}
              />
              <OptionRow
                title="Lari"
                detail="Otomatis: lari saat stik didorong penuh."
                options={SPRINT}
                value={touch.touchSprintMode}
                onChange={(touchSprintMode) => setControl({ touchSprintMode })}
              />
              <ToggleRow
                title="Stik tetap di tempat"
                detail="Mati: stik muncul di titik yang kamu sentuh."
                value={touch.staticJoystick}
                onChange={(staticJoystick) => setControl({ staticJoystick })}
              />
              <ToggleRow
                title="Bidik dengan menggeser tombol tembak"
                value={touch.fireSlideAims}
                onChange={(fireSlideAims) => setControl({ fireSlideAims })}
              />
              <ToggleRow
                title="Sembunyikan label tombol"
                detail="Tombol hanya menampilkan ikon."
                value={touch.touchHideTags}
                onChange={(touchHideTags) => setControl({ touchHideTags })}
              />
              <ToggleRow
                title="Getaran"
                detail="Bergetar saat menembak, terkena, atau menabrak."
                value={touch.phoneVibration}
                onChange={(phoneVibration) => setControl({ phoneVibration })}
              />
            </Panel>
          </Section>
        </View>
      </View>

      <Panel>
        <Row title="Data game" detail="Unduhan dan ruang penyimpanan" onPress={() => router.push('/storage')} />
        <Row title="Lapor masalah" onPress={() => router.push('/report')} />
      </Panel>

      <Button title="Kembalikan ke pengaturan awal" variant="danger" onPress={reset} />
      <Version />
    </Screen>
  );
}

const st = StyleSheet.create({
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: S.xl },
  version: { minHeight: HIT, alignItems: 'center', justifyContent: 'center' },
});
