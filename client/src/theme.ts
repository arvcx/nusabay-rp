import { Platform } from 'react-native';

export const C = {
  bg: '#050a11',
  bg2: '#0a1320',
  panel: '#0d1828',
  panel2: '#122135',
  panelHi: '#16293f',
  line: 'rgba(164,204,255,0.10)',
  line2: 'rgba(164,204,255,0.18)',
  text: '#f2f7ff',
  muted: '#9db0c9',
  dim: '#6a7d96',
  cyan: '#6fe3ff',
  cyanSoft: '#b5f1ff',
  cyanDim: 'rgba(111,227,255,0.10)',
  cyanLine: 'rgba(111,227,255,0.42)',
  cyanGlow: 'rgba(111,227,255,0.22)',
  green: '#43e6a5',
  greenDim: 'rgba(67,230,165,0.12)',
  amber: '#ffc06b',
  amberDim: 'rgba(255,192,107,0.12)',
  danger: '#ff6d7d',
  dangerDim: 'rgba(255,109,125,0.12)',
  violet: '#b19cff',
  violetDim: 'rgba(177,156,255,0.12)',
  black: '#03070d',
};

export const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });
