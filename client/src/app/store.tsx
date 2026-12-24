import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { StoreOrder, StoreProduct } from '../api';
import { useApp } from '../store';
import { C, MONO } from '../theme';
import { Badge, Button, Card, EmptyState, Field, Reveal, Screen, Section, StatusDot } from '../ui';

function rupiah(n: unknown): string {
  const v = Math.max(0, Math.round(Number(n) || 0));
  return `Rp${v.toLocaleString('id-ID')}`;
}

function fmtBytes(bytes: unknown): string {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(2)} GB`;
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

function formatDate(ts: unknown): string {
  const n = Number(ts) || 0;
  if (!n) return '—';
  return new Date(n * 1000).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateTime(ts: unknown): string {
  const n = Number(ts) || 0;
  if (!n) return '—';
  return new Date(n * 1000).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function QrView({ matrix }: { matrix: string[] }) {
  const size = 36;
  const cols = matrix[0]?.length || 0;
  if (!cols) return null;
  return (
    <View style={st.qrFrame} accessibilityLabel="QRIS pembayaran">
      {matrix.map((row, y) => (
        <View key={y} style={{ flexDirection: 'row' }}>
          {row.split('').map((bit, x) => (
            <View
              key={`${x}-${y}`}
              style={{
                width: size,
                height: size,
                backgroundColor: bit === '1' ? '#031019' : '#ffffff',
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function ProgressBar({ percent, color = C.cyan }: { percent: number; color?: string }) {
  const p = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <View style={st.track}>
      <View style={[st.fill, { width: `${p}%`, backgroundColor: color }]} />
    </View>
  );
}

export default function StoreScreen() {
  const app = useApp();
  const [selectedId, setSelectedId] = useState('');
  const [voucher, setVoucher] = useState('');
  const [voucherState, setVoucherState] = useState<{ ok: boolean; message: string; discount?: number; finalPrice?: number; expiresAt?: number | null } | null>(null);
  const [voucherBusy, setVoucherBusy] = useState(false);
  const [orderBusy, setOrderBusy] = useState(false);
  const [activeOrder, setActiveOrder] = useState<StoreOrder | null>(null);
  const [nowTick, setNowTick] = useState(() => Math.floor(Date.now() / 1000));
  const [gameBusy, setGameBusy] = useState(false);

  useEffect(() => {
    app.refreshStore();
    app.refreshGameData();
  }, []);

  useEffect(() => {
    if (!selectedId && app.storeProducts.length) {
      setSelectedId(app.storeProducts[0].id);
    }
  }, [app.storeProducts, selectedId]);

  useEffect(() => {
    setVoucherState(null);
  }, [selectedId]);

  const selected = useMemo(
    () => app.storeProducts.find((p) => p.id === selectedId) || app.storeProducts[0] || null,
    [app.storeProducts, selectedId],
  );

  const finalPrice = useMemo(() => {
    if (!selected) return 0;
    if (voucherState?.ok && typeof voucherState.finalPrice === 'number') return voucherState.finalPrice;
    return selected.price;
  }, [selected, voucherState]);

  useEffect(() => {
    if (!activeOrder || activeOrder.status !== 'pending') return;
    const tick = setInterval(() => setNowTick(Math.floor(Date.now() / 1000)), 1000);
    const poll = setInterval(async () => {
      const updated = await app.pollOrder(activeOrder.id);
      if (updated) {
        setActiveOrder(updated);
        if (updated.status === 'paid') {
          setVoucher('');
          setVoucherState(null);
          await app.refreshStore();
        }
      }
    }, 2500);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [activeOrder?.id, activeOrder?.status]);

  const doVoucher = async () => {
    const code = voucher.trim().toUpperCase();
    if (!selected) return;
    if (!code) {
      setVoucherState({ ok: false, message: 'Masukkan kode voucher dulu' });
      return;
    }
    setVoucherBusy(true);
    try {
      const res = await app.checkStoreVoucher(code, selected.id);
      if (res.valid) {
        setVoucherState({
          ok: true,
          message: res.name ? `${res.name} · hemat ${rupiah(res.discount)}${res.expiresAt ? ` · s/d ${formatDate(res.expiresAt)}` : ''}` : `Voucher aktif · hemat ${rupiah(res.discount)}`,
          discount: res.discount,
          finalPrice: res.finalPrice,
          expiresAt: res.expiresAt ?? null,
        });
      } else {
        setVoucherState({ ok: false, message: res.message || 'Voucher tidak valid' });
      }
    } catch (e: any) {
      setVoucherState({ ok: false, message: e?.message || 'Gagal cek voucher' });
    } finally {
      setVoucherBusy(false);
    }
  };

  const buy = async () => {
    if (!selected) return;
    if (!app.token) {
      await app.login();
      return;
    }
    setOrderBusy(true);
    try {
      const order = await app.createStoreOrder(selected.id, voucherState?.ok ? voucher.trim().toUpperCase() : '');
      setActiveOrder(order);
      setNowTick(Math.floor(Date.now() / 1000));
    } catch (e: any) {
      Alert.alert('Gagal membuat order', e?.message || 'Coba lagi');
    } finally {
      setOrderBusy(false);
    }
  };

  const startGame = async () => {
    if (!app.token) {
      await app.login();
      return;
    }
    if (!app.vipActive && app.gameData?.requiredVip !== false) {
      Alert.alert('Khusus VIP', 'Download data game GTA V 21 GB hanya untuk member VIP. Beli paket VIP di daftar produk di atas.');
      return;
    }
    setGameBusy(true);
    try {
      await app.startGameDataDownload();
    } finally {
      setGameBusy(false);
    }
  };

  const openAdmin = () => {
    const url = `${(app.settings?.apiBase || '').replace(/\/+$/, '')}/store-admin`;
    Linking.openURL(url).catch(() => {});
  };

  const gd = app.gameCheck;
  const gp = app.gameDownload;
  const locked = Boolean(app.gameData?.locked) || (app.gameData?.requiredVip !== false && !app.vipActive);
  const gdReady = Boolean(gd?.ready);
  const activePayment = activeOrder?.payment;
  const remaining = activeOrder?.expiresAt ? Math.max(0, activeOrder.expiresAt - nowTick) : 0;

  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={app.storeLoading}
          onRefresh={async () => {
            await app.refreshStore();
            await app.refreshGameData();
          }}
          tintColor={C.cyan}
        />
      }
    >
      <Reveal from={8} duration={240} style={{ gap: 14 }}>
        <Section title="NusaBay VIP" meta={app.storeMeta?.storeName || 'Store'}>
          <Card variant="hero" style={{ gap: 11 }}>
            <View style={st.vipHead}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={st.vipKicker}>MEMBERSHIP</Text>
                <Text style={[st.vipTitle, { color: app.vipActive ? C.green : C.text }]}>
                  {app.vipActive ? 'VIP AKTIF' : 'BELUM VIP'}
                </Text>
                <Text style={st.vipSub}>
                  {app.vipActive
                    ? `Sisa ${app.vip?.daysLeft ?? 0} hari · sampai ${formatDate(app.vip?.until)}${app.vip?.plan ? ` · ${app.vip.plan}` : ''}`
                    : 'Beli VIP untuk membuka download data game GTA V 21 GB dan badge VIP.'}
                </Text>
              </View>
              <Badge text={app.vipActive ? 'VIP' : 'WARGA'} tone={app.vipActive ? 'green' : 'muted'} />
            </View>
            {app.token ? (
              <View style={st.linkRow}>
                <Pressable onPress={() => Linking.openURL(app.effectiveDiscordInvite).catch(() => {})} style={({ pressed }) => [st.linkBtn, pressed && { opacity: 0.65 }]}>
                  <Text style={st.linkText}>DISCORD NUSABAY</Text>
                </Pressable>
                <Pressable onPress={openAdmin} style={({ pressed }) => [st.linkBtn, pressed && { opacity: 0.65 }]}>
                  <Text style={st.linkText}>ADMIN STORE</Text>
                </Pressable>
                <Pressable onPress={() => app.refreshVip()} style={({ pressed }) => [st.linkBtn, pressed && { opacity: 0.65 }]}>
                  <Text style={st.linkText}>REFRESH VIP</Text>
                </Pressable>
              </View>
            ) : (
              <Button title={app.busy ? 'MENYIAPKAN...' : 'LOGIN UNTUK MEMBELI'} small onPress={app.login} loading={app.busy} />
            )}
          </Card>
        </Section>

        <Section title="Paket VIP & Produk" meta={`${app.storeProducts.length} produk`}>
          <Reveal from={8} duration={240}>
          <View style={{ gap: 10 }}>
            {app.storeProducts.length === 0 ? (
              <Card>
                <EmptyState title="Produk belum tersedia" body="Admin dapat menambah produk dari web /store-admin atau API toko." />
              </Card>
            ) : (
              app.storeProducts.map((p) => {
                const active = selected?.id === p.id;
                return (
                  <Pressable
                    key={p.id}
                    onPress={() => setSelectedId(p.id)}
                    style={({ pressed }) => [st.product, active && st.productActive, pressed && { opacity: 0.78 }]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          <Text style={st.productName}>{p.name}</Text>
                          {p.badge ? <Badge text={p.badge.toUpperCase()} tone="cyan" /> : null}
                          {p.durationDays ? <Text style={st.productDays}>{p.durationDays} HARI</Text> : null}
                        </View>
                        {p.description ? <Text style={st.productDesc}>{p.description}</Text> : null}
                        {(p.features || []).length ? (
                          <Text style={st.productFeatures} numberOfLines={2}>{(p.features || []).map((f) => `• ${f}`).join('  ')}</Text>
                        ) : null}
                      </View>
                      <View style={{ alignItems: 'flex-end', gap: 2 }}>
                        <Text style={[st.productPrice, active && { color: C.cyan }]}>{rupiah(p.price)}</Text>
                        {p.compareAtPrice && p.compareAtPrice > p.price ? (
                          <Text style={st.productCompare}>{rupiah(p.compareAtPrice)}</Text>
                        ) : null}
                        <View style={[st.radio, active && st.radioOn]}>{active ? <View style={st.radioDot} /> : null}</View>
                      </View>
                    </Pressable>
                );
              })
            )}
          </View>
          </Reveal>
        </Section>

        {selected ? (
          <Section title="Checkout QRIS" meta={selected.name}>
            <Card style={{ gap: 11 }}>
              <Field
                label="Kode Voucher (opsional)"
                value={voucher}
                onChangeText={(v) => {
                  setVoucher(v.toUpperCase());
                  setVoucherState(null);
                }}
                placeholder="contoh: NBHEMAT"
                autoCapitalize="characters"
              />
              <Button title="CEK VOUCHER" small variant="soft" onPress={doVoucher} loading={voucherBusy} disabled={voucherBusy} />
              {voucherState ? (
                <View style={[st.notice, { borderColor: voucherState.ok ? 'rgba(67,230,165,0.38)' : 'rgba(255,109,125,0.4)', backgroundColor: voucherState.ok ? C.greenDim : C.dangerDim }]}>
                  <Text style={[st.noticeText, { color: voucherState.ok ? C.green : C.danger }]}>{voucherState.message}</Text>
                </View>
              ) : null}
              <View style={st.priceBreak}>
                <View style={st.priceRow}>
                  <Text style={st.priceKey}>Harga paket</Text>
                  <Text style={st.priceVal}>{rupiah(selected.price)}</Text>
                </View>
                {voucherState?.ok ? (
                  <View style={st.priceRow}>
                    <Text style={st.priceKey}>Diskon voucher</Text>
                    <Text style={[st.priceVal, { color: C.green }]}>-{rupiah(voucherState.discount)}</Text>
                  </View>
                ) : null}
                <View style={[st.priceRow, { marginTop: 4 }]}>
                  <Text style={st.priceTotalKey}>TOTAL BAYAR</Text>
                  <Text style={st.priceTotalVal}>{rupiah(finalPrice)}</Text>
                </View>
              </View>
              <Button
                title={!app.token ? 'LOGIN UNTUK BELI' : orderBusy ? 'MEMBUAT ORDER...' : `BAYAR QRIS · ${rupiah(finalPrice)}`}
                onPress={buy}
                loading={orderBusy || (!app.token && app.busy)}
                disabled={orderBusy}
              />
              <Text style={st.hint}>
                {app.storeMeta?.qrisEnabled
                  ? 'QRIS dinamis dibuat otomatis oleh server. Status pembayaran dicek berkala.'
                  : 'QRIS belum dikonfigurasi admin. Order tetap dibuat dan bisa dikonfirmasi manual oleh admin.'}
              </Text>
            </Card>
          </Section>
        ) : null}

        {activeOrder ? (
          <Section title="Pembayaran" meta={activeOrder.id}>
            <Card style={{ gap: 12, alignItems: 'stretch' }}>
              <View style={st.orderTop}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={st.orderProduct}>{activeOrder.productName}</Text>
                  <Text style={st.orderSub}>
                    {activeOrder.voucher ? `Voucher ${activeOrder.voucher} · ` : ''}
                    {activeOrder.discount ? `Hemat ${rupiah(activeOrder.discount)} · ` : ''}
                    {rupiah(activeOrder.amount)}
                  </Text>
                </View>
                <Badge
                  text={(activeOrder.status || 'pending').toUpperCase()}
                  tone={activeOrder.status === 'paid' ? 'green' : activeOrder.status === 'pending' ? 'amber' : 'danger'}
                />
              </View>

              {activeOrder.status === 'pending' ? (
                <>
                  {activePayment?.qrMatrix?.length ? (
                    <View style={{ alignItems: 'center', gap: 8 }}>
                      <QrView matrix={activePayment.qrMatrix} />
                      <Text style={st.qrMode}>QRIS · {String(activePayment.mode || 'manual').toUpperCase()}</Text>
                    </View>
                  ) : activePayment?.qrImageUrl ? (
                    <Image source={{ uri: activePayment.qrImageUrl }} style={st.qrImage} resizeMode="contain" />
                  ) : null}

                  <View style={st.countdownRow}>
                    <StatusDot color={remaining > 0 ? C.amber : C.danger} pulse={remaining > 0} size={6} />
                    <Text style={[st.countdown, { color: remaining > 0 ? C.amber : C.danger }]}>
                      {remaining > 0 ? `Kedaluwarsa dalam ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : 'Order kedaluwarsa'}
                    </Text>
                    <ActivityIndicator size="small" color={C.cyan} />
                  </View>

                  <Text style={st.instructions}>{activePayment?.instructions || 'Scan QRIS lalu selesaikan pembayaran. Status akan otomatis dicek.'}</Text>

                  {activePayment?.qrPayload ? (
                    <View style={{ gap: 7 }}>
                      <Text style={st.payload} numberOfLines={3}>{activePayment.qrPayload}</Text>
                      <Button
                        title="SALIN PAYLOAD QRIS"
                        small
                        variant="ghost"
                        onPress={async () => {
                          await Clipboard.setStringAsync(activePayment.qrPayload || '');
                          Alert.alert('Tersalin', 'Payload QRIS disalin ke clipboard.');
                        }}
                      />
                    </View>
                  ) : null}

                  {activePayment?.checkoutUrl ? (
                    <Button title="BUKA HALAMAN PEMBAYARAN" small variant="soft" onPress={() => Linking.openURL(activePayment.checkoutUrl || '').catch(() => {})} />
                  ) : null}

                  <View style={{ flexDirection: 'row', gap: 9 }}>
                    <Button
                      title="CEK STATUS"
                      small
                      variant="soft"
                      style={{ flex: 1 }}
                      onPress={async () => {
                        const updated = await app.pollOrder(activeOrder.id);
                        if (updated) setActiveOrder(updated);
                      }}
                    />
                    <Button title="BATAL" small variant="ghost" style={{ flex: 1 }} onPress={() => setActiveOrder(null)} />
                  </View>
                </>
              ) : activeOrder.status === 'paid' ? (
                <View style={[st.notice, { borderColor: 'rgba(67,230,165,0.4)', backgroundColor: C.greenDim }]}>
                  <Text style={[st.noticeText, { color: C.green }]}>
                    Pembayaran lunas! VIP aktif{activeOrder.vip?.daysLeft ? ` · sisa ${activeOrder.vip.daysLeft} hari` : ''}. Data game sekarang bisa diunduh.
                  </Text>
                </View>
              ) : (
                <View style={[st.notice, { borderColor: 'rgba(255,109,125,0.4)', backgroundColor: C.dangerDim }]}>
                  <Text style={[st.noticeText, { color: C.danger }]}>Order {activeOrder.status}. Buat order baru untuk mencoba lagi.</Text>
                </View>
              )}
            </Card>
          </Section>
        ) : null}

        <Section title="Data Game GTA V" meta={gdReady ? 'SIAP' : locked ? 'KHUSUS VIP' : app.gameData?.available ? 'TERSEDIA' : 'BELUM ADA'}>
          <Card style={{ gap: 11 }}>
            <View style={st.vipHead}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={st.gdTitle}>{app.gameData?.label || 'GTA V Game Data'}</Text>
                <Text style={st.gdSub}>
                  {gdReady
                    ? `Data lengkap${gd?.commonBytes ? ` · common.rpf ${fmtBytes(gd.commonBytes)}` : ''}`
                    : `±${fmtBytes(gd?.totalBytes || app.gameData?.totalBytes || app.gameData?.estimatedBytes || 21474836480)} · ${gd?.missingCount ?? 0} file belum ada`}
                </Text>
              </View>
              <Badge text={gdReady ? 'TERPASANG' : locked ? 'VIP LOCK' : 'BELUM LENGKAP'} tone={gdReady ? 'green' : locked ? 'amber' : 'cyan'} />
            </View>

            {!gdReady ? (
              <>
                <ProgressBar percent={gp.bytesTotal > 0 ? gp.percent : 0} color={gp.error ? C.danger : gp.paused ? C.amber : C.cyan} />
                <View style={st.gdMetaRow}>
                  <Text style={st.gdMeta}>{fmtBytes(gp.bytesDone)} / {fmtBytes(gp.bytesTotal || gd?.totalBytes || 0)}</Text>
                  <Text style={st.gdMeta}>{gp.percent}%{gp.totalCount ? ` · ${gp.doneCount}/${gp.totalCount} file` : ''}</Text>
                </View>
                {gp.currentDetail ? <Text style={st.gdDetail} numberOfLines={1}>{gp.currentDetail}</Text> : null}
                {gp.error ? <Text style={[st.noticeText, { color: C.danger }]}>{gp.error}</Text> : null}
              </>
            ) : null}

            <View style={{ flexDirection: 'row', gap: 9, flexWrap: 'wrap' }}>
              {gdReady ? (
                <Button
                  title="CEK ULANG DATA"
                  small
                  variant="soft"
                  onPress={async () => {
                    setGameBusy(true);
                    await app.refreshGameData();
                    setGameBusy(false);
                  }}
                  loading={gameBusy}
                  style={{ flex: 1 }}
                />
              ) : locked ? (
                <>
                  <Button title="BELI VIP DI ATAS" small onPress={() => Alert.alert('Pilih Paket VIP', 'Pilih paket VIP di bagian atas, lalu tekan Bayar QRIS.')} style={{ flex: 1 }} />
                  <Button title="CEK DATA" small variant="ghost" onPress={() => app.refreshGameData()} style={{ flex: 1 }} />
                </>
              ) : gp.active ? (
                <Button title="JEDA DOWNLOAD" small variant="soft" onPress={() => app.pauseGameDownload()} style={{ flex: 1 }} />
              ) : gp.paused || gp.error ? (
                <>
                  <Button title={gp.error ? 'COBA LAGI (LANJUT)' : 'LANJUTKAN DOWNLOAD'} small onPress={() => app.resumeGameDownload()} style={{ flex: 1.4 }} />
                  <Button title="RESET" small variant="ghost" onPress={() => app.cancelGameDownload()} style={{ flex: 1 }} />
                </>
              ) : (
                <>
                  <Button
                    title={gameBusy ? 'MENYIAPKAN...' : 'DOWNLOAD DATA GAME (±21 GB)'}
                    small
                    onPress={startGame}
                    loading={gameBusy}
                    disabled={!app.gameData?.available && (gd?.fileCount || 0) === 0}
                    style={{ flex: 1.6 }}
                  />
                  <Button title="CEK ULANG" small variant="ghost" onPress={() => app.refreshGameData()} style={{ flex: 1 }} />
                </>
              )}
            </View>
            {!app.gameData?.available && !gdReady ? (
              <Text style={st.hint}>
                Manifest data game belum diisi admin{app.gameData?.fileCount ? '' : ' (upload file ke server lalu isi gamedata.json)'}. Download tetap mendukung resume byte-range dan background.
              </Text>
            ) : (
              <Text style={st.hint}>
                Download berjalan di background dan progres tampil di Dynamic Island / Lock Screen. Jika gagal, download lanjut dari byte terakhir.
              </Text>
            )}
          </Card>
        </Section>

        <Section title="Riwayat Order" meta={app.orders.length ? `${app.orders.length} order` : undefined}>
          <Card style={{ gap: 0 }}>
            {app.orders.length === 0 ? (
              <EmptyState title="Belum ada order" body="Order VIP dan status pembayaran QRIS akan muncul di sini." />
            ) : (
              app.orders.slice(0, 8).map((o, i) => (
                <Pressable
                  key={o.id}
                  onPress={() => {
                    if (o.status === 'pending') {
                      setActiveOrder(o);
                      setNowTick(Math.floor(Date.now() / 1000));
                    }
                  }}
                  style={[st.orderRow, i === Math.min(7, app.orders.length - 1) && { borderBottomWidth: 0 }]}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={st.orderRowTitle} numberOfLines={1}>{o.productName}</Text>
                    <Text style={st.orderRowSub} numberOfLines={1}>{formatDateTime(o.createdAt)} · {o.id}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 3 }}>
                    <Text style={st.orderRowAmount}>{rupiah(o.amount)}</Text>
                    <Badge
                      text={(o.status || 'pending').toUpperCase()}
                      tone={o.status === 'paid' ? 'green' : o.status === 'pending' ? 'amber' : 'danger'}
                    />
                  </View>
                </Pressable>
              ))
            )}
          </Card>
        </Section>

        <Section title="Komunitas & Bantuan">
          <Card style={{ gap: 9 }}>
            <Button title="GABUNG DISCORD NUSABAY" onPress={() => Linking.openURL(app.effectiveDiscordInvite).catch(() => {})} />
            <Button title="BUKA ADMIN STORE (WEB)" variant="soft" small onPress={openAdmin} />
            <Text style={st.hint}>Admin bisa mengatur produk, harga, voucher + expiry, order, QRIS, dan manifest data game lewat web admin atau API toko.</Text>
          </Card>
        </Section>
      </Reveal>
    </Screen>
  );
}

