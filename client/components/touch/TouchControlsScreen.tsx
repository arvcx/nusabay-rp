import { router } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  TouchControls,
  clearTouchLayout,
  type MoveVector,
  type TouchControlAction,
  type TouchControlContext,
  type TouchControlState,
} from '.';
import { VoiceChat, VOICE_PROXIMITY_BUS, type VoiceEvent, type VoicePeer } from '../voice';
import { useApp } from '../../src/store';
import { C, MONO } from '../../src/theme';

type SimMode = 'foot' | 'car' | 'bicycle';

const WEAPONS = ['Pistol', 'Micro SMG', 'Shotgun'];

function describeAction(action: TouchControlAction): string {
  switch (action.type) {
    case 'crouch':
      return action.value ? 'JONGKOK ON' : 'JONGKOK OFF';
    case 'sprint':
      return `LARI ${action.source.toUpperCase()} ${action.active ? 'ON' : 'OFF'}`;
    case 'attack':
      return action.firing ? 'TEMBAK / PUKUL' : 'LEPAS TEMBAKAN';
    case 'aim':
      return `BIDIK ${action.active ? 'ON' : 'OFF'}${action.steady ? ' · AKURAT' : ''}`;
    case 'lock':
      return action.active ? `KUNCI ${action.target || ''}` : 'LEPAS KUNCI';
    case 'target':
      return `TARGET ${action.direction.toUpperCase()} → ${action.target}`;
    case 'roll':
      return `ROLL ${action.direction.toUpperCase()}`;
    case 'weapon':
      return action.direction === 'next' ? 'SENJATA BERIKUT' : 'SENJATA SEBELUM';
    case 'gas':
      return `GAS ${action.active ? 'ON' : 'OFF'}`;
    case 'brake':
      return `REM ${action.active ? 'ON' : 'OFF'}`;
    case 'handbrake':
      return `HANDBRAKE ${action.active ? 'ON' : 'OFF'}`;
    case 'drift':
      return action.active ? `DRIFT ${action.steering > 0 ? 'KANAN' : 'KIRI'}` : 'DRIFT OFF';
    case 'horn':
      return action.active ? 'KLAKSON' : 'KLAKSON OFF';
    case 'radio':
      return 'RADIO GANTI';
    case 'driveBy':
      return `TEMBAK ${action.direction === 'left' ? 'KIRI' : 'KANAN'} ${action.firing ? 'ON' : 'OFF'}`;
    case 'pedal':
      return `PEDAL ${Math.round(action.power * 100)}%`;
    case 'bunnyHop':
      return 'BUNNY HOP';
    case 'jump':
      return 'LOMPAT';
    case 'interact':
      return 'INTERAKSI';
    case 'swim':
      return 'RENANG';
    case 'climbOut':
      return 'NAIK DARI AIR';
    case 'manualAim':
      return 'AIM MANUAL';
    default:
      return 'EVENT';
  }
}

