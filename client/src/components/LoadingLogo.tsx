import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, View, type ImageSourcePropType, type StyleProp, type ViewStyle } from 'react-native';
import { C } from '../theme';
import { useReducedMotion } from '../ui';

/**
 * General NusaBay loading logo animation.
 * Uses bundled animated GIF (96 frames / 1.6s loop, 320x320 transparent)
 * with a slow halo pulse and orbit arc. Honors reduced motion.
 */
export function LoadingLogo({
  size = 132,
  source,
  style,
}: {
  size?: number;
  source?: ImageSourcePropType;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReducedMotion();
  const pulse = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduce) {
      pulse.setValue(0.5);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1100, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduce]);

  useEffect(() => {
    if (reduce) return;
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 5400, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [reduce, spin]);

  const glowOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.1, 0.3] });
  const glowScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.08] });
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const imgSource = source ?? require('../../assets/loading-n.gif');

  return (
    <View
      style={[st.wrap, { width: size, height: size }, style]}
      pointerEvents="none"
      accessible
      accessibilityRole="image"
      accessibilityLabel="Memuat NusaBay"
    >
      <Animated.View
        style={[
          st.glow,
          {
            width: size * 0.84,
            height: size * 0.84,
            borderRadius: size,
            opacity: glowOpacity,
            transform: [{ scale: glowScale }],
          },
        ]}
      />
      <Animated.View
        style={[
          st.ring,
          {
            width: size * 0.92,
            height: size * 0.92,
            borderRadius: size,
          },
        ]}
      />
      <Animated.View
        style={[
          st.orbit,
          {
            width: size * 0.98,
            height: size * 0.98,
            borderRadius: size,
            transform: [{ rotate }],
          },
        ]}
      />
      <Image source={imgSource} style={{ width: size, height: size }} resizeMode="contain" />
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', backgroundColor: C.cyan },
  ring: { position: 'absolute', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(111,227,255,0.24)' },
  orbit: {
    position: 'absolute',
    borderWidth: 1.5,
    borderColor: 'transparent',
    borderTopColor: C.cyan,
    borderLeftColor: C.cyanLine,
  },
});