const st = StyleSheet.create({
  vipHead: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  vipKicker: { color: C.cyan, fontSize: 9, fontWeight: '800', letterSpacing: 1.6, fontFamily: MONO },
  vipTitle: { color: C.text, fontSize: 22, fontWeight: '900', letterSpacing: -0.5 },
  vipSub: { color: C.muted, fontSize: 12.5, lineHeight: 18, marginTop: 2 },
  linkRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 2 },
  linkBtn: { paddingVertical: 4 },
  linkText: { color: C.cyan, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.7 },

  product: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: C.panel,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    padding: 13,
  },
  productActive: { borderColor: C.cyanLine, backgroundColor: 'rgba(111,227,255,0.07)' },
  productName: { color: C.text, fontSize: 15.5, fontWeight: '900', letterSpacing: -0.2 },
  productDays: { color: C.dim, fontSize: 9.5, fontWeight: '800', letterSpacing: 0.8, fontFamily: MONO },
  productDesc: { color: C.muted, fontSize: 12, lineHeight: 17 },
  productFeatures: { color: C.dim, fontSize: 11, lineHeight: 16 },
  productPrice: { color: C.text, fontSize: 16, fontWeight: '900', fontVariant: ['tabular-nums'] },
  productCompare: { color: C.dim, fontSize: 11, textDecorationLine: 'line-through' },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: C.line2, alignItems: 'center', justifyContent: 'center', marginTop: 5 },
  radioOn: { borderColor: C.cyan },
  radioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.cyan },

  notice: { borderRadius: 11, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 11, paddingVertical: 9 },
  noticeText: { fontSize: 12, fontWeight: '700', lineHeight: 17 },
  priceBreak: { backgroundColor: C.bg2, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, padding: 11, gap: 5 },
  priceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  priceKey: { color: C.muted, fontSize: 12 },
  priceVal: { color: C.text, fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  priceTotalKey: { color: C.cyan, fontSize: 10, fontWeight: '800', letterSpacing: 1.1, fontFamily: MONO },
  priceTotalVal: { color: C.cyan, fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] },
  hint: { color: C.dim, fontSize: 11, lineHeight: 16 },

  orderTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  orderProduct: { color: C.text, fontSize: 16, fontWeight: '900' },
  orderSub: { color: C.muted, fontSize: 12, marginTop: 2, lineHeight: 17 },
  qrFrame: { backgroundColor: '#ffffff', padding: 6, borderRadius: 10, overflow: 'hidden' },
  qrImage: { width: 220, height: 220, borderRadius: 12, alignSelf: 'center', backgroundColor: '#fff' },
  qrMode: { color: C.dim, fontSize: 9.5, fontWeight: '800', letterSpacing: 1.1, fontFamily: MONO },
  countdownRow: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: C.bg2, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  countdown: { fontSize: 12, fontWeight: '800', flex: 1, fontVariant: ['tabular-nums'] },
  instructions: { color: C.text, fontSize: 12.5, lineHeight: 18 },
  payload: { color: C.muted, fontSize: 10.5, fontFamily: MONO, backgroundColor: C.bg2, borderRadius: 9, padding: 9, lineHeight: 15 },

  gdTitle: { color: C.text, fontSize: 16, fontWeight: '900' },
  gdSub: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: 2 },
  gdMetaRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  gdMeta: { color: C.muted, fontSize: 11.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  gdDetail: { color: C.cyan, fontSize: 11, fontFamily: MONO },
  track: { height: 8, borderRadius: 99, backgroundColor: C.bg2, borderWidth: 1, borderColor: C.line2, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 99 },

  orderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  orderRowTitle: { color: C.text, fontSize: 13.5, fontWeight: '800' },
  orderRowSub: { color: C.dim, fontSize: 10.5, marginTop: 2, fontFamily: MONO },
  orderRowAmount: { color: C.text, fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
});
