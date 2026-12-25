import { Modal, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { bytes } from '../format';
import { useApp } from '../store';
import { C, R, S, T } from '../theme';
import { Progress } from '../ui';

/** Blocks the app while city data installs: leaving half-way would corrupt the unpacked files. */
export function DownloadOverlay() {
  const app = useApp();
  const insets = useSafeAreaInsets();
  const d = app.download;
  if (!d) return null;

  const done = d.phase === 'done';
  const percent = done ? 100 : Math.max(0, Math.min(100, Math.round(Number(d.overallPercent) || 0)));
  const title = done
    ? 'Data kota terpasang'
    : d.phase === 'extract'
      ? 'Memasang data kota'
      : d.phase === 'download'
        ? 'Mengunduh data kota'
        : 'Memeriksa data kota';
  const showBytes = !done && d.phase !== 'prepare' && Number(d.bytesTotal) > 0;

  return (
    <Modal
      transparent
      visible
      animationType="fade"
      supportedOrientations={['portrait', 'landscape-left', 'landscape-right']}
      onRequestClose={() => {}}
    >
      <View
        style={[
          st.scrim,
          {
            paddingTop: insets.top + S.lg,
            paddingBottom: insets.bottom + S.lg,
            paddingLeft: insets.left + S.lg,
            paddingRight: insets.right + S.lg,
          },
        ]}
      >
        <View style={st.card} accessibilityViewIsModal>
          <Text style={T.title} accessibilityLiveRegion="polite">
            {title}
          </Text>
          <Progress percent={percent} color={done ? C.ok : C.accent} label={title} />
          <View style={st.numbers}>
            <Text style={T.number}>{percent}%</Text>
            {showBytes ? (
              <Text style={[T.number, { color: C.muted }]}>
                {bytes(d.bytesDone)} dari {bytes(d.bytesTotal)}
              </Text>
            ) : null}
          </View>
          <Text style={T.sub}>
            {done ? 'Jendela ini menutup sendiri.' : 'Biarkan aplikasi tetap terbuka sampai selesai.'}
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: C.scrim, alignItems: 'center', justifyContent: 'center' },
  card: { width: '100%', maxWidth: 440, gap: S.md, padding: S.xl, borderRadius: R.panel, borderCurve: 'continuous', backgroundColor: C.panel },
  numbers: { flexDirection: 'row', justifyContent: 'space-between' },
});
