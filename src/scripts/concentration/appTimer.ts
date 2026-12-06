/** Contrôleur de l'application Timer (Pomodoro 20/5). */
import { audio } from './audio';
import { loadTimer, phaseDuration, saveTimer, type Phase, type TimerState } from './timer';
import { addCycle, addFocusSeconds, today } from './stats';
import { el, formatDuration, on } from './store';

const RING_LEN = 339.292;

export interface TimerApi {
  toggle(): void;
  isRunning(): boolean;
  state(): TimerState;
  refreshStats(): void;
}

export function initTimer(): TimerApi {
  const found = el<HTMLElement>('[data-timer]');
  const state = loadTimer();
  if (!found) {
    return { toggle: () => {}, isRunning: () => false, state: () => state, refreshStats: () => {} };
  }
  const root: HTMLElement = found;

  const timeOut = el<HTMLOutputElement>('[data-timer-time]', root);
  const stateOut = el<HTMLElement>('[data-timer-state]', root);
  const ring = el<SVGCircleElement>('[data-timer-ring]', root);
  const cyclesOut = el<HTMLElement>('[data-timer-cycles]', root);
  const todayOut = el<HTMLElement>('[data-timer-today]', root);
  const toggleBtn = el<HTMLButtonElement>('[data-timer-toggle]', root);
  const presetWrap = el<HTMLElement>('[data-timer]');
  const cfgInputs = new Map<string, HTMLInputElement>();
  root.querySelectorAll<HTMLInputElement>('[data-cfg]').forEach((i) => {
    const k = i.dataset.cfg;
    if (k) cfgInputs.set(k, i);
  });

  let raf = 0;
  let lastTs = 0;
  let tickAccum = 0;

  function applyConfigToInputs(): void {
    cfgInputs.get('focus')!.value = String(state.config.focus);
    cfgInputs.get('break')!.value = String(state.config.break);
    cfgInputs.get('longbreak')!.value = String(state.config.longbreak);
  }

  function render(): void {
    const total = phaseDuration(state, state.phase);
    const remain = Math.max(0, state.remaining);
    const mm = String(Math.floor(remain / 60)).padStart(2, '0');
    const ss = String(Math.floor(remain % 60)).padStart(2, '0');
    if (timeOut) timeOut.textContent = `${mm}:${ss}`;
    if (stateOut) {
      stateOut.textContent = state.running
        ? state.phase === 'focus'
          ? 'concentration'
          : state.phase === 'break'
            ? 'pause'
            : 'pause longue'
        : 'prêt';
    }
    if (ring) {
      const pct = total > 0 ? remain / total : 0;
      ring.style.strokeDashoffset = String(RING_LEN * (1 - pct));
      ring.style.strokeDasharray = String(RING_LEN);
    }
    root.classList.toggle('is-running', state.running);
    root.dataset.phase = state.phase;
    if (toggleBtn) toggleBtn.textContent = state.running ? 'Pause' : state.remaining < phaseDuration(state, state.phase) ? 'Reprendre' : 'Démarrer';
    if (cyclesOut) cyclesOut.textContent = String(state.cycles);
    if (todayOut) todayOut.textContent = formatDuration(today().focusSeconds);
    root.querySelectorAll<HTMLButtonElement>('[data-timer-phase]').forEach((b) => {
      b.setAttribute('aria-selected', b.dataset.timerPhase === state.phase ? 'true' : 'false');
    });
    // synchronise la pilule dans la barre du haut
    const topPhase = el<HTMLElement>('[data-top-phase]');
    if (topPhase) {
      topPhase.textContent = state.running
        ? `${state.phase === 'focus' ? 'Concentration' : 'Pause'} ${mm}:${ss}`
        : 'Session';
    }
    document.documentElement.dataset.concPhase = state.phase;
  }

  function loop(ts: number): void {
    if (!state.running) return;
    const dt = (ts - lastTs) / 1000;
    lastTs = ts;
    state.remaining -= dt;
    if (state.phase === 'focus') {
      tickAccum += dt;
      if (tickAccum >= 5) {
        addFocusSeconds(tickAccum);
        tickAccum = 0;
        if (todayOut) todayOut.textContent = formatDuration(today().focusSeconds);
        document.dispatchEvent(new CustomEvent('conc:stats'));
      }
    }
    if (state.remaining <= 0) {
      complete();
      return;
    }
    render();
    raf = requestAnimationFrame(loop);
  }

  function complete(): void {
    if (tickAccum > 0 && state.phase === 'focus') {
      addFocusSeconds(tickAccum);
      tickAccum = 0;
    }
    const wasFocus = state.phase === 'focus';
    if (wasFocus) {
      state.cycles += 1;
      addCycle();
      void audio.chime('focus-end');
    } else {
      void audio.chime('break-end');
    }
    const nextPhase: Phase = wasFocus
      ? state.cycles % Math.max(1, state.config.cyclesBeforeLong) === 0
        ? 'longbreak'
        : 'break'
      : 'focus';
    state.phase = nextPhase;
    state.remaining = phaseDuration(state, nextPhase);
    state.running = false;
    cancelAnimationFrame(raf);
    saveTimer(state);
    render();
    document.dispatchEvent(new CustomEvent('conc:stats'));
    document.dispatchEvent(new CustomEvent('conc:timer-complete', { detail: { phase: nextPhase } }));
  }

  function stop(): void {
    state.running = false;
    cancelAnimationFrame(raf);
    saveTimer(state);
    render();
  }

  function start(): void {
    if (state.running) return;
    void audio.ensureContext();
    state.running = true;
    lastTs = performance.now();
    tickAccum = 0;
    raf = requestAnimationFrame(loop);
    render();
  }

  function toggle(): void {
    if (state.running) stop();
    else start();
  }

  function reset(): void {
    state.running = false;
    cancelAnimationFrame(raf);
    state.remaining = phaseDuration(state, state.phase);
    saveTimer(state);
    render();
  }

  function skip(): void {
    cancelAnimationFrame(raf);
    state.running = false;
    if (tickAccum > 0 && state.phase === 'focus') {
      addFocusSeconds(tickAccum);
      tickAccum = 0;
    }
    if (state.phase === 'focus') {
      const isLong = state.cycles % Math.max(1, state.config.cyclesBeforeLong) === 0 && state.cycles > 0;
      state.phase = isLong ? 'longbreak' : 'break';
    } else {
      state.phase = 'focus';
    }
    state.remaining = phaseDuration(state, state.phase);
    saveTimer(state);
    render();
  }

  function setPhase(phase: Phase): void {
    cancelAnimationFrame(raf);
    state.running = false;
    state.phase = phase;
    state.remaining = phaseDuration(state, phase);
    saveTimer(state);
    render();
  }

  /* ---------- écouteurs ---------- */

  on(toggleBtn, 'click', toggle);
  on(el('[data-timer-reset]', root), 'click', reset);
  on(el('[data-timer-skip]', root), 'click', skip);

  root.querySelectorAll<HTMLButtonElement>('[data-timer-phase]').forEach((btn) => {
    on(btn, 'click', () => {
      const p = btn.dataset.timerPhase as Phase | undefined;
      if (p) setPhase(p);
    });
  });

  presetWrap?.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    on(btn, 'click', () => {
      const parts = (btn.dataset.preset ?? '').split(',').map((n) => parseInt(n, 10));
      if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return;
      state.config.focus = Math.max(1, parts[0]);
      state.config.break = Math.max(1, parts[1]);
      if (parts[2]) state.config.longbreak = Math.max(1, parts[2]);
      applyConfigToInputs();
      state.running = false;
      cancelAnimationFrame(raf);
      state.remaining = phaseDuration(state, state.phase);
      saveTimer(state);
      render();
    });
  });

  cfgInputs.forEach((input, key) => {
    on(input, 'change', () => {
      const v = Math.max(1, Math.min(180, parseInt(input.value || '0', 10) || 1));
      input.value = String(v);
      if (key === 'focus') state.config.focus = v;
      else if (key === 'break') state.config.break = v;
      else state.config.longbreak = v;
      if (!state.running) {
        state.remaining = phaseDuration(state, state.phase);
      }
      saveTimer(state);
      render();
    });
  });

  applyConfigToInputs();
  state.remaining = Math.min(state.remaining, phaseDuration(state, state.phase));
  render();

  return {
    toggle,
    isRunning: () => state.running,
    state: () => state,
    refreshStats: render,
  };
}
