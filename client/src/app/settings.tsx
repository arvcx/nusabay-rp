import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Easing, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LoadingLogo } from '../components/LoadingLogo';
import {
  ASPECT_RATIOS,
  FPS_LIMITS,
  MEMORY_PROFILES,
  MSAA,
  POPULATION,
  POST_FX,
  QUALITY,
  RESOLUTIONS,
  SHADOW_QUALITY,
  SOFT_SHADOWS,
  VOICE_RANGES,
  type Renderer,
  type Settings,
  type ToggleMode,
} from '../settings';
import { useApp } from '../store';
import { C } from '../theme';
import { Badge, Button, Card, Choice, ChipGroup, EmptyState, Field, Reveal, Screen, Section, Segmented, SelectRow, Toggle, useReducedMotion } from '../ui';

type Tab = 'akun' | 'tampilan' | 'grafis' | 'kontrol' | 'sesi' | 'ini';

export default function SettingsScreen() {
  const app = useApp();
  const s = app.settings;
  const [tab, setTab] = useState<Tab>('akun');
  if (!s) {
    return (
      <View style={st.wrap}>
        <View style={st.loading}>
          <LoadingLogo size={104} />
          <Text style={st.loadingTitle}>Memuat Pengaturan</Text>
          <Text style={st.loadingSub}>Menyiapkan konfigurasi NusaBay...</Text>
        </View>
      </View>
    );
  }

  const upd = (patch: Partial<Settings>) => app.updateSettings({ ...s, ...patch });

  const save = async () => {
    await app.updateSettings(s);
    Alert.alert('Tersimpan', 'Pengaturan masuk ke client + macport.ini/settings.xml engine.');
  };
  const reset = async () => {
    Alert.alert('Reset pengaturan?', 'Semua nilai kembali ke bawaan NusaBay.', [
      { text: 'Batal', style: 'cancel' },
      { text: 'Reset', style: 'destructive', onPress: () => app.resetSettings() },
    ]);
  };

  const tabs: { key: Tab; label: string }[] = [
    { key: 'akun', label: 'Akun' },
    { key: 'tampilan', label: 'Tampilan' },
    { key: 'grafis', label: 'Grafis' },
    { key: 'kontrol', label: 'Kontrol' },
    { key: 'sesi', label: 'Sesi' },
    { key: 'ini', label: 'INI' },
  ];

  const tabHeader = (
    <View style={st.tabsBar}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.tabsContent}>
        {tabs.map((t) => (
          <Pressable
            key={t.key}
            onPress={() => setTab(t.key)}
            style={({ pressed }) => [st.tab, tab === t.key && st.tabOn, pressed && { opacity: 0.7 }]}
            accessibilityRole="button"
            accessibilityState={{ selected: tab === t.key }}
          >
            <Text style={[st.tabText, tab === t.key && st.tabTextOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );

  return (
    <Screen header={tabHeader} contentStyle={{ paddingTop: 14 }}>
      <Reveal key={tab} from={8} duration={200} style={{ gap: 14 }}>
      {tab === 'akun' ? (
        <>
          <Section title="Discord Login" meta={app.effectiveDiscordClientId ? 'AKTIF' : 'BELUM DIISI'}>
            <Card>
              <View style={st.infoRow}>
                <Badge text={app.effectiveDiscordClientId ? 'DISCORD SIAP' : 'LOGIN SERVER'} tone={app.effectiveDiscordClientId ? 'green' : 'amber'} />
                {app.discordConfig?.configured ? <Badge text="CONFIG SERVER" tone="violet" /> : null}
                <Badge text={app.token ? 'TERHUBUNG' : 'BELUM LOGIN'} tone={app.token ? 'cyan' : 'muted'} />
              </View>
              <Field
                label="Discord Client ID (Application ID)"
                value={s.discordClientId}
                onChangeText={(v) => upd({ discordClientId: v.trim() })}
                placeholder={app.discordConfig?.clientId || 'contoh: 123456789012345678'}
                keyboardType="number-pad"
                hint="Ambil di Discord Developer Portal → OAuth2 → Client ID. Bisa juga diisi dari server (discord.json). Login kota wajib Discord + role warga."
              />
              <Field
                label="Redirect URI"
                value={s.discordRedirectUri}
                onChangeText={(v) => upd({ discordRedirectUri: v.trim() })}
                placeholder={app.discordConfig?.redirectUri || 'https://nusabayrp.growtopia.loc.cc/cb'}
                hint="Daftarkan URL ini di Discord Developer Portal → OAuth2 → Redirects. App menangkap callback nusabay://oauth setelah redirect dari /cb."
              />
              <Field
                label="Discord Guild ID (opsional)"
                value={s.discordGuildId}
                onChangeText={(v) => upd({ discordGuildId: v.trim() })}
                placeholder={app.discordConfig?.guildId || '1561291084942942280'}
                keyboardType="number-pad"
                hint={`Wajib join ${app.effectiveDiscordInvite} dan punya role ${app.discordConfig?.roleName || 'warga'}.`}
              />
              <Field
                label="Invite Discord (opsional)"
                value={s.discordInviteUrl}
                onChangeText={(v) => upd({ discordInviteUrl: v.trim() })}
                placeholder={app.effectiveDiscordInvite || 'https://discord.gg/hkQ7gGzcyA'}
              />
              <View style={st.rowGap}>
                <Button
                  title="LOGIN DISCORD"
                  onPress={app.loginWithDiscord}
                  loading={app.busy}
                  style={{ flex: 1 }}
                />
              </View>
              <Button
                title="BUKA DISCORD NUSABAY"
                variant="soft"
                small
                onPress={() => Linking.openURL(app.effectiveDiscordInvite).catch(() => {})}
              />
            </Card>
          </Section>

          <Section title="Server & Identitas">
            <Card>
              <Field label="API Base URL" value={s.apiBase} onChangeText={(v) => upd({ apiBase: v.trim() })} placeholder="https://nusabayrp.growtopia.loc.cc" />
              <Field label="Server Host" value={s.serverHost} onChangeText={(v) => upd({ serverHost: v.trim() })} />
              <Field label="Resource Host" value={s.resourceHost} onChangeText={(v) => upd({ resourceHost: v.trim(), serverHost: v.trim() })} />
              <Field label="Nama Pemain / Karakter" value={s.playerName} onChangeText={(v) => upd({ playerName: v })} autoCapitalize="words" />
            </Card>
          </Section>

          <Section title="Akun Aktif">
            <Card style={{ gap: 0 }}>
              <KV k="Nama" v={app.accountName || app.profile?.displayName || '—'} />
              <KV k="Discord ID" v={app.profile?.discord || '—'} />
              <KV k="Username" v={app.profile?.username || '—'} />
              <KV k="Membership" v={`${app.membership?.status || app.profile?.membership || '—'}${app.membership?.tier ? ` · ${app.membership.tier}` : ''}`} />
              <KV k="Token" v={app.token ? `${app.token.slice(0, 10)}...` : '—'} last />
            </Card>
          </Section>
        </>
      ) : null}

      {tab === 'tampilan' ? (
        <>
          <Section title="Renderer">
            <Card>
              {(['metal', 'metal4', 'dxmt'] as Renderer[]).map((r) => (
                <Choice
                  key={r}
                  label={r === 'metal' ? 'Metal 3' : r === 'metal4' ? 'Metal 4 (BETA)' : 'DXMT'}
                  sub={
                    r === 'metal'
                      ? 'Renderer bawaan, paling cepat saat ini'
                      : r === 'metal4'
                        ? 'Butuh iOS/Metal 4 yang lebih baru'
                        : 'Renderer versi sebelumnya / DirectX'
                  }
                  active={s.renderer === r}
                  onPress={() => upd({ renderer: r })}
                />
              ))}
              <Toggle label="MetalFX Upscaling" sub="Perbesar + tajamkan gambar, ±100 MB memori" value={s.metalFX} onValueChange={(v) => upd({ metalFX: v })} />
              <SelectRow label="Skala MetalFX" value={`${s.metalFXFactor}x`} options={['1.25x', '1.5x', '2x']} onChange={(v) => upd({ metalFXFactor: parseFloat(v) || 1.5 })} />
              <Toggle label="Upscaling (manual)" sub="Aktifkan upscaler di bawah" value={s.upscaling} onValueChange={(v) => upd({ upscaling: v })} />
              <Segmented
                options={[
                  { label: 'Sharpen', value: 'sharpen' },
                  { label: 'MetalFX', value: 'metalfx' },
                ]}
                value={s.upscaler}
                onChange={(v) => upd({ upscaler: v })}
              />
              <SelectRow label="Skala upscaling" value={`${s.upscaleFactor}x`} options={['1.25x', '1.5x', '2x']} onChange={(v) => upd({ upscaleFactor: parseFloat(v) || 1.5 })} />
              <Text style={st.label}>Versi DirectX</Text>
              <Segmented
                options={[
                  { label: 'DirectX 11', value: 11 as 10 | 11 },
                  { label: 'DirectX 10', value: 10 as 10 | 11 },
                ]}
                value={s.directX}
                onChange={(v) => upd({ directX: v })}
              />
            </Card>
          </Section>

          <Section title="Layar">
            <Card>
              <SelectRow label="Resolusi" value={s.resolution} options={RESOLUTIONS} onChange={(v) => upd({ resolution: v })} />
              <SelectRow label="Rasio aspek" value={s.aspectRatio} options={ASPECT_RATIOS} onChange={(v) => upd({ aspectRatio: v })} />
              <Text style={st.label}>Mode layar</Text>
              <Segmented
                options={[
                  { label: 'Fullscreen', value: 'fullscreen' as const },
                  { label: 'Windowed', value: 'windowed' as const },
                  { label: 'Borderless', value: 'borderless' as const },
                ]}
                value={s.screenType}
                onChange={(v) => upd({ screenType: v })}
              />
              <Text style={st.label}>Mode potret</Text>
              <Segmented
                options={[
                  { label: 'Auto', value: 0 as const },
                  { label: 'Layar penuh', value: 1 as const },
                  { label: 'Layar ganda', value: 2 as const },
                ]}
                value={s.verticalMode}
                onChange={(v) => upd({ verticalMode: v })}
              />
              <Field label="Frame Scaling" value={s.frameScaling} onChangeText={(v) => upd({ frameScaling: v })} keyboardType="decimal-pad" hint="1.0 = native, di atas 1 lebih berat." />
            </Card>
          </Section>

          <Section title="Performa">
            <Card>
              <Text style={st.label}>Batas FPS</Text>
              <ChipGroup options={FPS_LIMITS} value={s.fpsLimit} onChange={(v) => upd({ fpsLimit: v })} />
              <Text style={st.label}>VSync</Text>
              <Segmented
                options={[
                  { label: 'Off', value: 'off' as ToggleMode },
                  { label: 'On 60', value: 'on' as ToggleMode },
                  { label: 'Half 30', value: 'half' as ToggleMode },
                ]}
                value={s.vsync}
                onChange={(v) => upd({ vsync: v })}
              />
              <Toggle label="FPS Counter" sub="FPS, memori, suhu, daya di pojok kanan atas" value={s.fpsCounter} onValueChange={(v) => upd({ fpsCounter: v })} />
              <Toggle label="Metal Performance HUD" sub="Overlay performa GPU Apple" value={s.metalHud} onValueChange={(v) => upd({ metalHud: v })} />
              <Toggle label="Lower FPS When Hot" sub="Turun ke 40/30 FPS saat panas" value={s.lowerFpsWhenHot} onValueChange={(v) => upd({ lowerFpsWhenHot: v })} />
              <Toggle label="Detailed Logging" sub="Catat statistik frame untuk debug" value={s.detailedLogging} onValueChange={(v) => upd({ detailedLogging: v })} />
              <SelectRow label="Profil memori rendah" value={s.lowMemory} options={['auto', 'off', '4gb', '2gb']} onChange={(v) => upd({ lowMemory: v as Settings['lowMemory'] })} />
              <SelectRow label="Texture Cache" value={s.textureCache} options={MEMORY_PROFILES} onChange={(v) => upd({ textureCache: v })} />
              <SelectRow label="Streaming Memory" value={s.streamingMemory} options={['Full', 'Normal', 'Low']} onChange={(v) => upd({ streamingMemory: v })} />
              <Toggle label="Ignore Suggested Limits" value={s.ignoreSuggestedLimits} onValueChange={(v) => upd({ ignoreSuggestedLimits: v })} />
              <Toggle label="Pause saat beralih aplikasi" value={s.pauseOnFocusLoss} onValueChange={(v) => upd({ pauseOnFocusLoss: v })} />
            </Card>
          </Section>
        </>
      ) : null}

      {tab === 'grafis' ? (
        <>
          <Section title="Kualitas">
            <Card>
              <SelectRow label="Texture Quality" value={s.textureQuality} options={QUALITY} onChange={(v) => upd({ textureQuality: v })} />
              <SelectRow label="Shader Quality" value={s.shaderQuality} options={QUALITY} onChange={(v) => upd({ shaderQuality: v })} />
              <SelectRow label="Shadow Quality" value={s.shadowQuality} options={SHADOW_QUALITY} onChange={(v) => upd({ shadowQuality: v })} />
              <SelectRow label="Soft Shadows" value={s.softShadows} options={SOFT_SHADOWS} onChange={(v) => upd({ softShadows: v })} />
              <SelectRow label="Reflection Quality" value={s.reflectionQuality} options={SHADOW_QUALITY} onChange={(v) => upd({ reflectionQuality: v })} />
              <SelectRow label="Reflection MSAA" value={s.reflectionMsaa} options={MSAA} onChange={(v) => upd({ reflectionMsaa: v })} />
              <SelectRow label="Water Quality" value={s.waterQuality} options={QUALITY} onChange={(v) => upd({ waterQuality: v })} />
              <SelectRow label="Particles Quality" value={s.particlesQuality} options={QUALITY} onChange={(v) => upd({ particlesQuality: v })} />
              <SelectRow label="Grass Quality" value={s.grassQuality} options={SHADOW_QUALITY} onChange={(v) => upd({ grassQuality: v })} />
              <SelectRow label="Post FX" value={s.postFx} options={POST_FX} onChange={(v) => upd({ postFx: v })} />
              <SelectRow label="Motion Blur" value={s.motionBlur} options={['Off', 'Min', 'Low', 'Medium', 'High', 'Very High', 'Ultra']} onChange={(v) => upd({ motionBlur: v })} />
              <SelectRow label="MSAA" value={s.msaa} options={MSAA} onChange={(v) => upd({ msaa: v })} />
            </Card>
          </Section>

          <Section title="Detail & Populasi">
            <Card>
              <SelectRow label="Population Density" value={s.populationDensity} options={POPULATION} onChange={(v) => upd({ populationDensity: v })} />
              <SelectRow label="Population Variety" value={s.populationVariety} options={POPULATION} onChange={(v) => upd({ populationVariety: v })} />
              <SelectRow label="Distance Scaling" value={s.distanceScaling} options={['0%', '25%', '50%', '75%', '100%', '125%']} onChange={(v) => upd({ distanceScaling: v })} />
              <SelectRow label="Extended Distance Scaling" value={s.extendedDistanceScaling} options={['0%', '25%', '50%', '75%', '100%']} onChange={(v) => upd({ extendedDistanceScaling: v })} />
              <SelectRow label="Detail Distance" value={s.detailDistance} options={['0%', '25%', '50%', '75%', '100%']} onChange={(v) => upd({ detailDistance: v })} />
              <SelectRow label="Ped Detail Distance" value={s.pedDetailDistance} options={['0%', '25%', '50%', '75%', '100%']} onChange={(v) => upd({ pedDetailDistance: v })} />
              <SelectRow label="Vehicle Detail Distance" value={s.vehicleDetailDistance} options={['0%', '25%', '50%', '75%', '100%']} onChange={(v) => upd({ vehicleDetailDistance: v })} />
              <SelectRow label="Draw Distance" value={s.drawDistance} options={['0%', '25%', '50%', '75%', '100%']} onChange={(v) => upd({ drawDistance: v })} />
              <Toggle label="TAA" sub="Anti-aliasing temporal" value={s.taa} onValueChange={(v) => upd({ taa: v })} />
              <Toggle label="FXAA" sub="Menghaluskan tepi cepat" value={s.fxaa} onValueChange={(v) => upd({ fxaa: v })} />
              <Toggle label="Anisotropic Filtering" value={s.anisotropic} onValueChange={(v) => upd({ anisotropic: v })} />
              <Toggle label="Tessellation" sub="DX11 / DXMT" value={s.tessellation} onValueChange={(v) => upd({ tessellation: v })} />
              <Toggle label="Ambient Occlusion" value={s.ao} onValueChange={(v) => upd({ ao: v })} />
              <Toggle label="Long Shadows" value={s.longShadows} onValueChange={(v) => upd({ longShadows: v })} />
              <Toggle label="High Resolution Shadows" value={s.highResShadows} onValueChange={(v) => upd({ highResShadows: v })} />
              <Toggle label="High Detail Streaming While Flying" value={s.highDetailFlying} onValueChange={(v) => upd({ highDetailFlying: v })} />
              <Toggle label="Depth of Field" value={s.dof} onValueChange={(v) => upd({ dof: v })} />
              <Toggle label="Volumetric Light Fog" value={s.volumetricFog} onValueChange={(v) => upd({ volumetricFog: v })} />
              <Toggle label="Particle Shadows" value={s.particleShadows} onValueChange={(v) => upd({ particleShadows: v })} />
              <Toggle label="Shadows of Small Objects" value={s.smallObjectShadows} onValueChange={(v) => upd({ smallObjectShadows: v })} />
              <Toggle label="Reflection Blur" value={s.reflectionBlur} onValueChange={(v) => upd({ reflectionBlur: v })} />
            </Card>
          </Section>
        </>
      ) : null}

      {tab === 'kontrol' ? (
        <>
          <Section title="HUD & Sentuh">
            <Card>
              <Toggle
                label="Touch Controls Overlay"
                sub="Overlay GTA-style + PTT voice terpisah (buka menu Touch Controls)"
                value={s.touchControlsEnabled}
                onValueChange={(v) => upd({ touchControlsEnabled: v })}
              />
              <SliderRow label="Sensitivitas kamera sentuh" value={s.touchLookSensitivity} min={0} max={100} step={5} onChange={(v) => upd({ touchLookSensitivity: v })} />
              <SliderRow label="Opasitas kontrol sentuh" value={s.touchOpacity} min={0} max={100} step={5} onChange={(v) => upd({ touchOpacity: v })} />
              <SliderRow label="First Person Aim FOV" value={s.fpsAimFov} min={30} max={80} step={5} onChange={(v) => upd({ fpsAimFov: v })} />
              <Text style={st.label}>Kemudi kendaraan</Text>
              <Segmented
                options={[
                  { label: 'Stick', value: 'stick' as const },
                  { label: 'Panah', value: 'arrows' as const },
                ]}
                value={s.steering}
                onChange={(v) => upd({ steering: v })}
              />
              <Text style={st.label}>Sprint</Text>
              <Segmented
                options={[
                  { label: 'Tahan', value: 'hold' as const },
                  { label: 'Toggle', value: 'toggle' as const },
                  { label: 'Auto', value: 'auto' as const },
                ]}
                value={s.sprintMode}
                onChange={(v) => upd({ sprintMode: v })}
              />
              <Toggle label="Static Joystick" value={s.staticJoystick} onValueChange={(v) => upd({ staticJoystick: v })} />
              <Toggle label="Gyroscope Steering" value={s.gyroSteering} onValueChange={(v) => upd({ gyroSteering: v })} />
              <Toggle label="Aim by Sliding Shoot" value={s.slideToAim} onValueChange={(v) => upd({ slideToAim: v })} />
              <Toggle label="Vibration Without Controller" value={s.vibration} onValueChange={(v) => upd({ vibration: v })} />
              <Toggle label="Minimap Top Left" value={s.minimapTopLeft} onValueChange={(v) => upd({ minimapTopLeft: v })} />
              <Toggle label="Minimap 3D Buildings" value={s.minimap3D} onValueChange={(v) => upd({ minimap3D: v })} />
              <Toggle label="Minimap Lane Lines & Haze" value={s.minimapLanes} onValueChange={(v) => upd({ minimapLanes: v })} />
              <Toggle label="Cutscene Black Bars" value={s.cutsceneBars} onValueChange={(v) => upd({ cutsceneBars: v })} />
              <Toggle label="Cutscene Depth of Field" value={s.cutsceneDof} onValueChange={(v) => upd({ cutsceneDof: v })} />
              <Toggle label="Hide Touch Button Labels" value={s.touchHideTags} onValueChange={(v) => upd({ touchHideTags: v })} />
              <Toggle label="Xbox Button Prompts" value={s.xboxPrompts} onValueChange={(v) => upd({ xboxPrompts: v })} />
              <Toggle label="RDR2-style Movement" value={s.rdr2Movement} onValueChange={(v) => upd({ rdr2Movement: v })} />
              <Toggle label="Weapon Wheel Vignette" value={s.weaponWheelVignette} onValueChange={(v) => upd({ weaponWheelVignette: v })} />
            </Card>
          </Section>

          <Section title="Audio & Voice">
            <Card>
              <Text style={st.label}>Musik dari aplikasi lain</Text>
              <Segmented
                options={[
                  { label: 'Putar bersama', value: 'play' as const },
                  { label: 'Hentikan', value: 'stop' as const },
                ]}
                value={s.otherAppMusic}
                onChange={(v) => upd({ otherAppMusic: v })}
              />
              <Toggle label="Voice Chat" sub="Talk di sesi, tidak merekam" value={s.voiceChat} onValueChange={(v) => upd({ voiceChat: v })} />
              <Text style={st.label}>Mode bicara</Text>
              <Segmented
                options={[
                  { label: 'Tahan', value: 'hold' as const },
                  { label: 'Tekan toggle', value: 'toggle' as const },
                ]}
                value={s.voiceTalkMode}
                onChange={(v) => upd({ voiceTalkMode: v })}
              />
              <Text style={st.label}>Jangkauan suara</Text>
              <ChipGroup options={VOICE_RANGES} value={s.voiceRange} onChange={(v) => upd({ voiceRange: v })} />
            </Card>
          </Section>
        </>
      ) : null}

      {tab === 'sesi' ? (
        <>
          <Section title="Server Komunitas / P2P">
            <Card>
              <Toggle
                label="Gunakan Community Server"
                sub="Tampilkan sesi host + bantu koneksi antar jaringan"
                value={s.useCommunityServer}
                onValueChange={(v) => upd({ useCommunityServer: v })}
              />
              <Field
                label="Alamat server komunitas"
                value={s.communityServer}
                onChangeText={(v) => upd({ communityServer: v.trim() })}
                placeholder="203.0.113.7:7788"
                hint="Alamat:port seperti yang ditampilkan server. Kosongkan untuk mode DHT."
              />
              <Field label="Server Password" value={s.serverPassword} onChangeText={(v) => upd({ serverPassword: v })} placeholder="Kosong jika tidak ada" secureTextEntry />
              <Field label="Session Password" value={s.sessionPassword} onChangeText={(v) => upd({ sessionPassword: v })} placeholder="Password sesi milikmu" secureTextEntry />
              <Toggle label="List Hosted Sessions" value={s.listHostedSessions} onValueChange={(v) => upd({ listHostedSessions: v })} />
            </Card>
          </Section>
          <Section title="Quick Play">
            <Card>
              <Text style={st.help}>
                Tekan MAIN di Beranda untuk sync resource, membuat sesi (/play), lalu mengirim data sesi ke engine 5IVEIND.
                Pengaturan di tab ini ditulis ke macport.ini dan settings.xml.
              </Text>
              <Button title="INSTALL / UPDATE RESOURCE" onPress={() => app.installResources(true)} loading={app.busy} />
              {app.resourceProgress ? <Text style={st.progress}>{app.resourceProgress}</Text> : null}
            </Card>
          </Section>
        </>
      ) : null}

      {tab === 'ini' ? (
        <>
          <Section title="macport.ini (preview)" meta={`${(app.ini || '').split('\n').length} baris`}>
            {app.ini ? (
              <View style={st.code}><Text selectable style={st.codeText}>{app.ini}</Text></View>
            ) : (
              <Card><EmptyState title="Preview belum tersedia" body="INI akan muncul setelah konfigurasi engine dimuat." /></Card>
            )}
          </Section>
          <Section title="settings.xml (preview)" meta={`${(app.xml || '').split('\n').length} baris`}>
            {app.xml ? (
              <View style={st.code}><Text selectable style={st.codeText}>{app.xml}</Text></View>
            ) : (
              <Card><EmptyState title="Preview belum tersedia" body="settings.xml akan muncul setelah konfigurasi engine dimuat." /></Card>
            )}
          </Section>
        </>
      ) : null}
      </Reveal>

      <View style={st.footer}>
        <Text style={st.footerHint}>Tekan SIMPAN untuk menerapkan perubahan ke client, macport.ini, dan settings.xml.</Text>
        <View style={st.footerActions}>
          <Button title="SIMPAN" onPress={save} style={{ flex: 2 }} />
          <Button title="RESET" variant="ghost" onPress={reset} style={{ flex: 1 }} />
        </View>
      </View>
    </Screen>
  );
}

function KV({ k, v, last }: { k: string; v: string; last?: boolean }) {
  return (
    <View style={[st.kv, last && { borderBottomWidth: 0 }]}>
      <Text style={st.kvKey}>{k}</Text>
      <Text style={st.kvVal} numberOfLines={1}>{v}</Text>
    </View>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  const span = max - min || 1;
  const pct = Math.max(0, Math.min(100, ((value - min) / span) * 100));
  const atMin = value <= min;
  const atMax = value >= max;
  const reduce = useReducedMotion();
  const fill = useRef(new Animated.Value(pct)).current;
  useEffect(() => {
    if (reduce) {
      fill.setValue(pct);
      return;
    }
    Animated.timing(fill, { toValue: pct, duration: 150, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [fill, pct, reduce]);
  const scaleX = fill.interpolate({ inputRange: [0, 100], outputRange: [0, 1] });
  return (
    <View style={st.sliderRow}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={st.sliderLabel}>{label}</Text>
        <Text style={st.sliderValue}>{value}</Text>
      </View>
      <View style={st.sliderBtns}>
        <Pressable
          onPress={() => onChange(Math.max(min, value - step))}
          disabled={atMin}
          style={({ pressed }) => [st.sliderBtn, atMin && st.sliderBtnDisabled, pressed && { opacity: 0.65 }]}
          accessibilityRole="button"
          accessibilityLabel={`Kurangi ${label}`}
        >
          <Text style={st.sliderBtnText}>−</Text>
        </Pressable>
        <View style={st.sliderTrack}>
          <Animated.View style={[st.sliderFill, { transform: [{ scaleX }] }]} />
        </View>
        <Pressable
          onPress={() => onChange(Math.min(max, value + step))}
          disabled={atMax}
          style={({ pressed }) => [st.sliderBtn, atMax && st.sliderBtnDisabled, pressed && { opacity: 0.65 }]}
          accessibilityRole="button"
          accessibilityLabel={`Tambah ${label}`}
        >
          <Text style={st.sliderBtnText}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: C.bg },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 24 },
  loadingTitle: { color: C.text, fontSize: 20, fontWeight: '900', letterSpacing: -0.2 },
  loadingSub: { color: C.muted, fontSize: 13, textAlign: 'center' },
  tabsBar: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, backgroundColor: C.bg, paddingTop: 2 },
  tabsContent: { paddingHorizontal: 16, paddingBottom: 11, gap: 8, alignItems: 'center' },
  tab: {
    paddingHorizontal: 14,
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
  },
  tabOn: { borderColor: C.cyanLine, backgroundColor: C.cyanDim },
  tabText: { color: C.muted, fontSize: 11.5, fontWeight: '700' },
  tabTextOn: { color: C.cyan, fontWeight: '800' },
  infoRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  rowGap: { flexDirection: 'row', gap: 9 },
  label: { color: C.muted, fontSize: 11.5, fontWeight: '700', marginTop: 6, letterSpacing: 0.2 },
  sliderLabel: { color: C.text, fontSize: 14.5, fontWeight: '800' },
  help: { color: C.muted, fontSize: 12.5, lineHeight: 19 },
  progress: { color: C.cyan, fontSize: 12.5, fontWeight: '700' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line, gap: 10, minHeight: 40 },
  kvKey: { color: C.muted, fontSize: 13 },
  kvVal: { color: C.text, fontSize: 13, fontWeight: '700', flexShrink: 1, textAlign: 'right' },
  code: { backgroundColor: C.black, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 14 },
  codeText: { color: '#b9eaff', fontFamily: 'Courier', fontSize: 11.5, lineHeight: 17 },
  footer: { gap: 9, marginTop: 6 },
  footerHint: { color: C.dim, fontSize: 11, lineHeight: 16, textAlign: 'center' },
  footerActions: { flexDirection: 'row', gap: 10 },
  sliderRow: { gap: 9, paddingVertical: 5 },
  sliderValue: { color: C.cyan, fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  sliderBtns: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  sliderBtn: {
    width: 38,
    height: 38,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: C.panel2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sliderBtnDisabled: { opacity: 0.32 },
  sliderBtnText: { color: C.text, fontSize: 19, fontWeight: '600', marginTop: -1 },
  sliderTrack: { flex: 1, height: 8, borderRadius: 99, backgroundColor: C.bg2, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  sliderFill: { height: 8, backgroundColor: C.cyan, width: '100%', transformOrigin: 'left' },
});
