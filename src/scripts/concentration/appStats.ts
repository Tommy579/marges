/** Contrôleur de l'application Bilan (stats + citations). */
import { allDays, quoteOfDay, today, weekTotal } from './stats';
import { el, formatDuration, on } from './store';
import { themeColorAlpha } from './themeColors';
import { THEME_CHANGE_EVENT } from '../../utils/theme';

export function initStats(): { refresh(): void } {
  const root = el<HTMLElement>('[data-stats]');
  if (!root) return { refresh: () => {} };

  const todayOut = el<HTMLElement>('[data-stat-today]', root);
  const cyclesOut = el<HTMLElement>('[data-stat-cycles]', root);
  const weekOut = el<HTMLElement>('[data-stat-week]', root);
  const tasksOut = el<HTMLElement>('[data-stat-tasks]', root);
  const quoteText = el<HTMLElement>('[data-quote-text]', root);
  const quoteAuthor = el<HTMLElement>('[data-quote-author]', root);
  const spark = el<HTMLCanvasElement>('[data-stat-spark]', root);

  function drawSpark(): void {
    if (!spark) return;
    const ctx = spark.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = spark.clientWidth || 240;
    const cssH = 52;
    spark.width = Math.floor(cssW * dpr);
    spark.height = Math.floor(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const days = allDays().slice(-14);
    const pad = 6;
    const max = Math.max(1, ...days.map((d) => d.focusSeconds));
    const bottom = cssH - pad;

    if (!days.length) {
      ctx.fillStyle = themeColorAlpha('--c-muted', 0.5);
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText('aucune donnée', pad, cssH / 2 + 3);
      return;
    }

    const step = (cssW - pad * 2) / Math.max(1, days.length);
    const bw = Math.max(2, Math.min(14, step * 0.6));

    days.forEach((d, i) => {
      const h = Math.max(1.5, (d.focusSeconds / max) * (cssH - pad * 2));
      const x = pad + i * step + (step - bw) / 2;
      ctx.fillStyle =
        i === days.length - 1
          ? themeColorAlpha('--c-accent', 0.92)
          : themeColorAlpha('--c-ink', 0.22);
      ctx.fillRect(x, bottom - h, bw, h);
    });
  }

  function refresh(): void {
    const d = today();
    if (todayOut) todayOut.textContent = formatDuration(d.focusSeconds);
    if (cyclesOut) cyclesOut.textContent = String(d.cycles);
    if (weekOut) weekOut.textContent = formatDuration(weekTotal());
    if (tasksOut) tasksOut.textContent = String(d.tasksDone);
    drawSpark();
  }

  const q = quoteOfDay();
  if (quoteText) quoteText.textContent = `« ${q.text} »`;
  if (quoteAuthor) quoteAuthor.textContent = q.author;

  on(window, 'resize', drawSpark);
  if (spark?.parentElement && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => drawSpark()).observe(spark.parentElement);
  }
  window.addEventListener(THEME_CHANGE_EVENT, () => window.requestAnimationFrame(drawSpark));
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => window.requestAnimationFrame(drawSpark));
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(() => window.requestAnimationFrame(drawSpark)).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-ambiance'],
    });
  }
  document.addEventListener('conc:stats', refresh);
  document.addEventListener('conc:timer-complete', refresh);
  document.addEventListener('conc:focus', () => window.setTimeout(drawSpark, 60));

  refresh();
  return { refresh };
}
