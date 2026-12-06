/**
 * Résolution des jetons de couleur du thème pour les rendus <canvas>.
 *
 * Les canvas ne connaissent pas les variables CSS : on lit la valeur
 * calculée sur `:root` (qui bascule entre mode clair et sombre) puis on
 * la convertit en `rgba()` pour obtenir les variantes translucides.
 */

const FALLBACK: Record<string, string> = {
  '--c-ink': '#f4efe6',
  '--c-muted': '#a89e90',
  '--c-accent': '#d8734f',
  '--c-green': '#4bbf73',
};

/** Lit un jeton de thème courant (ex. `--c-ink`) sous forme de couleur CSS. */
export function themeColor(token: string): string {
  if (typeof window === 'undefined') return FALLBACK[token] ?? '#000';
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim();
  return raw || (FALLBACK[token] ?? '#000');
}

/** Convertit une couleur CSS (hex ou rgb/rgba) en `rgba(r, g, b, a)`. */
function toRgba(color: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const hex = color.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (h.length === 6 || h.length === 8) {
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      return `rgba(${r},${g},${b},${a})`;
    }
  }
  const rgb = color.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (rgb) {
    return `rgba(${rgb[1]},${rgb[2]},${rgb[3]},${a})`;
  }
  return color;
}

/** Couleur d'un jeton de thème, avec une opacité donnée. */
export function themeColorAlpha(token: string, alpha: number): string {
  return toRgba(themeColor(token), alpha);
}
