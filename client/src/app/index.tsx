import { Link, router } from 'expo-router';
import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Image,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LoadingLogo } from '../components/LoadingLogo';
import { buildRoleplayLaunchInfo, engineAvailable, engineLaunch } from '../settings';
import { useApp } from '../store';
import { C, MONO } from '../theme';
import { Ambience, Badge, Button, Card, Reveal, Row, Section, StatusDot, useReducedMotion } from '../ui';

const MENU = [
  { href: '/store', title: 'Store & VIP', sub: 'Paket VIP, QRIS, voucher, data 21 GB', index: '01' },
  { href: '/settings', title: 'Pengaturan', sub: 'Renderer, grafis, server, Discord', index: '02' },
  { href: '/characters', title: 'Karakter', sub: 'Multichar, creator, pilih slot 1-5', index: '03' },
  { href: '/account', title: 'Akun & Kota', sub: 'Profil, QBCore, phone, trainer', index: '04' },
  { href: '/mods', title: 'Mods & Resource', sub: 'Pack, etag, ScriptHook, UI, mods', index: '05' },
  { href: '/session', title: 'Sesi & Server', sub: 'Play, lease, P2P, password', index: '06' },
  { href: '/controls', title: 'Touch Controls', sub: 'Overlay GTA-style + voice/radio', index: '07' },
  { href: '/logs', title: 'Logs & Laporan', sub: 'nusabay.log, issue report', index: '08' },
];

