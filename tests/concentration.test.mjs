import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadProjectModule, closeAllViteServers, PROJECT_ROOT } from './helpers/loadModule.mjs';
import { installBrowserEnv } from './helpers/browserEnv.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('src/scripts/concentration/youtube.ts — URL & domain validation', () => {
  it('accepts valid YouTube URLs and raw 11-char IDs', async () => {
    const { parseYouTubeId } = await loadProjectModule('src/scripts/concentration/youtube.ts');
    assert.equal(parseYouTubeId('jfKfPfyJRdk'), 'jfKfPfyJRdk');
    assert.equal(parseYouTubeId('https://www.youtube.com/watch?v=jfKfPfyJRdk'), 'jfKfPfyJRdk');
    assert.equal(parseYouTubeId('https://youtu.be/4xDzrJKXOOY?t=10'), '4xDzrJKXOOY');
    assert.equal(parseYouTubeId('https://m.youtube.com/shorts/u_KV1SS1R6Q'), 'u_KV1SS1R6Q');
    assert.equal(parseYouTubeId('https://www.youtube-nocookie.com/embed/mPZkdNFkNps'), 'mPZkdNFkNps');
  });

  it('rejects lookalike domains ending in youtube.com without a dot boundary', async () => {
    const { parseYouTubeId } = await loadProjectModule('src/scripts/concentration/youtube.ts');
    assert.equal(parseYouTubeId('https://evil-youtube.com/watch?v=jfKfPfyJRdk'), null);
    assert.equal(parseYouTubeId('https://phishyoutube-nocookie.com/embed/jfKfPfyJRdk'), null);
    assert.equal(parseYouTubeId('https://vimeo.com/123456789'), null);
    assert.equal(parseYouTubeId(''), null);
  });
});

describe('src/scripts/concentration/stats.ts — calendar week & task counter', () => {
  it('weekTotal counts only the last 7 calendar days', async () => {
    const env = installBrowserEnv();
    try {
      const { weekTotal } = await loadProjectModule('src/scripts/concentration/stats.ts', { fresh: true });
      const { KEYS, todayKey } = await loadProjectModule('src/scripts/concentration/store.ts', { fresh: true });
      const ref = new Date(2026, 11, 8); // 2026-12-08
      const dToday = todayKey(ref);
      const d6 = todayKey(new Date(2026, 11, 2)); // 6 days ago (included)
      const d7 = todayKey(new Date(2026, 11, 1)); // 7 days ago (excluded)
      const dOld = todayKey(new Date(2026, 10, 1)); // > 1 month ago (excluded)

      env.localStorage.setItem(
        KEYS.stats,
        JSON.stringify({
          days: {
            [dOld]: { date: dOld, focusSeconds: 9999, cycles: 5, tasksDone: 2 },
            [d7]: { date: d7, focusSeconds: 500, cycles: 1, tasksDone: 1 },
            [d6]: { date: d6, focusSeconds: 1200, cycles: 1, tasksDone: 1 },
            [dToday]: { date: dToday, focusSeconds: 600, cycles: 1, tasksDone: 0 },
          },
        }),
      );

      assert.equal(weekTotal(ref), 1800);
    } finally {
      env.restore();
    }
  });

  it('adjustTasksDone increments and clamps cleanly at 0', async () => {
    const env = installBrowserEnv();
    try {
      const { adjustTasksDone, today } = await loadProjectModule('src/scripts/concentration/stats.ts', { fresh: true });
      adjustTasksDone(2);
      assert.equal(today().tasksDone, 2);
      adjustTasksDone(-1);
      assert.equal(today().tasksDone, 1);
      adjustTasksDone(-5);
      assert.equal(today().tasksDone, 0);
    } finally {
      env.restore();
    }
  });
});

describe('src/scripts/concentration/notes.ts — resilient loading', () => {
  it('recovers with a default note when storage holds empty or invalid entries', async () => {
    const env = installBrowserEnv();
    try {
      const { loadNotes } = await loadProjectModule('src/scripts/concentration/notes.ts', { fresh: true });
      const { KEYS } = await loadProjectModule('src/scripts/concentration/store.ts', { fresh: true });

      env.localStorage.setItem(KEYS.notes, JSON.stringify([null, { title: 'broken' }]));
      const recovered = loadNotes();
      assert.equal(recovered.length, 1);
      assert.equal(recovered[0].title, 'Première page');

      env.localStorage.setItem(KEYS.notes, '{bad json');
      const fromBadJson = loadNotes();
      assert.equal(fromBadJson.length, 1);
    } finally {
      env.restore();
    }
  });
});

describe('src/scripts/concentration/timer.ts — defaults & bounds', () => {
  it('clamps out-of-range stored durations and validates phase', async () => {
    const env = installBrowserEnv();
    try {
      const { loadTimer, phaseDuration } = await loadProjectModule('src/scripts/concentration/timer.ts', { fresh: true });
      const { KEYS } = await loadProjectModule('src/scripts/concentration/store.ts', { fresh: true });

      env.localStorage.setItem(
        KEYS.timer,
        JSON.stringify({
          config: { focus: 999, break: -5, longbreak: 300, cyclesBeforeLong: 0 },
          phase: 'invalid',
          remaining: 999999,
          cycles: -3,
        }),
      );

      const s = loadTimer();
      assert.equal(s.config.focus, 180);
      assert.equal(s.config.break, 1);
      assert.equal(s.config.longbreak, 90);
      assert.equal(s.config.cyclesBeforeLong, 1);
      assert.equal(s.phase, 'focus');
      assert.equal(s.display, 'ring');
      assert.equal(s.cycles, 0);
      assert.equal(s.remaining, phaseDuration(s, 'focus'));

      env.localStorage.setItem(KEYS.timer, JSON.stringify({ display: 'minimal' }));
      assert.equal(loadTimer().display, 'minimal');

      env.localStorage.setItem(KEYS.timer, JSON.stringify({ display: 'bogus' }));
      assert.equal(loadTimer().display, 'ring');
    } finally {
      env.restore();
    }
  });
});

describe('concentration global ambiance sync', () => {
  it('index.astro anti-flash validates ambiance_color against the allowlist and CSS covers all 7 ambiances in dark & light', () => {
    const astro = fs.readFileSync(path.join(PROJECT_ROOT, 'src/pages/concentration/index.astro'), 'utf8');
    const css = fs.readFileSync(path.join(PROJECT_ROOT, 'src/styles/concentration.css'), 'utf8');
    const ambiances = ['rose', 'vert', 'bleu', 'lavande', 'peche', 'citron', 'menthe'];

    assert.ok(astro.includes('ambiance_color'), 'index.astro should read user_metadata.ambiance_color');
    assert.ok(astro.includes('ALLOWED_AMBIANCES'), 'index.astro should validate against ALLOWED_AMBIANCES');
    for (const a of ambiances) {
      assert.ok(astro.includes(`'${a}'`), `index.astro allowlist missing ${a}`);
      assert.ok(css.includes(`:root[data-ambiance='${a}']`), `concentration.css missing dark rule for ${a}`);
      assert.ok(css.includes(`:root[data-theme='light'][data-ambiance='${a}']`), `concentration.css missing light rule for ${a}`);
      assert.ok(css.includes(`:root:not([data-theme='dark'])[data-ambiance='${a}']`), `concentration.css missing auto-light rule for ${a}`);
    }
  });
});
