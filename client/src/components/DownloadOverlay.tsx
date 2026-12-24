import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../store';
import { C, MONO } from '../theme';
import { StatusDot, useReducedMotion } from '../ui';
import { LoadingLogo } from './LoadingLogo';

function clampPct(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function safeBytes(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function fmtMB(value: unknown): string {
  const bytes = safeBytes(value);
  if (bytes <= 0) return '0.0 MB';
  const mb = bytes / 1024 / 1024;
  return `${mb.toFixed(mb < 1 ? 2 : 1)} MB`;
}

export function DownloadOverlay() {
  const app = useApp();
  const d = app.download;
  const reduce = useReducedMotion();
  const visible = Boolean(d);
  const done = d?.phase === 'done';

  const bar = useRef(new Animated.Value(0)).current;
  const enter = useRef(new Animated.Value(0)).current;
  const shimmer = useRef(new Animated.Value(0)).current;
  const [trackW, setTrackW] = useState(0);

  useEffect(() => {
    if (!visible) {
      enter.setValue(0);
      return;
    }
    if (reduce) {
      enter.setValue(1);
      return;
    }
    enter.setValue(0);
    Animated.spring(enter, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 6 }).start();
  }, [enter, reduce, visible]);

  useEffect(() => {
    if (!d) {
      bar.setValue(0);
      return;
    }
    const target = done ? 100 : clampPct(d.overallPercent);
    if (reduce) {
      bar.setValue(target);
      return;
    }
    Animated.timing(bar, {
      toValue: target,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
      isInteraction: false,
    }).start();
  }, [bar, d, done, reduce, visible]);

  useEffect(() => {
    if (!visible || done || reduce || trackW <= 0) return;
    shimmer.setValue(0);
    const loop = Animated.loop(
      Animated.timing(shimmer, {
        toValue: 1,
        duration: 1250,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [done, reduce, shimmer, trackW, visible]);

  if (!d) return null;

  const isPrepare = d.phase === 'prepare';
  const isExtract = d.phase === 'extract';
  const isDone = d.phase === 'done';

  const total = Math.max(0, Math.floor(Number(d.total) || 0));
  const index = total > 0 ? Math.min(Math.max(1, Math.floor(Number(d.index) || 1)), total) : 0;
  const pctOverall = isDone ? 100 : clampPct(d.overallPercent);
  const pctItem = isPrepare ? 0 : isDone ? 100 : clampPct(d.percent);

  const received = safeBytes(d.received);
  const totalBytes = safeBytes(d.totalBytes);
  const rawDone = Number(d.bytesDone);
  const bytesDone = Number.isFinite(rawDone) && rawDone >= 0 ? rawDone : received;
  const bytesTotal = safeBytes(d.bytesTotal) || totalBytes;

  const fileName = isPrepare ? 'nusabay resource' : d.label || (isExtract ? 'Extract ZIP' : 'resource');
  const title = isPrepare
    ? 'Menyiapkan Download'
    : isDone
      ? 'Resource Siap'
      : total > 0
        ? `${isExtract ? 'Memasang' : 'Downloading'} ${index}/${total}`
        : isExtract
          ? 'Memasang Resource'
          : 'Downloading';
  const phase = isDone
    ? { label: 'SELESAI', color: C.green, bg: C.greenDim, line: 'rgba(67,230,165,0.42)' }
    : isExtract
      ? { label: 'EXTRACT', color: C.amber, bg: C.amberDim, line: 'rgba(255,192,107,0.4)' }
      : isPrepare
        ? { label: 'MENYIAPKAN', color: C.cyan, bg: C.cyanDim, line: C.cyanLine }
        : { label: 'DOWNLOADING', color: C.cyan, bg: C.cyanDim, line: C.cyanLine };
  const phaseDetail = isPrepare ? 'Menyiapkan' : isExtract ? 'Extract ZIP' : isDone ? 'Selesai' : 'Download';
  const itemValue = isPrepare || total === 0 ? '—' : `${index}/${total}`;
  const scaleX = bar.interpolate({ inputRange: [0, 100], outputRange: [0, 1] });

  const scale = enter.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] });
  const translateY = enter.interpolate({ inputRange: [0, 1], outputRange: [16, 0] });
  const shimmerX = shimmer.interpolate({
    inputRange: [0, 1],
    outputRange: [-80, Math.max(120, trackW + 40)],
  });

  return (
    <Modal transparent visible={visible} animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <View style={st.backdrop}>
        <Animated.View
          style={[st.card, { opacity: enter, transform: [{ scale }, { translateY }] }]}
          accessibilityViewIsModal
        >
          <View style={st.headRow}>
            <Text style={st.kicker}>RESOURCE SYNC</Text>
            <View style={[st.phasePill, { backgroundColor: phase.bg, borderColor: phase.line }]}>
              <StatusDot color={phase.color} pulse={!isDone} size={5} />
              <Text style={[st.phaseText, { color: phase.color }]}>{phase.label}</Text>
            </View>
          </View>

          <View style={st.logoWrap}>
            <LoadingLogo size={98} />
          </View>

          <View style={st.textWrap}>
            <Text style={st.title} numberOfLines={2} accessibilityLiveRegion="polite">
              {title}
            </Text>
            <Text style={st.file} numberOfLines={2}>{fileName}</Text>
          </View>

          <View style={st.progressWrap}>
            <View style={st.metaRow}>
              <Text style={[st.percent, { color: phase.color }]} accessibilityLiveRegion="polite">
                {pctOverall}
                <Text style={st.percentSign}>%</Text>
              </Text>
              <View style={st.metaRight}>
                <Text style={st.metaLabel}>TRANSFER</Text>
                <Text style={st.bytes} numberOfLines={1}>
                  {fmtMB(bytesDone)} / {fmtMB(bytesTotal)}
                </Text>
              </View>
            </View>
            <View style={st.track} onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}>
              <Animated.View style={[st.fill, { transform: [{ scaleX }], backgroundColor: phase.color }]} />
              {!isDone && !reduce ? (
                <Animated.View
                  pointerEvents="none"
                  style={[st.shimmer, { transform: [{ translateX: shimmerX }] }]}
                />
              ) : null}
            </View>
          </View>

          <View style={st.detailGrid}>
            <View style={st.detailTile}>
              <Text style={st.detailKey}>ITEM</Text>
              <Text style={st.detailVal} numberOfLines={1}>{itemValue}</Text>
            </View>
            <View style={st.detailTile}>
              <Text style={st.detailKey}>FASE</Text>
              <Text style={[st.detailVal, { color: phase.color }]} numberOfLines={1}>{phaseDetail}</Text>
            </View>
            <View style={st.detailTile}>
              <Text style={st.detailKey}>PROGRESS ITEM</Text>
              <Text style={st.detailVal} numberOfLines={1}>{isPrepare ? '—' : `${pctItem}%`}</Text>
            </View>
            <View style={st.detailTile}>
              <Text style={st.detailKey}>DATA PACK</Text>
              <Text style={st.detailVal} numberOfLines={1}>{fmtMB(received)} / {fmtMB(totalBytes)}</Text>
            </View>
          </View>

          <Text style={st.hint}>
            {isDone ? 'Resource siap dipakai. Popup akan tertutup otomatis.' : 'Jangan tutup aplikasi saat proses download / pemasangan berjalan.'}
          </Text>
        </Animated.View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2,6,11,0.84)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 410,
    backgroundColor: C.panel,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: C.line2,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 16,
    alignItems: 'center',
    gap: 12,
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 26,
    shadowOffset: { width: 0, height: 14 },
  },
  headRow: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  kicker: { color: C.dim, fontSize: 9.5, fontWeight: '800', letterSpacing: 1.7, fontFamily: MONO },
  phasePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  phaseText: { fontSize: 9, fontWeight: '900', letterSpacing: 1.2 },
  logoWrap: { alignItems: 'center', justifyContent: 'center' },
  textWrap: { alignItems: 'center', gap: 4, width: '100%' },
  title: {
    color: C.text,
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: -0.4,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  file: { color: C.muted, fontSize: 12.5, textAlign: 'center', lineHeight: 18, marginTop: 1 },
  progressWrap: { width: '100%', gap: 9 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', gap: 10, paddingHorizontal: 2 },
  metaRight: { alignItems: 'flex-end', flexShrink: 1 },
  metaLabel: { color: C.dim, fontSize: 8.5, fontWeight: '800', letterSpacing: 1.3, marginBottom: 2, fontFamily: MONO },
  percent: { fontSize: 30, fontWeight: '900', fontVariant: ['tabular-nums'], letterSpacing: -1, lineHeight: 33 },
  percentSign: { fontSize: 15, fontWeight: '800', letterSpacing: 0 },
  bytes: { color: C.muted, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: {
    width: '100%',
    height: 10,
    borderRadius: 99,
    backgroundColor: C.bg2,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: C.line2,
  },
  fill: { height: '100%', width: '100%', transformOrigin: 'left' },
  shimmer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 74,
    backgroundColor: 'rgba(255,255,255,0.20)',
  },
  detailGrid: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  detailTile: {
    flexBasis: '48%',
    flexGrow: 1,
    backgroundColor: C.bg2,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 3,
  },
  detailKey: { color: C.dim, fontSize: 8.5, fontWeight: '800', letterSpacing: 1.1, fontFamily: MONO },
  detailVal: { color: C.text, fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  hint: { color: C.dim, fontSize: 11, textAlign: 'center', lineHeight: 16, paddingHorizontal: 4 },
});
