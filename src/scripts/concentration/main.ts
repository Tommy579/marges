/**
 * Orchestrateur de l'OS de concentration.
 * - enregistre les fenêtres et pilote le gestionnaire
 * - barre supérieure (horloge, Zen, plein écran, reset, mute)
 * - raccourcis clavier globaux
 */
import { initAudio } from './appAudio';
import { initBreathing } from './appBreath';
import { initNotes } from './appNotes';
import { initScenes } from './appScenes';
import { initStats } from './appStats';
import { initTasks } from './appTasks';
import { initTimer } from './appTimer';
import { audio } from './audio';
import { KEYS, clamp, el, els, formatClock, on, readJSON, writeJSON } from './store';
import { WindowManager, type WindowDefaults } from './windows';
import {
  THEME_CHANGE_EVENT,
  applyThemePreference,
  getResolvedTheme,
} from '../../utils/theme';

function readWindowDefaults(): Map<string, WindowDefaults> {
  const map = new Map<string, WindowDefaults>();
  els('[data-window]').forEach((node) => {
    const id = (node as HTMLElement).dataset.window;
    if (!id) return;
    map.set(id, {
      id,
      open: node.dataset.open === 'true',
      minimized: false,
      maximized: false,
      x: Number(node.dataset.x ?? 40),
      y: Number(node.dataset.y ?? 60),
      width: Number(node.dataset.w ?? 360),
      height: Number(node.dataset.h ?? 440),
    });
  });
  return map;
}

