/**
 * Préfixe une route avec le BASE_URL d'Astro (ex: '/marges').
 * Fonctionne aussi bien en local (BASE_URL = '/') que sur GitHub Pages (BASE_URL = '/marges/').
 */
export function url(path: string = '/'): string {
  const rawBase =
    typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const base = rawBase.replace(/\/$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;

  if (base) {
    if (cleanPath === base || cleanPath === `${base}/`) {
      return `${base}/`;
    }
    if (cleanPath.startsWith(`${base}/`)) {
      return cleanPath;
    }
  }

  if (cleanPath === '/' && base) {
    return `${base}/`;
  }
  return `${base}${cleanPath}`;
}

/**
 * Valide et normalise un chemin interne même-origine.
 * Rejette les URL externes, protocol-relative (`//`), antislash (`/\`),
 * ainsi que les schémas dangereux (`javascript:`, `data:`, `vbscript:`).
 */
export function sanitizeSameOriginPath(raw: unknown, fallback = '/'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return fallback;
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;

  try {
    const parsed = new URL(trimmed, 'https://marges.local');
    if (parsed.origin !== 'https://marges.local') return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Valide une URL externe (http:// ou https:// uniquement).
 * Retourne null si le schéma est dangereux ou si l'URL est invalide.
 */
export function sanitizeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('//') || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}
