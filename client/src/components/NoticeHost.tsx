import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp, type GameNotice } from '../store';
import { C, MONO } from '../theme';
import { useReducedMotion } from '../ui';

const KIND: Record<string, { accent: string; label: string }> = {
  primary: { accent: C.cyan, label: 'INFO' },
  info: { accent: C.cyan, label: 'INFO' },
  success: { accent: C.green, label: 'BERHASIL' },
  warning: { accent: C.amber, label: 'PERHATIAN' },
  error: { accent: C.danger, label: 'GAGAL' },
  announce: { accent: C.violet, label: 'PENGUMUMAN' },
  money: { accent: C.green, label: 'UANG' },
  item: { accent: C.cyan, label: 'ITEM' },
  phone: { accent: C.violet, label: 'PONSEL' },
  job: { accent: C.amber, label: 'PEKERJAAN' },
};

function NoticeCard({ notice, onDismiss }: { notice: GameNotice; onDismiss: (id: string) => void }) {
  const reduce = useReducedMotion();
  const enter = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const meta = KIND[notice.kind] || KIND.primary;

  useEffect(() => {
    if (reduce) {
      enter.setValue(1);
      return;
    }
    Animated.timing(enter, {
      toValue: 1,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [enter, reduce]);

  return (
    <Animated.View
      style={[
        styles.card,
        {
          opacity: enter,
          transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [-14, 0] }) }],
        },
      ]}
    >
      <Pressable accessibilityRole="button" onPress={() => onDismiss(notice.id)} style={styles.press}>
        <View style={[styles.accent, { backgroundColor: meta.accent }]} />
        <View style={styles.body}>
          <View style={styles.head}>
            <Text style={[styles.kind, { color: meta.accent }]}>{meta.label}</Text>
            {notice.title ? (
              <Text style={styles.title} numberOfLines={1}>
                {notice.title}
              </Text>
            ) : null}
          </View>
          <Text style={styles.text} numberOfLines={4}>
            {notice.text}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

export function NoticeHost() {
  const app = useApp();
  const insets = useSafeAreaInsets();
  if (!app.notices.length) return null;
  return (
    <View pointerEvents="box-none" style={[styles.host, { top: insets.top + 10 }]}>
      {app.notices.map((notice) => (
        <NoticeCard key={notice.id} notice={notice} onDismiss={app.dismissNotice} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 9999,
    elevation: 9999,
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  card: {
    width: '100%',
    maxWidth: 560,
    marginBottom: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(13,24,40,0.97)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  press: { flexDirection: 'row', alignItems: 'stretch' },
  accent: { width: 3, borderTopLeftRadius: 14, borderBottomLeftRadius: 14 },
  body: { flex: 1, paddingHorizontal: 12, paddingVertical: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  kind: { fontFamily: MONO, fontSize: 10, fontWeight: '800', letterSpacing: 1.1 },
  title: { flex: 1, color: C.text, fontSize: 13, fontWeight: '800' },
  text: { color: C.muted, fontSize: 13, lineHeight: 18, marginTop: 3 },
});
