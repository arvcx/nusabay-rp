import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, HIT, MAX_WIDTH, R, S, T } from './theme';

export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (alive) setReduce(value);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/** Pull-to-refresh control whose spinner follows the request it started. */
export function useRefresh(load: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };
  return <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.muted} />;
}

/** Phone held sideways or a tablet: enough width for two columns. */
export function useWide(): boolean {
  const { width, height } = useWindowDimensions();
  return width >= 700 && width > height;
}

/** Scrolling page that keeps clear of the notch, the home bar and the keyboard. */
export function Screen({
  children,
  refreshControl,
  top = false,
  wide = false,
  backdrop,
}: {
  children: React.ReactNode;
  /** Drawn behind the content, scrolls with it, ignored by touch and VoiceOver. */
  backdrop?: React.ReactNode;
  refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl'];
  /** True when the screen has no navigation header above it. */
  top?: boolean;
  /** Drop the reading-width cap (two-column layouts). */
  wide?: boolean;
}) {
  const insets = useSafeAreaInsets();
  // Under a navigation bar UIKit places the content itself, which is also what
  // lets the large title shrink on scroll. It then covers the home bar too.
  const native = !top && Platform.OS === 'ios';
  return (
    <ScrollView
      style={st.screen}
      contentInsetAdjustmentBehavior={native ? 'automatic' : 'never'}
      contentContainerStyle={{
        paddingTop: top ? insets.top + S.lg : S.sm,
        paddingBottom: (native ? 0 : insets.bottom) + S.xxl,
        paddingLeft: insets.left + S.lg,
        paddingRight: insets.right + S.lg,
      }}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      refreshControl={refreshControl}
    >
      {backdrop}
      <View style={[st.column, wide && { maxWidth: undefined }]}>{children}</View>
    </ScrollView>
  );
}

