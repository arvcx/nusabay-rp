import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { C } from '../theme';
import { AppProvider } from '../store';
import { DownloadOverlay } from '../components/DownloadOverlay';
import { NoticeHost } from '../components/NoticeHost';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: C.bg },
            headerTintColor: C.text,
            headerTitleStyle: { fontWeight: '600', fontSize: 17 },
            headerLargeTitleEnabled: true,
            headerLargeStyle: { backgroundColor: C.bg },
            headerLargeTitleStyle: { fontWeight: '700' },
            headerLargeTitleShadowVisible: false,
            headerShadowVisible: false,
            headerBackButtonDisplayMode: 'minimal',
            contentStyle: { backgroundColor: C.bg },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="characters" options={{ title: 'Karakter' }} />
          <Stack.Screen name="character-new" options={{ title: 'Karakter baru' }} />
          <Stack.Screen name="store" options={{ title: 'Toko VIP' }} />
          <Stack.Screen name="settings" options={{ title: 'Pengaturan' }} />
          <Stack.Screen name="storage" options={{ title: 'Data game' }} />
          <Stack.Screen name="account" options={{ title: 'Akun' }} />
          <Stack.Screen name="report" options={{ title: 'Lapor masalah' }} />
          <Stack.Screen name="developer" options={{ title: 'Pengembang' }} />
        </Stack>
        <DownloadOverlay />
        <NoticeHost />
      </AppProvider>
    </SafeAreaProvider>
  );
}
