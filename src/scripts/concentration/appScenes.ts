/** Contrôleur d'arrière-plan : vidéos/photos libres de droits, repli Canvas + YouTube. */
import { SCENES, SceneRenderer, type SceneId } from './scenes';
import { embedUrl, loadScenes, parseYouTubeId, saveScenes, ytCommand, type ScenesState } from './youtube';
import { el, on, writeJSON, KEYS } from './store';
import { url } from '../../utils/url';

export interface ScenesApi {
  state: ScenesState;
  setZen(zen: boolean): void;
}

export function initScenes(): ScenesApi {
  const canvas = el<HTMLCanvasElement>('[data-scene-canvas]');
  const img = el<HTMLImageElement>('[data-scene-img]');
  const video = el<HTMLVideoElement>('[data-scene-video]');
  const ytWrap = el<HTMLElement>('[data-yt-wrap]');
  const iframe = el<HTMLIFrameElement>('[data-yt-iframe]');
  const dimLayer = el<HTMLElement>('[data-scene-dim]');
  const grainLayer = el<HTMLElement>('[data-scene-grain]');
  const state = loadScenes();

  const renderer = canvas ? new SceneRenderer(canvas) : null;
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  function persist(): void {
    saveScenes(state);
  }

  /* ---------- visuel ---------- */

  function applyVisuals(): void {
    if (dimLayer) dimLayer.style.opacity = String(Math.max(0, Math.min(90, state.dim)) / 100);
    if (grainLayer) grainLayer.hidden = !state.grain;
    const blur = state.blur > 0 ? `blur(${state.blur}px)` : '';
    if (canvas) canvas.style.filter = blur;
    if (img) img.style.filter = blur;
    if (video) video.style.filter = blur;
    if (ytWrap) ytWrap.style.filter = blur;
  }

  function hideMedia(): void {
    if (video) {
      video.pause();
      video.hidden = true;
    }
    if (img) {
      img.hidden = true;
    }
  }

  function fallbackToCanvas(id: SceneId): void {
    hideMedia();
    if (canvas) canvas.style.opacity = '1';
    renderer?.setScene(id);
    renderer?.start();
  }

  function showSceneMedia(id: SceneId): void {
    const def = SCENES.find((s) => s.id === id) ?? SCENES[0];
    if (!def) {
      fallbackToCanvas(id);
      return;
    }
    if (def.kind === 'video' && !reducedMotion() && video) {
      if (img) img.hidden = true;
      const mediaUrl = url(def.media);
      const posterUrl = url(def.poster);
      if (video.dataset.sceneSrc !== mediaUrl) {
        video.poster = posterUrl;
        video.src = mediaUrl;
        video.dataset.sceneSrc = mediaUrl;
      }
      video.hidden = false;
      video.style.opacity = '1';
      if (canvas) canvas.style.opacity = '0';
      renderer?.pause();
      void video.play().catch(() => {});
      return;
    }
    if (img) {
      if (video) {
        video.pause();
        video.hidden = true;
      }
      const posterUrl = url(def.poster);
      if (img.dataset.sceneSrc !== posterUrl) {
        img.src = posterUrl;
        img.dataset.sceneSrc = posterUrl;
      }
      img.hidden = false;
      img.style.opacity = '1';
      if (canvas) canvas.style.opacity = '0';
      renderer?.pause();
      return;
    }
    fallbackToCanvas(id);
  }

  function syncControls(): void {
    const dim = document.querySelector<HTMLInputElement>('[data-vis="dim"]');
    const blur = document.querySelector<HTMLInputElement>('[data-vis="blur"]');
    const grain = document.querySelector<HTMLInputElement>('[data-vis="grain"]');
    if (dim) dim.value = String(state.dim);
    if (blur) blur.value = String(state.blur);
    if (grain) grain.checked = state.grain;
    document.querySelectorAll<HTMLOutputElement>('[data-vis-out="dim"]').forEach((o) => (o.textContent = String(state.dim)));
    document.querySelectorAll<HTMLOutputElement>('[data-vis-out="blur"]').forEach((o) => (o.textContent = String(state.blur)));

    document.querySelectorAll<HTMLButtonElement>('[data-scene-mode]').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.sceneMode === state.mode ? 'true' : 'false');
    });
    document.querySelectorAll<HTMLElement>('[data-panel]').forEach((p) => {
      p.hidden = p.dataset.panel !== state.mode;
    });
    document.querySelectorAll<HTMLButtonElement>('[data-scene-pick]').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.scenePick === state.scene ? 'true' : 'false');
    });
    const ytInput = document.querySelector<HTMLInputElement>('[data-yt-input]');
    if (ytInput && document.activeElement !== ytInput) ytInput.value = state.lastUrl || state.youtubeId || '';
    const vol = document.querySelector<HTMLInputElement>('[data-yt-volume]');
    if (vol) vol.value = String(state.ytVolume);
    document.querySelectorAll<HTMLOutputElement>('[data-yt-volume-out]').forEach((o) => (o.textContent = String(state.ytVolume)));
    const muteBtn = document.querySelector<HTMLButtonElement>('[data-yt-mute]');
    if (muteBtn) {
      muteBtn.setAttribute('aria-pressed', state.ytMuted ? 'true' : 'false');
      muteBtn.textContent = state.ytMuted ? 'Muet' : 'Son';
    }
    const playBtn = document.querySelector<HTMLButtonElement>('[data-yt-playpause]');
    if (playBtn) {
      playBtn.setAttribute('aria-pressed', state.ytPlaying ? 'true' : 'false');
      playBtn.textContent = state.ytPlaying ? 'Pause' : 'Lecture';
    }
    document.querySelectorAll<HTMLButtonElement>('[data-yt-preset]').forEach((b) => {
      const active = Boolean(state.youtubeId && b.dataset.ytPreset === state.youtubeId);
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  /* ---------- YouTube ---------- */

  /** Applique volume / mute / lecture à l'iframe via l'API IFrame (sans rechargement). */
  function syncYouTubeState(): void {
    if (!iframe) return;
    ytCommand(iframe, 'setVolume', [state.ytVolume]);
    ytCommand(iframe, state.ytMuted ? 'mute' : 'unMute');
    ytCommand(iframe, state.ytPlaying ? 'playVideo' : 'pauseVideo');
  }

  function loadYouTube(id: string, opts: { mute?: boolean } = {}): void {
    if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      setStatus('Lien YouTube non reconnu.');
      return;
    }
    state.youtubeId = id;
    if (opts.mute !== undefined) state.ytMuted = opts.mute;
    const muted = state.ytMuted;
    state.mode = 'youtube';
    let alreadyLoaded = true;
    if (iframe) {
      // on ne recharge l'iframe que si l'ID a réellement changé (ou pas encore chargé)
      if (iframe.dataset.loadedId !== id) {
        alreadyLoaded = false;
        iframe.src = embedUrl(id, { mute: muted });
        iframe.dataset.loadedId = id;
      }
    }
    if (ytWrap) {
      ytWrap.hidden = false;
      ytWrap.classList.add('is-live');
    }
    hideMedia();
    if (canvas) canvas.style.opacity = '0';
    renderer?.pause();
    persist();
    syncControls();
    if (alreadyLoaded) syncYouTubeState();
    setStatus(`Vidéo ${id} en cours.`);
  }

  function stopYouTube(showScene = true): void {
    if (iframe) {
      iframe.src = 'about:blank';
      delete iframe.dataset.loadedId;
    }
    if (ytWrap) {
      ytWrap.classList.remove('is-live');
    }
    if (showScene) {
      state.mode = 'scene';
      persist();
      syncControls();
      const id = (SCENES.some((s) => s.id === state.scene) ? state.scene : 'rain') as SceneId;
      showSceneMedia(id);
    }
  }

  function setStatus(text: string): void {
    const s = document.querySelector<HTMLElement>('[data-yt-status]');
    if (s) s.textContent = text;
  }

  function applyScene(id: SceneId): void {
    state.scene = id;
    state.mode = 'scene';
    persist();
    if (iframe) {
      iframe.src = 'about:blank';
      delete iframe.dataset.loadedId;
    }
    if (ytWrap) {
      ytWrap.classList.remove('is-live');
    }
    showSceneMedia(id);
    syncControls();
  }

  /* ---------- initialisation ---------- */

  const initialScene = (SCENES.some((s) => s.id === state.scene) ? state.scene : 'rain') as SceneId;
  applyVisuals();
  syncControls();
  if (state.mode === 'youtube' && state.youtubeId) {
    loadYouTube(state.youtubeId, { mute: true });
  } else {
    showSceneMedia(initialScene);
  }

  on(video, 'error', () => {
    if (state.mode === 'scene') fallbackToCanvas(state.scene as SceneId);
  });
  on(img, 'error', () => {
    if (state.mode === 'scene') fallbackToCanvas(state.scene as SceneId);
  });

  // pause du rendu quand l'onglet est caché (économie CPU)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      renderer?.pause();
      if (video && !video.hidden) video.pause();
      return;
    }
    if (state.mode === 'scene') {
      const id = (SCENES.some((s) => s.id === state.scene) ? state.scene : 'rain') as SceneId;
      const def = SCENES.find((s) => s.id === id);
      if (def?.kind === 'video' && !reducedMotion() && video && !video.hidden) {
        void video.play().catch(() => {});
      } else if (canvas && canvas.style.opacity === '1') {
        renderer?.start();
      }
    }
  });

  /* ---------- écouteurs ---------- */

  // à chaque (re)chargement du lecteur, on réapplique volume / mute / lecture
  on(iframe, 'load', () => {
    if (!iframe || state.mode !== 'youtube' || !iframe.dataset.loadedId) return;
    syncYouTubeState();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-scene-pick]').forEach((btn) => {
    on(btn, 'click', () => {
      const id = btn.dataset.scenePick as SceneId | undefined;
      if (id) applyScene(id);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-scene-mode]').forEach((btn) => {
    on(btn, 'click', () => {
      const mode = btn.dataset.sceneMode;
      if (mode === 'youtube') {
        state.mode = 'youtube';
        if (state.youtubeId && iframe && iframe.dataset.loadedId !== state.youtubeId) {
          loadYouTube(state.youtubeId);
        } else {
          persist();
          syncControls();
          syncYouTubeState();
          if (state.youtubeId) {
            hideMedia();
            if (canvas) canvas.style.opacity = '0';
          }
        }
      } else {
        stopYouTube(true);
      }
    });
  });

  const ytForm = el<HTMLFormElement>('[data-yt-form]');
  const ytInput = el<HTMLInputElement>('[data-yt-input]');
  on(ytForm, 'submit', (ev) => {
    ev.preventDefault();
    const raw = ytInput?.value ?? '';
    const id = parseYouTubeId(raw);
    if (!id) {
      setStatus('URL non reconnue — collez un lien youtube.com/watch?v=…, youtu.be/…, ou un ID de 11 caractères.');
      return;
    }
    state.lastUrl = raw.trim();
    loadYouTube(id);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-yt-preset]').forEach((btn) => {
    on(btn, 'click', () => {
      const id = btn.dataset.ytPreset;
      if (!id) return;
      state.lastUrl = `https://www.youtube.com/watch?v=${id}`;
      loadYouTube(id);
    });
  });

  const playBtn = el<HTMLButtonElement>('[data-yt-playpause]');
  on(playBtn, 'click', () => {
    if (!iframe || !state.youtubeId) return;
    state.ytPlaying = !state.ytPlaying;
    // pilotage via l'API IFrame : aucun rechargement de src, donc aucune coupure audio
    ytCommand(iframe, state.ytPlaying ? 'playVideo' : 'pauseVideo');
    if (playBtn) {
      playBtn.setAttribute('aria-pressed', state.ytPlaying ? 'true' : 'false');
      playBtn.textContent = state.ytPlaying ? 'Pause' : 'Lecture';
    }
    persist();
  });

  const muteBtn = el<HTMLButtonElement>('[data-yt-mute]');
  on(muteBtn, 'click', () => {
    state.ytMuted = !state.ytMuted;
    if (iframe) {
      ytCommand(iframe, state.ytMuted ? 'mute' : 'unMute');
      if (!state.ytMuted) ytCommand(iframe, 'setVolume', [state.ytVolume]);
    }
    persist();
    syncControls();
  });

  const volInput = el<HTMLInputElement>('[data-yt-volume]');
  on(volInput, 'input', () => {
    state.ytVolume = Math.max(0, Math.min(100, parseInt(volInput?.value || '0', 10) || 0));
    document.querySelectorAll<HTMLOutputElement>('[data-yt-volume-out]').forEach((o) => (o.textContent = String(state.ytVolume)));
    if (iframe) {
      // volume appliqué en temps réel ; un volume > 0 lève aussi le mute pour être audible
      ytCommand(iframe, 'setVolume', [state.ytVolume]);
      if (state.ytVolume > 0 && state.ytMuted) {
        state.ytMuted = false;
        ytCommand(iframe, 'unMute');
        syncControls();
      }
    }
    persist();
  });

  document.querySelectorAll<HTMLInputElement>('[data-vis]').forEach((input) => {
    const key = input.dataset.vis;
    if (key === 'grain') {
      on(input, 'change', () => {
        state.grain = input.checked;
        applyVisuals();
        persist();
      });
      return;
    }
    on(input, 'input', () => {
      const v = Math.max(0, parseInt(input.value || '0', 10) || 0);
      if (key === 'dim') state.dim = v;
      else if (key === 'blur') state.blur = v;
      document.querySelectorAll<HTMLOutputElement>(`[data-vis-out="${key}"]`).forEach((o) => (o.textContent = String(v)));
      applyVisuals();
      persist();
    });
  });

  // compat : le grain est aussi stocké côté scènes
  writeJSON(KEYS.scenes, state);

  return {
    state,
    setZen(zen: boolean) {
      if (zen && state.mode === 'scene') {
        const def = SCENES.find((s) => s.id === state.scene);
        if (def?.kind === 'video' && !reducedMotion() && video && !video.hidden) {
          void video.play().catch(() => {});
        }
      }
    },
  };
}
