/**
 * Gestionnaire de fenêtres flottantes façon macOS.
 * Déplaçable (souris + tactile), redimensionnable, focus z-index, triple bouton,
 * persistance localStorage complète et restauration de la disposition.
 */
import { KEYS, clamp, readJSON, writeJSON } from './store';

export interface WindowState {
  id: string;
  open: boolean;
  minimized: boolean;
  maximized: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  /** géométrie mémorisée avant maximisation */
  prev: { x: number; y: number; width: number; height: number } | null;
}

export type WindowDefaults = Omit<WindowState, 'zIndex' | 'prev'>;

interface DragCtx {
  pointerId: number;
  captureEl: HTMLElement | null;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  maxX: number;
  maxY: number;
}

interface ResizeCtx {
  pointerId: number;
  captureEl: HTMLElement | null;
  startX: number;
  startY: number;
  originW: number;
  originH: number;
  originX: number;
  originY: number;
  edge: string;
}

const MIN_W = 280;
const MIN_H = 180;

export class WindowManager {
  private root: HTMLElement;
  private states = new Map<string, WindowState>();
  private defaults = new Map<string, WindowDefaults>();
  private topZ = 40;
  private drag: DragCtx | null = null;
  private resize: ResizeCtx | null = null;
  private focusedId: string | null = null;
  private storageKey: string;

  constructor(root: HTMLElement, storageKey: string = KEYS.windows) {
    this.root = root;
    this.storageKey = storageKey;
    this.bindGlobal();
  }

  /* ---------- enregistrement & rendu ---------- */

  register(id: string, defaults: WindowDefaults): WindowState {
    this.defaults.set(id, defaults);
    const saved = readJSON<Record<string, WindowState>>(this.storageKey, {});
    const prev = saved[id];
    const state: WindowState = prev
      ? {
          ...defaults,
          ...prev,
          id,
          prev: prev.prev ?? null,
        }
      : { ...defaults, id, zIndex: ++this.topZ, prev: null };
    this.topZ = Math.max(this.topZ, state.zIndex);
    // recadre toujours dans l'espace de travail courant (petits écrans et premier placement)
    this.constrain(state, !prev || this.isCompact());
    this.states.set(id, state);
    return state;
  }

  get(id: string): WindowState | undefined {
    return this.states.get(id);
  }

  all(): WindowState[] {
    return Array.from(this.states.values());
  }

  /** Applique l'état sur le DOM de la fenêtre correspondante. */
  paint(id: string): void {
    const state = this.states.get(id);
    if (!state) return;
    const node = this.root.querySelector<HTMLElement>(`[data-window="${id}"]`);
    if (!node) return;

    node.classList.toggle('is-open', state.open);
    node.classList.toggle('is-minimized', state.minimized);
    node.classList.toggle('is-maximized', state.maximized);
    node.setAttribute('aria-hidden', state.open && !state.minimized ? 'false' : 'true');
    node.style.zIndex = String(state.zIndex);

    if (state.maximized) {
      const b = this.bounds();
      node.style.transform = `translate3d(${b.x}px, ${b.y}px, 0)`;
      node.style.width = `${b.width}px`;
      node.style.height = `${b.height}px`;
    } else {
      node.style.transform = `translate3d(${state.x}px, ${state.y}px, 0)`;
      node.style.width = `${state.width}px`;
      node.style.height = `${state.height}px`;
    }
  }

  paintAll(): void {
    for (const id of this.states.keys()) this.paint(id);
    this.paintDock();
  }

  /* ---------- bornes de l'espace de travail ---------- */

  private bounds(): { x: number; y: number; width: number; height: number } {
    const pad = 8;
    const top = 8;
    const w = this.root.clientWidth || window.innerWidth;
    const h = this.root.clientHeight || window.innerHeight;
    return {
      x: pad,
      y: top,
      width: Math.max(MIN_W, w - pad * 2),
      height: Math.max(MIN_H, h - top - pad),
    };
  }

  private isCompact(): boolean {
    return (this.root.clientWidth || window.innerWidth) <= 640;
  }

  /* ---------- actions ---------- */

  open(id: string): void {
    const s = this.states.get(id);
    if (!s) return;
    s.open = true;
    s.minimized = false;
    if (this.isCompact()) this.constrain(s, true);
    this.persist();
    this.paint(id);
    this.paintDock();
    this.focus(id);
  }

  close(id: string): void {
    const s = this.states.get(id);
    if (!s) return;
    s.open = false;
    s.minimized = false;
    this.persist();
    this.paint(id);
    this.paintDock();
    if (this.focusedId === id) this.focusTopmost();
  }

  minimize(id: string): void {
    const s = this.states.get(id);
    if (!s) return;
    s.minimized = true;
    this.persist();
    this.paint(id);
    this.paintDock();
    if (this.focusedId === id) this.focusTopmost();
  }

