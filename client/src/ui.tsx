import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { C, MONO } from './theme';

export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (alive) setReduce(Boolean(v));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => setReduce(Boolean(v)));
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

export function Ambience() {
  const reduce = useReducedMotion();
  const drift = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduce) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(drift, { toValue: 1, duration: 9000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(drift, { toValue: 0, duration: 9000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [drift, reduce]);

  const x = drift.interpolate({ inputRange: [0, 1], outputRange: [-18, 18] });
  const y = drift.interpolate({ inputRange: [0, 1], outputRange: [12, -10] });

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Animated.View style={[s.orbA, { transform: [{ translateX: x }, { translateY: y }] }]} />
      <Animated.View style={[s.orbB, { transform: [{ translateY: y }] }]} />
      <View style={s.ambientLine} />
    </View>
  );
}

export function Reveal({
  children,
  delay = 0,
  from = 10,
  duration = 260,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  from?: number;
  duration?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduce) {
      v.setValue(1);
      return;
    }
    v.setValue(0);
    const anim = Animated.timing(v, {
      toValue: 1,
      delay,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [delay, duration, reduce, v]);

  const translateY = v.interpolate({ inputRange: [0, 1], outputRange: [from, 0] });
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY }] }]}>{children}</Animated.View>;
}

export function StatusDot({
  color = C.cyan,
  pulse = true,
  size = 7,
}: {
  color?: string;
  pulse?: boolean;
  size?: number;
}) {
  const reduce = useReducedMotion();
  const pulseAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!pulse || reduce) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1, duration: 850, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 0, duration: 850, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, pulseAnim, reduce]);

  const opacity = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] });
  const scale = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.55] });
  return (
    <Animated.View
      style={[
        { width: size, height: size, borderRadius: size, backgroundColor: color },
        pulse && !reduce ? { opacity, transform: [{ scale }] } : null,
      ]}
    />
  );
}

export function Screen({
  children,
  scroll = true,
  refreshControl,
  contentStyle,
  header,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  refreshControl?: React.ReactElement;
  contentStyle?: StyleProp<ViewStyle>;
  header?: React.ReactNode;
}) {
  return (
    <View style={s.screen}>
      <Ambience />
      {header}
      {scroll ? (
        <ScrollView
          style={s.flex}
          contentContainerStyle={[s.scroll, contentStyle]}
          keyboardShouldPersistTaps="handled"
          refreshControl={refreshControl}
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[s.flex, contentStyle]}>{children}</View>
      )}
    </View>
  );
}

