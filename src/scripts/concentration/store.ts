/**
 * Concentration — petites fondations partagées.
 * Persistance localStorage défensive + helpers DOM.
 */

export const NS = 'marges.concentration';

export function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export function writeJSON(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota / mode privé : on ignore silencieusement */
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* noop */
  }
}

export function uid(prefix = 'n'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function el<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T | null {
  return root.querySelector(sel) as T | null;
}

export function els<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll(sel)) as T[];
}

export function on<K extends keyof HTMLElementEventMap>(
  target: Element | Document | Window | null,
  type: K | string,
  handler: (ev: Event) => void,
  opts?: AddEventListenerOptions,
): void {
  if (!target) return;
  (target as EventTarget).addEventListener(type, handler as EventListener, opts);
}

/** Budget de localStorage par domaine applicatif. */
export const KEYS = {
  windows: `${NS}.windows.v1`,
  audio: `${NS}.audio.v1`,
  timer: `${NS}.timer.v1`,
  tasks: `${NS}.tasks.v1`,
  notes: `${NS}.notes.v1`,
  scenes: `${NS}.scenes.v1`,
  stats: `${NS}.stats.v1`,
  breathing: `${NS}.breathing.v1`,
  zen: `${NS}.zen.v1`,
} as const;

export function todayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatClock(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')}`;
  return `${m} min`;
}