export default function Home() {
  const app = useApp();
  const s = app.settings;
  if (!s) {
    return (
      <SafeAreaView style={st.wrap} edges={['top', 'left', 'right']}>
        <Ambience />
        <View style={st.loading}>
          <LoadingLogo size={112} />
          <Text style={st.loadingTitle}>Memuat NusaBay</Text>
          <Text style={st.loadingSub}>Menyiapkan pengaturan & sesi...</Text>
        </View>
      </SafeAreaView>
    );
  }

  const rendererLabel = s.renderer === 'metal' ? 'Metal 3' : s.renderer === 'metal4' ? 'Metal 4' : 'DXMT';
  const qb = app.qb;
  const money = qb?.money || {};
  const job = qb?.job;
  const online = app.server ? `${app.server.players ?? 0}/${app.server.maxPlayers ?? 64}` : '—';
  const displayName = app.profile?.displayName || app.profile?.name || app.profile?.username || s.playerName;
  const initials = (displayName || 'N').slice(0, 2).toUpperCase();
  const readyResource = Boolean(app.resourceState && app.resources && app.resourceState.revision === app.resources.revision);
  const discordReady = Boolean(app.effectiveDiscordClientId);

  const doLogin = async () => {
    await app.login();
  };

  const play = async () => {
    const wasLogged = Boolean(app.token);
    if (app.token && !app.selectedCharacterId) {
      router.push('/characters' as any);
      return;
    }
    const pd = await app.connect(app.selectedCharacterId || undefined);
    if (!pd) return;
    if (engineAvailable()) {
      const res = await engineLaunch(s, {
        roleplay: buildRoleplayLaunchInfo(pd, app.profile, app.qb, s.playerName, app.token),
        theme: (pd as any)?.theme ?? null,
      });
      if (res.ok) {
        app.logLocal('engine', `Engine start · ${res.detail || ''}`);
      } else {
        app.logLocal('engine-error', res.error || 'Engine gagal start');
        Alert.alert('Engine gagal start', res.error || 'Tidak diketahui');
      }
    } else if (wasLogged) {
      Alert.alert(
        'Sesi siap',
        `Ticket ${pd.ticket || '-'}\nResource ${String(pd.resourceRevision || '').slice(0, 12)}\n\nNative engine belum terpasang di build ini.`,
      );
    }
  };

  const updateNeeded = app.updateCheck.needed;
  const doUpdate = async () => {
    if (!app.token) {
      await app.login();
      return;
    }
    const needRes = app.updateCheck.resourceNeeded;
    const needGd = app.updateCheck.gameDataNeeded;
    if (needRes) {
      const st = await app.installResources(false);
      if (!st) return;
    }
    if (needGd) {
      const fresh = await app.refreshGameData();
      const check = app.gameData;
      const locked = Boolean(check?.locked) || (check?.requiredVip !== false && !app.vipActive);
      if (locked) {
        router.push('/store' as any);
        return;
      }
      if ((fresh?.files?.length || 0) > 0 || app.gameCheck?.fileCount) {
        await app.startGameDataDownload();
        return;
      }
      router.push('/store' as any);
      return;
    }
    await app.checkUpdates();
  };

  const playLabel = app.busy
    ? 'MENYIAPKAN'
    : updateNeeded
      ? 'UPDATE'
      : app.token
        ? 'MAIN'
        : discordReady
          ? 'LOGIN DISCORD'
          : 'LOGIN';
  const playSub = app.busy
    ? 'menyiapkan resource & sesi'
    : updateNeeded
      ? `${app.updateCheck.reasons.includes('resource') ? 'resource' : ''}${app.updateCheck.reasons.includes('resource') && app.updateCheck.reasons.includes('game-data') ? ' + ' : ''}${app.updateCheck.reasons.includes('game-data') ? 'data game' : ''} perlu diupdate`
      : app.token
        ? 'sync resource + play + sesi'
        : discordReady
          ? 'login Discord + role warga'
          : 'atur Discord Client ID dulu';

  const metrics = [
    {
      label: 'QBCORE ID',
      value: qb?.citizenid || '—',
      sub: `${job?.label || 'Warga'}${job?.grade?.name ? ` · ${job.grade.name}` : ''}`,
      tone: 'cyan' as const,
    },
    {
      label: 'SALDO',
      value: `$${Number(money.cash ?? 0).toLocaleString('id-ID')}`,
      sub: `Bank $${Number(money.bank ?? 0).toLocaleString('id-ID')}`,
      tone: 'cyan' as const,
    },
    {
      label: 'RESOURCE',
      value: readyResource && app.gameCheck?.ready ? 'SIAP' : app.resourceProgress || (readyResource ? 'DATA KURANG' : `${app.resources?.packs?.length ?? 0} pack`),
      sub: readyResource
        ? app.gameCheck?.ready
          ? `data game siap · VIP ${app.vipActive ? 'aktif' : 'tidak'}`
          : `data game ${app.gameCheck?.missingCount ? `${app.gameCheck.missingCount} file kurang` : 'belum ada'}`
        : app.resources?.revision
          ? app.resources.revision.slice(0, 12)
          : 'belum sync',
      tone: readyResource && app.gameCheck?.ready ? ('green' as const) : ('amber' as const),
    },
    {
      label: 'RENDERER',
      value: rendererLabel,
      sub: `MetalFX ${s.metalFX ? 'ON' : 'OFF'} · FPS ${s.fpsCounter ? 'ON' : 'OFF'}`,
      tone: 'cyan' as const,
    },
  ];

  return (
    <SafeAreaView style={st.wrap} edges={['top', 'left', 'right']}>
      <Ambience />
      <View style={{ flex: 1 }}>
        <View style={st.topbar}>
          <View style={st.brandRow}>
            <View style={st.brandMark}>
              <Text style={st.brandMarkText}>N</Text>
            </View>
            <View>
              <Text style={st.kicker}>ROLEPLAY CLIENT // iOS</Text>
              <Text style={st.brand}>NusaBay</Text>
            </View>
          </View>
          <View style={st.statusBox}>
            <View style={st.statusLine}>
              <StatusDot color={app.server ? C.green : C.dim} pulse={Boolean(app.server)} size={6} />
              <Text style={[st.onlineText, app.server && { color: C.text }]}>
                {app.server ? `ONLINE ${online}` : 'OFFLINE'}
              </Text>
            </View>
            <Text style={st.versionText}>
              {app.version?.version ? `v${app.version.version} · ` : ''}QBCore
            </Text>
          </View>
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={st.scroll}
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          refreshControl={
            <RefreshControl
              refreshing={app.busy}
              onRefresh={app.refresh}
              tintColor={C.cyan}
              colors={[C.cyan]}
              progressBackgroundColor={C.panel}
            />
          }
        >
          {app.error ? (
            <Reveal from={-6} duration={180}>
              <Pressable
                onPress={() => app.setError('')}
                style={st.errorBox}
                accessibilityRole="button"
                accessibilityLabel="Tutup pesan error"
              >
                <View style={st.errorBar} />
                <Text style={st.errorText}>{app.error}</Text>
                <Text style={st.errorClose}>×</Text>
              </Pressable>
            </Reveal>
          ) : null}

          <Reveal delay={20}>
            <View style={st.hero}>
              <View style={st.heroTop}>
                <View style={st.avatarWrap}>
                  {app.profile?.avatar ? (
                    <Image source={{ uri: app.profile.avatar }} style={st.avatarImg} />
                  ) : (
                    <Text style={st.avatarText}>{initials}</Text>
                  )}
                  <View style={[st.dot, { backgroundColor: app.token ? C.green : C.dim }]} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={st.heroTitle} numberOfLines={1}>
                    {app.token ? displayName : 'Belum login'}
                  </Text>
                  <Text style={st.heroSub} numberOfLines={2}>
                    {app.token
                      ? `${app.profile?.discordTag || app.profile?.username || 'Akun NusaBay'} · ${app.membership?.tier || app.profile?.membership || 'warga'}`
                      : discordReady
                        ? 'Wajib join Discord NusaBay dan punya role warga. Login Discord untuk memuat akun, avatar, dan sesi kota.'
                        : 'Isi Discord Client ID di Pengaturan untuk login Discord.'}
                  </Text>
                </View>
                {app.token ? <Badge text={(app.membership?.status || 'ACTIVE').toUpperCase()} tone="cyan" /> : null}
              </View>

              {app.welcome?.message ? (
                <View style={st.welcome}>
                  <Text style={st.welcomeTitle}>{app.welcome.title || 'Selamat datang'}</Text>
                  <Text style={st.welcomeText}>{app.welcome.message}</Text>
                </View>
              ) : null}

              <View style={st.actions}>
                <PlayButton
                  label={playLabel}
                  subtitle={playSub}
                  onPress={updateNeeded ? doUpdate : app.token ? play : doLogin}
                  loading={app.busy}
                  style={{ flex: 2.2 }}
                />
                {app.token ? (
                  <Button title="SYNC" subtitle="resource" variant="ghost" big onPress={app.refresh} disabled={app.busy} style={{ flex: 1 }} />
                ) : null}
              </View>

              {app.token ? (
                <View style={st.quickRow}>
                  <Link href="/account" asChild>
                    <Pressable style={({ pressed }) => [st.quickBtn, pressed && { opacity: 0.55 }]}>
                      <Text style={st.quickText}>AKUN & KOTA</Text>
                    </Pressable>
                  </Link>
                  <Link href="/store" asChild>
                    <Pressable style={({ pressed }) => [st.quickBtn, pressed && { opacity: 0.55 }]}>
                      <Text style={st.quickText}>STORE & VIP</Text>
                    </Pressable>
                  </Link>
                  <Link href="/settings" asChild>
                    <Pressable style={({ pressed }) => [st.quickBtn, pressed && { opacity: 0.55 }]}>
                      <Text style={st.quickText}>PENGATURAN</Text>
                    </Pressable>
                  </Link>
                  <Pressable onPress={() => Linking.openURL(app.effectiveDiscordInvite).catch(() => {})} style={({ pressed }) => [st.quickBtn, pressed && { opacity: 0.55 }]}>
                    <Text style={st.quickText}>DISCORD</Text>
                  </Pressable>
                  <Pressable onPress={app.logout} style={({ pressed }) => [st.quickBtn, pressed && { opacity: 0.55 }]}>
                    <Text style={[st.quickText, { color: C.danger }]}>KELUAR</Text>
                  </Pressable>
                </View>
              ) : (
                <Link href="/settings" asChild>
                  <Pressable style={({ pressed }) => [st.setupHint, pressed && { opacity: 0.75 }]}>
                    <Text style={st.setupHintText}>
                      {discordReady ? 'Discord siap · atur server & renderer di Pengaturan' : 'Ketuk di sini untuk isi Discord Client ID & Redirect URI'}
                    </Text>
                    <Text style={st.arrow}>›</Text>
                  </Pressable>
                </Link>
              )}

              <View style={st.sessionRow}>
                <View style={[st.sessionDot, { backgroundColor: app.play ? C.green : C.dim }]} />
                <Text style={st.sessionLine} numberOfLines={1}>
                  {app.play
                    ? `Sesi aktif · ${app.play.ticket || app.play.lease || 'lease ok'} · phone ${app.play.phoneNumber || app.play.phone || '—'}`
                    : `${s.apiBase.replace(/^https?:\/\//, '')} · resource ${readyResource ? 'siap' : 'perlu sync'}`}
                </Text>
              </View>
            </View>
          </Reveal>

          {(updateNeeded || app.gameDownload.active || app.gameDownload.paused || app.gameDownload.error) ? (
            <Reveal delay={50} from={8}>
              <View style={st.updateCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <StatusDot
                    color={app.gameDownload.error ? C.danger : app.gameDownload.active ? C.cyan : app.gameDownload.paused ? C.amber : C.amber}
                    pulse={app.gameDownload.active}
                    size={6}
                  />
                  <Text style={st.updateTitle} numberOfLines={1}>
                    {app.gameDownload.active
                      ? 'DOWNLOAD DATA GAME'
                      : app.gameDownload.paused
                        ? 'DOWNLOAD DIJEDA'
                        : app.gameDownload.error
                          ? 'DOWNLOAD GAGAL'
                          : 'UPDATE TERSEDIA'}
                  </Text>
                  <View style={{ flex: 1 }} />
                  <Badge
                    text={app.gameDownload.active ? `${app.gameDownload.percent}%` : updateNeeded ? 'PERLU UPDATE' : '—'}
                    tone={app.gameDownload.error ? 'danger' : app.gameDownload.active ? 'cyan' : 'amber'}
                  />
                </View>
                {updateNeeded ? (
                  <Text style={st.updateText}>
                    {[
                      app.updateCheck.resourceNeeded ? 'Resource perlu disinkronkan' : '',
                      app.updateCheck.gameDataNeeded
                        ? app.gameCheck?.missingCount
                          ? `Data game GTA V kurang ${app.gameCheck.missingCount} file (${(Math.max(0, app.gameCheck.missingBytes) / 1073741824).toFixed(2)} GB)`
                          : 'Data game GTA V belum terpasang'
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                ) : null}
                {app.gameDownload.totalCount > 0 ? (
                  <>
                    <View style={st.updateTrack}>
                      <View
                        style={[
                          st.updateFill,
                          {
                            width: `${Math.max(2, Math.min(100, app.gameDownload.percent))}%`,
                            backgroundColor: app.gameDownload.error ? C.danger : app.gameDownload.paused ? C.amber : C.cyan,
                          },
                        ]}
                      />
                    </View>
                    <Text style={st.updateMeta} numberOfLines={1}>
                      {fmtGB(app.gameDownload.bytesDone)} / {fmtGB(app.gameDownload.bytesTotal)} · {app.gameDownload.doneCount}/{app.gameDownload.totalCount} file
                      {app.gameDownload.currentDetail ? ` · ${app.gameDownload.currentDetail}` : ''}
                    </Text>
                  </>
                ) : null}
                {app.gameDownload.error ? <Text style={st.updateError}>{app.gameDownload.error}</Text> : null}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {app.gameDownload.active ? (
                    <Button title="JEDA" small variant="soft" onPress={() => app.pauseGameDownload()} style={{ flex: 1 }} />
                  ) : app.gameDownload.paused || app.gameDownload.error ? (
                    <Button title="LANJUTKAN" small onPress={() => app.resumeGameDownload()} style={{ flex: 1.4 }} />
                  ) : (
                    <Button title="UPDATE SEKARANG" small onPress={doUpdate} loading={app.busy} style={{ flex: 1.4 }} />
                  )}
                  <Button title="STORE" small variant="ghost" onPress={() => router.push('/store' as any)} style={{ flex: 1 }} />
                </View>
              </View>
            </Reveal>
          ) : null}

          <View style={st.statGrid}>
            {metrics.map((m, i) => (
              <Reveal key={m.label} delay={80 + i * 45} from={12} style={st.statCell}>
                <StatTile label={m.label} value={m.value} sub={m.sub} tone={m.tone} />
              </Reveal>
            ))}
          </View>

          <Reveal delay={220}>
            <Section title="Kota & Sesi" meta={app.presence ? `${app.presence.online ?? 0} pemain` : undefined}>
              <Card style={{ gap: 0 }}>
                <Row label="Server API" value={s.apiBase.replace(/^https?:\/\//, '')} />
                <Row label="Resource host" value={s.resourceHost} />
                <Row label="Cuaca / waktu" value={app.city ? `${app.city.weather || 'CLEAR'} · ${Math.floor((app.city.time ?? 720) / 60)}:${String((app.city.time ?? 720) % 60).padStart(2, '0')}` : '—'} />
                <Row label="Telepon" value={app.play?.phoneNumber || app.play?.phone || qb?.phone || '—'} mono />
                <Row label="Life" value={app.life ? (app.life.alive === false || app.life.down ? 'Down' : 'Alive') : '—'} />
                <Row label="Health / Armor" value={app.life ? `${app.life.health ?? 100} / ${app.life.armor ?? 0}` : '—'} />
                <Row label="Mods / Lua" value={app.mods ? `${app.mods.count ?? app.mods.mods?.length ?? 0} item` : '—'} last />
              </Card>
            </Section>
          </Reveal>

          <Reveal delay={270}>
            <Section title="Menu">
              <Card style={st.menuCard}>
                {MENU.map((item, i) => (
                  <MenuRow key={item.href} {...item} last={i === MENU.length - 1} />
                ))}
              </Card>
            </Section>
          </Reveal>

          <Text style={st.footer}>ENGINE VPORT 5IVEIND · UI REACT NATIVE</Text>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

function PlayButton({
  label,
  subtitle,
  onPress,
  loading,
  disabled,
  style,
}: {
  label: string;
  subtitle: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const glow = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduce) {
      glow.setValue(0.5);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 1650, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0, duration: 1650, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [glow, reduce]);

  const pressIn = () => {
    if (reduce) return;
    Animated.spring(scale, { toValue: 0.97, useNativeDriver: true, speed: 32, bounciness: 0 }).start();
  };
  const pressOut = () => {
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 26, bounciness: 5 }).start();
  };

  const glowOpacity = glow.interpolate({ inputRange: [0, 1], outputRange: [0.2, 0.48] });
  const glowScale = glow.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1.025] });

  return (
    <View style={[st.playWrap, style]}>
      <Animated.View
        pointerEvents="none"
        style={[st.playGlow, { opacity: glowOpacity, transform: [{ scale: glowScale }] }]}
      />
      <Animated.View style={{ transform: [{ scale }] }}>
        <Pressable
          onPress={onPress}
          disabled={disabled || loading}
          onPressIn={pressIn}
          onPressOut={pressOut}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
          style={({ pressed }) => [st.playBtn, (disabled || loading) && { opacity: 0.55 }, pressed && { opacity: 0.88 }]}
        >
          {loading ? (
            <ActivityIndicator color="#031019" size="small" />
          ) : (
            <View style={st.playInner}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={st.playTitle} numberOfLines={1}>{label}</Text>
                <Text style={st.playSub} numberOfLines={1}>{subtitle}</Text>
              </View>
              <View style={st.playArrow}>
                <Text style={st.playArrowText}>›</Text>
              </View>
            </View>
          )}
        </Pressable>
      </Animated.View>
    </View>
  );
}

function StatTile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  tone: 'cyan' | 'green' | 'amber';
}) {
  const dotColor = tone === 'green' ? C.green : tone === 'amber' ? C.amber : C.cyan;
  const valueColor = tone === 'green' ? C.green : tone === 'amber' ? C.amber : C.text;
  return (
    <View style={st.stat}>
      <View style={st.statTop}>
        <View style={[st.statDot, { backgroundColor: dotColor }]} />
        <Text style={st.statLabel} numberOfLines={1}>{label}</Text>
      </View>
      <Text style={[st.statValue, { color: valueColor }]} numberOfLines={1}>{value}</Text>
      <Text style={st.statSub} numberOfLines={2}>{sub}</Text>
    </View>
  );
}

