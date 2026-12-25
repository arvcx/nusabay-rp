import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useApp } from '../store';
import { S, T } from '../theme';
import { Button, Field, Notice, Screen } from '../ui';

export default function ReportScreen() {
  const app = useApp();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tried, setTried] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);

  const send = async () => {
    setTried(true);
    setFailed(false);
    if (!title.trim() || !body.trim()) return;
    setSending(true);
    const ok = await app.sendIssue(title.trim(), body.trim());
    setSending(false);
    if (!ok) {
      app.setError('');
      setFailed(true);
      return;
    }
    Alert.alert('Laporan terkirim', 'Tim NusaBay bisa membacanya sekarang.');
    router.back();
  };

  return (
    <Screen>
      <View style={{ gap: S.lg }}>
        <Field
          label="Apa masalahnya?"
          value={title}
          onChangeText={setTitle}
          placeholder="Misalnya: layar hitam setelah menekan MAIN"
          error={tried && !title.trim() ? 'Wajib diisi.' : undefined}
          maxLength={80}
        />
        <Field
          label="Ceritakan kejadiannya"
          value={body}
          onChangeText={setBody}
          hint="Apa yang kamu lakukan sebelumnya, dan apa yang muncul di layar."
          error={tried && !body.trim() ? 'Wajib diisi.' : undefined}
          multiline
        />
      </View>
      <View style={{ gap: S.md }}>
        {failed ? <Notice tone="error" text="Laporan belum terkirim. Periksa internetmu, lalu coba lagi." /> : null}
        <Button title="Kirim laporan" onPress={() => void send()} loading={sending} />
        <Text style={T.caption}>Profil Discord, data karakter, dan pengaturan aplikasimu ikut dikirim supaya masalahnya bisa dilacak.</Text>
      </View>
    </Screen>
  );
}
