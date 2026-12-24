import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ControlButton } from './ControlButton';
import { Joystick } from './Joystick';
import { PositionedControl } from './PositionedControl';
import { safeBoxFromInsets, usePersistentTouchLayout } from './layout';
import {
  TOUCH_COLORS,
  type ControlId,
  type ControlMode,
  type Gait,
  type TouchControlAction,
  type TouchControlContext,
  type TouchControlState,
  type TouchControlsProps,
} from './types';

type InternalState = {
  crouched: boolean;
  aiming: boolean;
  lockedOn: boolean;
  firing: boolean;
  sprinting: boolean;
  sprintSource: 'hold' | 'tap' | null;
  moving: boolean;
  gait: Gait;
  handbrake: boolean;
  drifting: boolean;
  steering: number;
  gas: boolean;
  brake: boolean;
  horn: boolean;
  pedalPower: number;
  targetIndex: number;
  editMode: boolean;
};

type Tone = 'cyan' | 'amber' | 'green' | 'danger' | 'muted';

type ButtonConfig = {
  id: ControlId;
  label: string;
  glyph?: string;
  sub?: string;
  size: number;
  show?: boolean;
  active?: boolean;
  tone?: Tone;
  hideLabel?: boolean;
  onPress?: () => void;
  onPressIn?: () => void;
  onPressOut?: () => void;
  onDoubleTap?: () => void;
  onRepeatTap?: (count: number) => void;
  repeatWindowMs?: number;
};

const JOYSTICK_SIZE = 140;
const DEFAULT_TARGETS = ['Target 1', 'Target 2', 'Target 3'];

