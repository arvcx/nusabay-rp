import React, { useCallback, useRef } from 'react';
import { Animated, PanResponder, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { clampCenter, defaultCenter, type SafeBox } from './layout';
import { TOUCH_COLORS, type ControlId, type TouchLayout } from './types';

type Props = {
  id: ControlId;
  size: number;
  width: number;
  height: number;
  safe: SafeBox;
  stored?: TouchLayout[ControlId];
  editMode: boolean;
  opacity?: number;
  zIndex?: number;
  onCommit: (id: ControlId, center: { x: number; y: number }) => void;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
};

export function PositionedControl({
  id,
  size,
  width,
  height,
  safe,
  stored,
  editMode,
  opacity = 1,
  zIndex = 10,
  onCommit,
  children,
  style,
}: Props) {
  const drag = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const centerRef = useRef({ x: 0, y: 0 });
  const editRef = useRef(editMode);
  editRef.current = editMode;
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const sizeRef = useRef(size);
  sizeRef.current = size;

  const base = stored
    ? { x: stored.x * width, y: stored.y * height }
    : defaultCenter(id, width, height, safe);
  const center = clampCenter(base, size, width, height, safe);
  centerRef.current = center;
  const widthRef = useRef(width);
  const heightRef = useRef(height);
  const safeRef = useRef(safe);
  widthRef.current = width;
  heightRef.current = height;
  safeRef.current = safe;
  const idRef = useRef(id);
  idRef.current = id;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => editRef.current,
      onMoveShouldSetPanResponder: () => editRef.current,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        drag.setValue({ x: 0, y: 0 });
      },
      onPanResponderMove: (_evt, gesture) => {
        drag.setValue({ x: gesture.dx, y: gesture.dy });
      },
      onPanResponderRelease: (_evt, gesture) => {
        const w = widthRef.current;
        const h = heightRef.current;
        const box = safeRef.current;
        const next = clampCenter(
          {
            x: centerRef.current.x + gesture.dx,
            y: centerRef.current.y + gesture.dy,
          },
          sizeRef.current,
          w,
          h,
          box,
        );
        drag.setValue({ x: 0, y: 0 });
        commitRef.current(idRef.current, next);
      },
      onPanResponderTerminate: (_evt, gesture) => {
        const w = widthRef.current;
        const h = heightRef.current;
        const box = safeRef.current;
        const next = clampCenter(
          {
            x: centerRef.current.x + gesture.dx,
            y: centerRef.current.y + gesture.dy,
          },
          sizeRef.current,
          w,
          h,
          box,
        );
        drag.setValue({ x: 0, y: 0 });
        commitRef.current(idRef.current, next);
      },
    }),
  ).current;

  const handleLayoutCommit = useCallback(() => {
    // retained for potential future drag-end animations
  }, []);

  return (
    <Animated.View
      pointerEvents={editMode ? 'auto' : 'box-none'}
      {...(editMode ? panResponder.panHandlers : {})}
      style={[
        {
          position: 'absolute',
          left: center.x - size / 2,
          top: center.y - size / 2,
          width: size,
          height: size,
          zIndex: editMode ? 40 : zIndex,
          opacity: editMode ? 1 : opacity,
          transform: [{ translateX: drag.x }, { translateY: drag.y }],
        },
        editMode ? styles.editBox : null,
        style,
      ]}
      accessibilityLabel={editMode ? `Geser kontrol ${id}` : undefined}
      onLayout={handleLayoutCommit}
    >
      {editMode ? (
        <>
          <View pointerEvents="none" style={styles.childWrap}>
            {children}
          </View>
          <Text pointerEvents="none" style={styles.grip}>
            ✥
          </Text>
        </>
      ) : (
        children
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  editBox: {
    borderWidth: 1,
    borderColor: TOUCH_COLORS.cyan,
    borderStyle: 'dashed',
    borderRadius: 18,
    backgroundColor: 'rgba(111,227,255,0.08)',
  },
  childWrap: { flex: 1, width: '100%', height: '100%' },
  grip: {
    position: 'absolute',
    top: -9,
    right: -6,
    color: TOUCH_COLORS.cyan,
    fontSize: 14,
    fontWeight: '900',
  },
});
