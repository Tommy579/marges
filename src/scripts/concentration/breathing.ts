/** Guide de respiration — cohérence cardiaque, box breathing, 4-7-8. */
import { KEYS, readJSON, writeJSON } from './store';

export type BreathPhase = 'inhale' | 'hold' | 'exhale' | 'holdOut';

export interface BreathPattern {
  id: string;
  label: string;
  hint: string;
  steps: { phase: BreathPhase; seconds: number }[];
}

export const PATTERNS: BreathPattern[] = [
  {
    id: 'coh-55',
    label: 'Cohérence 5-5',
    hint: '5 s inspire · 5 s expire',
    steps: [
      { phase: 'inhale', seconds: 5 },
      { phase: 'exhale', seconds: 5 },
    ],
  },
  {
    id: 'box-4444',
    label: 'Box 4-4-4-4',
    hint: 'inspire · retiens · expire · retiens',
    steps: [
      { phase: 'inhale', seconds: 4 },
      { phase: 'hold', seconds: 4 },
      { phase: 'exhale', seconds: 4 },
      { phase: 'holdOut', seconds: 4 },
    ],
  },
  {
    id: '478',
    label: '4-7-8',
    hint: 'apaisement du soir',
    steps: [
      { phase: 'inhale', seconds: 4 },
      { phase: 'hold', seconds: 7 },
      { phase: 'exhale', seconds: 8 },
    ],
  },
];

export const PHASE_LABEL: Record<BreathPhase, string> = {
  inhale: 'Inspirez',
  hold: 'Retenez',
  exhale: 'Expirez',
  holdOut: 'Pause',
};

export interface BreathingState {
  pattern: string;
  running: boolean;
}

export function loadBreathing(): BreathingState {
  const s = readJSON<Partial<BreathingState>>(KEYS.breathing, {});
  return { pattern: typeof s.pattern === 'string' ? s.pattern : 'coh-55', running: false };
}

export function saveBreathing(state: BreathingState): void {
  writeJSON(KEYS.breathing, { pattern: state.pattern });
}