function MenuRow({ href, title, sub, index, last }: { href: string; title: string; sub: string; index: string; last?: boolean }) {
  return (
    <Link href={href as any} asChild>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        style={({ pressed }) => [st.menuRow, last && { borderBottomWidth: 0 }, pressed && st.menuRowPressed]}
      >
        <Text style={st.menuIndex}>{index}</Text>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={st.menuTitle}>{title}</Text>
          <Text style={st.menuSub} numberOfLines={1}>{sub}</Text>
        </View>
        <Text style={st.menuChevron}>›</Text>
      </Pressable>
    </Link>
  );
}

function fmtGB(bytes: unknown): string {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(2)} GB`;
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

const st = StyleSheet.create({
  updateCard: {
    backgroundColor: C.panel,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    padding: 14,
    gap: 9,
  },
  updateTitle: { color: C.text, fontSize: 12.5, fontWeight: '900', letterSpacing: 0.9, fontFamily: MONO, flexShrink: 1 },
  updateText: { color: C.muted, fontSize: 12.5, lineHeight: 18 },
  updateTrack: { height: 8, borderRadius: 99, backgroundColor: C.bg2, borderWidth: 1, borderColor: C.line2, overflow: 'hidden' },
  updateFill: { height: '100%', borderRadius: 99 },
  updateMeta: { color: C.muted, fontSize: 11, fontVariant: ['tabular-nums'] },
  updateError: { color: C.danger, fontSize: 11.5, fontWeight: '700' },
  wrap: { flex: 1, backgroundColor: C.bg },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 24 },
  loadingTitle: { color: C.text, fontSize: 20, fontWeight: '900', letterSpacing: -0.2 },
  loadingSub: { color: C.muted, fontSize: 13, textAlign: 'center' },

  topbar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  brandMark: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: C.cyan,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: C.cyan,
    shadowOpacity: 0.3,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  brandMarkText: { color: '#031019', fontSize: 19, fontWeight: '900', letterSpacing: -0.6 },
  kicker: { color: C.cyan, fontSize: 8.5, letterSpacing: 1.7, fontWeight: '800', fontFamily: MONO },
  brand: { color: C.text, fontSize: 25, fontWeight: '900', letterSpacing: -0.8, marginTop: -1 },
  statusBox: { alignItems: 'flex-end', gap: 4 },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  onlineText: { color: C.muted, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.7, fontFamily: MONO },
  versionText: { color: C.dim, fontSize: 10, fontWeight: '700' },

  scroll: { paddingHorizontal: 18, paddingBottom: 44, gap: 16 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.dangerDim,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,109,125,0.38)',
    borderRadius: 13,
    paddingVertical: 11,
    paddingRight: 12,
    gap: 9,
    overflow: 'hidden',
  },
  errorBar: { width: 3, alignSelf: 'stretch', backgroundColor: C.danger, marginLeft: 0 },
  errorText: { color: C.danger, fontSize: 12.5, fontWeight: '700', flex: 1, lineHeight: 17 },
  errorClose: { color: C.danger, fontSize: 19, fontWeight: '300' },

  hero: {
    backgroundColor: C.panel,
    borderRadius: 22,
    padding: 17,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(164,204,255,0.16)',
    gap: 14,
    shadowColor: '#000',
    shadowOpacity: 0.26,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatarWrap: {
    width: 50,
    height: 50,
    borderRadius: 15,
    backgroundColor: C.cyanDim,
    borderWidth: 1,
    borderColor: C.cyanLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImg: { width: 50, height: 50, borderRadius: 15 },
  avatarText: { color: C.cyan, fontWeight: '900', fontSize: 18 },
  dot: { position: 'absolute', right: -2, bottom: -2, width: 13, height: 13, borderRadius: 99, borderWidth: 2, borderColor: C.panel },
  heroTitle: { color: C.text, fontSize: 21, fontWeight: '900', letterSpacing: -0.4 },
  heroSub: { color: C.muted, fontSize: 12.5, lineHeight: 18, marginTop: 2 },
  welcome: {
    backgroundColor: C.bg2,
    borderRadius: 12,
    borderLeftWidth: 2,
    borderLeftColor: C.cyan,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 3,
  },
  welcomeTitle: { color: C.cyan, fontSize: 11.5, fontWeight: '800', letterSpacing: 0.3 },
  welcomeText: { color: C.text, fontSize: 12.5, lineHeight: 18 },
  actions: { flexDirection: 'row', gap: 9 },

  playWrap: { position: 'relative' },
  playGlow: {
    position: 'absolute',
    top: 1,
    left: 2,
    right: 2,
    bottom: -1,
    borderRadius: 16,
    backgroundColor: C.cyan,
    shadowColor: C.cyan,
    shadowOpacity: 0.65,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  playBtn: {
    minHeight: 58,
    borderRadius: 15,
    backgroundColor: C.cyan,
    borderWidth: 1,
    borderColor: C.cyan,
    paddingHorizontal: 14,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  playInner: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  playTitle: { color: '#031019', fontSize: 16, fontWeight: '900', letterSpacing: 0.8 },
  playSub: { color: 'rgba(3,16,25,0.66)', fontSize: 10.5, fontWeight: '700', marginTop: 2 },
  playArrow: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(3,16,25,0.14)', alignItems: 'center', justifyContent: 'center' },
  playArrowText: { color: '#031019', fontSize: 23, fontWeight: '700', marginTop: -2 },

  quickRow: { flexDirection: 'row', alignItems: 'center', gap: 16, flexWrap: 'wrap' },
  quickBtn: { paddingVertical: 4 },
  quickText: { color: C.muted, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.65 },
  setupHint: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.bg2,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    gap: 10,
  },
  setupHintText: { color: C.cyan, fontSize: 12.5, fontWeight: '700', flex: 1, lineHeight: 18 },
  arrow: { color: C.cyan, fontSize: 21, marginTop: -1 },
  sessionRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  sessionDot: { width: 4, height: 4, borderRadius: 99 },
  sessionLine: { color: C.dim, fontSize: 10.5, fontWeight: '600', flex: 1 },

  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statCell: { width: '48%', flexGrow: 1 },
  stat: {
    minHeight: 102,
    backgroundColor: C.panel,
    borderRadius: 16,
    padding: 13,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line2,
    gap: 5,
  },
  statTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statDot: { width: 4, height: 4, borderRadius: 99 },
  statLabel: { color: C.muted, fontSize: 9.5, fontWeight: '800', letterSpacing: 1.2, fontFamily: MONO, flexShrink: 1 },
  statValue: { color: C.text, fontSize: 19, fontWeight: '900', letterSpacing: -0.4, marginTop: 1 },
  statSub: { color: C.muted, fontSize: 11.5, lineHeight: 16 },

  menuCard: { padding: 0, gap: 0, overflow: 'hidden' },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 15,
    paddingVertical: 13,
    minHeight: 66,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.line,
  },
  menuRowPressed: { backgroundColor: 'rgba(111,227,255,0.065)' },
  menuIndex: { color: C.cyan, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, fontFamily: MONO, width: 23 },
  menuTitle: { color: C.text, fontSize: 15, fontWeight: '800', letterSpacing: -0.1 },
  menuSub: { color: C.muted, fontSize: 12, lineHeight: 16, marginTop: 2 },
  menuChevron: { color: C.dim, fontSize: 22, fontWeight: '400', width: 18, textAlign: 'center', marginTop: -2 },

  footer: { color: C.dim, fontSize: 9.5, textAlign: 'center', marginTop: 4, letterSpacing: 0.9, fontFamily: MONO },
});
