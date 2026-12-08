/** Contrôleur de l'application Respiration. */
import { PATTERNS, PHASE_LABEL, loadBreathing, saveBreathing } from './breathing';
import { audio } from './audio';
import { el, on } from './store';

const PHASE_CLASSES = ['is-inhale', 'is-hold', 'is-exhale', 'is-holdOut'] as const;

export function initBreathing(): void {
  const root = el<HTMLElement>('[data-breath]');
  if (!root) return;

  const saved = loadBreathing();
  const orbLabel = el<HTMLElement>('[data-breath-label]', root);
  const countOut = el<HTMLElement>('[data-breath-count]', root);
  const toggleBtn = el<HTMLButtonElement>('[data-breath-toggle]', root);
  const hint = el<HTMLElement>('[data-breath-hint]', root);

  let patternId = saved.pattern;
  let running = false;
  let step = 0;
  let remaining = 0;
  let cycles = 0;
  let raf = 0;
  let lastTs = 0;

  function pattern() {
    return PATTERNS.find((p) => p.id === patternId) ?? PATTERNS[0];
  }

  function applyStep(): void {
    const p = pattern();
    const s = p.steps[step % p.steps.length];
    if (!s) return;
    remaining = s.seconds;
    root!.classList.remove(...PHASE_CLASSES);
    root!.classList.add(`is-${s.phase}`);
    root!.style.setProperty('--breath-dur', `${s.seconds}s`);
    if (orbLabel) orbLabel.textContent = PHASE_LABEL[s.phase];
    if (hint) hint.textContent = p.hint;
    if (countOut) countOut.textContent = String(Math.ceil(remaining));
    // léger repère sonore sur les transitions
    void audio.tick();
  }

  function tick(ts: number): void {
    if (!running) return;
    const dt = Math.min(0.25, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    remaining -= dt;
    if (countOut) countOut.textContent = String(Math.max(1, Math.ceil(remaining)));
    if (remaining <= 0) {
      const p = pattern();
      step += 1;
      if (step % p.steps.length === 0) {
        cycles += 1;
        document.dispatchEvent(new CustomEvent('conc:breath-cycle', { detail: { cycles } }));
      }
      applyStep();
    }
    raf = requestAnimationFrame(tick);
  }

  function start(): void {
    running = true;
    step = 0;
    cycles = 0;
    void audio.ensureContext();
    root!.classList.add('is-running');
    applyStep();
    lastTs = performance.now();
    raf = requestAnimationFrame(tick);
    if (toggleBtn) toggleBtn.textContent = 'Arrêter';
  }

  function stop(): void {
    running = false;
    cancelAnimationFrame(raf);
    root!.classList.remove('is-running', ...PHASE_CLASSES);
    root!.style.removeProperty('--breath-dur');
    if (orbLabel) orbLabel.textContent = 'Prêt';
    if (countOut) countOut.textContent = '';
    if (toggleBtn) toggleBtn.textContent = 'Commencer';
  }

  function selectPattern(id: string): void {
    patternId = id;
    saveBreathing({ pattern: id, running: false });
    root!.querySelectorAll<HTMLButtonElement>('[data-breath-pattern]').forEach((b) => {
      const active = b.dataset.breathPattern === id;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (hint) hint.textContent = pattern().hint;
    if (running) {
      step = 0;
      applyStep();
    } else if (orbLabel) {
      orbLabel.textContent = 'Prêt';
    }
  }

  root.querySelectorAll<HTMLButtonElement>('[data-breath-pattern]').forEach((btn) => {
    on(btn, 'click', () => {
      const id = btn.dataset.breathPattern;
      if (id) selectPattern(id);
    });
  });

  on(toggleBtn, 'click', () => {
    if (running) stop();
    else start();
  });

  selectPattern(patternId);
}
