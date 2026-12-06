/**
 * Pomodoro de concentration — 20 / 5 par défaut.
 */
import { KEYS, readJSON, writeJSON } from './store';

export type Phase = 'focus' | 'break' | 'longbreak';

export interface TimerConfig {
  focus: number; // minutes
  break: number;
  longbreak: number;
  cyclesBeforeLong: number;
}

export interface TimerState {
  config: TimerConfig;
  phase: Phase;
  remaining: number; // secondes
  running: boolean;
  cycles: number;
}

export const DEFAULT_CONFIG: TimerConfig = { focus: 20, break: 5, longbreak: 15, cyclesBeforeLong: 4 };

export const PRESETS: { label: string; focus: number; break: number; longbreak: number }[] = [
  { label: '20 / 5', focus: 20, break: 5, longbreak: 15 },
  { label: '25 / 5', focus: 25, break: 5, longbreak: 15 },
  { label: '45 / 15', focus: 45, break: 15, longbreak: 20 },
  { label: '50 / 10', focus: 50, break: 10, longbreak: 25 },
];

export function phaseDuration(state: TimerState, phase: Phase): number {
  const c = state.config;
  const min = phase === 'focus' ? c.focus : phase === 'break' ? c.break : c.longbreak;
  return Math.max(1, Math.round(min * 60));
}

export function loadTimer(): TimerState {
  const saved = readJSON<Partial<TimerState>>(KEYS.timer, {});
  const config: TimerConfig = { ...DEFAULT_CONFIG, ...(saved.config ?? {}) };
  const state: TimerState = {
    config,
    phase: (saved.phase as Phase) ?? 'focus',
    remaining: typeof saved.remaining === 'number' ? saved.remaining : config.focus * 60,
    running: false,
    cycles: typeof saved.cycles === 'number' ? saved.cycles : 0,
  };
  return state;
}

export function saveTimer(state: TimerState): void {
  writeJSON(KEYS.timer, {
    config: state.config,
    phase: state.phase,
    remaining: state.remaining,
    cycles: state.cycles,
  });
}