export default function ControlsScreen() {
  const app = useApp();
  const insets = useSafeAreaInsets();
  const settings = app.settings;

  const [simMode, setSimMode] = useState<SimMode>('foot');
  const [inWater, setInWater] = useState(false);
  const [canInteract, setCanInteract] = useState(false);
  const [nearVehicle, setNearVehicle] = useState(false);
  const [hasWeapon, setHasWeapon] = useState(true);
  const [weaponIndex, setWeaponIndex] = useState(0);
  const [controlState, setControlState] = useState<TouchControlState | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [budiTalking, setBudiTalking] = useState(false);
  const [sariTalking, setSariTalking] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [radioInput, setRadioInput] = useState('12');
  const [radioMode, setRadioMode] = useState<'ch' | 'mhz'>('ch');
  const [callsign, setCallsign] = useState('');
  const [controlsKey, setControlsKey] = useState(0);

  const moveAnim = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const lastManualAimLogRef = useRef(0);

  const logEvent = useCallback((text: string) => {
    const d = new Date();
    const stamp = `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    setEvents((prev) => [`${stamp}  ${text}`, ...prev].slice(0, 32));
  }, []);

  const handleMove = useCallback(
    (mv: MoveVector) => {
      moveAnim.setValue({ x: mv.x * 58, y: mv.y * 58 });
    },
    [moveAnim],
  );

  const handleAction = useCallback(
    (action: TouchControlAction) => {
      if (action.type === 'weapon') {
        setWeaponIndex((prev) => {
          const len = WEAPONS.length;
          const next = (prev + (action.direction === 'next' ? 1 : -1) + len) % len;
          logEvent(`SENJATA → ${WEAPONS[next]}`);
          return next;
        });
        return;
      }
      if (action.type === 'climbOut') {
        setInWater(false);
        logEvent('NAIK DARI AIR → DARAT');
        return;
      }
      if (action.type === 'manualAim') {
        const now = Date.now();
        if (now - lastManualAimLogRef.current > 220 && (Math.abs(action.dx) > 2 || Math.abs(action.dy) > 2)) {
          lastManualAimLogRef.current = now;
          logEvent(`AIM MANUAL dx=${action.dx.toFixed(0)} dy=${action.dy.toFixed(0)}`);
        }
        return;
      }
      logEvent(describeAction(action));
    },
    [logEvent],
  );

  const handleVoiceEvent = useCallback(
    (ev: VoiceEvent) => {
      if (ev.type === 'channel') {
        logEvent(`VOICE KANAL ${ev.channel} (${ev.bus})`);
      } else if (ev.type === 'transmit') {
        logEvent(ev.active ? `VOICE ${ev.channel} TX ON` : `VOICE ${ev.channel} TX OFF`);
      } else if (ev.type === 'ptt') {
        if (ev.active) logEvent(`PTT ${ev.mode.toUpperCase()} ON`);
      } else if (ev.type === 'mute') {
        logEvent(`VOICE MUTE ${ev.muted ? 'ON' : 'OFF'}`);
      }
    },
    [logEvent],
  );

  const handleModeChange = useCallback(
    (mode: string) => {
      logEvent(`MODE LAYOUT → ${mode.toUpperCase()}`);
    },
    [logEvent],
  );

  const handleResetLayout = useCallback(async () => {
    await clearTouchLayout();
    setControlsKey((k) => k + 1);
    logEvent('POSISI KONTROL DIRESET');
  }, [logEvent]);

  const context = useMemo<TouchControlContext>(
    () => ({
      inVehicle: simMode === 'car' || simMode === 'bicycle',
      vehicleType: simMode === 'bicycle' ? 'bicycle' : 'car',
      onBicycle: simMode === 'bicycle',
      inWater,
      canInteract,
      nearVehicle,
      hasWeapon,
      weaponName: WEAPONS[weaponIndex % WEAPONS.length],
      targets: ['Budi', 'Sari', 'Andi'],
    }),
    [simMode, inWater, canInteract, nearVehicle, hasWeapon, weaponIndex],
  );

  const serverPeers = app.voiceRouting.proximity.map((p) => ({
    id: String(p.id),
    name: p.name || `Player ${p.id}`,
    talking: Boolean(p.transmitting || true),
    volume: Number(p.gain ?? 0.8),
  }));
  const peers = useMemo<VoicePeer[]>(
    () =>
      serverPeers.length
        ? serverPeers
        : [
            { id: 'budi', name: 'Budi', talking: budiTalking, volume: 0.8 },
            { id: 'sari', name: 'Sari', talking: sariTalking, volume: 0.6 },
          ],
    [serverPeers.length, budiTalking, sariTalking],
  );
  const radio = app.radioState;
  const joinRadioFromInput = async () => {
    const raw = radioInput.trim().replace(',', '.');
    if (!raw) return;
    const res =
      radioMode === 'mhz'
        ? await app.joinRadio({ mhz: Number(raw) })
        : await app.joinRadio({ channel: Math.round(Number(raw)) });
    if (res) logEvent(`RADIO JOIN CH ${res.channel} · ${Number(res.mhz).toFixed(4)} MHz`);
  };

  if (!settings) {
    return (
      <View style={styles.loading}>
        <Text style={styles.loadingText}>Memuat Touch Controls...</Text>
      </View>
    );
  }

  const topBarHeight = insets.top + 46;
  const overlayTopInset = topBarHeight + 2;
  const lookSensitivity = Math.max(0.2, (settings.touchLookSensitivity ?? 50) / 50);
  const touchOpacity = Math.max(0.35, Math.min(1, (settings.touchOpacity ?? 75) / 100));
  const overlayEnabled = settings.touchControlsEnabled !== false;
  const voiceEnabled = settings.voiceChat !== false;

  const stateRows: [string, string][] = controlState
    ? [
        ['MODE', controlState.mode.toUpperCase()],
        ['GAIT', controlState.gait.toUpperCase()],
        ['JONGKOK', controlState.crouched ? 'ON' : 'OFF'],
        ['SNEAK', controlState.sneaking ? 'ON' : 'OFF'],
        ['BIDIK', `${controlState.aiming ? 'ON' : 'OFF'} · ${controlState.accuracy.toUpperCase()}`],
        ['KUNCI', controlState.currentTarget ? controlState.currentTarget : controlState.lockedOn ? 'ON' : 'OFF'],
        ['TEMBAK', controlState.firing ? 'ON' : 'OFF'],
        ['LARI', controlState.sprinting ? 'ON' : 'OFF'],
        ['DRIFT', controlState.drifting ? 'ON' : controlState.handbrake ? 'HANDBRAKE' : 'OFF'],
        ['PEDAL', `${Math.round(controlState.pedalPower * 100)}%`],
        ['EDIT', controlState.editMode ? 'ON' : 'OFF'],
      ]
    : [['STATE', 'menunggu event...']];

  return (
    <View style={styles.root}>
      {/* Mock mobile game world */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <View style={styles.skyGlowA} />
        <View style={styles.skyGlowB} />
        <View style={styles.horizon} />
        <View style={styles.road} />
        <Text style={styles.worldLabel}>NUSABAY ROLEPLAY · MOCK WORLD</Text>
        <Animated.View
          style={[
            styles.playerDot,
            { transform: [{ translateX: moveAnim.x }, { translateY: moveAnim.y }] },
            simMode === 'car' && styles.playerDotCar,
            simMode === 'bicycle' && styles.playerDotBike,
          ]}
        >
          <Text style={styles.playerGlyph}>{simMode === 'car' ? 'CAR' : simMode === 'bicycle' ? 'BIKE' : 'YOU'}</Text>
        </Animated.View>

        {controlState?.aiming ? (
          <View style={styles.crosshair}>
            <View style={styles.crossH} />
            <View style={styles.crossV} />
          </View>
        ) : null}

        <View style={styles.stateChips}>
          {controlState?.sneaking ? <Text style={styles.stateChip}>SNEAK</Text> : null}
          {controlState?.steadyAim ? <Text style={[styles.stateChip, { color: C.amber, borderColor: C.amber }]}>STEADY AIM</Text> : null}
          {controlState?.currentTarget ? (
            <Text style={[styles.stateChip, { color: C.cyan, borderColor: C.cyan }]}>LOCK: {controlState.currentTarget}</Text>
          ) : null}
          {controlState?.drifting ? <Text style={[styles.stateChip, { color: C.amber, borderColor: C.amber }]}>DRIFT</Text> : null}
          {controlState?.firing ? <Text style={[styles.stateChip, { color: C.danger, borderColor: C.danger }]}>FIRING</Text> : null}
        </View>
      </View>

      {!overlayEnabled ? (
        <View pointerEvents="box-none" style={[styles.disabledWrap, { top: overlayTopInset + 80 }]}>
          <View style={styles.disabledCard}>
            <Text style={styles.disabledTitle}>TOUCH CONTROLS NONAKTIF</Text>
            <Text style={styles.disabledBody}>
              Aktifkan sakelar “Touch Controls Overlay” di Pengaturan › Kontrol, atau nyalakan langsung di sini.
            </Text>
            <Pressable
              onPress={() => app.updateSettings({ ...settings, touchControlsEnabled: true })}
              style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.72 }]}
            >
              <Text style={styles.primaryBtnText}>AKTIFKAN OVERLAY</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {overlayEnabled ? (
        <TouchControls
          key={controlsKey}
          enabled
          context={context}
          onMove={handleMove}
          onAction={handleAction}
          onStateChange={setControlState}
          onModeChange={handleModeChange}
          opacity={touchOpacity}
          hideLabels={Boolean(settings.touchHideTags)}
          lookSensitivity={lookSensitivity}
          topInset={overlayTopInset}
          bottomInset={insets.bottom}
        />
      ) : null}

      {/* Voice module stays completely separate from TouchControls. */}
      <VoiceChat
        enabled={voiceEnabled}
        channel="proximity"
        talkMode={settings.voiceTalkMode || 'hold'}
        muted={voiceMuted}
        onMutedChange={setVoiceMuted}
        onEvent={handleVoiceEvent}
        onTransmitChange={(active) => {
          logEvent(active ? 'VOICE PROX TX ON' : 'VOICE PROX TX OFF');
          void app.setVoiceTalking(active, active);
        }}
        mode={app.voiceRouting.voice.mode}
        onModeChange={(m) => {
          logEvent(`VOICE MODE → ${m.toUpperCase()}`);
          void app.setVoiceMode(m);
        }}
        radio={radio}
        onRadioPtt={(down) => {
          logEvent(down ? `RADIO CH ${radio.channel} TX ON` : 'RADIO TX OFF');
          void app.radioPtt(down);
        }}
        peers={peers}
        localName="Kamu"
        opacity={Math.max(0.6, touchOpacity)}
        topInset={overlayTopInset}
      />

      {/* Mock HUD top bar */}
      <View pointerEvents="box-none" style={[styles.topBar, { height: topBarHeight, paddingTop: insets.top }]}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Kembali"
          style={({ pressed }) => [styles.topBtn, pressed && { opacity: 0.65 }]}
        >
          <Text style={styles.topBtnGlyph}>‹</Text>
        </Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.topTitle}>TOUCH CONTROLS</Text>
          <Text style={styles.topSub} numberOfLines={1}>
            {simMode === 'car' ? 'MOBIL' : simMode === 'bicycle' ? 'SEPEDA' : inWater ? 'RENANG' : 'JALAN KAKI'}
            {' · '}
            {controlState ? controlState.gait.toUpperCase() : 'SIAP'}
            {' · '}
            {WEAPONS[weaponIndex % WEAPONS.length]}
            {' · '}
            {voiceEnabled ? (voiceMuted ? 'VOICE MUTE' : 'VOICE PROX') : 'VOICE OFF'}
          </Text>
        </View>
        <Pressable
          onPress={() => setPanelOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Panel simulasi konteks"
          style={({ pressed }) => [styles.topBtn, pressed && { opacity: 0.65 }]}
        >
          <Text style={styles.topBtnText}>DEV</Text>
        </Pressable>
      </View>

      {/* Context simulator + event inspector */}
      <Modal transparent visible={panelOpen} animationType="slide" onRequestClose={() => setPanelOpen(false)}>
        <View style={styles.modalRoot}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPanelOpen(false)} />
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>SIMULASI KONTEKS</Text>
              <Pressable onPress={() => setPanelOpen(false)} style={styles.sheetClose} accessibilityLabel="Tutup panel">
                <Text style={styles.sheetCloseText}>×</Text>
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: 12 }}>
              <View>
                <Text style={styles.groupLabel}>MODE PEMAIN (AUTO-SWITCH LAYOUT)</Text>
                <View style={styles.chipRow}>
                  {(['foot', 'car', 'bicycle'] as SimMode[]).map((m) => (
                    <Pressable
                      key={m}
                      onPress={() => setSimMode(m)}
                      style={[styles.chip, simMode === m && styles.chipOn]}
                    >
                      <Text style={[styles.chipText, simMode === m && styles.chipTextOn]}>
                        {m === 'foot' ? 'JALAN KAKI' : m === 'car' ? 'MOBIL' : 'SEPEDA'}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              <View>
                <Text style={styles.groupLabel}>KONTEKS TOMBOL</Text>
                <ToggleRow label="Di dalam air (Swim + 2× climb)" value={inWater} onChange={setInWater} />
                <ToggleRow label="Dekat kendaraan (Enter Vehicle)" value={nearVehicle} onChange={setNearVehicle} />
                <ToggleRow label="Bisa interaksi" value={canInteract} onChange={setCanInteract} />
                <ToggleRow label="Punya senjata (aim/lock/switch/drive-by)" value={hasWeapon} onChange={setHasWeapon} />
              </View>

              <View>
                <Text style={styles.groupLabel}>VOICE PROXIMITY (INDEPENDEN)</Text>
                <ToggleRow label="Simulasi Budi bicara" value={budiTalking} onChange={setBudiTalking} />
                <ToggleRow label="Simulasi Sari bicara" value={sariTalking} onChange={setSariTalking} />
                <ToggleRow label="Mute voice (tidak memengaruhi kontrol)" value={voiceMuted} onChange={setVoiceMuted} />
                <Text style={styles.note}>
                  Kanal: {VOICE_PROXIMITY_BUS} · terpisah dari panggilan telepon dan audio sistem.
                </Text>
              </View>

              <View>
                <Text style={styles.groupLabel}>VOICE PROXIMITY & RADIO MHz</Text>
                <View style={styles.chipRow}>
                  {(['whisper', 'normal', 'shout'] as const).map((m) => (
                    <Pressable
                      key={m}
                      onPress={() => {
                        logEvent(`VOICE MODE → ${m.toUpperCase()}`);
                        void app.setVoiceMode(m);
                      }}
                      style={[styles.chip, app.voiceRouting.voice.mode === m && styles.chipOn]}
                    >
                      <Text style={[styles.chipText, app.voiceRouting.voice.mode === m && styles.chipTextOn]}>
                        {m === 'whisper' ? 'BISIK 3m' : m === 'normal' ? 'NORMAL 10m' : 'TERIAK 25m'}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.chipRow}>
                  <Pressable onPress={() => setRadioMode('ch')} style={[styles.chip, radioMode === 'ch' && styles.chipOn]}>
                    <Text style={[styles.chipText, radioMode === 'ch' && styles.chipTextOn]}>KANAL 1-999</Text>
                  </Pressable>
                  <Pressable onPress={() => setRadioMode('mhz')} style={[styles.chip, radioMode === 'mhz' && styles.chipOn]}>
                    <Text style={[styles.chipText, radioMode === 'mhz' && styles.chipTextOn]}>MHz LANGSUNG</Text>
                  </Pressable>
                </View>
                <TextInput
                  value={radioInput}
                  onChangeText={setRadioInput}
                  placeholder={radioMode === 'mhz' ? '462.5625' : '12'}
                  placeholderTextColor={C.dim}
                  keyboardType={radioMode === 'mhz' ? 'decimal-pad' : 'number-pad'}
                  style={styles.radioInput}
                />
                <View style={styles.chipRow}>
                  <Pressable onPress={joinRadioFromInput} style={[styles.chip, styles.chipOn]}>
                    <Text style={[styles.chipText, styles.chipTextOn]}>JOIN RADIO</Text>
                  </Pressable>
                  <Pressable onPress={() => void app.radioPower(!radio.powered)} style={styles.chip}>
                    <Text style={styles.chipText}>{radio.powered ? 'POWER OFF' : 'POWER ON'}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setRadioInput('12');
                      setRadioMode('ch');
                      logEvent('RADIO PRESET CH 12 (462.8375 MHz)');
                    }}
                    style={styles.chip}
                  >
                    <Text style={styles.chipText}>PRESET</Text>
                  </Pressable>
                </View>
                <Text style={styles.note}>
                  Status: {radio.powered ? 'ON' : 'OFF'} · CH {radio.channel || '—'} · {radio.mhz ? `${Number(radio.mhz).toFixed(4)} MHz` : '—'} · member {radio.members?.length ?? 0}
                  {' · '}tahan chip radio di layar untuk TX. Hanya pemain di kanal/MHz yang sama yang mendengar.
                </Text>
                <View style={styles.chipRow}>
                  <TextInput
                    value={callsign}
                    onChangeText={setCallsign}
                    placeholder="Callsign (mis. POL-01)"
                    placeholderTextColor={C.dim}
                    style={[styles.radioInput, { flex: 1 }]}
                  />
                  <Pressable
                    onPress={() => {
                      void app.radioCommand('radio.callsign', { callsign: callsign.trim() });
                      logEvent(`CALLSIGN → ${callsign.trim() || '—'}`);
                    }}
                    style={styles.chip}
                  >
                    <Text style={styles.chipText}>SIMPAN</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      void app.leaveRadio();
                      logEvent('RADIO LEAVE');
                    }}
                    style={[styles.chip, styles.chipWarn]}
                  >
                    <Text style={[styles.chipText, { color: C.amber }]}>LEAVE</Text>
                  </Pressable>
                </View>
              </View>

              <View>
                <Text style={styles.groupLabel}>POSISI KONTROL</Text>
                <View style={styles.chipRow}>
                  <Pressable onPress={handleResetLayout} style={[styles.chip, styles.chipWarn]}>
                    <Text style={[styles.chipText, { color: C.amber }]}>RESET POSISI</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setPanelOpen(false);
                      logEvent('KETUK ✥ DI KANAN ATAS UNTUK MENGATUR POSISI');
                    }}
                    style={styles.chip}
                  >
                    <Text style={styles.chipText}>CARA ATUR POSISI</Text>
                  </Pressable>
                </View>
                <Text style={styles.note}>
                  Tekan tombol ✥ di kanan atas overlay, geser joystick/tombol ke posisi baru, lalu tekan ✓.
                  Posisi otomatis tersimpan dan dipulihkan saat aplikasi dibuka lagi.
                </Text>
              </View>

              <View>
                <Text style={styles.groupLabel}>STATE SAAT INI</Text>
                <View style={styles.stateBox}>
                  {stateRows.map(([k, v]) => (
                    <View key={k} style={styles.stateRow}>
                      <Text style={styles.stateKey}>{k}</Text>
                      <Text style={styles.stateVal} numberOfLines={1}>{v}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <View>
                <Text style={styles.groupLabel}>EVENT LOG ({events.length})</Text>
                <View style={styles.logBox}>
                  {events.length === 0 ? (
                    <Text style={styles.logEmpty}>Belum ada event. Coba joystick / tombol aksi.</Text>
                  ) : (
                    events.slice(0, 14).map((line, i) => (
                      <Text key={`${line}-${i}`} style={styles.logLine} numberOfLines={1}>
                        {line}
                      </Text>
                    ))
                  )}
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {!voiceEnabled ? (
        <View pointerEvents="none" style={[styles.voiceOffPill, { top: overlayTopInset + 10, left: insets.left + 10 }]}>
          <Text style={styles.voiceOffText}>VOICE OFF</Text>
        </View>
      ) : null}
    </View>
  );
}

function ToggleRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.toggleRow}>
      <Text style={styles.toggleLabel} numberOfLines={1}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: 'rgba(157,176,201,0.25)', true: 'rgba(111,227,255,0.4)' }}
        thumbColor={value ? C.cyan : '#9db0c9'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#050a11' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#050a11' },
  loadingText: { color: C.muted, fontSize: 13, fontWeight: '700' },
  skyGlowA: {
    position: 'absolute',
    width: 320,
    height: 320,
    borderRadius: 160,
    backgroundColor: 'rgba(111,227,255,0.09)',
    top: -100,
    left: -80,
  },
  skyGlowB: {
    position: 'absolute',
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(177,156,255,0.08)',
    bottom: 80,
    right: -100,
  },
  horizon: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '38%',
    height: 1,
    backgroundColor: 'rgba(164,204,255,0.18)',
  },
  road: {
    position: 'absolute',
    left: '30%',
    right: '30%',
    top: '38%',
    bottom: 0,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: 'rgba(164,204,255,0.08)',
  },
  worldLabel: {
    position: 'absolute',
    top: '42%',
    left: 0,
    right: 0,
    textAlign: 'center',
    color: 'rgba(157,176,201,0.34)',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.8,
    fontFamily: MONO,
  },
  playerDot: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: 54,
    height: 54,
    marginLeft: -27,
    marginTop: -27,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.4,
    borderColor: C.cyan,
    backgroundColor: 'rgba(111,227,255,0.16)',
  },
  playerDotCar: { borderColor: C.green, backgroundColor: 'rgba(67,230,165,0.16)', width: 68, height: 42, marginLeft: -34, marginTop: -21, borderRadius: 12 },
  playerDotBike: { borderColor: C.amber, backgroundColor: 'rgba(255,192,107,0.16)', width: 44, height: 44, marginLeft: -22, marginTop: -22 },
  playerGlyph: { color: C.text, fontSize: 10, fontWeight: '900', letterSpacing: 0.5 },
  crosshair: { position: 'absolute', left: '50%', top: '44%', width: 44, height: 44, marginLeft: -22, marginTop: -22, alignItems: 'center', justifyContent: 'center' },
  crossH: { position: 'absolute', width: 44, height: 1.5, backgroundColor: 'rgba(255,109,125,0.8)' },
  crossV: { position: 'absolute', width: 1.5, height: 44, backgroundColor: 'rgba(255,109,125,0.8)' },
  stateChips: {
    position: 'absolute',
    top: '28%',
    left: 0,
    right: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 24,
  },
  stateChip: {
    color: C.green,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.green,
    borderRadius: 7,
    paddingHorizontal: 7,
    paddingVertical: 3,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
    backgroundColor: 'rgba(5,10,17,0.7)',
    overflow: 'hidden',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    backgroundColor: 'rgba(5,10,17,0.88)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line2,
    zIndex: 60,
  },
  topBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.panel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
  },
  topBtnGlyph: { color: C.text, fontSize: 26, fontWeight: '700', marginTop: -3 },
  topBtnText: { color: C.cyan, fontSize: 9.5, fontWeight: '900', letterSpacing: 0.7, fontFamily: MONO },
  topTitle: { color: C.text, fontSize: 13, fontWeight: '900', letterSpacing: 1.3, fontFamily: MONO },
  topSub: { color: C.muted, fontSize: 9.5, fontWeight: '700', marginTop: 2, letterSpacing: 0.4 },
  disabledWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: 24, zIndex: 20 },
  disabledCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: C.panel,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    padding: 16,
    gap: 10,
  },
  disabledTitle: { color: C.amber, fontSize: 11, fontWeight: '900', letterSpacing: 1.1, fontFamily: MONO },
  disabledBody: { color: C.muted, fontSize: 12.5, lineHeight: 18 },
  primaryBtn: {
    backgroundColor: C.cyan,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#04121c', fontSize: 11.5, fontWeight: '900', letterSpacing: 0.9 },
  voiceOffPill: {
    position: 'absolute',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    backgroundColor: 'rgba(7,15,25,0.68)',
    paddingHorizontal: 8,
    paddingVertical: 5,
    zIndex: 32,
  },
  voiceOffText: { color: C.dim, fontSize: 9, fontWeight: '900', letterSpacing: 0.6 },
  radioInput: {
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 11,
    backgroundColor: C.panel2,
    color: C.text,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    fontWeight: '700',
    marginVertical: 7,
  },
  modalRoot: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    backgroundColor: C.panel,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    paddingHorizontal: 16,
    paddingTop: 14,
    maxHeight: '86%',
  },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  sheetTitle: { color: C.text, fontSize: 12, fontWeight: '900', letterSpacing: 1.3, fontFamily: MONO },
  sheetClose: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg2 },
  sheetCloseText: { color: C.text, fontSize: 20, fontWeight: '700', marginTop: -2 },
  groupLabel: { color: C.cyan, fontSize: 9.5, fontWeight: '900', letterSpacing: 1.1, fontFamily: MONO, marginBottom: 6 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    backgroundColor: C.bg2,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  chipOn: { borderColor: C.cyan, backgroundColor: 'rgba(111,227,255,0.15)' },
  chipWarn: { borderColor: 'rgba(255,192,107,0.45)', backgroundColor: C.amberDim },
  chipText: { color: C.muted, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.4 },
  chipTextOn: { color: C.cyan },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 5 },
  toggleLabel: { color: C.text, fontSize: 12.5, flex: 1 },
  note: { color: C.dim, fontSize: 10.5, lineHeight: 15, marginTop: 4 },
  stateBox: {
    backgroundColor: C.bg2,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    padding: 10,
    gap: 4,
  },
  stateRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  stateKey: { color: C.dim, fontSize: 9.5, fontWeight: '900', letterSpacing: 0.7, fontFamily: MONO },
  stateVal: { color: C.text, fontSize: 10.5, fontWeight: '800', fontFamily: MONO, flexShrink: 1 },
  logBox: {
    backgroundColor: C.bg2,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    padding: 10,
    gap: 3,
    minHeight: 70,
  },
  logEmpty: { color: C.dim, fontSize: 10.5 },
  logLine: { color: C.muted, fontSize: 10, fontFamily: MONO },
});
