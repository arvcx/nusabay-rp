import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { StoreOrder, StoreProduct, VoucherCheck } from '../api';
import { date, dateTime, rupiah } from '../format';
import { useApp } from '../store';
import { C, R, S, T } from '../theme';
import { Button, Field, Notice, Panel, Row, Screen, Section, useRefresh } from '../ui';

const STATUS: Record<string, string> = {
  pending: 'Menunggu pembayaran',
  paid: 'Lunas',
  expired: 'Kedaluwarsa',
  cancelled: 'Dibatalkan',
};
const statusOf = (o: StoreOrder) => STATUS[o.status || 'pending'] || o.status || '';

/** Draws the server's QR modules. Runs of equal modules become one view each. */
function Qr({ matrix }: { matrix: string[] }) {
  const { width } = useWindowDimensions();
  const count = matrix[0]?.length || 0;
  if (!count) return null;
  // A scanner needs a white margin of four modules; the server's matrix brings two.
  const cell = Math.max(2, Math.floor(Math.min(width - S.lg * 4, 300) / (count + 4)));
  return (
    <View style={[st.qr, { padding: cell * 2 }]} accessible accessibilityRole="image" accessibilityLabel="Kode QRIS">
      {matrix.map((row, y) => (
        <View key={y} style={{ flexDirection: 'row', height: cell }}>
          {(row.match(/1+|0+/g) || []).map((run, x) => (
            <View key={x} style={{ width: cell * run.length, backgroundColor: run[0] === '1' ? '#000000' : '#ffffff' }} />
          ))}
        </View>
      ))}
    </View>
  );
}

