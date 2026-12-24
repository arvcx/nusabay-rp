import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { nextVoiceMode, VOICE_MODE_META, type RadioState, type VoiceMode } from '../../src/game';

/**
 * Proximity voice is intentionally isolated from phone calls and system audio.
 * All events emitted by this module carry this bus + channel, so the GTA
 * server voice path can never be mixed with the phone-call audio path.
 */
export const VOICE_PROXIMITY_CHANNEL = 'proximity';
export const VOICE_PROXIMITY_BUS = 'nusabay.voice.proximity';

export type VoicePeer = {
  id: string;
  name: string;
  talking?: boolean;
  volume?: number;
};

export type VoiceEvent =
  | { type: 'channel'; channel: string; bus: string; isolated: true }
  | { type: 'ptt'; active: boolean; channel: string; mode: 'hold' | 'toggle' }
  | { type: 'mute'; muted: boolean; channel: string }
  | { type: 'transmit'; active: boolean; channel: string; bus: string; isolated: true };

export type VoiceChatProps = {
  enabled?: boolean;
  channel?: string;
  talkMode?: 'hold' | 'toggle';
  muted?: boolean;
  initialMuted?: boolean;
  onMutedChange?: (muted: boolean) => void;
  onTransmitChange?: (transmitting: boolean) => void;
  onEvent?: (event: VoiceEvent) => void;
  peers?: VoicePeer[];
  localName?: string;
  opacity?: number;
  style?: StyleProp<ViewStyle>;
  topInset?: number;
  mode?: VoiceMode;
  onModeChange?: (mode: VoiceMode) => void;
  radio?: RadioState | null;
  onRadioPtt?: (down: boolean) => void;
  onRadioToggle?: () => void;
};

const C = {
  text: '#f2f7ff',
  muted: '#9db0c9',
  cyan: '#6fe3ff',
  green: '#43e6a5',
  danger: '#ff6d7d',
  panel: 'rgba(7,15,25,0.72)',
  line: 'rgba(164,204,255,0.26)',
};

const PTT_SIZE = 72;
const MUTE_SIZE = 40;

