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
          headerTitleStyle: { fontWeight: '800', fontSize: 16 },
          headerShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: C.bg },
          animation: 'slide_from_right',
          gestureEnabled: true,
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="controls" options={{ title: 'Touch Controls', headerShown: false }} />
        <Stack.Screen name="store" options={{ title: 'Store & VIP' }} />
        <Stack.Screen name="settings" options={{ title: 'Pengaturan' }} />
        <Stack.Screen name="characters" options={{ title: 'Karakter' }} />
        <Stack.Screen name="account" options={{ title: 'Akun & Kota' }} />
        <Stack.Screen name="mods" options={{ title: 'Mods & Resource' }} />
        <Stack.Screen name="session" options={{ title: 'Sesi & Server' }} />
        <Stack.Screen name="logs" options={{ title: 'Logs & Laporan' }} />
      </Stack>
      <DownloadOverlay />
      <NoticeHost />
      </AppProvider>
    </SafeAreaProvider>
  );
}
