import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp, type GameNotice } from '../store';
import { C, R, S, T } from '../theme';
import { StatusDot, useReducedMotion } from '../ui';

// Only kinds that carry a good / careful / bad meaning get a colour.
const TONE: Record<string, string> = {
  success: C.ok,
  money: C.ok,
  warning: C.warn,
  error: C.danger,
};

function NoticeCard({ notice, onDismiss }: { notice: GameNotice; onDismiss: (id: string) => void }) {
  const reduce = useReducedMotion();
  const enter = useRef(new Animated.Value(0)).current;
  const tone = TONE[notice.kind];

  useEffect(() => {
    const anim = Animated.timing(enter, {
      toValue: 1,
      duration: reduce ? 0 : 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [enter, reduce]);

  return (
    <Animated.View
      style={[
        st.card,
        {
          opacity: enter,
          transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }],
        },
      ]}
    >
      <Pressable
        onPress={() => onDismiss(notice.id)}
        style={({ pressed }) => [st.press, pressed && { backgroundColor: C.pressed }]}
        accessibilityRole="alert"
        accessibilityLabel={[notice.title, notice.text].filter(Boolean).join('. ')}
        accessibilityHint="Ketuk untuk menutup"
      >
        {notice.title ? (
          <View style={st.head}>
            {tone ? <StatusDot color={tone} /> : null}
            <Text style={[T.label, { flex: 1 }]} numberOfLines={1}>
              {notice.title}
            </Text>
          </View>
        ) : null}
        {notice.text ? (
          <Text style={[T.sub, { color: C.text }]} numberOfLines={4}>
            {notice.text}
          </Text>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

export function NoticeHost() {
  const app = useApp();
  const insets = useSafeAreaInsets();
  if (!app.notices.length) return null;
  return (
    <View
      pointerEvents="box-none"
      style={[st.host, { top: insets.top + S.sm, paddingLeft: insets.left + S.lg, paddingRight: insets.right + S.lg }]}
    >
      {app.notices.map((notice) => (
        <NoticeCard key={notice.id} notice={notice} onDismiss={app.dismissNotice} />
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  host: { position: 'absolute', left: 0, right: 0, zIndex: 10, alignItems: 'center', gap: S.sm },
  // The one floating surface besides the download dialog: the shadow marks that it sits above the page.
  card: {
    width: '100%',
    maxWidth: 480,
    borderRadius: R.panel,
    backgroundColor: C.raised,
    borderCurve: 'continuous',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  press: { minHeight: 44, justifyContent: 'center', gap: 2, paddingHorizontal: S.lg, paddingVertical: S.md, borderRadius: R.panel },
  head: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
});
