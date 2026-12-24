import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TOUCH_COLORS } from './types';

type Tone = 'cyan' | 'amber' | 'green' | 'danger' | 'muted';

type Props = {
  label: string;
  sub?: string;
  glyph?: string;
  size: number;
  active?: boolean;
  tone?: Tone;
  opacity?: number;
  hideLabel?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  onPressIn?: () => void;
  onPressOut?: () => void;
  onDoubleTap?: () => void;
  onRepeatTap?: (count: number) => void;
  repeatWindowMs?: number;
  doubleTapWindowMs?: number;
};

function toneColor(tone: Tone) {
  switch (tone) {
    case 'amber':
      return TOUCH_COLORS.amber;
    case 'green':
      return TOUCH_COLORS.green;
    case 'danger':
      return TOUCH_COLORS.danger;
    case 'muted':
      return TOUCH_COLORS.muted;
    default:
      return TOUCH_COLORS.cyan;
  }
}

export function ControlButton({
  label,
  sub,
  glyph,
  size,
  active = false,
  tone = 'cyan',
  opacity = 1,
  hideLabel = false,
  disabled = false,
  onPress,
  onPressIn,
  onPressOut,
  onDoubleTap,
  onRepeatTap,
  repeatWindowMs = 950,
  doubleTapWindowMs = 320,
}: Props) {
  const color = toneColor(tone);
  const lastTapRef = useRef(0);
  const tapCountRef = useRef(0);
  const repeatWindowStartRef = useRef(0);
  const singleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  const doubleRef = useRef(onDoubleTap);
  doubleRef.current = onDoubleTap;

  useEffect(() => {
    return () => {
      if (singleTimerRef.current) clearTimeout(singleTimerRef.current);
    };
  }, []);

  const clearSingle = () => {
    if (singleTimerRef.current) {
      clearTimeout(singleTimerRef.current);
      singleTimerRef.current = null;
    }
  };

  const handlePress = () => {
    if (disabled) return;
    const now = Date.now();

    if (onRepeatTap) {
      if (now - repeatWindowStartRef.current > repeatWindowMs) {
        repeatWindowStartRef.current = now;
        tapCountRef.current = 1;
      } else {
        tapCountRef.current += 1;
      }
      onRepeatTap(tapCountRef.current);
      return;
    }

    if (doubleRef.current) {
      if (now - lastTapRef.current <= doubleTapWindowMs) {
        clearSingle();
        lastTapRef.current = 0;
        doubleRef.current();
        return;
      }
      lastTapRef.current = now;
      clearSingle();
      singleTimerRef.current = setTimeout(() => {
        singleTimerRef.current = null;
        lastTapRef.current = 0;
        pressRef.current?.();
      }, Math.max(180, doubleTapWindowMs - 40));
      return;
    }

    pressRef.current?.();
  };

  const foreground = active ? color : TOUCH_COLORS.text;
  const glyphSize = Math.max(12, Math.min(26, size * 0.31));
  const labelSize = Math.max(8, Math.min(11, size * 0.135));

  return (
    <Pressable
      onPress={handlePress}
      onPressIn={() => {
        if (!disabled) onPressIn?.();
      }}
      onPressOut={() => {
        if (!disabled) onPressOut?.();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      style={({ pressed }) => [
        styles.btn,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderColor: active ? color : TOUCH_COLORS.line,
          backgroundColor: active ? `${color}33` : TOUCH_COLORS.panel,
          opacity: disabled ? 0.35 : pressed ? 0.72 : 1,
          transform: [{ scale: pressed ? 0.94 : 1 }],
        },
      ]}
    >
      {glyph ? (
        <Text
          style={[
            styles.glyph,
            { color: foreground, fontSize: glyphSize, lineHeight: glyphSize + 3 },
          ]}
          numberOfLines={1}
        >
          {glyph}
        </Text>
      ) : null}
      {!hideLabel ? (
        <Text
          style={[styles.label, { color: foreground, fontSize: labelSize }]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {label}
        </Text>
      ) : null}
      {sub ? (
        <View style={[styles.subBadge, { borderColor: active ? color : TOUCH_COLORS.line }]}>
          <Text style={[styles.subText, { color: active ? color : TOUCH_COLORS.muted }]} numberOfLines={1}>
            {sub}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.2,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  glyph: { fontWeight: '900', textAlign: 'center' },
  label: { fontWeight: '900', letterSpacing: 0.5, textAlign: 'center', marginTop: 1, paddingHorizontal: 3 },
  subBadge: {
    position: 'absolute',
    bottom: -7,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(5,10,17,0.86)',
  },
  subText: { fontSize: 7.5, fontWeight: '900', letterSpacing: 0.3 },
});
