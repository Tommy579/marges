/** Contrôleur de l'application Timer (Pomodoro 20/5). */
import { audio } from './audio';
import { CONFIG_BOUNDS, loadTimer, phaseDuration, saveTimer, type Phase, type TimerDisplay, type TimerState } from './timer';
import { addCycle, addFocusSeconds, today } from './stats';
import { clamp, el, formatDuration, on } from './store';

const RING_LEN = 339.292;
const BASE_TITLE = 'Concentration — Marges';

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
  const winNode = root.closest<HTMLElement>('[data-window="timer"]');

  const timeOut = el<HTMLOutputElement>('[data-timer-time]', root);
  const mmOut = el<HTMLElement>('[data-timer-mm]', root);
  const ssOut = el<HTMLElement>('[data-timer-ss]', root);
  const barFill = el<HTMLElement>('[data-timer-bar]', root);
  const stateOut = el<HTMLElement>('[data-timer-state]', root);
  const ring = el<SVGCircleElement>('[data-timer-ring]', root);
  const cyclesOut = el<HTMLElement>('[data-timer-cycles]', root);
  const todayOut = el<HTMLElement>('[data-timer-today]', root);
  const toggleBtn = el<HTMLButtonElement>('[data-timer-toggle]', root);
  const cfgInputs = new Map<string, HTMLInputElement>();
  root.querySelectorAll<HTMLInputElement>('[data-cfg]').forEach((i) => {
    const k = i.dataset.cfg;
    if (k) cfgInputs.set(k, i);
  });

  let intervalId = 0;
  let endAt = 0;
  let lastTickMs = 0;
  let tickAccum = 0;

  function flushFocusSeconds(): void {
    if (tickAccum >= 1 && state.phase === 'focus') {
      addFocusSeconds(tickAccum);
      tickAccum = 0;
      if (todayOut) todayOut.textContent = formatDuration(today().focusSeconds);
      document.dispatchEvent(new CustomEvent('conc:stats'));
    }
  }

  function applyConfigToInputs(): void {
    const f = cfgInputs.get('focus');
    const b = cfgInputs.get('break');
    const l = cfgInputs.get('longbreak');
    if (f) f.value = String(state.config.focus);
    if (b) b.value = String(state.config.break);
    if (l) l.value = String(state.config.longbreak);
  }

  function syncPresets(): void {
    root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      const parts = (btn.dataset.preset ?? '').split(',').map((n) => parseInt(n, 10));
      const match =
        parts[0] === state.config.focus &&
        parts[1] === state.config.break &&
        (parts[2] === undefined || parts[2] === state.config.longbreak);
      btn.classList.toggle('is-active', match);
      btn.setAttribute('aria-pressed', match ? 'true' : 'false');
    });
  }

  function render(): void {
    const total = phaseDuration(state, state.phase);
    const remain = Math.max(0, state.remaining);
    const ceilRemain = Math.ceil(remain);
    const mm = String(Math.floor(ceilRemain / 60)).padStart(2, '0');
    const ss = String(ceilRemain % 60).padStart(2, '0');
    const phaseLabel = state.phase === 'focus' ? 'Concentration' : state.phase === 'break' ? 'Pause' : 'Pause longue';

    if (mmOut && ssOut) {
      mmOut.textContent = mm;
      ssOut.textContent = ss;
    } else if (timeOut) {
      timeOut.textContent = `${mm}:${ss}`;
    }
    if (stateOut) {
      stateOut.textContent = state.running ? phaseLabel.toLowerCase() : 'prêt';
    }
    const pct = total > 0 ? remain / total : 0;
    if (ring) {
      ring.style.strokeDashoffset = String(RING_LEN * (1 - pct));
      ring.style.strokeDasharray = String(RING_LEN);
    }
    if (barFill) {
      barFill.style.width = `${(pct * 100).toFixed(2)}%`;
    }
    root.classList.toggle('is-running', state.running);
    root.dataset.phase = state.phase;
    root.dataset.display = state.display;
    root.querySelectorAll<HTMLButtonElement>('[data-timer-display]').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.timerDisplay === state.display ? 'true' : 'false');
    });
    if (winNode) {
      winNode.dataset.tone = state.phase === 'focus' ? 'focus' : 'break';
    }
    if (toggleBtn) {
      toggleBtn.textContent = state.running
        ? 'Pause'
        : state.remaining < total - 0.5
          ? 'Reprendre'
          : 'Démarrer';
    }
    if (cyclesOut) cyclesOut.textContent = String(state.cycles);
    if (todayOut) todayOut.textContent = formatDuration(today().focusSeconds);
    root.querySelectorAll<HTMLButtonElement>('[data-timer-phase]').forEach((b) => {
      b.setAttribute('aria-selected', b.dataset.timerPhase === state.phase ? 'true' : 'false');
    });
    const topPhase = el<HTMLElement>('[data-top-phase]');
    if (topPhase) {
      topPhase.textContent = state.running ? `${phaseLabel} ${mm}:${ss}` : 'Session';
    }
    document.title = state.running ? `${mm}:${ss} · ${phaseLabel} — Marges` : BASE_TITLE;
    document.documentElement.dataset.concPhase = state.phase;
    syncPresets();
  }

  function step(): void {
    if (!state.running) return;
    const now = Date.now();
    const dt = Math.max(0, (now - lastTickMs) / 1000);
    lastTickMs = now;
    state.remaining = Math.max(0, (endAt - now) / 1000);

    if (state.phase === 'focus') {
      tickAccum += dt;
      if (tickAccum >= 5) {
        flushFocusSeconds();
        saveTimer(state);
      }
    }

    if (state.remaining <= 0) {
      complete();
      return;
    }
    render();
  }

  function complete(): void {
    flushFocusSeconds();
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
    window.clearInterval(intervalId);
    intervalId = 0;
    saveTimer(state);
    render();
    document.dispatchEvent(new CustomEvent('conc:stats'));
    document.dispatchEvent(new CustomEvent('conc:timer-complete', { detail: { phase: nextPhase } }));
  }

  function stop(): void {
    if (state.running) {
      const now = Date.now();
      const dt = Math.max(0, (now - lastTickMs) / 1000);
      state.remaining = Math.max(0, (endAt - now) / 1000);
      if (state.phase === 'focus') tickAccum += dt;
    }
    state.running = false;
    window.clearInterval(intervalId);
    intervalId = 0;
    flushFocusSeconds();
    saveTimer(state);
    render();
  }

  function start(): void {
    if (state.running) return;
    void audio.ensureContext();
    state.running = true;
    lastTickMs = Date.now();
    endAt = lastTickMs + state.remaining * 1000;
    window.clearInterval(intervalId);
    intervalId = window.setInterval(step, 250);
    render();
  }

  function toggle(): void {
    if (state.running) stop();
    else start();
  }

  function reset(): void {
    state.running = false;
    window.clearInterval(intervalId);
    intervalId = 0;
    flushFocusSeconds();
    state.remaining = phaseDuration(state, state.phase);
    saveTimer(state);
    render();
  }

  function skip(): void {
    window.clearInterval(intervalId);
    intervalId = 0;
    if (state.running) {
      const now = Date.now();
      if (state.phase === 'focus') tickAccum += Math.max(0, (now - lastTickMs) / 1000);
    }
    state.running = false;
    flushFocusSeconds();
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
    window.clearInterval(intervalId);
    intervalId = 0;
    if (state.running && state.phase === 'focus') {
      tickAccum += Math.max(0, (Date.now() - lastTickMs) / 1000);
    }
    state.running = false;
    flushFocusSeconds();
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

  root.querySelectorAll<HTMLButtonElement>('[data-timer-display]').forEach((btn) => {
    on(btn, 'click', () => {
      const d = btn.dataset.timerDisplay as TimerDisplay | undefined;
      if (!d || d === state.display) return;
      state.display = d;
      saveTimer(state);
      render();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    on(btn, 'click', () => {
      const parts = (btn.dataset.preset ?? '').split(',').map((n) => parseInt(n, 10));
      if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return;
      state.config.focus = clamp(parts[0], CONFIG_BOUNDS.focus.min, CONFIG_BOUNDS.focus.max);
      state.config.break = clamp(parts[1], CONFIG_BOUNDS.break.min, CONFIG_BOUNDS.break.max);
      if (parts[2]) state.config.longbreak = clamp(parts[2], CONFIG_BOUNDS.longbreak.min, CONFIG_BOUNDS.longbreak.max);
      applyConfigToInputs();
      state.running = false;
      window.clearInterval(intervalId);
      intervalId = 0;
      state.remaining = phaseDuration(state, state.phase);
      saveTimer(state);
      render();
    });
  });

  cfgInputs.forEach((input, key) => {
    on(input, 'change', () => {
      const bounds =
        key === 'focus'
          ? CONFIG_BOUNDS.focus
          : key === 'break'
            ? CONFIG_BOUNDS.break
            : CONFIG_BOUNDS.longbreak;
      const v = clamp(parseInt(input.value || '0', 10) || 1, bounds.min, bounds.max);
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

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.running) step();
  });

  document.addEventListener('conc:pagehide', () => {
    if (state.running) {
      const now = Date.now();
      state.remaining = Math.max(0, (endAt - now) / 1000);
      if (state.phase === 'focus') tickAccum += Math.max(0, (now - lastTickMs) / 1000);
      lastTickMs = now;
    }
    flushFocusSeconds();
    saveTimer(state);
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