export function boot(): void {
  const desk = el<HTMLElement>('[data-conc-desk]');
  if (!desk) return;

  const wm = new WindowManager(desk, KEYS.windows);

  const dock = el<HTMLElement>('[data-conc-dock]');
  if (dock) {
    wm.setDockReserved(dock.offsetHeight + 12 || 96);
  }

  /* ---------- enregistrement des fenêtres ---------- */

  const defaults = readWindowDefaults();
  for (const [id, d] of defaults) wm.register(id, d);

  // connexion des contrôles macOS
  els('[data-window]').forEach((node) => {
    const id = (node as HTMLElement).dataset.window;
    if (!id) return;
    const bar = node.querySelector<HTMLElement>('[data-win-drag]');
    on(bar, 'pointerdown', (ev) => wm.startDrag(id, ev as PointerEvent));
    on(node.querySelector('[data-win-close]'), 'click', () => wm.close(id));
    on(node.querySelector('[data-win-min]'), 'click', () => wm.minimize(id));
    on(node.querySelector('[data-win-zoom]'), 'click', () => wm.toggleMaximize(id));
    node.querySelectorAll<HTMLElement>('[data-win-resize]').forEach((grip) => {
      on(grip, 'pointerdown', (ev) => {
        const edge = grip.dataset.winResize;
        if (edge) wm.startResize(id, edge, ev as PointerEvent);
      });
    });
    // clic dans la fenêtre → premier plan
    on(node, 'pointerdown', () => {
      const state = wm.get(id);
      if (state && state.zIndex !== Math.max(...wm.all().map((s) => s.zIndex))) wm.focus(id);
    });
    // marque visuelle du focus
    on(node, 'focusin', () => wm.focus(id));
  });

  document.addEventListener('conc:focus', (ev) => {
    const id = (ev as CustomEvent<{ id: string }>).detail?.id;
    els('[data-window]').forEach((n) => {
      n.classList.toggle('is-focused', (n as HTMLElement).dataset.window === id);
    });
  });

  /* ---------- dock ---------- */

  els<HTMLButtonElement>('[data-dock-app]').forEach((btn) => {
    const id = btn.dataset.dockApp;
    if (!id) return;
    on(btn, 'click', () => {
      const state = wm.get(id);
      if (!state) return;
      if (!state.open) wm.open(id);
      else if (state.minimized) wm.restore(id);
      else if (state.zIndex === Math.max(...wm.all().map((s) => s.zIndex))) wm.minimize(id);
      else wm.focus(id);
    });
    // double-clic : agrandir / restaurer
    on(btn, 'dblclick', () => wm.toggleMaximize(id));
  });

  wm.paintAll();

  /* ---------- applications ---------- */

  const timer = initTimer();
  const tasks = initTasks();
  initNotes();
  const scenes = initScenes();
  const audioApi = initAudio();
  initBreathing();
  const stats = initStats();

  document.addEventListener('conc:stats', () => {
    timer.refreshStats();
  });
  on(window, 'resize', () => {
    wm.reflow();
    renderClock();
  });

  /* ---------- horloge ---------- */

  const clock = el<HTMLTimeElement>('[data-top-clock]');
  function renderClock(): void {
    if (!clock) return;
    const now = new Date();
    clock.textContent = formatClock(now);
    clock.setAttribute('datetime', now.toISOString());
    window.setTimeout(renderClock, 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()));
  }
  renderClock();

  /* ---------- mode zen ---------- */

  let zen = readJSON<boolean>(KEYS.zen, false);
  const zenBtn = el<HTMLButtonElement>('[data-act="zen"]');
  const zenExitBtn = el<HTMLButtonElement>('[data-act="zen-exit"]');
  const zenLabel = zenBtn?.querySelector<HTMLElement>('.conc-iconbtn__label');

  function applyZen(next: boolean): void {
    zen = next;
    document.body.classList.toggle('is-zen', zen);
    zenBtn?.setAttribute('aria-pressed', zen ? 'true' : 'false');
    zenBtn?.setAttribute('title', zen ? 'Quitter le mode Zen (Échap)' : 'Mode Zen (Z)');
    if (zenLabel) zenLabel.textContent = zen ? 'Quitter Zen' : 'Zen';
    // le bouton flottant n'est actif et atteignable qu'en mode Zen
    zenExitBtn?.setAttribute('aria-pressed', zen ? 'true' : 'false');
    zenExitBtn?.setAttribute('aria-hidden', zen ? 'false' : 'true');
    zenExitBtn?.setAttribute('tabindex', zen ? '0' : '-1');
    // une entrée/sortie de Zen change la hauteur du bureau : on recadre
    wm.reflow();
    writeJSON(KEYS.zen, zen);
  }
  applyZen(zen);
  on(zenBtn, 'click', () => applyZen(!zen));
  on(zenExitBtn, 'click', () => applyZen(false));

  /* ---------- plein écran ---------- */

  const fsBtn = el<HTMLButtonElement>('[data-act="fullscreen"]');

  function isFullscreen(): boolean {
    return Boolean(document.fullscreenElement);
  }

  async function toggleFullscreen(): Promise<void> {
    try {
      if (!isFullscreen()) {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      } else {
        await document.exitFullscreen();
      }
    } catch {
      /* refusé par le navigateur : on ignore */
    }
    syncFullscreenBtn();
  }

  function syncFullscreenBtn(): void {
    const onFs = isFullscreen();
    document.body.classList.toggle('is-fullscreen', onFs);
    fsBtn?.setAttribute('aria-pressed', onFs ? 'true' : 'false');
  }

  on(fsBtn, 'click', () => void toggleFullscreen());
  document.addEventListener('fullscreenchange', () => {
    syncFullscreenBtn();
    window.setTimeout(() => wm.reflow(), 120);
  });
  syncFullscreenBtn();

  /* ---------- réinitialisation de la disposition ---------- */

  on(el('[data-act="reset-layout"]'), 'click', () => {
    wm.resetLayout();
  });

  /* ---------- thème clair / sombre ---------- */

  const themeBtn = el<HTMLButtonElement>('[data-act="theme"]');
  const themeLabel = themeBtn?.querySelector<HTMLElement>('[data-theme-label]');

  function syncThemeBtn(): void {
    if (!themeBtn) return;
    const resolved = getResolvedTheme();
    const isLight = resolved === 'light';
    themeBtn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
    const label = isLight ? 'Passer au thème sombre' : 'Passer au thème clair';
    themeBtn.setAttribute('title', label);
    themeBtn.setAttribute('aria-label', label);
    if (themeLabel) themeLabel.textContent = isLight ? 'Sombre' : 'Clair';
  }

  function toggleTheme(): void {
    // Bascule explicite : on quitte le mode « auto » dès le premier clic.
    applyThemePreference(getResolvedTheme() === 'light' ? 'dark' : 'light');
    syncThemeBtn();
  }

  on(themeBtn, 'click', toggleTheme);
  window.addEventListener(THEME_CHANGE_EVENT, syncThemeBtn);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeBtn);
  syncThemeBtn();

  /* ---------- raccourcis clavier ---------- */

  function isTyping(target: EventTarget | null): boolean {
    const t = target as HTMLElement | null;
    if (!t) return false;
    const tag = t.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      t.isContentEditable === true ||
      Boolean(t.closest('[contenteditable="true"]'))
    );
  }

  document.addEventListener(
    'keydown',
    (ev) => {
      // Échap doit toujours sortir du Zen, même si un enfant de la page a
      // intercepté l'événement : on écoute en phase de capture sur le document
      // ET sur la fenêtre (cf. listener ci-dessous), et on ne filtre pas les
      // champs de saisie pour cette touche.
      if (ev.key === 'Escape' || ev.code === 'Escape') {
        if (isFullscreen()) {
          void document.exitFullscreen().catch(() => {});
          ev.preventDefault();
          return;
        }
        if (zen) {
          applyZen(false);
          // ramène le focus sur un point neutre pour éviter un focus piégé
          (document.activeElement as HTMLElement | null)?.blur?.();
          ev.preventDefault();
          ev.stopPropagation();
        }
        return;
      }

      const typing = isTyping(ev.target);
      if (typing) return;

      const key = ev.key.toLowerCase();
      if (key === ' ' || ev.code === 'Space') {
        ev.preventDefault();
        timer.toggle();
        return;
      }
      if (key === 'z') {
        ev.preventDefault();
        applyZen(!zen);
        return;
      }
      if (key === 'f') {
        ev.preventDefault();
        void toggleFullscreen();
        return;
      }
      if (key === 'm') {
        ev.preventDefault();
        void audio.ensureContext().then(() => audioApi.toggleMute());
      }
    },
    { capture: true }
  );

  // Filet de sécurité : si le focus est sorti du document (iframe d'ambiance
  // rendue, focus perdu…) l'événement remonte au moins jusqu'à la fenêtre.
  window.addEventListener(
    'keydown',
    (ev) => {
      if ((ev.key === 'Escape' || ev.code === 'Escape') && zen && !isFullscreen()) {
        applyZen(false);
        ev.preventDefault();
      }
    },
    { capture: true }
  );

  /* ---------- premier geste : déverrouille l'AudioContext ---------- */

  const unlock = () => {
    void audio.ensureContext().then(() => {
      document.removeEventListener('pointerdown', unlock);
    });
  };
  document.addEventListener('pointerdown', unlock, { once: false });

  /* ---------- état initial du haut de page ---------- */

  const topPhase = el<HTMLElement>('[data-top-phase]');
  if (topPhase && !timer.isRunning()) topPhase.textContent = 'Session';

  /* ---------- persistance à la fermeture ---------- */

  on(window, 'pagehide', () => {
    scenes.state;
    document.dispatchEvent(new CustomEvent('conc:pagehide'));
  });

  // expose un point d'entrée de debug minimal
  (window as unknown as { __conc?: unknown }).__conc = { wm, timer, tasks, stats, scenes, audio };
  void clamp;
}