export function TouchControls({
  enabled = true,
  context = {},
  modeOverride,
  onMove,
  onLook,
  onAction,
  onStateChange,
  onModeChange,
  style,
  initialEditMode = false,
  opacity = 0.88,
  hideLabels = false,
  lookSensitivity = 1,
  topInset,
  bottomInset,
}: TouchControlsProps) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { layout, setControlCenter } = usePersistentTouchLayout();

  const safe = useMemo(
    () => safeBoxFromInsets(insets, { topInset, bottomInset }),
    [insets, topInset, bottomInset],
  );

  const detectedMode = useMemo<ControlMode>(() => {
    if (context.inVehicle) {
      return context.vehicleType === 'bicycle' ? 'bicycle' : 'vehicle';
    }
    if (context.onBicycle || context.vehicleType === 'bicycle') return 'bicycle';
    return modeOverride || 'foot';
  }, [context.inVehicle, context.onBicycle, context.vehicleType, modeOverride]);

  const hasWeapon = context.hasWeapon !== false;
  const canAim = context.canAim !== false && hasWeapon;
  const canDriveBy = context.canDriveBy ?? hasWeapon;
  const inWater = Boolean(context.inWater);
  const canInteract = Boolean(context.canInteract || context.nearVehicle);
  const targets = useMemo(
    () => (context.targets && context.targets.length ? context.targets : DEFAULT_TARGETS),
    [context.targets],
  );

  const [internal, setInternal] = useState<InternalState>(() => ({
    crouched: false,
    aiming: false,
    lockedOn: false,
    firing: false,
    sprinting: false,
    sprintSource: null,
    moving: false,
    gait: 'idle',
    handbrake: false,
    drifting: false,
    steering: 0,
    gas: false,
    brake: false,
    horn: false,
    pedalPower: 0,
    targetIndex: 0,
    editMode: Boolean(initialEditMode),
  }));

  const stateRef = useRef(internal);
  stateRef.current = internal;

  const updateState = useCallback((fn: (prev: InternalState) => InternalState) => {
    setInternal((prev) => {
      const next = fn(prev);
      stateRef.current = next;
      return next;
    });
  }, []);

  const modeRef = useRef(detectedMode);
  modeRef.current = detectedMode;
  const contextRef = useRef(context);
  contextRef.current = context;
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const lookSensitivityRef = useRef(lookSensitivity);
  lookSensitivityRef.current = lookSensitivity;

  const onMoveRef = useRef(onMove);
  const onLookRef = useRef(onLook);
  const onActionRef = useRef(onAction);
  const onStateChangeRef = useRef(onStateChange);
  const onModeChangeRef = useRef(onModeChange);
  onMoveRef.current = onMove;
  onLookRef.current = onLook;
  onActionRef.current = onAction;
  onStateChangeRef.current = onStateChange;
  onModeChangeRef.current = onModeChange;

  const emitAction = useCallback((action: TouchControlAction) => {
    onActionRef.current?.(action);
  }, []);

  const firingStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sprintStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pedalDecayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sprintHoldRef = useRef(false);
  const sprintBurstUntilRef = useRef(0);
  const schedulePedalDecayRef = useRef<() => void>(() => {});

  const clearTimers = useCallback(() => {
    if (firingStopTimer.current) {
      clearTimeout(firingStopTimer.current);
      firingStopTimer.current = null;
    }
    if (sprintStopTimer.current) {
      clearTimeout(sprintStopTimer.current);
      sprintStopTimer.current = null;
    }
    if (pedalDecayTimer.current) {
      clearTimeout(pedalDecayTimer.current);
      pedalDecayTimer.current = null;
    }
    sprintHoldRef.current = false;
    sprintBurstUntilRef.current = 0;
  }, []);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  // Auto-switch layout when entering / leaving vehicles or a bicycle.
  const prevModeRef = useRef<ControlMode>(detectedMode);
  useEffect(() => {
    if (prevModeRef.current === detectedMode) return;
    prevModeRef.current = detectedMode;
    clearTimers();
    updateState((prev) => ({
      ...prev,
      crouched: detectedMode === 'foot' ? prev.crouched : false,
      aiming: detectedMode === 'foot' ? prev.aiming : false,
      lockedOn: detectedMode === 'foot' ? prev.lockedOn : false,
      firing: false,
      sprinting: false,
      sprintSource: null,
      moving: false,
      gait: 'idle',
      handbrake: false,
      drifting: false,
      steering: 0,
      gas: false,
      brake: false,
      horn: false,
      pedalPower: 0,
    }));
    onModeChangeRef.current?.(detectedMode);
    onMoveRef.current?.({ x: 0, y: 0, magnitude: 0, gait: 'idle', steering: 0 });
  }, [clearTimers, detectedMode, updateState]);

  // ---- Joystick / movement -------------------------------------------------

  const handleJoystickMove = useCallback(
    (x: number, y: number, magnitude: number) => {
      const cur = stateRef.current;
      const mode = modeRef.current;
      const ctx = contextRef.current;
      const moving = magnitude > 0.14;
      let gait: Gait = 'idle';
      if (mode === 'foot') {
        if (!moving) gait = 'idle';
        else if (ctx.inWater) gait = 'swim';
        else if (cur.crouched) gait = 'sneak';
        else if (cur.sprinting) gait = cur.sprintSource === 'tap' ? 'sprint' : 'run';
        else if (magnitude >= 0.78) gait = 'run';
        else gait = 'walk';
      } else {
        gait = moving || cur.gas || cur.pedalPower > 0 ? 'drive' : 'idle';
      }

      if (cur.moving !== moving || cur.gait !== gait) {
        updateState((prev) => ({ ...prev, moving, gait }));
      }

      if (mode !== 'foot') {
        const steering = x;
        const steeringChanged = Math.abs(cur.steering - steering) > 0.08;
        if (steeringChanged) {
          updateState((prev) => ({ ...prev, steering }));
        }
        if (cur.handbrake) {
          const drift = Math.abs(steering) > 0.25;
          if (cur.drifting !== drift || (drift && steeringChanged)) {
            if (cur.drifting !== drift) updateState((prev) => ({ ...prev, drifting: drift }));
            emitAction({ type: 'drift', active: drift, steering });
          }
        }
      }

      onMoveRef.current?.({
        x,
        y,
        magnitude,
        gait,
        steering: mode === 'foot' ? undefined : x,
      });
    },
    [emitAction, updateState],
  );

  const handleJoystickRelease = useCallback(() => {
    const cur = stateRef.current;
    const mode = modeRef.current;
    updateState((prev) => ({
      ...prev,
      moving: false,
      gait: 'idle',
      steering: mode === 'foot' ? prev.steering : 0,
      drifting: cur.drifting ? false : prev.drifting,
    }));
    if (cur.drifting) emitAction({ type: 'drift', active: false, steering: 0 });
    onMoveRef.current?.({
      x: 0,
      y: 0,
      magnitude: 0,
      gait: 'idle',
      steering: mode === 'foot' ? undefined : 0,
    });
  }, [emitAction, updateState]);

  const handleJoystickDoubleTap = useCallback(() => {
    if (modeRef.current !== 'foot') return;
    const cur = stateRef.current;
    const next = !cur.crouched;
    const nextGait: Gait = cur.moving
      ? next
        ? 'sneak'
        : cur.sprinting
          ? cur.sprintSource === 'tap'
            ? 'sprint'
            : 'run'
          : cur.gait === 'run'
            ? 'run'
            : 'walk'
      : cur.gait;
    updateState((prev) => ({ ...prev, crouched: next, gait: nextGait }));
    emitAction({ type: 'crouch', value: next });
    if (cur.aiming) {
      emitAction({ type: 'aim', active: true, steady: next && cur.aiming });
    }
  }, [emitAction, updateState]);

  const handleFiringSwipe = useCallback(
    (direction: 'left' | 'right') => {
      emitAction({ type: 'roll', direction });
    },
    [emitAction],
  );

  // ---- Foot actions --------------------------------------------------------

  const handleAttackIn = useCallback(() => {
    if (firingStopTimer.current) {
      clearTimeout(firingStopTimer.current);
      firingStopTimer.current = null;
    }
    updateState((prev) => ({ ...prev, firing: true }));
    emitAction({ type: 'attack', firing: true });
  }, [emitAction, updateState]);

  const handleAttackOut = useCallback(() => {
    if (firingStopTimer.current) clearTimeout(firingStopTimer.current);
    firingStopTimer.current = setTimeout(() => {
      firingStopTimer.current = null;
      updateState((prev) => ({ ...prev, firing: false }));
      emitAction({ type: 'attack', firing: false });
    }, 420);
  }, [emitAction, updateState]);

  const toggleAim = useCallback(() => {
    const cur = stateRef.current;
    const next = !cur.aiming;
    updateState((prev) => ({ ...prev, aiming: next }));
    emitAction({ type: 'aim', active: next, steady: next && cur.crouched });
  }, [emitAction, updateState]);

  const toggleLock = useCallback(() => {
    const cur = stateRef.current;
    const next = !cur.lockedOn;
    const list = targetsRef.current;
    const len = Math.max(1, list.length);
    const index = cur.targetIndex % len;
    const target = next ? list[index] || `Target ${index + 1}` : undefined;
    updateState((prev) => ({ ...prev, lockedOn: next, targetIndex: next ? index : prev.targetIndex }));
    emitAction({ type: 'lock', active: next, target });
  }, [emitAction, updateState]);

  const cycleTarget = useCallback(
    (direction: 'left' | 'right') => {
      const cur = stateRef.current;
      if (!cur.lockedOn) return;
      const list = targetsRef.current;
      const len = Math.max(1, list.length);
      const nextIndex = (cur.targetIndex + (direction === 'left' ? -1 : 1) + len) % len;
      const target = list[nextIndex] || `Target ${nextIndex + 1}`;
      updateState((prev) => ({ ...prev, targetIndex: nextIndex }));
      emitAction({ type: 'target', direction, target });
    },
    [emitAction, updateState],
  );
  const cycleTargetRef = useRef(cycleTarget);
  cycleTargetRef.current = cycleTarget;

  const handleSprintIn = useCallback(() => {
    if (sprintStopTimer.current) {
      clearTimeout(sprintStopTimer.current);
      sprintStopTimer.current = null;
    }
    sprintHoldRef.current = true;
    updateState((prev) => ({ ...prev, sprinting: true, sprintSource: 'hold' }));
    emitAction({ type: 'sprint', active: true, source: 'hold' });
  }, [emitAction, updateState]);

  const handleSprintOut = useCallback(() => {
    sprintHoldRef.current = false;
    if (Date.now() < sprintBurstUntilRef.current) return;
    updateState((prev) => ({ ...prev, sprinting: false, sprintSource: null }));
    emitAction({ type: 'sprint', active: false, source: 'hold' });
  }, [emitAction, updateState]);

  const handleSprintTapCount = useCallback(
    (count: number) => {
      if (count < 2) return;
      const now = Date.now();
      sprintBurstUntilRef.current = now + 2200;
      if (sprintStopTimer.current) clearTimeout(sprintStopTimer.current);
      updateState((prev) => ({ ...prev, sprinting: true, sprintSource: 'tap' }));
      emitAction({ type: 'sprint', active: true, source: 'tap' });
      sprintStopTimer.current = setTimeout(() => {
        sprintStopTimer.current = null;
        if (sprintHoldRef.current) return;
        sprintBurstUntilRef.current = 0;
        updateState((prev) => ({ ...prev, sprinting: false, sprintSource: null }));
        emitAction({ type: 'sprint', active: false, source: 'tap' });
      }, 2200);
    },
    [emitAction, updateState],
  );

  const handleJump = useCallback(() => {
    if (modeRef.current === 'bicycle') emitAction({ type: 'bunnyHop' });
    else emitAction({ type: 'jump' });
  }, [emitAction]);

  const handleSwimPress = useCallback(() => emitAction({ type: 'swim' }), [emitAction]);
  const handleClimbOut = useCallback(() => emitAction({ type: 'climbOut' }), [emitAction]);

  const handleInteract = useCallback(() => emitAction({ type: 'interact' }), [emitAction]);
  const handleWeapon = useCallback(
    (direction: 'prev' | 'next') => emitAction({ type: 'weapon', direction }),
    [emitAction],
  );

  // ---- Vehicle / bicycle ---------------------------------------------------

  const setGas = useCallback(
    (active: boolean) => {
      updateState((prev) => ({ ...prev, gas: active, gait: active ? 'drive' : prev.moving ? prev.gait : 'idle' }));
      emitAction({ type: 'gas', active });
    },
    [emitAction, updateState],
  );

  const setBrake = useCallback(
    (active: boolean) => {
      updateState((prev) => ({ ...prev, brake: active }));
      emitAction({ type: 'brake', active });
    },
    [emitAction, updateState],
  );

  const setHandbrake = useCallback(
    (active: boolean) => {
      const cur = stateRef.current;
      const steering = cur.steering;
      const drift = active && Math.abs(steering) > 0.25;
      updateState((prev) => ({ ...prev, handbrake: active, drifting: drift }));
      emitAction({ type: 'handbrake', active });
      emitAction({ type: 'drift', active: drift, steering });
    },
    [emitAction, updateState],
  );

  const setHorn = useCallback(
    (active: boolean) => {
      updateState((prev) => ({ ...prev, horn: active }));
      emitAction({ type: 'horn', active });
    },
    [emitAction, updateState],
  );

  const handleRadio = useCallback(() => emitAction({ type: 'radio' }), [emitAction]);
  const handleDriveBy = useCallback(
    (direction: 'left' | 'right', firing: boolean) =>
      emitAction({ type: 'driveBy', direction, firing }),
    [emitAction],
  );

  const schedulePedalDecay = useCallback(() => {
    if (pedalDecayTimer.current) clearTimeout(pedalDecayTimer.current);
    pedalDecayTimer.current = setTimeout(() => {
      pedalDecayTimer.current = null;
      if (modeRef.current !== 'bicycle') return;
      const cur = stateRef.current;
      const power = Math.max(0, Math.round((cur.pedalPower - 0.15) * 100) / 100);
      updateState((prev) => ({ ...prev, pedalPower: power }));
      if (power > 0) schedulePedalDecayRef.current();
    }, 1100);
  }, [updateState]);
  schedulePedalDecayRef.current = schedulePedalDecay;

  const handlePedal = useCallback(() => {
    const cur = stateRef.current;
    const power = Math.min(1, Math.round((cur.pedalPower + 0.2) * 100) / 100);
    updateState((prev) => ({ ...prev, pedalPower: power }));
    emitAction({ type: 'pedal', power });
    schedulePedalDecayRef.current();
  }, [emitAction, updateState]);

  // ---- Edit mode -----------------------------------------------------------

  const toggleEditMode = useCallback(() => {
    const cur = stateRef.current;
    const next = !cur.editMode;
    clearTimers();
    updateState((prev) => ({
      ...prev,
      editMode: next,
      moving: false,
      gait: 'idle',
      firing: false,
      sprinting: false,
      sprintSource: null,
      aiming: next ? false : prev.aiming,
      gas: false,
      brake: false,
      handbrake: false,
      drifting: false,
      steering: 0,
      pedalPower: 0,
    }));
    onMoveRef.current?.({ x: 0, y: 0, magnitude: 0, gait: 'idle', steering: 0 });
  }, [clearTimers, updateState]);

  const commitCenter = useCallback(
    (id: ControlId, center: { x: number; y: number }) => {
      setControlCenter(id, center, width, height);
    },
    [setControlCenter, width, height],
  );

  // ---- Camera drag + middle-screen aim/target area ------------------------

  const lookLastRef = useRef({ x: 0, y: 0 });
  const lookPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gesture) =>
        !stateRef.current.editMode && (Math.abs(gesture.dx) > 2 || Math.abs(gesture.dy) > 2),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        lookLastRef.current = { x: 0, y: 0 };
      },
      onPanResponderMove: (_evt, gesture) => {
        const ddx = gesture.dx - lookLastRef.current.x;
        const ddy = gesture.dy - lookLastRef.current.y;
        lookLastRef.current = { x: gesture.dx, y: gesture.dy };
        const sens = lookSensitivityRef.current;
        if (ddx !== 0 || ddy !== 0) {
          onLookRef.current?.({ dx: ddx * sens, dy: ddy * sens });
        }
      },
      onPanResponderRelease: () => {
        lookLastRef.current = { x: 0, y: 0 };
      },
      onPanResponderTerminate: () => {
        lookLastRef.current = { x: 0, y: 0 };
      },
    }),
  ).current;

  const middleActive =
    !internal.editMode && detectedMode === 'foot' && (internal.lockedOn || internal.firing || internal.aiming);
  const middleActiveRef = useRef(middleActive);
  middleActiveRef.current = middleActive;
  const middleCycledRef = useRef(false);
  const lastAimRef = useRef({ x: 0, y: 0 });

  const middlePanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => middleActiveRef.current,
      onMoveShouldSetPanResponder: () => middleActiveRef.current,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        middleCycledRef.current = false;
        lastAimRef.current = { x: 0, y: 0 };
      },
      onPanResponderMove: (_evt, gesture) => {
        const cur = stateRef.current;
        if (cur.lockedOn) {
          if (!middleCycledRef.current && Math.abs(gesture.dx) > 30) {
            middleCycledRef.current = true;
            cycleTargetRef.current(gesture.dx > 0 ? 'right' : 'left');
          }
          return;
        }
        if (cur.firing || cur.aiming) {
          const ddx = gesture.dx - lastAimRef.current.x;
          const ddy = gesture.dy - lastAimRef.current.y;
          lastAimRef.current = { x: gesture.dx, y: gesture.dy };
          if (ddx !== 0 || ddy !== 0) {
            const sens = lookSensitivityRef.current;
            emitAction({ type: 'manualAim', dx: ddx * sens, dy: ddy * sens });
          }
        }
      },
      onPanResponderRelease: () => {
        middleCycledRef.current = false;
        lastAimRef.current = { x: 0, y: 0 };
      },
      onPanResponderTerminate: () => {
        middleCycledRef.current = false;
        lastAimRef.current = { x: 0, y: 0 };
      },
    }),
  ).current;

  // ---- Derived state -------------------------------------------------------

  const steadyAim = internal.aiming && internal.crouched;
  const currentTarget = internal.lockedOn
    ? targets[internal.targetIndex % Math.max(1, targets.length)] || undefined
    : undefined;

  const flatState = useMemo<TouchControlState>(
    () => ({
      mode: detectedMode,
      crouched: internal.crouched,
      aiming: internal.aiming,
      lockedOn: internal.lockedOn,
      firing: internal.firing,
      sprinting: internal.sprinting,
      moving: internal.moving,
      gait: internal.gait,
      accuracy: steadyAim ? 'high' : 'normal',
      steadyAim,
      sneaking: internal.crouched && internal.moving && detectedMode === 'foot',
      handbrake: internal.handbrake,
      drifting: internal.drifting,
      steering: internal.steering,
      pedalPower: internal.pedalPower,
      gas: internal.gas,
      brake: internal.brake,
      horn: internal.horn,
      editMode: internal.editMode,
      currentTarget,
    }),
    [
      detectedMode,
      internal.crouched,
      internal.aiming,
      internal.lockedOn,
      internal.firing,
      internal.sprinting,
      internal.moving,
      internal.gait,
      internal.handbrake,
      internal.drifting,
      internal.steering,
      internal.pedalPower,
      internal.gas,
      internal.brake,
      internal.horn,
      internal.editMode,
      steadyAim,
      currentTarget,
    ],
  );

  useEffect(() => {
    onStateChangeRef.current?.(flatState);
  }, [flatState]);

  if (!enabled) return null;

  const controlOpacity = internal.editMode ? 1 : Math.max(0.25, Math.min(1, opacity));

  const renderButton = (config: ButtonConfig) => {
    if (config.show === false) return null;
    return (
      <PositionedControl
        key={config.id}
        id={config.id}
        size={config.size}
        width={width}
        height={height}
        safe={safe}
        stored={layout[config.id]}
        editMode={internal.editMode}
        opacity={controlOpacity}
        zIndex={22}
        onCommit={commitCenter}
      >
        <ControlButton
          label={config.label}
          glyph={config.glyph}
          sub={config.sub}
          size={config.size}
          active={config.active}
          tone={config.tone}
          hideLabel={config.hideLabel ?? hideLabels}
          onPress={config.onPress}
          onPressIn={config.onPressIn}
          onPressOut={config.onPressOut}
          onDoubleTap={config.onDoubleTap}
          onRepeatTap={config.onRepeatTap}
          repeatWindowMs={config.repeatWindowMs}
        />
      </PositionedControl>
    );
  };

  const footButtons: ButtonConfig[] = [
    {
      id: 'attack',
      label: hasWeapon ? 'TEMBAK' : 'PUKUL',
      glyph: hasWeapon ? '✹' : '✊',
      size: 78,
      active: internal.firing,
      tone: internal.firing ? 'danger' : 'amber',
      onPressIn: handleAttackIn,
      onPressOut: handleAttackOut,
    },
    {
      id: 'jump',
      label: 'LOMPAT',
      glyph: '⤒',
      size: 64,
      tone: 'cyan',
      onPress: handleJump,
    },
    {
      id: 'sprint',
      label: 'LARI',
      glyph: '»',
      size: 64,
      tone: 'green',
      active: internal.sprinting,
      onPressIn: handleSprintIn,
      onPressOut: handleSprintOut,
      onRepeatTap: handleSprintTapCount,
      repeatWindowMs: 900,
    },
    {
      id: 'aim',
      label: 'BIDIK',
      glyph: '◎',
      sub: steadyAim ? 'AKURAT' : undefined,
      size: 60,
      show: canAim,
      tone: internal.aiming ? 'amber' : 'cyan',
      active: internal.aiming,
      onPress: toggleAim,
    },
    {
      id: 'lock',
      label: 'KUNCI',
      glyph: '⌖',
      sub: internal.lockedOn ? currentTarget : undefined,
      size: 60,
      show: canAim,
      tone: internal.lockedOn ? 'amber' : 'cyan',
      active: internal.lockedOn,
      onPress: toggleLock,
    },
    {
      id: 'interact',
      label: context.nearVehicle ? 'MASUK' : 'PAKAI',
      glyph: 'E',
      size: 60,
      show: canInteract,
      tone: 'green',
      onPress: handleInteract,
    },
    {
      id: 'weaponPrev',
      label: 'SENJATA ◀',
      glyph: '◀',
      size: 44,
      show: hasWeapon,
      tone: 'cyan',
      hideLabel: true,
      onPress: () => handleWeapon('prev'),
    },
    {
      id: 'weaponNext',
      label: 'SENJATA ▶',
      glyph: '▶',
      size: 44,
      show: hasWeapon,
      tone: 'cyan',
      hideLabel: true,
      onPress: () => handleWeapon('next'),
    },
    {
      id: 'swim',
      label: 'RENANG',
      glyph: '≈',
      sub: '2× NAIK',
      size: 60,
      show: inWater,
      tone: 'cyan',
      onPress: handleSwimPress,
      onDoubleTap: handleClimbOut,
    },
  ];

  const vehicleButtons: ButtonConfig[] = [
    {
      id: 'gas',
      label: 'GAS',
      glyph: '▲',
      size: 78,
      tone: 'green',
      active: internal.gas,
      onPressIn: () => setGas(true),
      onPressOut: () => setGas(false),
    },
    {
      id: 'brake',
      label: 'REM',
      glyph: '■',
      size: 72,
      tone: 'danger',
      active: internal.brake,
      onPressIn: () => setBrake(true),
      onPressOut: () => setBrake(false),
    },
    {
      id: 'handbrake',
      label: 'HANDBRAKE',
      glyph: 'HB',
      sub: internal.drifting ? 'DRIFT' : undefined,
      size: 64,
      tone: 'amber',
      active: internal.handbrake,
      onPressIn: () => setHandbrake(true),
      onPressOut: () => setHandbrake(false),
    },
    {
      id: 'horn',
      label: 'KLAKSON',
      glyph: '!',
      size: 60,
      tone: 'amber',
      active: internal.horn,
      onPressIn: () => setHorn(true),
      onPressOut: () => setHorn(false),
    },
    {
      id: 'radio',
      label: 'RADIO',
      glyph: '♪',
      size: 60,
      tone: 'cyan',
      onPress: handleRadio,
    },
    {
      id: 'driveByLeft',
      label: 'TEMBAK',
      glyph: '◀',
      size: 60,
      show: hasWeapon && canDriveBy,
      tone: 'danger',
      onPressIn: () => handleDriveBy('left', true),
      onPressOut: () => handleDriveBy('left', false),
    },
    {
      id: 'driveByRight',
      label: 'TEMBAK',
      glyph: '▶',
      size: 64,
      show: hasWeapon && canDriveBy,
      tone: 'danger',
      onPressIn: () => handleDriveBy('right', true),
      onPressOut: () => handleDriveBy('right', false),
    },
    {
      id: 'interact',
      label: context.nearVehicle ? 'KELUAR' : 'PAKAI',
      glyph: 'E',
      size: 60,
      show: canInteract,
      tone: 'green',
      onPress: handleInteract,
    },
  ];

  const bicycleButtons: ButtonConfig[] = [
    {
      id: 'pedal',
      label: 'PEDAL',
      glyph: '↻',
      sub: `${Math.round(internal.pedalPower * 100)}%`,
      size: 82,
      tone: 'green',
      active: internal.pedalPower > 0.05,
      onPress: handlePedal,
      repeatWindowMs: 1100,
    },
    {
      id: 'jump',
      label: 'LONCAT',
      glyph: '⤒',
      size: 68,
      tone: 'cyan',
      onPress: handleJump,
    },
    {
      id: 'interact',
      label: context.nearVehicle ? 'MASUK' : 'PAKAI',
      glyph: 'E',
      size: 60,
      show: canInteract,
      tone: 'green',
      onPress: handleInteract,
    },
  ];

  const modeButtons =
    detectedMode === 'vehicle'
      ? vehicleButtons
      : detectedMode === 'bicycle'
        ? bicycleButtons
        : footButtons;

  const joystickLabel =
    detectedMode === 'foot' ? (internal.crouched ? 'JONGKOK' : 'GERAK') : 'SETIR';

  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.root, style]}>
      {/* Camera look area: right side of the screen. */}
      <View
        {...lookPanResponder.panHandlers}
        pointerEvents={internal.editMode ? 'none' : 'auto'}
        style={[
          styles.lookArea,
          {
            left: width * 0.3,
            top: safe.top + (internal.editMode ? 128 : 104),
            bottom: safe.bottom + 18,
            right: safe.right,
          },
        ]}
      />

      {/* Middle strip: lock-on target cycling / manual aim while shooting. */}
      <View
        {...middlePanResponder.panHandlers}
        pointerEvents={middleActive ? 'auto' : 'none'}
        style={[
          styles.middleArea,
          {
            left: width * 0.33,
            width: width * 0.34,
            top: safe.top + Math.max(108, height * 0.16),
            height: Math.max(96, height * 0.26),
          },
        ]}
      />

      {/* Left joystick: movement on foot, steering in vehicle / bicycle. */}
      <PositionedControl
        id="joystick"
        size={JOYSTICK_SIZE}
        width={width}
        height={height}
        safe={safe}
        stored={layout.joystick}
        editMode={internal.editMode}
        opacity={controlOpacity}
        zIndex={26}
        onCommit={commitCenter}
      >
        <Joystick
          size={JOYSTICK_SIZE}
          label={joystickLabel}
          opacity={1}
          editMode={internal.editMode}
          crouched={internal.crouched}
          firing={internal.firing}
          onMove={handleJoystickMove}
          onRelease={handleJoystickRelease}
          onDoubleTap={handleJoystickDoubleTap}
          onFiringSwipe={handleFiringSwipe}
        />
      </PositionedControl>

      {modeButtons.map(renderButton)}

      {/* Layout edit toggle. */}
      <Pressable
        onPress={toggleEditMode}
        accessibilityRole="button"
        accessibilityLabel={internal.editMode ? 'Selesai mengatur posisi tombol' : 'Atur posisi tombol'}
        accessibilityState={{ selected: internal.editMode }}
        style={[
          styles.editToggle,
          {
            top: safe.top + 8,
            right: safe.right + 8,
            borderColor: internal.editMode ? TOUCH_COLORS.cyan : TOUCH_COLORS.line,
            backgroundColor: internal.editMode ? 'rgba(111,227,255,0.25)' : TOUCH_COLORS.panel,
          },
        ]}
      >
        <Text style={[styles.editGlyph, { color: internal.editMode ? TOUCH_COLORS.cyan : TOUCH_COLORS.text }]}>
          {internal.editMode ? '✓' : '✥'}
        </Text>
      </Pressable>

      {internal.editMode ? (
        <View pointerEvents="none" style={[styles.editHint, { top: safe.top + 102 }]}>
          <Text style={styles.editHintText}>GESER TOMBOL · SELESAI ✓</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 10 },
  lookArea: { position: 'absolute', zIndex: 6 },
  middleArea: { position: 'absolute', zIndex: 12 },
  editToggle: {
    position: 'absolute',
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1.2,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 46,
  },
  editGlyph: { fontSize: 17, fontWeight: '900' },
  editHint: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 45,
  },
  editHintText: {
    color: TOUCH_COLORS.cyan,
    fontSize: 9.5,
    fontWeight: '900',
    letterSpacing: 1.1,
    backgroundColor: 'rgba(5,10,17,0.88)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(111,227,255,0.5)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
  },
});