export function Section({
  title,
  meta,
  children,
}: {
  title: string;
  meta?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={s.sectionWrap}>
      <View style={s.sectionHead}>
        <View style={s.sectionTitleRow}>
          <View style={s.sectionMark} />
          <Text style={s.sectionTitle}>{title.toUpperCase()}</Text>
        </View>
        {meta ? <Text style={s.sectionMeta} numberOfLines={1}>{meta}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export function Card({
  children,
  style,
  variant = 'panel',
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  variant?: 'panel' | 'flat' | 'hero';
}) {
  return <View style={[s.card, variant === 'flat' && s.cardFlat, variant === 'hero' && s.cardHero, style]}>{children}</View>;
}

export function Row({
  label,
  value,
  last,
  mono,
}: {
  label: string;
  value: string;
  last?: boolean;
  mono?: boolean;
}) {
  return (
    <View style={[s.row, last && { borderBottomWidth: 0 }]}>
      <Text style={s.rowLabel} numberOfLines={1}>{label}</Text>
      <Text style={[s.rowValue, mono && { fontFamily: MONO, fontSize: 12 }]} numberOfLines={1}>
        {value || '—'}
      </Text>
    </View>
  );
}

export function Badge({
  text,
  tone = 'cyan',
}: {
  text: string;
  tone?: 'cyan' | 'green' | 'amber' | 'danger' | 'muted' | 'violet';
}) {
  const map = {
    cyan: { bg: C.cyanDim, fg: C.cyan, line: C.cyanLine },
    green: { bg: C.greenDim, fg: C.green, line: 'rgba(67,230,165,0.42)' },
    amber: { bg: C.amberDim, fg: C.amber, line: 'rgba(255,192,107,0.4)' },
    danger: { bg: C.dangerDim, fg: C.danger, line: 'rgba(255,109,125,0.4)' },
    violet: { bg: C.violetDim, fg: C.violet, line: 'rgba(177,156,255,0.38)' },
    muted: { bg: 'rgba(157,176,201,0.10)', fg: C.muted, line: C.line2 },
  }[tone];
  return (
    <View style={[s.badge, { backgroundColor: map.bg, borderColor: map.line }]}>
      <Text style={[s.badgeText, { color: map.fg }]} numberOfLines={1}>{text}</Text>
    </View>
  );
}

export function Button({
  title,
  subtitle,
  onPress,
  variant = 'primary',
  small,
  big,
  disabled,
  loading,
  style,
}: {
  title: string;
  subtitle?: string;
  onPress: () => void;
  variant?: 'primary' | 'ghost' | 'danger' | 'soft';
  small?: boolean;
  big?: boolean;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const bg = {
    primary: C.cyan,
    ghost: C.panel2,
    soft: C.cyanDim,
    danger: C.dangerDim,
  }[variant];
  const fg = {
    primary: '#031019',
    ghost: C.text,
    soft: C.cyan,
    danger: C.danger,
  }[variant];
  const border =
    variant === 'primary'
      ? C.cyan
      : variant === 'soft'
        ? C.cyanLine
        : variant === 'danger'
          ? 'rgba(255,109,125,0.4)'
          : C.line2;

  const pressIn = () => {
    if (reduce) return;
    Animated.spring(scale, { toValue: 0.965, useNativeDriver: true, speed: 32, bounciness: 0 }).start();
  };
  const pressOut = () => {
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 26, bounciness: 5 }).start();
  };

  return (
    <Animated.View style={[style, { transform: [{ scale }] }]}>
      <Pressable
        onPress={onPress}
        disabled={disabled || loading}
        onPressIn={pressIn}
        onPressOut={pressOut}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
        style={({ pressed }) => [
          s.button,
          small && s.buttonSmall,
          big && s.buttonBig,
          { backgroundColor: bg, borderColor: border },
          variant === 'primary' && !disabled && !loading && s.primaryShadow,
          (disabled || loading) && { opacity: 0.44 },
          pressed && { opacity: 0.86 },
        ]}
      >
        {loading ? (
          <ActivityIndicator color={fg} size="small" />
        ) : (
          <View style={s.buttonInner}>
            <Text style={[s.buttonText, small && s.buttonTextSmall, big && s.buttonTextBig, { color: fg }]} numberOfLines={1}>
              {title}
            </Text>
            {subtitle && !small ? (
              <Text style={[s.buttonSub, { color: fg }, big && { fontSize: 11 }]} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  autoCapitalize,
  hint,
  secureTextEntry,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  keyboardType?: any;
  autoCapitalize?: any;
  hint?: string;
  secureTextEntry?: boolean;
}) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.fieldLabel}>{label}</Text>
      <TextInput
        style={[s.input, focus && s.inputFocus]}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        placeholder={placeholder}
        placeholderTextColor={C.dim}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize ?? 'none'}
        autoCorrect={false}
        secureTextEntry={secureTextEntry}
        selectionColor={C.cyan}
      />
      {hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Toggle({
  label,
  sub,
  value,
  onValueChange,
}: {
  label: string;
  sub?: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
}) {
  return (
    <View style={s.toggleRow}>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={s.choiceTitle}>{label}</Text>
        {sub ? <Text style={s.choiceSub}>{sub}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ true: C.cyan, false: 'rgba(164,204,255,0.16)' }}
        ios_backgroundColor="rgba(164,204,255,0.16)"
        thumbColor="#f4fbff"
        accessibilityLabel={label}
      />
    </View>
  );
}

export function Choice({
  label,
  sub,
  active,
  onPress,
}: {
  label: string;
  sub?: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [s.choice, active && s.choiceOn, pressed && { opacity: 0.78 }]}
    >
      <View style={[s.radio, active && s.radioOn]}>{active ? <View style={s.radioDot} /> : null}</View>
      <View style={{ flex: 1 }}>
        <Text style={[s.choiceTitle, active && { color: C.cyanSoft }]}>{label}</Text>
        {sub ? <Text style={s.choiceSub}>{sub}</Text> : null}
      </View>
    </Pressable>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={s.segment}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <Pressable
            key={String(o.value)}
            onPress={() => onChange(o.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [s.seg, on && s.segOn, pressed && { opacity: 0.72 }]}
          >
            <Text style={[s.segText, on && s.segTextOn]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ChipGroup<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: T[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={s.chips}>
      {options.map((o) => {
        const on = value === o;
        return (
          <Pressable
            key={String(o)}
            onPress={() => onChange(o)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [s.chip, on && s.chipOn, pressed && { opacity: 0.72 }]}
          >
            <Text style={[s.chipText, on && s.chipTextOn]}>{String(o)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SelectRow({
  label,
  value,
  options,
  onChange,
  sub,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
  sub?: string;
}) {
  const idx = Math.max(0, options.indexOf(value));
  const next = () => onChange(options[(idx + 1) % options.length]);
  return (
    <Pressable
      onPress={next}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      accessibilityHint="Ketuk untuk mengubah"
      style={({ pressed }) => [s.selectRow, pressed && { opacity: 0.72 }]}
    >
      <View style={{ flex: 1 }}>
        <Text style={s.choiceTitle}>{label}</Text>
        {sub ? <Text style={s.choiceSub}>{sub}</Text> : null}
      </View>
      <View style={s.selectValue}>
        <Text style={s.selectValueText} numberOfLines={1}>{value}</Text>
        <Text style={s.selectArrow}>›</Text>
      </View>
    </Pressable>
  );
}

export function EmptyState({ title, body }: { title: string; body?: string }) {
  return (
    <View style={s.empty}>
      <View style={s.emptyMark}>
        <Text style={s.emptyMarkText}>—</Text>
      </View>
      <Text style={s.emptyTitle}>{title}</Text>
      {body ? <Text style={s.emptyBody}>{body}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: C.bg },
  orbA: { position: 'absolute', top: -130, right: -100, width: 300, height: 300, borderRadius: 300, backgroundColor: 'rgba(111,227,255,0.075)' },
  orbB: { position: 'absolute', top: 320, left: -170, width: 320, height: 320, borderRadius: 320, backgroundColor: 'rgba(111,227,255,0.035)' },
  ambientLine: { position: 'absolute', top: 0, left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(111,227,255,0.18)' },
  scroll: { padding: 18, paddingBottom: 48, gap: 14 },

  sectionWrap: { gap: 9 },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 2, minHeight: 18 },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 },
  sectionMark: { width: 3, height: 11, borderRadius: 2, backgroundColor: C.cyan },
  sectionTitle: { color: C.cyan, fontSize: 10.5, fontWeight: '800', letterSpacing: 1.6 },
  sectionMeta: { color: C.dim, fontSize: 11, fontWeight: '600', marginLeft: 12 },

  card: {
    backgroundColor: C.panel,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    padding: 16,
    gap: 12,
  },
  cardFlat: { backgroundColor: C.bg2, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 13, gap: 10 },
  cardHero: {
    backgroundColor: C.panel,
    borderRadius: 22,
    borderColor: 'rgba(164,204,255,0.16)',
    padding: 17,
    gap: 14,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line,
    gap: 12,
    minHeight: 40,
  },
  rowLabel: { color: C.muted, fontSize: 13, fontWeight: '500' },
  rowValue: { color: C.text, fontSize: 13, fontWeight: '700', flexShrink: 1, textAlign: 'right' },

  badge: { borderRadius: 7, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 4, alignSelf: 'flex-start' },
  badgeText: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.7 },

  button: {
    borderRadius: 13,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46,
  },
  buttonSmall: { paddingVertical: 9, paddingHorizontal: 12, minHeight: 38, borderRadius: 10 },
  buttonBig: { minHeight: 58, paddingVertical: 12, borderRadius: 15 },
  buttonInner: { alignItems: 'center', justifyContent: 'center', gap: 1 },
  buttonText: { fontWeight: '900', fontSize: 13, letterSpacing: 0.7 },
  buttonTextSmall: { fontSize: 11.5, letterSpacing: 0.5 },
  buttonTextBig: { fontSize: 15, letterSpacing: 0.9 },
  buttonSub: { fontSize: 10.5, fontWeight: '700', opacity: 0.68, letterSpacing: 0.2 },
  primaryShadow: {
    shadowColor: C.cyan,
    shadowOpacity: 0.32,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 7 },
  },

  fieldLabel: { color: C.muted, fontSize: 11.5, fontWeight: '700', letterSpacing: 0.25 },
  input: {
    backgroundColor: C.bg2,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    color: C.text,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 15,
    minHeight: 46,
  },
  inputFocus: { borderColor: C.cyanLine, backgroundColor: '#0c1727' },
  hint: { color: C.dim, fontSize: 11, lineHeight: 16 },

  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4, gap: 10 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.bg2,
  },
  choiceOn: { borderColor: C.cyanLine, backgroundColor: C.cyanDim },
  radio: { width: 18, height: 18, borderRadius: 99, borderWidth: 1.5, borderColor: C.dim, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: C.cyan },
  radioDot: { width: 8, height: 8, borderRadius: 99, backgroundColor: C.cyan },
  choiceTitle: { color: C.text, fontSize: 14.5, fontWeight: '800' },
  choiceSub: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 2 },

  segment: { flexDirection: 'row', gap: 7 },
  seg: {
    flex: 1,
    minHeight: 40,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.bg2,
  },
  segOn: { borderColor: C.cyanLine, backgroundColor: C.cyanDim },
  segText: { color: C.muted, fontSize: 11.5, fontWeight: '700' },
  segTextOn: { color: C.cyan, fontWeight: '800' },

  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: {
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: C.bg2,
    minHeight: 36,
    justifyContent: 'center',
  },
  chipOn: { borderColor: C.cyanLine, backgroundColor: C.cyanDim },
  chipText: { color: C.muted, fontSize: 12, fontWeight: '700' },
  chipTextOn: { color: C.cyan, fontWeight: '800' },

  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    minHeight: 46,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line,
  },
  selectValue: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '48%' },
  selectValueText: { color: C.text, fontSize: 12, fontWeight: '800', textAlign: 'right', flexShrink: 1 },
  selectArrow: { color: C.cyan, fontSize: 19, marginTop: -1 },

  empty: { alignItems: 'center', paddingVertical: 22, gap: 6 },
  emptyMark: { width: 34, height: 34, borderRadius: 12, borderWidth: 1, borderColor: C.line2, backgroundColor: C.bg2, alignItems: 'center', justifyContent: 'center' },
  emptyMarkText: { color: C.dim, fontSize: 16, fontWeight: '700' },
  emptyTitle: { color: C.muted, fontSize: 13.5, fontWeight: '800' },
  emptyBody: { color: C.dim, fontSize: 12, textAlign: 'center', lineHeight: 17, paddingHorizontal: 20 },
});
