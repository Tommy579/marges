/** Lecteur YouTube intégré : parsing d'URL + presets. */
import { KEYS, readJSON, writeJSON } from './store';

export interface YtPreset {
  id: string;
  label: string;
  hint: string;
}

export const YT_PRESETS: YtPreset[] = [
  { id: 'jfKfPfyJRdk', label: 'Lofi Girl', hint: 'beats to relax / study to' },
  { id: '4xDzrJKXOOY', label: 'Synthwave', hint: 'nuit synthétique' },
  { id: 'u_KV1SS1R6Q', label: 'Piano classique', hint: 'clavier apaisé' },
  { id: 'mPZkdNFkNps', label: 'Pluie', hint: 'ondes sur la vitre' },
  { id: 'GJRYrFMYjFw', label: 'Bibliothèque', hint: 'rumeur feutrée' },
];

/** Extrait un ID vidéo depuis n'importe quelle forme d'URL YouTube. */
export function parseYouTubeId(input: string): string | null {
  const raw = (input || '').trim();
  if (!raw) return null;
  // ID brut
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    const host = url.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com')
    ) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split('/').filter(Boolean);
      const idx = parts.findIndex((p) => p === 'embed' || p === 'v' || p === 'shorts' || p === 'live');
      const candidate = idx !== -1 ? parts[idx + 1] : parts[parts.length - 1];
      if (candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate)) return candidate;
    }
  } catch {
    return null;
  }
  return null;
}

export function embedUrl(id: string, params: { mute?: boolean; loop?: boolean } = {}): string {
  const q = new URLSearchParams({
    autoplay: '1',
    playsinline: '1',
    rel: '0',
    modestbranding: '1',
    loop: params.loop === false ? '0' : '1',
    playlist: id,
    // active l'API IFrame : indispensable pour piloter play/pause/volume sans recharger l'iframe
    enablejsapi: '1',
  });
  if (params.mute) q.set('mute', '1');
  if (typeof window !== 'undefined' && window.location?.origin) {
    q.set('origin', window.location.origin);
  }
  return `https://www.youtube-nocookie.com/embed/${id}?${q.toString()}`;
}

export type YtCommand = 'playVideo' | 'pauseVideo' | 'mute' | 'unMute' | 'setVolume';

/**
 * Envoie une commande à l'API IFrame YouTube via postMessage.
 * Ne recharge jamais l'iframe : le lecteur reste en place (pas de coupure audio).
 */
export function ytCommand(iframe: HTMLIFrameElement | null, func: YtCommand, args: unknown[] = []): void {
  if (!iframe) return;
  try {
    iframe.contentWindow?.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      'https://www.youtube-nocookie.com',
    );
  } catch {
    /* noop — iframe cross-origin non prête */
  }
}

export interface ScenesState {
  mode: 'scene' | 'youtube';
  scene: string;
  youtubeId: string;
  dim: number; // 0-90 overlay d'assombrissement
  blur: number; // 0-20 px
  grain: boolean;
  ytMuted: boolean;
  ytVolume: number;
  ytPlaying: boolean;
  lastUrl: string;
}

export const DEFAULT_SCENES: ScenesState = {
  mode: 'scene',
  scene: 'rain',
  youtubeId: '',
  dim: 42,
  blur: 0,
  grain: true,
  ytMuted: true,
  ytVolume: 60,
  ytPlaying: true,
  lastUrl: '',
};

export function loadScenes(): ScenesState {
  const saved = readJSON<Partial<ScenesState>>(KEYS.scenes, {});
  return { ...DEFAULT_SCENES, ...saved };
}

export function saveScenes(state: ScenesState): void {
  writeJSON(KEYS.scenes, state);
}