function Payment({ order, onChange, onClose }: { order: StoreOrder; onChange: (o: StoreOrder) => void; onClose: () => void }) {
  const app = useApp();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const pending = order.status === 'pending';
  const pay = order.payment;
  const left = order.expiresAt ? Math.max(0, order.expiresAt - now) : null;

  useEffect(() => {
    if (!pending) return;
    const tick = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    const poll = setInterval(async () => {
      const updated = await app.pollOrder(order.id);
      if (updated) onChange(updated);
    }, 2500);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [order.id, pending]);

  if (order.status === 'paid') {
    return (
      <Section title="Pembayaran diterima">
        <Text style={T.body}>{order.productName} sudah aktif di akunmu.</Text>
        {app.gameCheck?.ready ? null : <Button title="Unduh data game" onPress={() => router.push('/storage')} />}
        <Button title="Tutup" variant="secondary" onPress={onClose} />
      </Section>
    );
  }
  if (!pending || left === 0) {
    return (
      <Section title="Pesanan ini sudah tidak berlaku">
        <Text style={T.body}>Buat pesanan baru untuk mendapat kode bayar yang baru.</Text>
        <Button title="Kembali ke daftar paket" onPress={onClose} />
      </Section>
    );
  }

  return (
    <Section title={`Bayar ${rupiah(order.amount)}`}>
      <Text style={T.sub}>{pay?.instructions || 'Pindai kode QRIS ini dari aplikasi bank atau dompet digital.'}</Text>
      <View style={{ alignItems: 'center', gap: S.md }}>
        {pay?.qrMatrix?.length ? (
          <Qr matrix={pay.qrMatrix} />
        ) : pay?.qrImageUrl ? (
          <Image source={{ uri: pay.qrImageUrl }} style={st.qrImage} resizeMode="contain" accessibilityLabel="Kode QRIS" />
        ) : null}
        <View style={st.waiting}>
          <ActivityIndicator color={C.muted} />
          <Text style={[T.number, { color: C.muted }]}>
            Menunggu pembayaran
            {left === null ? '' : `, sisa ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}
          </Text>
        </View>
      </View>
      {pay?.checkoutUrl ? (
        <Button title="Buka halaman pembayaran" onPress={() => Linking.openURL(pay.checkoutUrl || '').catch(() => {})} />
      ) : null}
      {pay?.qrPayload ? (
        <Button
          title="Salin kode QRIS"
          variant="secondary"
          onPress={async () => {
            await Clipboard.setStringAsync(pay.qrPayload || '');
            Alert.alert('Kode QRIS disalin');
          }}
        />
      ) : null}
      <Button title="Bayar nanti" variant="secondary" onPress={onClose} hint="Pesanan tetap ada di riwayat sampai kedaluwarsa" />
      <Text style={T.caption}>Nomor pesanan {order.id}</Text>
    </Section>
  );
}

function productDetail(p: StoreProduct): string {
  return [
    p.durationDays && !p.name.includes(String(p.durationDays)) ? `${p.durationDays} hari` : '',
    p.compareAtPrice && p.compareAtPrice > p.price ? `Harga biasa ${rupiah(p.compareAtPrice)}` : '',
  ]
    .filter(Boolean)
    .join('. ');
}

function Checkout({ onOrder }: { onOrder: (o: StoreOrder) => void }) {
  const app = useApp();
  const [productId, setProductId] = useState('');
  const [code, setCode] = useState('');
  const [voucher, setVoucher] = useState<VoucherCheck | null>(null);
  const [voucherError, setVoucherError] = useState('');
  const [busy, setBusy] = useState<'voucher' | 'order' | null>(null);

  const products = app.storeProducts;
  const selected = products.find((p) => p.id === productId) || products[0];

  if (!selected) {
    if (app.storeLoading) return <ActivityIndicator color={C.accent} accessibilityLabel="Memuat paket" />;
    return <Text style={T.body}>Belum ada paket yang dijual. Tarik ke bawah untuk memeriksa lagi.</Text>;
  }

  const clearVoucher = () => {
    setVoucher(null);
    setVoucherError('');
  };
  const total = voucher ? (voucher.finalPrice ?? selected.price) : selected.price;

  const checkVoucher = async () => {
    setBusy('voucher');
    clearVoucher();
    try {
      const res = await app.checkStoreVoucher(code.trim(), selected.id);
      if (res.valid) setVoucher(res);
      else setVoucherError(res.message || 'Voucher ini tidak berlaku.');
    } catch (e: any) {
      setVoucherError(e?.message || 'Voucher belum bisa diperiksa. Coba lagi.');
    } finally {
      setBusy(null);
    }
  };

  const buy = async () => {
    if (!app.token) return app.login();
    setBusy('order');
    try {
      onOrder(await app.createStoreOrder(selected.id, voucher ? code.trim() : ''));
    } catch (e: any) {
      Alert.alert('Pesanan gagal dibuat', e?.message || 'Coba lagi.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Section title="Pilih paket">
        <Panel>
          {products.map((p) => (
            <Row
              key={p.id}
              title={p.name}
              detail={productDetail(p)}
              value={rupiah(p.price)}
              selected={p.id === selected.id}
              onPress={() => {
                setProductId(p.id);
                clearVoucher();
              }}
            />
          ))}
        </Panel>
        {selected.description ? <Text style={T.sub}>{selected.description}</Text> : null}
        {selected.features?.length ? <Text style={T.sub}>Termasuk: {selected.features.join(', ')}.</Text> : null}
      </Section>

      {app.token ? (
        <View style={{ gap: S.sm }}>
          <Field
            label="Kode voucher (kalau ada)"
            value={code}
            onChangeText={(v) => {
              setCode(v.toUpperCase());
              clearVoucher();
            }}
            error={voucherError}
            hint={voucher ? `Voucher dipakai, hemat ${rupiah(voucher.discount)}.` : undefined}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          {code.trim() && !voucher ? (
            <Button title="Pakai voucher" variant="secondary" onPress={() => void checkVoucher()} loading={busy === 'voucher'} />
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: S.md }}>
        <View style={st.total}>
          <Text style={T.heading}>Total</Text>
          <Text style={[T.title, { fontVariant: ['tabular-nums'] }]}>{rupiah(total)}</Text>
        </View>
        <Button
          title={!app.token ? 'Masuk untuk membeli' : app.storeMeta?.qrisEnabled ? 'Bayar dengan QRIS' : 'Buat pesanan'}
          large
          onPress={() => void buy()}
          loading={busy === 'order' || (!app.token && app.busy)}
        />
        {app.storeMeta && !app.storeMeta.qrisEnabled ? (
          <Text style={T.sub}>Pembayaran QRIS belum aktif. Pesanan dikonfirmasi manual oleh admin di Discord.</Text>
        ) : null}
      </View>
    </>
  );
}

export default function StoreScreen() {
  const app = useApp();
  const [order, setOrder] = useState<StoreOrder | null>(null);
  const refreshControl = useRefresh(app.refreshStore);

  useEffect(() => {
    void app.refreshStore();
  }, []);

  const openAdmin = () => Linking.openURL(`${(app.settings?.apiBase || '').replace(/\/+$/, '')}/store-admin`).catch(() => {});
  const until = date(app.vip?.until);

  return (
    <Screen refreshControl={refreshControl}>
      <View style={{ gap: S.xs }}>
        <Text style={T.title} accessibilityRole="header">
          {app.vipActive ? 'VIP aktif' : 'Jadi VIP'}
        </Text>
        <Text style={T.sub}>
          {app.vipActive
            ? until
              ? `Berlaku sampai ${until}. Paket baru menambah masa aktif.`
              : 'Data game GTA V bisa diunduh.'
            : 'VIP membuka unduhan data game GTA V di aplikasi ini.'}
        </Text>
      </View>

      {app.error ? <Notice tone="error" text={app.error} action={{ title: 'Tutup', onPress: () => app.setError('') }} /> : null}

      {order ? (
        <Payment order={order} onChange={setOrder} onClose={() => setOrder(null)} />
      ) : (
        <Checkout onOrder={setOrder} />
      )}

      {app.token && app.orders.length && !order ? (
        <Section title="Riwayat pesanan">
          <Panel>
            {app.orders.slice(0, 8).map((o) => (
              <Row
                key={o.id}
                title={o.productName || o.id}
                detail={`${statusOf(o)}, ${dateTime(o.createdAt)}`}
                value={rupiah(o.amount)}
                onPress={o.status === 'pending' ? () => setOrder(o) : undefined}
                hint="Buka pembayaran"
              />
            ))}
          </Panel>
        </Section>
      ) : null}

      {app.isAdmin ? (
        <Panel>
          <Row title="Kelola toko di web" detail="Khusus admin" onPress={openAdmin} />
        </Panel>
      ) : null}
    </Screen>
  );
}

const st = StyleSheet.create({
  qr: { backgroundColor: '#ffffff', borderRadius: R.control },
  qrImage: { width: 260, height: 260, backgroundColor: '#ffffff', borderRadius: R.control },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
  total: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
});
