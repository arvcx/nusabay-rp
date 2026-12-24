import React, { useCallback, useEffect, useRef } from 'react';
import { Animated, PanResponder, StyleSheet, Text, View } from 'react-native';
import { TOUCH_COLORS } from './types';

type Props = {
  size: number;
  label?: string;
  hint?: string;
  opacity?: number;
  editMode?: boolean;
  crouched?: boolean;
  firing?: boolean;
  onMove?: (x: number, y: number, magnitude: number) => void;
  onRelease?: () => void;
  onDoubleTap?: () => void;
  onFiringSwipe?: (direction: 'left' | 'right') => void;
};

export function Joystick({
  size,
  label = 'GERAK',
  hint,
  opacity = 1,
  editMode = false,
  crouched = false,
  firing = false,
  onMove,
  onRelease,
  onDoubleTap,
  onFiringSwipe,
}: Props) {
  const knob = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const onMoveRef = useRef(onMove);
  const onReleaseRef = useRef(onRelease);
  const onDoubleTapRef = useRef(onDoubleTap);
  const onFiringSwipeRef = useRef(onFiringSwipe);
  const firingRef = useRef(firing);
  const editRef = useRef(editMode);
  const lastTapRef = useRef(0);
  const rollDoneRef = useRef(false);
  const lastRollDirRef = useRef<'left' | 'right' | null>(null);
  const grantAtRef = useRef(0);
  const movedRef = useRef(false);
  const sizeRef = useRef(size);
  onMoveRef.current = onMove;
  onReleaseRef.current = onRelease;
  onDoubleTapRef.current = onDoubleTap;
  onFiringSwipeRef.current = onFiringSwipe;
  firingRef.current = firing;
  editRef.current = editMode;
  sizeRef.current = size;

  useEffect(() => {
    if (!firing) {
      rollDoneRef.current = false;
      lastRollDirRef.current = null;
    }
  }, [firing]);

  const springBack = useCallback(() => {
    Animated.spring(knob, {
      toValue: { x: 0, y: 0 },
      useNativeDriver: false,
      damping: 16,
      stiffness: 240,
      mass: 0.55,
    }).start();
  }, [knob]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => !editRef.current,
      onMoveShouldSetPanResponder: () => !editRef.current,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        grantAtRef.current = Date.now();
        movedRef.current = false;
      },
      onPanResponderMove: (_evt, gesture) => {
        const s = sizeRef.current;
        const maxR = s * 0.32;
        const dx = gesture.dx;
        const dy = gesture.dy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const clamped = dist > maxR && dist > 0 ? maxR / dist : 1;
        const ox = dx * clamped;
        const oy = dy * clamped;
        knob.setValue({ x: ox, y: oy });
        if (dist > 9) movedRef.current = true;

        const nx = maxR > 0 ? ox / maxR : 0;
        const ny = maxR > 0 ? oy / maxR : 0;
        const magnitude = Math.min(1, dist / maxR);
        onMoveRef.current?.(nx, ny, magnitude);

        if (!firingRef.current) {
          rollDoneRef.current = false;
          lastRollDirRef.current = null;
          return;
        }
        if (magnitude > 0.52 && Math.abs(nx) > Math.abs(ny) * 1.25 && Math.abs(nx) > 0.5) {
          const dir: 'left' | 'right' = nx > 0 ? 'right' : 'left';
          if (!rollDoneRef.current || lastRollDirRef.current !== dir) {
            rollDoneRef.current = true;
            lastRollDirRef.current = dir;
            onFiringSwipeRef.current?.(dir);
          }
        } else if (magnitude < 0.24) {
          rollDoneRef.current = false;
          lastRollDirRef.current = null;
        }
      },
      onPanResponderRelease: () => {
        const now = Date.now();
        const wasTap = !movedRef.current && now - grantAtRef.current < 260;
        springBack();
        onReleaseRef.current?.();
        rollDoneRef.current = false;
        lastRollDirRef.current = null;
        if (wasTap) {
          if (now - lastTapRef.current <= 320) {
            lastTapRef.current = 0;
            onDoubleTapRef.current?.();
          } else {
            lastTapRef.current = now;
          }
        }
      },
      onPanResponderTerminate: () => {
        springBack();
        onReleaseRef.current?.();
        rollDoneRef.current = false;
        lastRollDirRef.current = null;
      },
    }),
  ).current;

  const knobSize = Math.max(38, size * 0.38);

  return (
    <View
      {...panResponder.panHandlers}
      style={[
        styles.base,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          opacity: opacity,
        },
      ]}
      accessibilityRole="adjustable"
      accessibilityLabel={`Joystick ${label}`}
    >
      <View pointerEvents="none" style={[styles.ring, { width: size * 0.72, height: size * 0.72, borderRadius: size * 0.36 }]} />
      <View pointerEvents="none" style={[styles.tick, { top: size * 0.07 }]} />
      <View pointerEvents="none" style={[styles.tick, { bottom: size * 0.07 }]} />
      <View pointerEvents="none" style={[styles.tick, { left: size * 0.07 }]} />
      <View pointerEvents="none" style={[styles.tick, { right: size * 0.07 }]} />
      <Animated.View
        pointerEvents="none"
        style={[
          styles.knob,
          {
            width: knobSize,
            height: knobSize,
            borderRadius: knobSize / 2,
            marginLeft: -knobSize / 2,
            marginTop: -knobSize / 2,
            transform: [{ translateX: knob.x }, { translateY: knob.y }],
          },
        ]}
      >
        <Text style={styles.knobGlyph}>{crouched ? '⌄' : '✥'}</Text>
      </Animated.View>
      <Text pointerEvents="none" style={[styles.label, { bottom: -2 }]}>
        {label}
      </Text>
      {hint ? (
        <Text pointerEvents="none" style={styles.hint}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.3,
    borderColor: TOUCH_COLORS.line,
    backgroundColor: 'rgba(7,15,25,0.5)',
  },
  ring: {
    position: 'absolute',
    borderWidth: 1,
    borderColor: 'rgba(111,227,255,0.22)',
  },
  tick: {
    position: 'absolute',
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(111,227,255,0.35)',
  },
  knob: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.4,
    borderColor: TOUCH_COLORS.cyan,
    backgroundColor: 'rgba(111,227,255,0.24)',
  },
  knobGlyph: { color: TOUCH_COLORS.cyan, fontSize: 17, fontWeight: '900' },
  label: {
    position: 'absolute',
    color: TOUCH_COLORS.muted,
    fontSize: 8.5,
    fontWeight: '900',
    letterSpacing: 1.2,
    backgroundColor: 'rgba(5,10,17,0.7)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
  },
  hint: {
    position: 'absolute',
    top: -17,
    color: TOUCH_COLORS.muted,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
});
