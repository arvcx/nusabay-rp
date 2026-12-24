import type { StyleProp, ViewStyle } from 'react-native';

export type ControlMode = 'foot' | 'vehicle' | 'bicycle';

export type Gait = 'idle' | 'walk' | 'run' | 'sprint' | 'sneak' | 'swim' | 'drive';

export type MoveVector = {
  x: number;
  y: number;
  magnitude: number;
  gait: Gait;
  steering?: number;
};

export type TouchControlContext = {
  inVehicle?: boolean;
  vehicleType?: 'car' | 'bicycle';
  onBicycle?: boolean;
  inWater?: boolean;
  canInteract?: boolean;
  nearVehicle?: boolean;
  hasWeapon?: boolean;
  canAim?: boolean;
  canShoot?: boolean;
  canDriveBy?: boolean;
  weaponName?: string;
  targets?: string[];
  targetName?: string;
};

export type TouchControlAction =
  | { type: 'jump' }
  | { type: 'bunnyHop' }
  | { type: 'crouch'; value: boolean }
  | { type: 'sprint'; active: boolean; source: 'hold' | 'tap' }
  | { type: 'attack'; firing: boolean }
  | { type: 'aim'; active: boolean; steady: boolean }
  | { type: 'lock'; active: boolean; target?: string }
  | { type: 'interact' }
  | { type: 'weapon'; direction: 'prev' | 'next' }
  | { type: 'roll'; direction: 'left' | 'right' }
  | { type: 'target'; direction: 'left' | 'right'; target: string }
  | { type: 'manualAim'; dx: number; dy: number }
  | { type: 'swim' }
  | { type: 'climbOut' }
  | { type: 'gas'; active: boolean }
  | { type: 'brake'; active: boolean }
  | { type: 'handbrake'; active: boolean }
  | { type: 'drift'; active: boolean; steering: number }
  | { type: 'horn'; active: boolean }
  | { type: 'radio' }
  | { type: 'driveBy'; direction: 'left' | 'right'; firing: boolean }
  | { type: 'pedal'; power: number };

export type TouchControlState = {
  mode: ControlMode;
  crouched: boolean;
  aiming: boolean;
  lockedOn: boolean;
  firing: boolean;
  sprinting: boolean;
  moving: boolean;
  gait: Gait;
  accuracy: 'normal' | 'high';
  steadyAim: boolean;
  sneaking: boolean;
  handbrake: boolean;
  drifting: boolean;
  steering: number;
  pedalPower: number;
  gas: boolean;
  brake: boolean;
  horn: boolean;
  editMode: boolean;
  currentTarget?: string;
};

export type ControlId =
  | 'joystick'
  | 'jump'
  | 'sprint'
  | 'attack'
  | 'aim'
  | 'lock'
  | 'interact'
  | 'weaponPrev'
  | 'weaponNext'
  | 'swim'
  | 'gas'
  | 'brake'
  | 'handbrake'
  | 'horn'
  | 'radio'
  | 'driveByLeft'
  | 'driveByRight'
  | 'pedal';

export type TouchControlsProps = {
  enabled?: boolean;
  context?: TouchControlContext;
  modeOverride?: ControlMode;
  onMove?: (move: MoveVector) => void;
  onLook?: (delta: { dx: number; dy: number }) => void;
  onAction?: (action: TouchControlAction) => void;
  onStateChange?: (state: TouchControlState) => void;
  onModeChange?: (mode: ControlMode) => void;
  style?: StyleProp<ViewStyle>;
  initialEditMode?: boolean;
  opacity?: number;
  hideLabels?: boolean;
  lookSensitivity?: number;
  topInset?: number;
  bottomInset?: number;
};

export type TouchLayout = Partial<Record<ControlId, { x: number; y: number }>>;

export const TOUCH_COLORS = {
  cyan: '#6fe3ff',
  cyanSoft: 'rgba(111,227,255,0.16)',
  amber: '#ffc06b',
  amberSoft: 'rgba(255,192,107,0.18)',
  green: '#43e6a5',
  greenSoft: 'rgba(67,230,165,0.16)',
  danger: '#ff6d7d',
  dangerSoft: 'rgba(255,109,125,0.18)',
  text: '#f2f7ff',
  muted: '#9db0c9',
  panel: 'rgba(7,15,25,0.62)',
  line: 'rgba(164,204,255,0.24)',
};