/** Heading plus its content. No box of its own. */
export function Section({
  title,
  note,
  children,
}: {
  title?: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={{ gap: S.sm }}>
      {title ? (
        <Text style={st.sectionTitle} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      {children}
      {note ? <Text style={st.sectionNote}>{note}</Text> : null}
    </View>
  );
}

/** The only boxed surface. Rows inside are split by hairlines, never by more boxes. */
export function Panel({
  children,
  padded = false,
  style,
}: {
  children: React.ReactNode;
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  if (padded) return <View style={[st.panel, st.padded, style]}>{children}</View>;
  const rows = React.Children.toArray(children);
  return (
    <View style={[st.panel, style]}>
      {rows.map((row, i) => (
        <View key={i}>
          {i > 0 ? <View style={st.divider} /> : null}
          {row}
        </View>
      ))}
    </View>
  );
}

function Chevron() {
  return <View style={st.chevron} />;
}

export function Check() {
  return (
    <View style={st.check}>
      <View style={st.checkMark} />
    </View>
  );
}

/** One line of information, or a link when `onPress` is set. */
export function Row({
  title,
  detail,
  value,
  onPress,
  danger = false,
  selected,
  disabled = false,
  hint,
}: {
  title: string;
  detail?: string;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
  /** Set to render the row as one choice out of a list. */
  selected?: boolean;
  disabled?: boolean;
  hint?: string;
}) {
  const choice = selected !== undefined;
  const body = (
    <>
      <View style={st.rowText}>
        <Text style={[T.label, danger && { color: C.danger }]}>{title}</Text>
        {detail ? <Text style={T.sub}>{detail}</Text> : null}
      </View>
      {value ? <Text style={st.rowValue}>{value}</Text> : null}
      {choice ? selected ? <Check /> : <View style={st.check} /> : null}
      {onPress && !choice && !danger ? <Chevron /> : null}
    </>
  );
  if (!onPress) return <View style={st.row}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [st.row, pressed && st.rowPressed, disabled && st.disabled]}
      accessibilityRole={choice ? 'radio' : 'button'}
      accessibilityState={choice ? { checked: selected, disabled } : { disabled }}
      accessibilityLabel={[title, detail, value].filter(Boolean).join(', ')}
      accessibilityHint={hint}
    >
      {body}
    </Pressable>
  );
}

export function ToggleRow({
  title,
  detail,
  value,
  onChange,
}: {
  title: string;
  detail?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <Pressable
      onPress={() => onChange(!value)}
      style={({ pressed }) => [st.row, pressed && st.rowPressed]}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={title}
      accessibilityHint={detail}
    >
      <View style={st.rowText}>
        <Text style={T.label}>{title}</Text>
        {detail ? <Text style={T.sub}>{detail}</Text> : null}
      </View>
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Switch value={value} trackColor={{ false: C.pressed, true: C.accent }} thumbColor="#ffffff" ios_backgroundColor={C.pressed} />
      </View>
    </Pressable>
  );
}

export type Option<V> = { value: V; label: string };

/** iOS segmented control under its label: two to five short choices. */
export function OptionRow<V extends string | number>({
  title,
  detail,
  options,
  value,
  onChange,
}: {
  title: string;
  detail?: string;
  options: Option<V>[];
  value: V;
  onChange: (value: V) => void;
}) {
  return (
    <View style={st.optionRow}>
      <View>
        <Text style={T.label}>{title}</Text>
        {detail ? <Text style={T.sub}>{detail}</Text> : null}
      </View>
      <View style={st.options} accessibilityRole="radiogroup" accessibilityLabel={title}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={String(o.value)}
              onPress={() => onChange(o.value)}
              style={({ pressed }) => [st.option, on && st.optionOn, pressed && !on && { opacity: 0.5 }]}
              hitSlop={{ top: 4, bottom: 4 }}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={o.label}
            >
              <Text style={[st.optionText, on && { fontWeight: '600' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  large = false,
  disabled = false,
  loading = false,
  style,
  hint,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  /** The one action a screen exists for: a full capsule. */
  large?: boolean;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  hint?: string;
}) {
  const primary = variant === 'primary';
  const off = disabled || loading;
  const color = disabled ? C.dim : primary ? C.onAction : variant === 'danger' ? C.danger : C.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        st.button,
        large && st.buttonLarge,
        { backgroundColor: primary ? (pressed ? C.actionPressed : C.action) : pressed ? C.pressed : C.fill },
        disabled && st.buttonOff,
        style,
      ]}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={hint}
      accessibilityState={{ disabled: off, busy: loading }}
    >
      {loading ? <ActivityIndicator color={color} /> : null}
      <Text style={[large ? st.buttonTextLarge : st.buttonText, { color }]}>{title}</Text>
    </Pressable>
  );
}

export function Field({
  label,
  error,
  hint,
  style,
  ...input
}: {
  label: string;
  error?: string;
  hint?: string;
  style?: StyleProp<ViewStyle>;
} & Omit<TextInputProps, 'style'>) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={[{ gap: S.xs }, style]}>
      <Text style={st.fieldLabel}>{label}</Text>
      <TextInput
        {...input}
        onFocus={(e) => {
          setFocus(true);
          input.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocus(false);
          input.onBlur?.(e);
        }}
        placeholderTextColor={C.dim}
        selectionColor={C.accent}
        keyboardAppearance="dark"
        style={[
          st.input,
          input.multiline && st.inputMultiline,
          focus && { borderColor: C.accent },
          error ? { borderColor: C.danger } : null,
        ]}
        accessibilityLabel={label}
        accessibilityHint={error || hint}
      />
      {error ? (
        <Text style={[T.caption, { color: C.danger }]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text style={T.caption}>{hint}</Text>
      ) : null}
    </View>
  );
}

/** Message tied to a state the player can act on. */
export function Notice({
  text,
  tone = 'info',
  action,
}: {
  text: string;
  tone?: 'info' | 'error';
  action?: { title: string; onPress: () => void };
}) {
  const error = tone === 'error';
  return (
    <View style={[st.notice, error && st.noticeError]} accessibilityLiveRegion="polite">
      <Text style={[T.sub, { flex: 1, color: C.text }]}>{text}</Text>
      {action ? (
        <Pressable
          onPress={action.onPress}
          style={({ pressed }) => [st.noticeAction, pressed && { opacity: 0.6 }]}
          accessibilityRole="button"
          accessibilityLabel={action.title}
        >
          <Text style={T.heading}>{action.title}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Coloured dot that always sits next to the word it stands for. */
export function StatusDot({ color }: { color: string }) {
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />;
}

export function Progress({ percent, color = C.accent, label }: { percent: number; color?: string; label: string }) {
  const p = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  return (
    <View style={st.track} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: p }}>
      <View style={{ width: `${p}%`, height: '100%', backgroundColor: color }} />
    </View>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  column: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', gap: S.xl },
  sectionTitle: { ...T.title, marginBottom: S.xs },
  sectionNote: { ...T.caption, paddingHorizontal: S.lg },
  panel: { backgroundColor: C.panel, borderRadius: R.panel, borderCurve: 'continuous', overflow: 'hidden' },
  padded: { padding: S.lg, gap: S.lg },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: S.lg, backgroundColor: C.line },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: S.md, paddingHorizontal: S.lg, paddingVertical: S.md },
  rowPressed: { backgroundColor: C.raised },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  rowValue: { ...T.number, color: C.muted, flexShrink: 1, textAlign: 'right' },
  disabled: { opacity: 0.5 },
  chevron: {
    width: 8,
    height: 8,
    borderTopWidth: 1.75,
    borderRightWidth: 1.75,
    borderColor: C.thumb,
    transform: [{ rotate: '45deg' }],
    marginRight: 2,
  },
  check: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  checkMark: {
    width: 8,
    height: 15,
    marginTop: -4,
    borderRightWidth: 2.25,
    borderBottomWidth: 2.25,
    borderColor: C.accent,
    transform: [{ rotate: '42deg' }],
  },
  optionRow: { paddingHorizontal: S.lg, paddingVertical: S.md, gap: S.md },
  options: { flexDirection: 'row', padding: 2, borderRadius: R.control, borderCurve: 'continuous', backgroundColor: C.raised },
  option: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    paddingHorizontal: S.xs,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: R.control - 2,
    borderCurve: 'continuous',
  },
  optionOn: { backgroundColor: C.thumb },
  optionText: { color: C.text, fontSize: 14, lineHeight: 18, fontWeight: '500', letterSpacing: -0.1 },
  button: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: S.sm,
    paddingHorizontal: S.lg,
    paddingVertical: S.sm,
    borderRadius: R.control + 2,
    borderCurve: 'continuous',
  },
  buttonLarge: { minHeight: R.capsule * 2, borderRadius: R.capsule },
  buttonOff: { backgroundColor: C.fill },
  buttonText: { fontSize: 17, lineHeight: 22, fontWeight: '500', letterSpacing: -0.4, textAlign: 'center', flexShrink: 1 },
  buttonTextLarge: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.4, textAlign: 'center', flexShrink: 1 },
  fieldLabel: { color: C.muted, fontSize: 15, lineHeight: 20, letterSpacing: -0.2 },
  input: {
    minHeight: 50,
    borderRadius: R.control,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: C.fill,
    color: C.text,
    fontSize: 17,
    paddingHorizontal: S.lg,
    paddingVertical: S.md,
  },
  inputMultiline: { minHeight: 120, textAlignVertical: 'top' },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.md,
    backgroundColor: C.panel,
    borderRadius: R.control + 2,
    borderCurve: 'continuous',
    paddingHorizontal: S.lg,
    paddingVertical: S.sm,
    minHeight: HIT,
  },
  noticeError: { backgroundColor: '#3a1a1c' },
  noticeAction: { minHeight: HIT, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, backgroundColor: C.pressed, overflow: 'hidden' },
});