  restore(id: string): void {
    const s = this.states.get(id);
    if (!s) return;
    s.minimized = false;
    s.open = true;
    if (this.isCompact()) this.constrain(s, true);
    this.persist();
    this.paint(id);
    this.paintDock();
    this.focus(id);
  }

  toggleMinimize(id: string): void {
    const s = this.states.get(id);
    if (!s) return;
    if (s.minimized) this.restore(id);
    else this.minimize(id);
  }

  toggleMaximize(id: string): void {
    const s = this.states.get(id);
    if (!s) return;
    if (s.maximized) {
      if (s.prev) {
        s.x = s.prev.x;
        s.y = s.prev.y;
        s.width = s.prev.width;
        s.height = s.prev.height;
      }
      s.maximized = false;
      s.prev = null;
    } else {
      s.prev = { x: s.x, y: s.y, width: s.width, height: s.height };
      const b = this.bounds();
      s.x = b.x;
      s.y = b.y;
      s.width = b.width;
      s.height = b.height;
      s.maximized = true;
    }
    this.persist();
    this.paint(id);
    this.paintDock();
    this.focus(id);
  }

  focus(id: string): void {
    const s = this.states.get(id);
    if (!s) return;
    let maxZ = this.topZ;
    for (const w of this.states.values()) {
      if (w.zIndex > maxZ) maxZ = w.zIndex;
    }
    this.topZ = maxZ;
    if (this.focusedId === id && s.open && !s.minimized && s.zIndex === maxZ) return;

    s.zIndex = ++this.topZ;
    s.open = true;
    if (s.minimized) s.minimized = false;
    this.focusedId = id;
    this.persist();
    this.paint(id);
    this.paintDock();
    document.dispatchEvent(new CustomEvent('conc:focus', { detail: { id } }));
  }

  /** Met à jour la marque de focus sur la fenêtre visible la plus haute. */
  focusTopmost(): void {
    let best: WindowState | null = null;
    for (const w of this.states.values()) {
      if (w.open && !w.minimized && (!best || w.zIndex > best.zIndex)) {
        best = w;
      }
    }
    this.focusedId = best?.id ?? null;
    document.dispatchEvent(new CustomEvent('conc:focus', { detail: { id: this.focusedId } }));
  }

  /** Ramène une fenêtre ouverte en dehors des bornes visibles. */
  private constrain(s: WindowState, fit = false): void {
    const b = this.bounds();
    s.width = clamp(s.width, Math.min(MIN_W, b.width), b.width);
    s.height = clamp(s.height, Math.min(MIN_H, b.height), b.height);
    // Deux régimes :
    //  - fit = true  : la fenêtre entière reste visible (reflow / reset / viewport réduit) ;
    //  - fit = false : on tolère un dépassement, mais on garde toujours une amorce
    //    visible (120 px sur les côtés, la barre de titre en bas). Ces bornes doivent
    //    être *identiques* à celles du drag, sinon une position atteignable à la souris
    //    est recadrée au rechargement et la disposition n'est pas fidèlement restaurée.
    const slackX = fit ? 0 : 120;
    const slackY = fit ? 0 : 44;
    const minX = fit ? b.x : -s.width + slackX;
    const maxX = Math.max(minX, b.x + b.width - (fit ? s.width : slackX));
    const minY = fit ? b.y : 0;
    const maxY = Math.max(minY, b.y + b.height - (fit ? s.height : slackY));
    s.x = clamp(s.x, minX, maxX);
    s.y = clamp(s.y, minY, maxY);
  }

  resetLayout(): void {
    this.topZ = 40;
    for (const [id, s] of this.states) {
      const d = this.defaults.get(id);
      if (!d) continue;
      s.x = d.x;
      s.y = d.y;
      s.width = d.width;
      s.height = d.height;
      s.open = d.open;
      s.minimized = false;
      s.maximized = false;
      s.prev = null;
      s.zIndex = ++this.topZ;
      this.constrain(s, true);
      this.paint(id);
    }
    this.persist();
    this.paintDock();
  }

  /** Recadre toutes les fenêtres après un changement de taille de viewport. */
  reflow(): void {
    for (const [id, s] of this.states) {
      this.constrain(s, true);
      this.paint(id);
    }
    this.persist();
  }

  private persist(): void {
    const obj: Record<string, WindowState> = {};
    for (const [id, s] of this.states) obj[id] = s;
    writeJSON(this.storageKey, obj);
  }

  private paintDock(): void {
    for (const [id, s] of this.states) {
      const item = document.querySelector<HTMLElement>(`[data-dock-app="${id}"]`);
      if (!item) continue;
      item.classList.toggle('is-open', s.open && !s.minimized);
      item.classList.toggle('is-minimized', s.open && s.minimized);
      item.setAttribute('aria-pressed', s.open && !s.minimized ? 'true' : 'false');
    }
  }

  /* ---------- interactions ---------- */