export function VoiceChat({
  enabled = true,
  channel = VOICE_PROXIMITY_CHANNEL,
  talkMode = 'hold',
  muted: mutedProp,
  initialMuted = false,
  onMutedChange,
  onTransmitChange,
  onEvent,
  peers = [],
  localName = 'Kamu',
  opacity = 1,
  style,
  topInset,
  mode: modeProp,
  onModeChange,
  radio,
  onRadioPtt,
  onRadioToggle,
}: VoiceChatProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const safeTop = topInset ?? insets.top;

  const [mutedInternal, setMutedInternal] = useState(initialMuted);
  const muted = mutedProp ?? mutedInternal;
  const [modeInternal, setModeInternal] = useState<VoiceMode>('normal');
  const mode = modeProp ?? modeInternal;
  const modeRef = useRef<VoiceMode>(mode);
  modeRef.current = mode;
  const [pttActive, setPttActive] = useState(false);
  const [transmitting, setTransmitting] = useState(false);
  const [radioTransmitting, setRadioTransmitting] = useState(false);
  const radioTxRef = useRef(false);
  const pulse = useRef(new Animated.Value(0.45)).current;

  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const pttActiveRef = useRef(pttActive);
  pttActiveRef.current = pttActive;
  const transmitRef = useRef(transmitting);
  transmitRef.current = transmitting;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const talkModeRef = useRef(talkMode);
  talkModeRef.current = talkMode;
  const channelRef = useRef(channel);
  channelRef.current = channel;

  const onMutedChangeRef = useRef(onMutedChange);
  const onTransmitChangeRef = useRef(onTransmitChange);
  const onEventRef = useRef(onEvent);
  onMutedChangeRef.current = onMutedChange;
  onTransmitChangeRef.current = onTransmitChange;
  onEventRef.current = onEvent;

  const emit = useCallback((event: VoiceEvent) => {
    onEventRef.current?.(event);
  }, []);

  const stopTransmit = useCallback(() => {
    if (!transmitRef.current) return;
    transmitRef.current = false;
    setTransmitting(false);
    onTransmitChangeRef.current?.(false);
    emit({
      type: 'transmit',
      active: false,
      channel: channelRef.current,
      bus: VOICE_PROXIMITY_BUS,
      isolated: true,
    });
  }, [emit]);

  const startTransmit = useCallback(() => {
    if (!enabledRef.current || mutedRef.current || transmitRef.current) return;
    transmitRef.current = true;
    setTransmitting(true);
    onTransmitChangeRef.current?.(true);
    emit({
      type: 'transmit',
      active: true,
      channel: channelRef.current,
      bus: VOICE_PROXIMITY_BUS,
      isolated: true,
    });
  }, [emit]);

  // Announce the isolated proximity channel whenever the component/channel changes.
  useEffect(() => {
    if (!enabled) return;
    emit({
      type: 'channel',
      channel,
      bus: VOICE_PROXIMITY_BUS,
      isolated: true,
    });
  }, [channel, emit, enabled]);

  // Muting or disabling voice stops transmission but never touches touch controls.
  useEffect(() => {
    if (!enabled) {
      if (pttActiveRef.current) {
        setPttActive(false);
        pttActiveRef.current = false;
        emit({
          type: 'ptt',
          active: false,
          channel: channelRef.current,
          mode: talkModeRef.current,
        });
      }
      stopTransmit();
      return;
    }
    if (muted) {
      if (pttActiveRef.current) {
        setPttActive(false);
        pttActiveRef.current = false;
        emit({
          type: 'ptt',
          active: false,
          channel: channelRef.current,
          mode: talkModeRef.current,
        });
      }
      stopTransmit();
    }
  }, [enabled, emit, muted, stopTransmit]);

  useEffect(() => {
    return () => {
      if (radioTxRef.current) {
        radioTxRef.current = false;
        onRadioPtt?.(false);
      }
      if (transmitRef.current) {
        transmitRef.current = false;
        onTransmitChangeRef.current?.(false);
        onEventRef.current?.({
          type: 'transmit',
          active: false,
          channel: channelRef.current,
          bus: VOICE_PROXIMITY_BUS,
          isolated: true,
        });
      }
    };
  }, []);

  const talkingPeers = useMemo(
    () => (enabled ? peers.filter((peer) => peer.talking) : []),
    [enabled, peers],
  );
  const activeSpeakerNames = useMemo(() => {
    const names: string[] = [];
    if (transmitting && !muted) names.push(localName);
    for (const peer of talkingPeers) {
      if (peer.name && !names.includes(peer.name)) names.push(peer.name);
    }
    return names;
  }, [localName, muted, talkingPeers, transmitting]);
  const someoneTalking = activeSpeakerNames.length > 0;

  useEffect(() => {
    if (!someoneTalking) {
      pulse.setValue(0.45);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 540,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 540,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, someoneTalking]);

  const handlePttPressIn = useCallback(() => {
    if (!enabledRef.current) return;
    if (talkModeRef.current !== 'hold') return;
    pttActiveRef.current = true;
    setPttActive(true);
    emit({
      type: 'ptt',
      active: true,
      channel: channelRef.current,
      mode: 'hold',
    });
    startTransmit();
  }, [emit, startTransmit]);

  const handlePttPressOut = useCallback(() => {
    if (talkModeRef.current !== 'hold') return;
    if (!pttActiveRef.current) return;
    pttActiveRef.current = false;
    setPttActive(false);
    emit({
      type: 'ptt',
      active: false,
      channel: channelRef.current,
      mode: 'hold',
    });
    stopTransmit();
  }, [emit, stopTransmit]);

  const handlePttPress = useCallback(() => {
    if (!enabledRef.current) return;
    if (talkModeRef.current !== 'toggle') return;
    const next = !pttActiveRef.current;
    pttActiveRef.current = next;
    setPttActive(next);
    emit({
      type: 'ptt',
      active: next,
      channel: channelRef.current,
      mode: 'toggle',
    });
    if (next) startTransmit();
    else stopTransmit();
  }, [emit, startTransmit, stopTransmit]);

  const cycleMode = useCallback(() => {
    const next = nextVoiceMode(modeRef.current);
    if (modeProp === undefined) setModeInternal(next);
    modeRef.current = next;
    onModeChange?.(next);
    emit({ type: 'ptt', active: pttActiveRef.current, channel: channelRef.current, mode: talkModeRef.current });
  }, [emit, modeProp, onModeChange]);

  const startRadioTx = useCallback(() => {
    if (radioTxRef.current || mutedRef.current) return;
    radioTxRef.current = true;
    setRadioTransmitting(true);
    onRadioPtt?.(true);
  }, [onRadioPtt]);

  const stopRadioTx = useCallback(() => {
    if (!radioTxRef.current) return;
    radioTxRef.current = false;
    setRadioTransmitting(false);
    onRadioPtt?.(false);
  }, [onRadioPtt]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    if (mutedProp === undefined) setMutedInternal(next);
    onMutedChangeRef.current?.(next);
    emit({ type: 'mute', muted: next, channel: channelRef.current });
  }, [emit, mutedProp]);

  if (!enabled) return null;

  const pttCenterX = width / 2;
  const pttCenterY = safeTop + 58;
  const indicatorMaxWidth = Math.max(76, Math.min(150, pttCenterX - 58));

  const modeMeta = VOICE_MODE_META[mode];
  const indicatorLabel = someoneTalking
    ? activeSpeakerNames.slice(0, 2).join(', ') + (activeSpeakerNames.length > 2 ? ` +${activeSpeakerNames.length - 2}` : '')
    : muted
      ? 'VOICE MUTE'
      : `${modeMeta.label} ${Math.round(modeMeta.range)}m`;
  const radioOn = Boolean(radio?.powered && radio?.channel);
  const radioColor = radioTransmitting
    ? C.green
    : radioOn
      ? radio?.transmitting
        ? C.cyan
        : 'rgba(111,227,255,0.5)'
      : C.line;

  const transmittingColor = transmitting ? C.green : pttActive ? C.cyan : C.line;

  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.root, style]}>
      {/* Small non-blocking speaker indicator. */}
      <View
        pointerEvents="none"
        style={[
          styles.indicator,
          {
            top: safeTop + 10,
            left: insets.left + 10,
            maxWidth: indicatorMaxWidth,
            borderColor: someoneTalking ? 'rgba(67,230,165,0.45)' : C.line,
            opacity: opacity,
          },
        ]}
      >
        <Animated.View
          style={[
            styles.indicatorDot,
            {
              backgroundColor: someoneTalking ? C.green : muted ? C.danger : C.cyan,
              opacity: someoneTalking ? pulse : 0.75,
            },
          ]}
        />
        <Text style={[styles.indicatorText, someoneTalking && { color: C.green }]} numberOfLines={1}>
          {indicatorLabel}
        </Text>
      </View>

      {/* Voice range mode chip: whisper / normal / shout (server validates). */}
      <Pressable
        onPress={cycleMode}
        accessibilityRole="button"
        accessibilityLabel={`Mode suara ${modeMeta.label}, ganti mode proximity`}
        style={({ pressed }) => [
          styles.modeChip,
          {
            top: safeTop + 40,
            left: insets.left + 10,
            borderColor: mode === 'shout' ? 'rgba(255,192,107,0.55)' : mode === 'whisper' ? C.line : 'rgba(111,227,255,0.5)',
            opacity: muted ? 0.45 : pressed ? 0.75 : opacity,
          },
        ]}
      >
        <View style={[styles.modeDot, { backgroundColor: modeMeta.color }]} />
        <Text style={[styles.modeText, { color: modeMeta.color }]} numberOfLines={1}>
          {modeMeta.label} · {Math.round(modeMeta.range)}m
        </Text>
      </Pressable>

      {/* Isolated radio chip: only tuned/joined members hear this channel. */}
      {radio || onRadioToggle ? (
        <Pressable
          onPress={onRadioToggle}
          onPressIn={radioOn && onRadioPtt ? startRadioTx : undefined}
          onPressOut={radioOn && onRadioPtt ? stopRadioTx : undefined}
          accessibilityRole="button"
          accessibilityLabel="Radio channel"
          style={({ pressed }) => [
            styles.radioChip,
            {
              top: safeTop + 68,
              left: insets.left + 10,
              borderColor: radioColor,
              backgroundColor: radioTransmitting ? 'rgba(67,230,165,0.24)' : 'rgba(7,15,25,0.72)',
              opacity: pressed ? 0.78 : opacity,
            },
          ]}
        >
          <Text style={[styles.radioText, { color: radioOn ? C.cyan : C.muted }]} numberOfLines={1}>
            {radioOn
              ? `CH ${radio?.channel} · ${Number(radio?.mhz || 0).toFixed(4)} MHz${radio?.transmitting ? ' · RX' : radioTransmitting ? ' · TX' : ''}`
              : 'RADIO OFF · TAP SET'}
          </Text>
        </Pressable>
      ) : null}

      {/* Push-to-talk button: top center, safely above touch-control zones. */}
      <Pressable
        onPressIn={handlePttPressIn}
        onPressOut={handlePttPressOut}
        onPress={handlePttPress}
        accessibilityRole="button"
        accessibilityLabel={muted ? 'Push to talk (mute)' : 'Push to talk proximity voice'}
        accessibilityState={{ selected: pttActive, disabled: muted }}
        style={({ pressed }) => [
          styles.ptt,
          {
            left: pttCenterX - PTT_SIZE / 2,
            top: pttCenterY - PTT_SIZE / 2,
            borderColor: transmittingColor,
            backgroundColor: transmitting
              ? 'rgba(67,230,165,0.32)'
              : pttActive
                ? 'rgba(111,227,255,0.24)'
                : C.panel,
            opacity: muted ? 0.48 : pressed ? 0.8 : opacity,
            transform: [{ scale: pressed ? 0.95 : 1 }],
          },
        ]}
      >
        <Text
          style={[
            styles.pttGlyph,
            { color: muted ? C.muted : transmitting ? C.green : pttActive ? C.cyan : C.text },
          ]}
        >
          {talkMode === 'toggle' && pttActive ? 'ON' : 'PTT'}
        </Text>
        <Text style={styles.pttSub} numberOfLines={1}>
          {muted ? 'MUTE' : transmitting ? 'BICARA' : talkMode === 'toggle' ? 'TOGGLE' : 'TAHAN'}
        </Text>
      </Pressable>

      {/* Mute/off switch for the voice channel only. */}
      <Pressable
        onPress={toggleMute}
        accessibilityRole="button"
        accessibilityLabel={muted ? 'Bunyikan mikrofon voice' : 'Bisukan mikrofon voice'}
        accessibilityState={{ selected: muted }}
        style={({ pressed }) => [
          styles.muteBtn,
          {
            left: pttCenterX + 44,
            top: pttCenterY - MUTE_SIZE / 2 + 4,
            borderColor: muted ? 'rgba(255,109,125,0.55)' : C.line,
            backgroundColor: muted ? 'rgba(255,109,125,0.18)' : C.panel,
            opacity: pressed ? 0.76 : opacity,
          },
        ]}
      >
        <Text style={[styles.muteGlyph, { color: muted ? C.danger : C.muted }]}>
          {muted ? 'OFF' : 'MIC'}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 30 },
  indicator: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    backgroundColor: 'rgba(7,15,25,0.68)',
    paddingHorizontal: 8,
    paddingVertical: 5,
    zIndex: 32,
  },
  indicatorDot: { width: 6, height: 6, borderRadius: 3 },
  indicatorText: { color: C.muted, fontSize: 9.5, fontWeight: '900', letterSpacing: 0.5, flexShrink: 1 },
  ptt: {
    position: 'absolute',
    width: PTT_SIZE,
    height: PTT_SIZE,
    borderRadius: PTT_SIZE / 2,
    borderWidth: 1.4,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 34,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  pttGlyph: { fontSize: 16, fontWeight: '900', letterSpacing: 0.8 },
  pttSub: { color: C.muted, fontSize: 7, fontWeight: '900', letterSpacing: 0.5, marginTop: 1 },
  muteBtn: {
    position: 'absolute',
    width: MUTE_SIZE,
    height: MUTE_SIZE,
    borderRadius: MUTE_SIZE / 2,
    borderWidth: 1.1,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 34,
  },
  muteGlyph: { fontSize: 8.5, fontWeight: '900', letterSpacing: 0.3 },
  modeChip: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 11,
    backgroundColor: 'rgba(7,15,25,0.72)',
    paddingHorizontal: 8,
    paddingVertical: 5,
    zIndex: 33,
  },
  modeDot: { width: 5, height: 5, borderRadius: 3 },
  modeText: { fontSize: 9, fontWeight: '900', letterSpacing: 0.5 },
  radioChip: {
    position: 'absolute',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 11,
    paddingHorizontal: 8,
    paddingVertical: 5,
    zIndex: 33,
    maxWidth: 164,
  },
  radioText: { fontSize: 8.5, fontWeight: '900', letterSpacing: 0.3, fontVariant: ['tabular-nums'] },
});
