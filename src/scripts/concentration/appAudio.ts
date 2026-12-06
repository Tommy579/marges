/** Contrôleur du mixeur audio (Web Audio API) + analyseur visuel. */
import { PRESETS, TRACKS, audio, type TrackId } from './audio';
import { el, on } from './store';
import { themeColorAlpha } from './themeColors';

export interface AudioApi {
  toggleMute(): boolean;
  isMuted(): boolean;
  syncTopBar(): void;
}

export function initAudio(): AudioApi {
  // racine conservée pour d'éventuelles extensions
  const masterInput = el<HTMLInputElement>('[data-audio-master]');
  const masterOut = el<HTMLOutputElement>('[data-audio-master-out]');
  const muteBtn = el<HTMLButtonElement>('[data-audio-mute]');
  const muteLabel = el<HTMLElement>('[data-audio-mute-label]');

  /* ---------- rendu de l'état ---------- */

  function syncTrack(id: TrackId): void {
    const row = document.querySelector<HTMLElement>(`[data-track="${id}"]`);
    const on_ = audio.isActive(id);
    if (row) row.classList.toggle('is-on', on_);
    const btn = document.querySelector<HTMLButtonElement>(`[data-track-toggle="${id}"]`);
    if (btn) btn.setAttribute('aria-pressed', on_ ? 'true' : 'false');
    const range = document.querySelector<HTMLInputElement>(`[data-track-volume="${id}"]`);
    const vol = audio.volumes[id] ?? 0;
    if (range && document.activeElement !== range) range.value = String(vol);
    const out = document.querySelector<HTMLOutputElement>(`[data-track-out="${id}"]`);
    if (out) out.textContent = String(vol);
  }

  function syncAll(): void {
    for (const t of TRACKS) syncTrack(t.id);
    if (masterInput && document.activeElement !== masterInput) masterInput.value = String(audio.masterVolume);
    if (masterOut) masterOut.textContent = String(audio.masterVolume);
    if (muteBtn) muteBtn.setAttribute('aria-pressed', audio.muted ? 'true' : 'false');
    if (muteLabel) muteLabel.textContent = audio.muted ? 'Son coupé' : 'Muet';
    syncTopBar();
  }

  function syncTopBar(): void {
    const btn = document.querySelector<HTMLButtonElement>('[data-act="mute"]');
    if (btn) btn.setAttribute('aria-pressed', audio.muted ? 'true' : 'false');
    const label = document.querySelector<HTMLElement>('[data-mute-label]');
    if (label) label.textContent = audio.muted ? 'Muet' : 'Son';
  }

  /* ---------- écouteurs pistes ---------- */

  document.querySelectorAll<HTMLButtonElement>('[data-track-toggle]').forEach((btn) => {
    on(btn, 'click', async () => {
      const id = btn.dataset.trackToggle as TrackId | undefined;
      if (!id) return;
      await audio.ensureContext();
      const nowOn = await audio.toggle(id);
      if (nowOn && (audio.volumes[id] ?? 0) === 0) {
        audio.setVolume(id, 42);
      }
      syncTrack(id);
      syncAll();
    });
  });

  document.querySelectorAll<HTMLInputElement>('[data-track-volume]').forEach((input) => {
    const id = input.dataset.trackVolume as TrackId | undefined;
    if (!id) return;
    on(input, 'input', () => {
      const v = Math.max(0, Math.min(100, parseInt(input.value || '0', 10) || 0));
      const out = document.querySelector<HTMLOutputElement>(`[data-track-out="${id}"]`);
      if (out) out.textContent = String(v);
      audio.setVolume(id, v);
      if (v > 0 && !audio.isActive(id)) {
        void audio.startTrack(id).then(() => syncTrack(id));
      } else if (v === 0 && audio.isActive(id)) {
        audio.stopTrack(id);
        syncTrack(id);
      }
    });
    on(input, 'change', () => syncAll());
  });

  /* ---------- maître ---------- */

  on(masterInput, 'input', () => {
    const v = Math.max(0, Math.min(100, parseInt(masterInput?.value || '0', 10) || 0));
    if (masterOut) masterOut.textContent = String(v);
    audio.setMasterVolume(v);
  });

  on(muteBtn, 'click', () => {
    void audio.ensureContext().then(() => {
      audio.toggleMuted();
      syncAll();
    });
  });

  on(el('[data-act="mute"]'), 'click', () => {
    void audio.ensureContext().then(() => {
      audio.toggleMuted();
      syncAll();
    });
  });

  on(el('[data-audio-stopall]'), 'click', () => {
    audio.stopAll();
    for (const t of TRACKS) audio.volumes[t.id] = 0;
    syncAll();
  });

  /* ---------- presets ---------- */

  document.querySelectorAll<HTMLButtonElement>('[data-mix-preset]').forEach((btn) => {
    on(btn, 'click', async () => {
      const preset = PRESETS.find((p) => p.id === btn.dataset.mixPreset);
      if (!preset) return;
      await audio.ensureContext();
      audio.applyPreset(preset.volumes);
      window.setTimeout(syncAll, 30);
    });
  });

  /* ---------- visualiseur ---------- */

  const viz = el<HTMLCanvasElement>('[data-audio-viz]');
  let vctx: CanvasRenderingContext2D | null = null;
  if (viz) vctx = viz.getContext('2d');
  let vizRaf = 0;

  function sizeViz(): void {
    if (!viz) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    viz.width = Math.floor(viz.clientWidth * dpr);
    viz.height = Math.floor(34 * dpr);
    vctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawViz(): void {
    vizRaf = requestAnimationFrame(drawViz);
    if (!viz || !vctx) return;
    const w = viz.clientWidth;
    const h = 34;
    vctx.clearRect(0, 0, w, h);
    const analyser = audio.getAnalyser();
    const bars = 48;
    const barW = w / bars;

    if (!analyser) {
      vctx.fillStyle = themeColorAlpha('--c-ink', 0.1);
      for (let i = 0; i < bars; i++) {
        vctx.fillRect(i * barW + 1, h - 2, barW - 2, 1.5);
      }
      return;
    }
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);
    for (let i = 0; i < bars; i++) {
      const idx = Math.floor(Math.pow(i / bars, 1.5) * (data.length * 0.55));
      const v = data[idx] / 255;
      const bh = Math.max(1.5, v * h * 0.92);
      vctx.fillStyle = audio.muted
        ? themeColorAlpha('--c-muted', 0.22)
        : themeColorAlpha('--c-accent', 0.32 + v * 0.6);
      vctx.fillRect(i * barW + 1, h - bh, Math.max(1, barW - 2), bh);
    }
  }

  if (viz) {
    sizeViz();
    window.addEventListener('resize', sizeViz);
    drawViz();
  }

  document.addEventListener('visibilitychange', () => {
    if (!viz) return;
    if (document.hidden) cancelAnimationFrame(vizRaf);
    else {
      drawViz();
    }
  });

  syncAll();

  return {
    toggleMute: () => {
      const m = audio.toggleMuted();
      syncAll();
      return m;
    },
    isMuted: () => audio.muted,
    syncTopBar,
  };
}
