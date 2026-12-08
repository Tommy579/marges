/**
 * Résolution des jetons de couleur du thème pour les rendus <canvas>.
 *
 * Les canvas ne connaissent pas les variables CSS : on lit la valeur
 * calculée sur `:root` (qui bascule entre mode clair et sombre) puis on
 * la met en cache et la convertit en `rgba()`.
 */
import { THEME_CHANGE_EVENT } from '../../utils/theme';

const FALLBACK: Record<string, string> = {
  '--c-ink': '#f4efe6',
  '--c-muted': '#a89e90',
  '--c-accent': '#d8734f',
  '--c-green': '#4bbf73',
};

interface Rgb {
  r: number;
  g: number;
  b: number;
}

const colorCache = new Map<string, Rgb | string>();
let listenersInstalled = false;

export function invalidateThemeColorCache(): void {
  colorCache.clear();
}

function ensureCacheInvalidation(): void {
  if (listenersInstalled || typeof window === 'undefined') return;
  listenersInstalled = true;
  window.addEventListener(THEME_CHANGE_EVENT, invalidateThemeColorCache);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', invalidateThemeColorCache);
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    new MutationObserver(() => invalidateThemeColorCache()).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-ambiance'],
    });
  }
}

function parseColor(color: string): Rgb | string {
  const hex = color.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (h.length === 6 || h.length === 8) {
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
      };
    }
  }
  const rgb = color.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (rgb) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
    };
  }
  return color;
}

/** Lit un jeton de thème courant (ex. `--c-ink`) sous forme de couleur CSS. */
export function themeColor(token: string): string {
  if (typeof window === 'undefined') return FALLBACK[token] ?? '#000';
  ensureCacheInvalidation();
  const cached = colorCache.get(token);
  if (cached) {
    return typeof cached === 'string' ? cached : `rgb(${cached.r}, ${cached.g}, ${cached.b})`;
  }
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim();
  const resolved = raw || (FALLBACK[token] ?? '#000');
  colorCache.set(token, parseColor(resolved));
  return resolved;
}

/** Couleur d'un jeton de thème, avec une opacité donnée. */
export function themeColorAlpha(token: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  if (typeof window === 'undefined') {
    const parsed = parseColor(FALLBACK[token] ?? '#000');
    return typeof parsed === 'string' ? parsed : `rgba(${parsed.r},${parsed.g},${parsed.b},${a})`;
  }
  ensureCacheInvalidation();
  let parsed = colorCache.get(token);
  if (!parsed) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    const resolved = raw || (FALLBACK[token] ?? '#000');
    parsed = parseColor(resolved);
    colorCache.set(token, parsed);
  }
  return typeof parsed === 'string' ? parsed : `rgba(${parsed.r},${parsed.g},${parsed.b},${a})`;
}
