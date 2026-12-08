/**
 * Pomodoro de concentration — 20 / 5 par défaut.
 */
import { KEYS, clamp, readJSON, writeJSON } from './store';

export type Phase = 'focus' | 'break' | 'longbreak';
export type TimerDisplay = 'ring' | 'minimal' | 'bar' | 'flip';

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
  display: TimerDisplay;
}

export const DEFAULT_CONFIG: TimerConfig = { focus: 20, break: 5, longbreak: 15, cyclesBeforeLong: 4 };

export const PRESETS: { label: string; focus: number; break: number; longbreak: number }[] = [
  { label: '20 / 5', focus: 20, break: 5, longbreak: 15 },
  { label: '25 / 5', focus: 25, break: 5, longbreak: 15 },
  { label: '45 / 15', focus: 45, break: 15, longbreak: 20 },
  { label: '50 / 10', focus: 50, break: 10, longbreak: 25 },
];

export const CONFIG_BOUNDS = {
  focus: { min: 1, max: 180 },
  break: { min: 1, max: 60 },
  longbreak: { min: 1, max: 90 },
} as const;

export function phaseDuration(state: TimerState, phase: Phase): number {
  const c = state.config;
  const min = phase === 'focus' ? c.focus : phase === 'break' ? c.break : c.longbreak;
  return Math.max(1, Math.round(min * 60));
}

function sanitizeInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (val === undefined || val === null || !Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), min, max);
}

export function loadTimer(): TimerState {
  const saved = readJSON<Partial<TimerState>>(KEYS.timer, {});
  const rawCfg = saved.config ?? ({} as Partial<TimerConfig>);
  const config: TimerConfig = {
    focus: sanitizeInt(rawCfg.focus, DEFAULT_CONFIG.focus, CONFIG_BOUNDS.focus.min, CONFIG_BOUNDS.focus.max),
    break: sanitizeInt(rawCfg.break, DEFAULT_CONFIG.break, CONFIG_BOUNDS.break.min, CONFIG_BOUNDS.break.max),
    longbreak: sanitizeInt(
      rawCfg.longbreak,
      DEFAULT_CONFIG.longbreak,
      CONFIG_BOUNDS.longbreak.min,
      CONFIG_BOUNDS.longbreak.max,
    ),
    cyclesBeforeLong: sanitizeInt(rawCfg.cyclesBeforeLong, DEFAULT_CONFIG.cyclesBeforeLong, 1, 24),
  };
  const phase: Phase =
    saved.phase === 'focus' || saved.phase === 'break' || saved.phase === 'longbreak' ? saved.phase : 'focus';
  const display: TimerDisplay =
    saved.display === 'ring' || saved.display === 'minimal' || saved.display === 'bar' || saved.display === 'flip'
      ? saved.display
      : 'ring';
  const maxRem = phaseDuration({ config, phase, remaining: 0, running: false, cycles: 0, display }, phase);
  const remaining =
    typeof saved.remaining === 'number' && Number.isFinite(saved.remaining) && saved.remaining > 0
      ? Math.min(saved.remaining, maxRem)
      : maxRem;
  return {
    config,
    phase,
    remaining,
    running: false,
    cycles: typeof saved.cycles === 'number' && Number.isFinite(saved.cycles) ? Math.max(0, Math.floor(saved.cycles)) : 0,
    display,
  };
}

export function saveTimer(state: TimerState): void {
  writeJSON(KEYS.timer, {
    config: state.config,
    phase: state.phase,
    remaining: state.remaining,
    cycles: state.cycles,
    display: state.display,
  });
}
