/** Statistiques du jour + citations éditoriales. */
import { KEYS, readJSON, todayKey, writeJSON } from './store';

export interface DayStats {
  date: string;
  focusSeconds: number;
  cycles: number;
  tasksDone: number;
}

export interface StatsBundle {
  days: Record<string, DayStats>;
}

export const QUOTES: { text: string; author: string }[] = [
  { text: "L'attention est la plus rare et la plus pure forme de générosité.", author: 'Simone Weil' },
  { text: 'La concentration, c’est l’art de revenir, sans cesse, sans se juger.', author: 'Marges' },
  { text: 'Ce que nous appelons commencement est le plus souvent une reprise.', author: 'Marges' },
  { text: 'Il ne s’agit pas d’aller vite, mais de ne pas se perdre.', author: 'Marges' },
  { text: 'Le calme n’est pas l’absence de bruit, c’est la présence de soi.', author: 'Marges' },
  { text: 'Une heure de travail profond vaut mieux qu’une journée de dispersion.', author: 'Marges' },
  { text: 'La lenteur est une forme de précision.', author: 'Marges' },
  { text: 'On ne pense bien que dans les marges.', author: 'Marges' },
];

function load(): StatsBundle {
  const data = readJSON<StatsBundle>(KEYS.stats, { days: {} });
  if (!data || typeof data !== 'object' || !data.days) return { days: {} };
  return data;
}

function save(bundle: StatsBundle): void {
  writeJSON(KEYS.stats, bundle);
}

export function today(): DayStats {
  const bundle = load();
  const key = todayKey();
  return bundle.days[key] ?? { date: key, focusSeconds: 0, cycles: 0, tasksDone: 0 };
}

export function addFocusSeconds(seconds: number): DayStats {
  const bundle = load();
  const key = todayKey();
  const day = bundle.days[key] ?? { date: key, focusSeconds: 0, cycles: 0, tasksDone: 0 };
  day.focusSeconds += Math.max(0, Math.round(seconds));
  bundle.days[key] = day;
  // purge > 180 jours
  const keys = Object.keys(bundle.days).sort();
  while (keys.length > 180) {
    const old = keys.shift();
    if (old) delete bundle.days[old];
  }
  save(bundle);
  return day;
}

export function addCycle(): DayStats {
  const bundle = load();
  const key = todayKey();
  const day = bundle.days[key] ?? { date: key, focusSeconds: 0, cycles: 0, tasksDone: 0 };
  day.cycles += 1;
  bundle.days[key] = day;
  save(bundle);
  return day;
}

export function setTasksDone(count: number): void {
  const bundle = load();
  const key = todayKey();
  const day = bundle.days[key] ?? { date: key, focusSeconds: 0, cycles: 0, tasksDone: 0 };
  day.tasksDone = Math.max(0, Math.round(count));
  bundle.days[key] = day;
  save(bundle);
}

export function adjustTasksDone(delta: number): DayStats {
  const bundle = load();
  const key = todayKey();
  const day = bundle.days[key] ?? { date: key, focusSeconds: 0, cycles: 0, tasksDone: 0 };
  day.tasksDone = Math.max(0, day.tasksDone + Math.round(delta));
  bundle.days[key] = day;
  save(bundle);
  return day;
}

export function allDays(): DayStats[] {
  const bundle = load();
  return Object.values(bundle.days).sort((a, b) => a.date.localeCompare(b.date));
}

export function weekTotal(refDate = new Date()): number {
  const bundle = load();
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate() - i);
    const key = todayKey(d);
    const entry = bundle.days[key];
    if (entry) sum += entry.focusSeconds;
  }
  return sum;
}

export function quoteOfDay(): { text: string; author: string } {
  const d = new Date();
  const idx = (d.getFullYear() + d.getMonth() * 31 + d.getDate()) % QUOTES.length;
  return QUOTES[idx];
}
