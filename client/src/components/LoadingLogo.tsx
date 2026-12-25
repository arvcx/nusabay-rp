import { ActivityIndicator, Image, View } from 'react-native';
import { C, S } from '../theme';

/** Shown while the app reads its saved state, before any screen exists. */
export function LoadingLogo({ size = 96 }: { size?: number }) {
  return (
    <View style={{ alignItems: 'center', gap: S.xl }} accessible accessibilityLabel="Memuat">
      <Image source={require('../../assets/nusabay-logo-n.png')} style={{ width: size, height: size }} resizeMode="contain" />
      <ActivityIndicator color={C.muted} />
    </View>
  );
}