  private bindGlobal(): void {
    const move = (ev: PointerEvent) => {
      if (this.drag) {
        if (ev.pointerId !== this.drag.pointerId) return;
        const s = this.states.get(this.dragId ?? '');
        if (!s) return;
        const dx = ev.clientX - this.drag.startX;
        const dy = ev.clientY - this.drag.startY;
        s.x = clamp(this.drag.originX + dx, -s.width + 120, this.drag.maxX);
        s.y = clamp(this.drag.originY + dy, 0, this.drag.maxY);
        this.paint(s.id);
        return;
      }
      if (this.resize) {
        if (ev.pointerId !== this.resize.pointerId) return;
        const s = this.states.get(this.resizeId ?? '');
        if (!s) return;
        const dx = ev.clientX - this.resize.startX;
        const dy = ev.clientY - this.resize.startY;
        const b = this.bounds();
        const edge = this.resize.edge;
        let w = this.resize.originW;
        let h = this.resize.originH;
        let x = this.resize.originX;
        let y = this.resize.originY;
        if (edge.includes('e')) w = clamp(this.resize.originW + dx, MIN_W, b.x + b.width - x);
        if (edge.includes('s')) h = clamp(this.resize.originH + dy, MIN_H, b.y + b.height - y);
        if (edge.includes('w')) {
          const nw = clamp(this.resize.originW - dx, MIN_W, this.resize.originX + this.resize.originW - b.x);
          x = this.resize.originX + (this.resize.originW - nw);
          w = nw;
        }
        if (edge.includes('n')) {
          const nh = clamp(this.resize.originH - dy, MIN_H, this.resize.originY + this.resize.originH - b.y);
          y = this.resize.originY + (this.resize.originH - nh);
          h = nh;
        }
        s.width = w;
        s.height = h;
        s.x = x;
        s.y = y;
        s.maximized = false;
        this.paint(s.id);
      }
    };

    const finish = (ev?: Event) => {
      const pid = ev && 'pointerId' in ev ? (ev as PointerEvent).pointerId : null;
      if (this.drag && (pid === null || pid === this.drag.pointerId)) {
        try {
          this.drag.captureEl?.releasePointerCapture?.(this.drag.pointerId);
        } catch {
          /* noop */
        }
        this.drag = null;
        this.dragId = null;
        document.body.classList.remove('conc-dragging');
        this.persist();
      }
      if (this.resize && (pid === null || pid === this.resize.pointerId)) {
        try {
          this.resize.captureEl?.releasePointerCapture?.(this.resize.pointerId);
        } catch {
          /* noop */
        }
        this.resize = null;
        this.resizeId = null;
        document.body.classList.remove('conc-resizing');
        delete document.body.dataset.resizeEdge;
        this.persist();
      }
    };

    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('resize', () => this.reflow());
    window.addEventListener('blur', finish);
  }

  private dragId: string | null = null;
  private resizeId: string | null = null;

  startDrag(id: string, ev: PointerEvent): void {
    const s = this.states.get(id);
    if (!s || ev.button !== 0) return;
    // Les feux macOS sont des enfants de la barre de titre : si l'on capture le pointeur
    // depuis la barre, le `click` est réémis sur la barre et les boutons ne reçoivent rien.
    const target = ev.target as HTMLElement | null;
    if (target?.closest('[data-win-close], [data-win-min], [data-win-zoom]')) return;
    this.focus(id);
    if (s.maximized) return;
    const b = this.bounds();
    const captureEl = ev.currentTarget as HTMLElement | null;
    this.dragId = id;
    this.drag = {
      pointerId: ev.pointerId,
      captureEl,
      startX: ev.clientX,
      startY: ev.clientY,
      originX: s.x,
      originY: s.y,
      maxX: b.x + b.width - 120,
      maxY: b.y + b.height - 44,
    };
    document.body.classList.add('conc-dragging');
    ev.preventDefault();
    try {
      captureEl?.setPointerCapture?.(ev.pointerId);
    } catch {
      /* noop */
    }
  }

  startResize(id: string, edge: string, ev: PointerEvent): void {
    const s = this.states.get(id);
    if (!s || ev.button !== 0) return;
    this.focus(id);
    if (s.maximized) return;
    const captureEl = ev.currentTarget as HTMLElement | null;
    this.resizeId = id;
    this.resize = {
      pointerId: ev.pointerId,
      captureEl,
      startX: ev.clientX,
      startY: ev.clientY,
      originW: s.width,
      originH: s.height,
      originX: s.x,
      originY: s.y,
      edge,
    };
    document.body.classList.add('conc-resizing');
    document.body.dataset.resizeEdge = edge;
    ev.preventDefault();
    try {
      captureEl?.setPointerCapture?.(ev.pointerId);
    } catch {
      /* noop */
    }
  }

  setDockReserved(_px: number): void {
    // `.conc-desk` exclut déjà le dock via sa hauteur CSS.
  }
}
