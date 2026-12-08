/**
 * Tests E2E Playwright — Marges / Concentration.
 *
 * Lancement :
 *   node tests/e2e/concentration.e2e.mjs [baseUrl]
 *
 * Prérequis : un serveur `astro preview` (ou `dev`) doit tourner.
 * Le navigateur utilisé est le Chromium système (playwright-core, pas de download).
 */
import { chromium } from 'playwright-core';

const BASE = (process.argv[2] || process.env.MARGES_BASE || 'http://localhost:4323/marges').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium';

/* ------------------------------------------------------------------ */
/* mini-harnais                                                        */
/* ------------------------------------------------------------------ */

const results = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  console.log(`\n\x1b[1m▸ ${name}\x1b[0m`);
}

function ok(name, extra = '') {
  results.push({ suite: currentSuite, name, status: 'PASS', extra });
  console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? ` \x1b[2m(${extra})\x1b[0m` : ''}`);
}

function fail(name, err) {
  const msg = err instanceof Error ? err.message : String(err);
  results.push({ suite: currentSuite, name, status: 'FAIL', extra: msg });
  console.log(`  \x1b[31m✗ ${name}\x1b[0m\n      \x1b[31m${msg.split('\n').slice(0, 6).join('\n      ')}\x1b[0m`);
}

async function check(name, fn) {
  try {
    const extra = await fn();
    ok(name, typeof extra === 'string' ? extra : '');
  } catch (err) {
    fail(name, err);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function assertEq(actual, expected, msg) {
  if (actual !== expected) throw new Error(`${msg} — attendu « ${expected} », obtenu « ${actual} »`);
}

/* ------------------------------------------------------------------ */
/* collecte console / erreurs                                          */
/* ------------------------------------------------------------------ */

function attachDiagnostics(page, bucket) {
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    const loc = msg.location()?.url || '';
    if (/youtube|ytimg|googlevideo/i.test(loc) || /Permissions policy violation: compute-pressure/i.test(text)) return;
    if (type === 'error') bucket.consoleErrors.push(text);
    else if (type === 'warning') bucket.consoleWarnings.push(text);
  });
  page.on('pageerror', (err) => bucket.pageErrors.push(err.message));
  page.on('requestfailed', (req) => {
    const url = req.url();
    // les tuiles/iframes YouTube et les requêtes bloquées par le réseau de test sont hors périmètre
    if (/youtube|ytimg|googlevideo|doubleclick|google-analytics/i.test(url)) return;
    const err = req.failure()?.errorText || 'failed';
    // `ERR_ABORTED` = requête annulée volontairement (prefetch Astro `prefetchAll`
    // interrompu par la navigation, ou iframe remise à about:blank). Ce n'est pas
    // une panne réseau : on ne la compte pas comme une erreur.
    if (/ERR_ABORTED/i.test(err)) return;
    bucket.requestFailures.push(`${err} ${url}`);
  });
  page.on('response', (res) => {
    const url = res.url();
    if (/youtube|ytimg|googlevideo|doubleclick|google-analytics/i.test(url)) return;
    if (res.status() >= 400) bucket.httpErrors.push(`${res.status()} ${url}`);
  });
}

function newBucket() {
  return { consoleErrors: [], consoleWarnings: [], pageErrors: [], requestFailures: [], httpErrors: [] };
}

function reportBucket(bucket, label) {
  const problems = [];
  if (bucket.consoleErrors.length) problems.push(`console.error ×${bucket.consoleErrors.length}: ${bucket.consoleErrors.slice(0, 4).join(' | ')}`);
  if (bucket.pageErrors.length) problems.push(`pageerror ×${bucket.pageErrors.length}: ${bucket.pageErrors.slice(0, 4).join(' | ')}`);
  if (bucket.requestFailures.length) problems.push(`requêtes échouées ×${bucket.requestFailures.length}: ${bucket.requestFailures.slice(0, 4).join(' | ')}`);
  if (bucket.httpErrors.length) problems.push(`HTTP ≥400 ×${bucket.httpErrors.length}: ${bucket.httpErrors.slice(0, 4).join(' | ')}`);
  assert(problems.length === 0, `${label} — ${problems.join(' ; ')}`);
}

/* ------------------------------------------------------------------ */
/* helpers DOM                                                         */
/* ------------------------------------------------------------------ */

const win = (id) => `[data-window="${id}"]`;
const dockBtn = (id) => `[data-dock-app="${id}"]`;

async function openApp(page, id) {
  const node = page.locator(win(id));
  const isOpen = await node.evaluate((n) => n.classList.contains('is-open'));
  if (!isOpen) {
    await page.locator(dockBtn(id)).click();
    await page.waitForFunction(
      (sel) => document.querySelector(sel)?.classList.contains('is-open'),
      win(id),
      { timeout: 3000 },
    );
  }
  return node;
}

async function winState(page, id) {
  return page.locator(win(id)).evaluate((n) => {
    const cs = getComputedStyle(n);
    const m = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px/.exec(n.style.transform || '');
    return {
      open: n.classList.contains('is-open'),
      minimized: n.classList.contains('is-minimized'),
      maximized: n.classList.contains('is-maximized'),
      x: m ? Number(m[1]) : null,
      y: m ? Number(m[2]) : null,
      width: parseFloat(n.style.width) || n.getBoundingClientRect().width,
      height: parseFloat(n.style.height) || n.getBoundingClientRect().height,
      zIndex: Number(cs.zIndex) || 0,
      display: cs.display,
    };
  });
}

async function dragWindow(page, id, dx, dy) {
  const bar = page.locator(`${win(id)} [data-win-drag]`);
  const box = await bar.boundingBox();
  assert(box, `barre de titre introuvable pour ${id}`);
  // On saisit la zone de titre (à droite des feux macOS) : les feux ne doivent
  // jamais déclencher un drag, c'est justement ce que l'on veut préserver.
  const sx = box.x + box.width - 40;
  const sy = box.y + box.height / 2;
  const onLight = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('[data-win-close],[data-win-min],[data-win-zoom]')),
    [sx, sy],
  );
  assert(!onLight, `le point de saisie de ${id} tombe sur un feu macOS`);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + dx / 2, sy + dy / 2, { steps: 6 });
  await page.mouse.move(sx + dx, sy + dy, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(120);
}

async function resizeWindow(page, id, edge, dx, dy) {
  const grip = page.locator(`${win(id)} [data-win-resize="${edge}"]`);
  const box = await grip.boundingBox();
  assert(box, `poignée ${edge} introuvable pour ${id}`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + dx / 2, sy + dy / 2, { steps: 6 });
  await page.mouse.move(sx + dx, sy + dy, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(120);
}

async function setRange(page, selector, value) {
  await page.locator(selector).evaluate((input, v) => {
    input.value = String(v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

/* ------------------------------------------------------------------ */
/* scénarios                                                           */
/* ------------------------------------------------------------------ */

async function testHome(browser) {
  suite('1. Accueil `/` — headbar & navigation');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const bucket = newBucket();
  attachDiagnostics(page, bucket);

  await check('la page d’accueil répond en 200 et rend le titre', async () => {
    const res = await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    assertEq(res.status(), 200, 'statut HTTP');
    const title = await page.title();
    assert(title.length > 0, 'titre vide');
    return title;
  });

  await check('le lien « Concentration » est présent dans la headbar (desktop)', async () => {
    const link = page.locator('header.site-header nav a', { hasText: 'Concentration' });
    assertEq(await link.count(), 1, 'nombre de liens Concentration');
    const href = await link.getAttribute('href');
    assert(/\/concentration\/?$/.test(href), `href inattendu : ${href}`);
    const visible = await link.isVisible();
    assert(visible, 'lien non visible');
    return href;
  });

  await check('aucune erreur console / réseau sur `/`', async () => {
    reportBucket(bucket, 'accueil');
    return `${bucket.consoleWarnings.length} warning(s)`;
  });

  await check('le clic sur « Concentration » mène à /concentration', async () => {
    await page.locator('header.site-header nav a', { hasText: 'Concentration' }).click();
    await page.waitForURL(/\/concentration\/?$/, { timeout: 8000 });
    return new URL(page.url()).pathname;
  });

  await ctx.close();

  // --- mobile ---
  suite('2. Accueil `/` — headbar mobile');
  const mctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const mpage = await mctx.newPage();
  const mbucket = newBucket();
  attachDiagnostics(mpage, mbucket);

  await check('le lien « Concentration » est présent et visible sur mobile', async () => {
    await mpage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    const link = mpage.locator('header.site-header nav a', { hasText: /Concentration|Focus/ });
    assertEq(await link.count(), 1, 'nombre de liens');
    assert(await link.isVisible(), 'lien non visible sur mobile');
    const href = await link.getAttribute('href');
    assert(/\/concentration\/?$/.test(href), `href inattendu : ${href}`);
    const box = await link.boundingBox();
    assert(box && box.width > 0 && box.height > 0, 'lien de taille nulle');
    return `libellé « ${(await link.innerText()).trim()} » ${Math.round(box.width)}×${Math.round(box.height)}`;
  });

  await check('le lien mobile mène bien à /concentration', async () => {
    await mpage.locator('header.site-header nav a', { hasText: /Concentration|Focus/ }).click();
    await mpage.waitForURL(/\/concentration\/?$/, { timeout: 8000 });
    return new URL(mpage.url()).pathname;
  });

  await check('aucune erreur console / réseau sur mobile', async () => {
    reportBucket(mbucket, 'accueil mobile');
  });

  await mctx.close();
}

async function testConcentrationBoot(browser) {
  suite('3. `/concentration` — chargement, DA et zéro erreur');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const bucket = newBucket();
  attachDiagnostics(page, bucket);

  await check('la page répond en 200 et charge le bureau', async () => {
    const res = await page.goto(`${BASE}/concentration/`, { waitUntil: 'networkidle' });
    assertEq(res.status(), 200, 'statut HTTP');
    await page.waitForSelector('[data-conc-desk]', { timeout: 5000 });
    return await page.title();
  });

  await check('la DA de Marges est appliquée (polices, palette, fond)', async () => {
    const info = await page.evaluate(() => {
      const body = getComputedStyle(document.body);
      const root = getComputedStyle(document.documentElement);
      return {
        bg: body.backgroundColor,
        color: body.color,
        font: body.fontFamily,
        accent: root.getPropertyValue('--accent').trim(),
        hasScene: !!document.querySelector('[data-scene-canvas]'),
        hasTop: !!document.querySelector('[data-conc-top]'),
        hasDock: !!document.querySelector('[data-conc-dock]'),
      };
    });
    assert(info.hasScene, 'couche de scène absente');
    assert(info.hasTop, 'barre supérieure absente');
    assert(info.hasDock, 'dock absent');
    assert(info.accent.length > 0, 'variable --accent absente');
    assert(/serif|Inter|Source/i.test(info.font), `police inattendue : ${info.font}`);
    return `accent ${info.accent}, police ${info.font.split(',')[0]}`;
  });

  await check('le retour vers Marges est présent dans la barre supérieure', async () => {
    const back = page.locator('.conc-back');
    assertEq(await back.count(), 1, 'lien retour');
    const href = await back.getAttribute('href');
    assert(/\/$/.test(href) && !/concentration/.test(href), `href inattendu : ${href}`);
    return href;
  });

  await check('aucune erreur console ni pageerror au chargement', async () => {
    reportBucket(bucket, 'concentration');
  });

  await ctx.close();
}

async function testWindows(browser) {
  suite('4. Fenêtres flottantes macOS');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const bucket = newBucket();
  attachDiagnostics(page, bucket);
  await page.goto(`${BASE}/concentration/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-conc-desk]');

  const ids = ['timer', 'audio', 'scenes', 'tasks', 'notes', 'breath', 'stats'];

  await check('les 7 fenêtres sont déclarées avec les 3 boutons macOS', async () => {
    const report = await page.evaluate((list) => {
      return list.map((id) => {
        const n = document.querySelector(`[data-window="${id}"]`);
        if (!n) return { id, missing: true };
        return {
          id,
          close: !!n.querySelector('[data-win-close]'),
          min: !!n.querySelector('[data-win-min]'),
          zoom: !!n.querySelector('[data-win-zoom]'),
          grips: n.querySelectorAll('[data-win-resize]').length,
        };
      });
    }, ids);
    for (const r of report) {
      assert(!r.missing, `fenêtre ${r.id} absente`);
      assert(r.close, `${r.id} : bouton fermer manquant`);
      assert(r.min, `${r.id} : bouton réduire manquant`);
      assert(r.zoom, `${r.id} : bouton agrandir manquant`);
      assert(r.grips === 8, `${r.id} : ${r.grips} poignées de redimensionnement (8 attendues)`);
    }
    return `${report.length} fenêtres × 3 boutons + 8 poignées`;
  });

  await check('les couleurs des feux sont rouge / jaune / vert', async () => {
    const colors = await page.evaluate(() => {
      const pick = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el);
        return cs.backgroundColor || cs.background;
      };
      return {
        close: pick('[data-window="timer"] [data-win-close]'),
        min: pick('[data-window="timer"] [data-win-min]'),
        zoom: pick('[data-window="timer"] [data-win-zoom]'),
      };
    });
    const rgb = (s) => (s || '').match(/\d+/g)?.slice(0, 3).map(Number) ?? null;
    const c = rgb(colors.close);
    const m = rgb(colors.min);
    const z = rgb(colors.zoom);
    assert(c && m && z, `couleurs illisibles : ${JSON.stringify(colors)}`);
    assert(c[0] > 150 && c[1] < 130 && c[2] < 130, `fermer n'est pas rouge : ${c}`);
    assert(m[0] > 150 && m[1] > 130 && m[2] < 130, `réduire n'est pas jaune : ${m}`);
    assert(z[1] > 130 && z[0] < 160, `agrandir n'est pas vert : ${z}`);
    return `rouge ${c} / jaune ${m} / vert ${z}`;
  });

  await check('déplacement à la souris (drag) de la fenêtre Timer', async () => {
    const before = await winState(page, 'timer');
    await dragWindow(page, 'timer', 140, 90);
    const after = await winState(page, 'timer');
    assert(after.x !== before.x || after.y !== before.y, 'position inchangée après drag');
    assert(after.x > before.x + 60, `déplacement X insuffisant : ${before.x} → ${after.x}`);
    assert(after.y > before.y + 30, `déplacement Y insuffisant : ${before.y} → ${after.y}`);
    return `(${before.x},${before.y}) → (${after.x},${after.y})`;
  });

  await check('redimensionnement par la poignée sud-est', async () => {
    const before = await winState(page, 'timer');
    await resizeWindow(page, 'timer', 'se', 110, 80);
    const after = await winState(page, 'timer');
    assert(after.width > before.width + 50, `largeur : ${before.width} → ${after.width}`);
    // la hauteur est bornée par le bas du bureau (fenêtre déjà proche du dock)
    assert(after.height >= before.height, `hauteur : ${before.height} → ${after.height}`);
    assert(after.height > before.height + 10 || after.height >= 500, `hauteur non étendue : ${before.height} → ${after.height}`);
    return `${Math.round(before.width)}×${Math.round(before.height)} → ${Math.round(after.width)}×${Math.round(after.height)}`;
  });

  await check('mise au premier plan (z-index) au clic', async () => {
    await openApp(page, 'notes');
    const zNotes = (await winState(page, 'notes')).zIndex;
    const zAudio = (await winState(page, 'audio')).zIndex;
    assert(zNotes > zAudio, `notes (${zNotes}) devrait être au-dessus de audio (${zAudio})`);
    // On clique sur la barre de titre du Mixeur, qui reste visible (les fenêtres
    // peuvent légitimement se chevaucher : on ne vise que des points réellement
    // atteignables, comme le ferait un utilisateur).
    const point = await page.evaluate(() => {
      const bar = document.querySelector('[data-window="audio"] [data-win-drag]');
      const r = bar.getBoundingClientRect();
      for (let x = r.right - 20; x > r.left + 90; x -= 10) {
        const y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        if (hit?.closest('[data-window]')?.dataset.window === 'audio') return { x, y };
      }
      return null;
    });
    assert(point, 'aucun point de la barre du Mixeur n’est cliquable');
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(200);
    const zAudio2 = (await winState(page, 'audio')).zIndex;
    assert(zAudio2 > zNotes, `audio (${zAudio2}) devrait repasser devant notes (${zNotes})`);
    return `notes ${zNotes} → audio ${zAudio2}`;
  });

  await check('bouton vert : agrandir puis restaurer', async () => {
    const before = await winState(page, 'timer');
    await page.locator(`${win('timer')} [data-win-zoom]`).click();
    await page.waitForTimeout(200);
    const max = await winState(page, 'timer');
    assert(max.maximized, 'classe is-maximized absente');
    assert(max.width > before.width, `largeur non agrandie : ${before.width} → ${max.width}`);
    await page.locator(`${win('timer')} [data-win-zoom]`).click();
    await page.waitForTimeout(200);
    const restored = await winState(page, 'timer');
    assert(!restored.maximized, 'classe is-maximized toujours présente');
    assert(Math.abs(restored.width - before.width) < 3, `largeur non restaurée : ${restored.width} vs ${before.width}`);
    return `${Math.round(before.width)} → ${Math.round(max.width)} → ${Math.round(restored.width)}`;
  });

  await check('bouton jaune : minimiser puis restaurer depuis le dock', async () => {
    await page.locator(`${win('timer')} [data-win-min]`).click();
    await page.waitForTimeout(200);
    const min = await winState(page, 'timer');
    assert(min.minimized, 'classe is-minimized absente');
    assertEq(min.display, 'none', 'affichage après minimisation');
    const dockMin = await page.locator(dockBtn('timer')).evaluate((n) => n.classList.contains('is-minimized'));
    assert(dockMin, 'le dock ne signale pas la minimisation');
    await page.locator(dockBtn('timer')).click();
    await page.waitForTimeout(250);
    const back = await winState(page, 'timer');
    assert(!back.minimized && back.open, 'fenêtre non restaurée depuis le dock');
    return 'minimisée → restaurée';
  });

  await check('bouton rouge : fermer puis ré-ouvrir depuis le dock', async () => {
    await page.locator(`${win('timer')} [data-win-close]`).click();
    await page.waitForTimeout(200);
    const closed = await winState(page, 'timer');
    assert(!closed.open, 'fenêtre toujours ouverte après fermeture');
    assertEq(closed.display, 'none', 'affichage après fermeture');
    const pressed = await page.locator(dockBtn('timer')).getAttribute('aria-pressed');
    assertEq(pressed, 'false', 'aria-pressed du dock après fermeture');
    await page.locator(dockBtn('timer')).click();
    await page.waitForTimeout(250);
    const reopened = await winState(page, 'timer');
    assert(reopened.open && !reopened.minimized, 'fenêtre non ré-ouverte depuis le dock');
    return 'fermée → ré-ouverte';
  });

  await check('les feux ne déclenchent pas de déplacement de la fenêtre', async () => {
    // Régression : la barre de titre capture le pointeur ; sans garde, le clic
    // sur un feu était réémis sur la barre et les boutons devenaient inertes.
    const before = await winState(page, 'timer');
    const box = await page.locator(`${win('timer')} [data-win-close]`).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 90, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    const after = await winState(page, 'timer');
    assertEq(after.x, before.x, 'la fenêtre a bougé depuis un feu');
    assertEq(after.y, before.y, 'la fenêtre a bougé depuis un feu');
    assert(after.open, 'un glissement depuis un feu ne doit pas fermer la fenêtre');
    // un vrai clic (sans déplacement) doit bien fermer
    await page.locator(`${win('timer')} [data-win-close]`).click();
    await page.waitForTimeout(250);
    assert(!(await winState(page, 'timer')).open, 'le feu rouge n’a pas fermé la fenêtre');
    await page.locator(dockBtn('timer')).click();
    await page.waitForTimeout(250);
    return 'glisser = inerte, cliquer = ferme';
  });

  await check('la disposition est persistée dans localStorage', async () => {
    await dragWindow(page, 'timer', 60, 40);
    await page.waitForTimeout(200);
    const stored = await page.evaluate(() => {
      const raw = localStorage.getItem('marges.concentration.windows.v1');
      return raw ? JSON.parse(raw) : null;
    });
    assert(stored, 'clé marges.concentration.windows.v1 absente');
    assert(stored.timer, 'état de la fenêtre timer absent');
    for (const k of ['x', 'y', 'width', 'height', 'zIndex', 'open']) {
      assert(typeof stored.timer[k] === 'number' || typeof stored.timer[k] === 'boolean', `champ ${k} manquant`);
    }
    return `timer @ (${stored.timer.x},${stored.timer.y}) ${stored.timer.width}×${stored.timer.height}`;
  });

  await check('la disposition est restaurée après rechargement', async () => {
    const before = await winState(page, 'timer');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-conc-desk]');
    await page.waitForTimeout(300);
    const after = await winState(page, 'timer');
    assert(Math.abs(after.x - before.x) < 3, `X non restauré : ${before.x} vs ${after.x}`);
    assert(Math.abs(after.y - before.y) < 3, `Y non restauré : ${before.y} vs ${after.y}`);
    assert(Math.abs(after.width - before.width) < 3, `largeur non restaurée : ${before.width} vs ${after.width}`);
    return `(${after.x},${after.y}) ${Math.round(after.width)}×${Math.round(after.height)}`;
  });

  await check('le bouton « Disposition » réinitialise la mise en page', async () => {
    await page.locator('[data-act="reset-layout"]').click();
    await page.waitForTimeout(300);
    const s = await winState(page, 'timer');
    assertEq(s.x, 48, 'X après réinitialisation');
    assertEq(s.y, 84, 'Y après réinitialisation');
    return `timer @ (${s.x},${s.y})`;
  });

  await check('aucune erreur console pendant les manipulations de fenêtres', async () => {
    reportBucket(bucket, 'fenêtres');
  });

  await ctx.close();
}

async function testTimer(browser) {
  suite('5. Timer Pomodoro 20 / 5');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const bucket = newBucket();
  attachDiagnostics(page, bucket);
  await page.goto(`${BASE}/concentration/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.removeItem('marges.concentration.timer.v1'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-timer]');

  const timeText = () => page.locator('[data-timer-time]').innerText();

  await check('la phase Concentration affiche 20:00 par défaut', async () => {
    const t = (await timeText()).trim();
    assertEq(t, '20:00', 'durée de concentration');
    const sel = await page.locator('[data-timer-phase="focus"]').getAttribute('aria-selected');
    assertEq(sel, 'true', 'phase active');
    return t;
  });

  await check('la phase Pause affiche 05:00', async () => {
    await page.locator('[data-timer-phase="break"]').click();
    await page.waitForTimeout(150);
    const t = (await timeText()).trim();
    assertEq(t, '05:00', 'durée de pause');
    return t;
  });

  await check('retour en Concentration → 20:00', async () => {
    await page.locator('[data-timer-phase="focus"]').click();
    await page.waitForTimeout(150);
    assertEq((await timeText()).trim(), '20:00', 'durée de concentration');
  });

  await check('démarrage : le compte à rebours décroît', async () => {
    await page.locator('[data-timer-toggle]').click();
    await page.waitForTimeout(1600);
    const t = (await timeText()).trim();
    assert(t !== '20:00', 'le timer ne décompte pas');
    const running = await page.locator('[data-timer]').evaluate((n) => n.classList.contains('is-running'));
    assert(running, 'classe is-running absente');
    const label = (await page.locator('[data-timer-toggle]').innerText()).trim();
    assertEq(label, 'Pause', 'libellé du bouton en cours');
    return t;
  });

  await check('pause : le compte à rebours se fige', async () => {
    await page.locator('[data-timer-toggle]').click();
    await page.waitForTimeout(200);
    const t1 = (await timeText()).trim();
    await page.waitForTimeout(1200);
    const t2 = (await timeText()).trim();
    assertEq(t2, t1, 'le timer continue après la pause');
    const label = (await page.locator('[data-timer-toggle]').innerText()).trim();
    assertEq(label, 'Reprendre', 'libellé après pause');
    return t2;
  });

  await check('réinitialisation : retour à 20:00', async () => {
    await page.locator('[data-timer-reset]').click();
    await page.waitForTimeout(200);
    assertEq((await timeText()).trim(), '20:00', 'durée après reset');
    const label = (await page.locator('[data-timer-toggle]').innerText()).trim();
    assertEq(label, 'Démarrer', 'libellé après reset');
  });

  await check('bascule Concentration ↔ Pause via les onglets', async () => {
    await page.locator('[data-timer-phase="break"]').click();
    await page.waitForTimeout(120);
    assertEq((await timeText()).trim(), '05:00', 'pause');
    await page.locator('[data-timer-phase="focus"]').click();
    await page.waitForTimeout(120);
    assertEq((await timeText()).trim(), '20:00', 'concentration');
    return '05:00 ↔ 20:00';
  });

  await check('l’état du timer est persisté dans localStorage', async () => {
    const raw = await page.evaluate(() => localStorage.getItem('marges.concentration.timer.v1'));
    assert(raw, 'clé timer absente');
    const s = JSON.parse(raw);
    assertEq(s.config.focus, 20, 'config.focus');
    assertEq(s.config.break, 5, 'config.break');
    return `focus ${s.config.focus} / break ${s.config.break}`;
  });

  await check('aucune erreur console dans le Timer', async () => {
    reportBucket(bucket, 'timer');
  });

  await ctx.close();
}

async function testAudio(browser) {
  suite('6. Mixeur audio & fréquences');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const bucket = newBucket();
  attachDiagnostics(page, bucket);
  await page.goto(`${BASE}/concentration/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.removeItem('marges.concentration.audio.v1'));
  await page.reload({ waitUntil: 'networkidle' });
  await openApp(page, 'audio');

  const expected = [
    ['rain', 'Pluie'],
    ['fire', 'Cheminée'],
    ['wind', 'Forêt'],
    ['brown', 'brun'],
    ['pink', 'rose'],
    ['white', 'blanc'],
    ['cafe', 'Café'],
    ['gamma40', '40'],
    ['tone432', '432'],
    ['tone528', '528'],
    ['alpha10', 'Alpha'],
    ['theta6', 'Thêta'],
  ];

  await check('les pistes attendues sont présentes dans le mixeur', async () => {
    const found = await page.evaluate((list) => {
      return list.map(([id, label]) => {
        const btn = document.querySelector(`[data-track-toggle="${id}"]`);
        return { id, label, present: !!btn, text: btn ? btn.textContent.trim() : '' };
      });
    }, expected);
    const missing = found.filter((f) => !f.present);
    assert(missing.length === 0, `pistes manquantes : ${missing.map((m) => m.id).join(', ')}`);
    for (const f of found) {
      assert(f.text.toLowerCase().includes(f.label.toLowerCase()), `libellé de ${f.id} inattendu : « ${f.text} »`);
    }
    return `${found.length} pistes`;
  });

  await check('activation de chaque son d’ambiance sans erreur Web Audio', async () => {
    const ids = ['rain', 'fire', 'wind', 'brown', 'pink', 'white', 'cafe'];
    for (const id of ids) {
      await page.locator(`[data-track-toggle="${id}"]`).click();
      await page.waitForTimeout(140);
      const pressed = await page.locator(`[data-track-toggle="${id}"]`).getAttribute('aria-pressed');
      assertEq(pressed, 'true', `piste ${id} non activée`);
      const vol = await page.locator(`[data-track-volume="${id}"]`).inputValue();
      assert(Number(vol) > 0, `volume de ${id} resté à 0`);
    }
    return ids.join(', ');
  });

  await check('activation des fréquences (40 Hz, 432, 528, Alpha, Theta)', async () => {
    const ids = ['gamma40', 'tone432', 'tone528', 'alpha10', 'theta6'];
    for (const id of ids) {
      await page.locator(`[data-track-toggle="${id}"]`).click();
      await page.waitForTimeout(140);
      const pressed = await page.locator(`[data-track-toggle="${id}"]`).getAttribute('aria-pressed');
      assertEq(pressed, 'true', `fréquence ${id} non activée`);
    }
    return ids.join(', ');
  });

  await check('réglage des curseurs de volume par piste', async () => {
    await setRange(page, '[data-track-volume="rain"]', 73);
    await page.waitForTimeout(120);
    const out = (await page.locator('[data-track-out="rain"]').innerText()).trim();
    assertEq(out, '73', 'sortie de volume');
    await setRange(page, '[data-track-volume="tone432"]', 21);
    await page.waitForTimeout(120);
    assertEq((await page.locator('[data-track-out="tone432"]').innerText()).trim(), '21', 'sortie 432 Hz');
    return 'rain 73 / 432 Hz 21';
  });

  await check('curseur maître et coupure du son', async () => {
    await setRange(page, '[data-audio-master]', 55);
    await page.waitForTimeout(120);
    assertEq((await page.locator('[data-audio-master-out]').innerText()).trim(), '55', 'volume maître');
    await page.locator('[data-audio-mute]').click();
    await page.waitForTimeout(150);
    assertEq(await page.locator('[data-audio-mute]').getAttribute('aria-pressed'), 'true', 'état muet');
    await page.locator('[data-audio-mute]').click();
    await page.waitForTimeout(150);
    assertEq(await page.locator('[data-audio-mute]').getAttribute('aria-pressed'), 'false', 'état son');
    return 'maître 55, muet ↔ son';
  });

  await check('les presets de mixage s’appliquent', async () => {
    const presets = await page.locator('[data-mix-preset]').count();
    assert(presets >= 3, `seulement ${presets} presets`);
    await page.locator('[data-mix-preset]').first().click();
    await page.waitForTimeout(300);
    const active = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-track-toggle]')).filter((b) => b.getAttribute('aria-pressed') === 'true').length,
    );
    assert(active > 0, 'aucune piste active après preset');
    return `${presets} presets, ${active} pistes actives`;
  });

  await check('le bouton Stop coupe toutes les pistes', async () => {
    await page.locator('[data-audio-stopall]').click();
    await page.waitForTimeout(250);
    const active = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-track-toggle]')).filter((b) => b.getAttribute('aria-pressed') === 'true').length,
    );
    assertEq(active, 0, 'pistes encore actives après Stop');
  });

  await check('l’état audio est persisté dans localStorage', async () => {
    await page.locator('[data-track-toggle="rain"]').click();
    await page.waitForTimeout(250);
    const raw = await page.evaluate(() => localStorage.getItem('marges.concentration.audio.v1'));
    assert(raw, 'clé audio absente');
    const s = JSON.parse(raw);
    assert(s.volumes && typeof s.volumes.rain === 'number', 'volumes non persistés');
    return `rain ${s.volumes.rain}, maître ${s.masterVolume}`;
  });

  await check('aucune erreur console / Web Audio', async () => {
    reportBucket(bucket, 'audio');
  });

  await ctx.close();
}

async function testScenes(browser) {
  suite('7. Scènes & YouTube');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const bucket = newBucket();
  attachDiagnostics(page, bucket);
  await page.goto(`${BASE}/concentration/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.removeItem('marges.concentration.scenes.v1'));
  await page.reload({ waitUntil: 'networkidle' });
  await openApp(page, 'scenes');

  await check('les scènes sont listées et sélectionnables', async () => {
    const count = await page.locator('[data-scene-pick]').count();
    assert(count >= 4, `seulement ${count} scènes`);
    const ids = await page.locator('[data-scene-pick]').evaluateAll((els) => els.map((e) => e.dataset.scenePick));
    for (const id of ids) {
      await page.locator(`[data-scene-pick="${id}"]`).click();
      await page.waitForTimeout(120);
      const pressed = await page.locator(`[data-scene-pick="${id}"]`).getAttribute('aria-pressed');
      assertEq(pressed, 'true', `scène ${id} non sélectionnée`);
    }
    return `${count} scènes : ${ids.join(', ')}`;
  });

  await check('changement de scène en boucle (retour à la première)', async () => {
    const ids = await page.locator('[data-scene-pick]').evaluateAll((els) => els.map((e) => e.dataset.scenePick));
    for (let round = 0; round < 2; round++) {
      for (const id of ids) {
        await page.locator(`[data-scene-pick="${id}"]`).click();
        await page.waitForTimeout(60);
      }
    }
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('marges.concentration.scenes.v1') || '{}'));
    assertEq(stored.scene, ids[ids.length - 1], 'scène persistée');
    return `2 tours × ${ids.length} scènes`;
  });

  await check('chargement d’un ID YouTube brut (jfKfPfyJRdk)', async () => {
    await page.locator('[data-scene-mode="youtube"]').click();
    await page.waitForTimeout(150);
    await page.locator('[data-yt-input]').fill('jfKfPfyJRdk');
    await page.locator('[data-yt-form] button[type="submit"]').click();
    await page.waitForTimeout(400);
    const src = await page.locator('[data-yt-iframe]').getAttribute('src');
    assert(src && src.includes('jfKfPfyJRdk'), `iframe non mise à jour : ${src}`);
    const wrapLive = await page.locator('[data-yt-wrap]').evaluate((n) => n.classList.contains('is-live'));
    assert(wrapLive, 'couche YouTube non activée');
    const status = (await page.locator('[data-yt-status]').innerText()).trim();
    assert(/jfKfPfyJRdk/.test(status), `statut inattendu : ${status}`);
    return src.slice(0, 72) + '…';
  });

  await check('chargement d’une URL YouTube complète', async () => {
    await page.locator('[data-yt-input]').fill('https://www.youtube.com/watch?v=4xDzrJKXOOY');
    await page.locator('[data-yt-form] button[type="submit"]').click();
    await page.waitForTimeout(400);
    const src = await page.locator('[data-yt-iframe]').getAttribute('src');
    assert(src && src.includes('4xDzrJKXOOY'), `iframe non mise à jour : ${src}`);
    return 'watch?v=4xDzrJKXOOY';
  });

  await check('chargement via un preset YouTube', async () => {
    const preset = page.locator('[data-yt-preset]').first();
    const id = await preset.getAttribute('data-yt-preset');
    await preset.click();
    await page.waitForTimeout(400);
    const src = await page.locator('[data-yt-iframe]').getAttribute('src');
    assert(src && src.includes(id), `iframe non mise à jour pour ${id}`);
    return id;
  });

  await check('une URL invalide affiche un message sans casser la page', async () => {
    await page.locator('[data-yt-input]').fill('https://vimeo.com/123456789');
    await page.locator('[data-yt-form] button[type="submit"]').click();
    await page.waitForTimeout(250);
    const status = (await page.locator('[data-yt-status]').innerText()).trim();
    assert(/non reconnu/i.test(status), `statut inattendu : ${status}`);
    return status.slice(0, 48);
  });

  await check('réglage de l’assombrissement et du flou', async () => {
    await setRange(page, '[data-vis="dim"]', 68);
    await page.waitForTimeout(150);
    assertEq((await page.locator('[data-vis-out="dim"]').innerText()).trim(), '68', 'sortie assombrissement');
    const dimOpacity = await page.locator('[data-scene-dim]').evaluate((n) => n.style.opacity);
    assert(Math.abs(Number(dimOpacity) - 0.68) < 0.02, `opacité du voile : ${dimOpacity}`);

    await setRange(page, '[data-vis="blur"]', 9);
    await page.waitForTimeout(150);
    assertEq((await page.locator('[data-vis-out="blur"]').innerText()).trim(), '9', 'sortie flou');
    const filter = await page.locator('[data-scene-canvas]').evaluate((n) => n.style.filter);
    assert(/blur\(9px\)/.test(filter), `filtre du canvas : ${filter}`);
    return 'dim 68 / blur 9px';
  });

  await check('le grain éditorial se bascule', async () => {
    const grain = page.locator('[data-vis="grain"]');
    const before = await grain.isChecked();
    await grain.click();
    await page.waitForTimeout(120);
    const after = await grain.isChecked();
    assert(before !== after, 'le grain ne change pas');
    const hidden = await page.locator('[data-scene-grain]').evaluate((n) => n.hidden);
    assertEq(hidden, !after, 'visibilité de la couche grain');
    return `${before} → ${after}`;
  });

  await check('retour au mode Scènes', async () => {
    await page.locator('[data-scene-mode="scene"]').click();
    await page.waitForTimeout(250);
    const pressed = await page.locator('[data-scene-mode="scene"]').getAttribute('aria-pressed');
    assertEq(pressed, 'true', 'mode scène non actif');
    const live = await page.locator('[data-yt-wrap]').evaluate((n) => n.classList.contains('is-live'));
    assert(!live, 'couche YouTube toujours active');
    return 'mode scène restauré';
  });

  await check('l’état des scènes est persisté', async () => {
    const raw = await page.evaluate(() => localStorage.getItem('marges.concentration.scenes.v1'));
    assert(raw, 'clé scenes absente');
    const s = JSON.parse(raw);
    assertEq(s.dim, 68, 'dim persisté');
    assertEq(s.blur, 9, 'blur persisté');
    return `dim ${s.dim}, blur ${s.blur}, mode ${s.mode}`;
  });

  await check('aucune erreur console dans les Scènes', async () => {
    reportBucket(bucket, 'scènes');
  });

  await ctx.close();
}

async function testTasksNotes(browser) {
  suite('8. Applications Tâches & Notes');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const bucket = newBucket();
  attachDiagnostics(page, bucket);
  await page.goto(`${BASE}/concentration/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    localStorage.removeItem('marges.concentration.tasks.v1');
    localStorage.removeItem('marges.concentration.notes.v1');
  });
  await page.reload({ waitUntil: 'networkidle' });

  /* ---------- Tâches ---------- */
  await openApp(page, 'tasks');

  await check('ajout de tâches', async () => {
    const items = ['Relire le chapitre 3', 'Écrire 500 mots', 'Répondre à Léa'];
    for (const t of items) {
      await page.locator('[data-task-input]').fill(t);
      await page.locator('[data-task-form] button[type="submit"]').click();
      await page.waitForTimeout(120);
    }
    const count = await page.locator('[data-task-list] li').count();
    assertEq(count, items.length, 'nombre de tâches');
    const texts = await page.locator('[data-task-list] .conc-task__text').allInnerTexts();
    assert(texts.includes(items[0]), `tâche absente : ${texts.join(' | ')}`);
    return `${count} tâches`;
  });

  await check('cocher une tâche met à jour la progression', async () => {
    await page.locator('[data-task-list] li').first().locator('input[type="checkbox"]').check();
    await page.waitForTimeout(200);
    const done = await page.locator('[data-task-list] li.is-done').count();
    assertEq(done, 1, 'tâches terminées');
    const label = (await page.locator('[data-task-count]').innerText()).trim();
    assert(/1 \/ 3/.test(label), `compteur inattendu : ${label}`);
    const width = await page.locator('[data-task-progress]').evaluate((n) => n.style.width);
    assert(parseFloat(width) > 0, `barre de progression vide : ${width}`);
    return `${label}, barre ${width}`;
  });

  await check('suppression d’une tâche', async () => {
    const before = await page.locator('[data-task-list] li').count();
    await page.locator('[data-task-list] li').last().locator('.conc-task__del').click();
    await page.waitForTimeout(200);
    const after = await page.locator('[data-task-list] li').count();
    assertEq(after, before - 1, 'nombre de tâches après suppression');
    return `${before} → ${after}`;
  });

  await check('les tâches sont persistées dans localStorage', async () => {
    const raw = await page.evaluate(() => localStorage.getItem('marges.concentration.tasks.v1'));
    assert(raw, 'clé tasks absente');
    const list = JSON.parse(raw);
    assert(Array.isArray(list) && list.length === 2, `contenu inattendu : ${raw}`);
    assert(list.some((t) => t.done), 'aucune tâche cochée persistée');
    return `${list.length} tâches persistées`;
  });

  await check('les tâches survivent au rechargement', async () => {
    await page.reload({ waitUntil: 'networkidle' });
    await openApp(page, 'tasks');
    await page.waitForTimeout(250);
    const count = await page.locator('[data-task-list] li').count();
    assertEq(count, 2, 'tâches après rechargement');
    const done = await page.locator('[data-task-list] li.is-done').count();
    assertEq(done, 1, 'tâches cochées après rechargement');
    return `${count} tâches, ${done} cochée`;
  });

  /* ---------- Notes ---------- */
  await openApp(page, 'notes');

  await check('création d’une note', async () => {
    await page.locator('[data-note-new]').click();
    await page.waitForTimeout(200);
    await page.locator('[data-note-title]').fill('Fragments sur l’attention');
    await page.locator('[data-note-body]').fill(
      'L’attention est une forme de générosité. Écrire, c’est choisir ce que l’on regarde.',
    );
    await page.waitForTimeout(700);
    const words = (await page.locator('[data-note-words]').innerText()).trim();
    assert(/1[0-9] mot/.test(words), `compteur de mots inattendu : ${words}`);
    const saved = (await page.locator('[data-note-saved]').innerText()).trim();
    assertEq(saved, 'enregistré', 'indicateur de sauvegarde');
    return `${words}, ${saved}`;
  });

  await check('la note est persistée dans localStorage', async () => {
    const raw = await page.evaluate(() => localStorage.getItem('marges.concentration.notes.v1'));
    assert(raw, 'clé notes absente');
    const notes = JSON.parse(raw);
    assert(Array.isArray(notes) && notes.length >= 1, 'aucune note persistée');
    const note = notes.find((n) => n.title.includes('attention'));
    assert(note, `note introuvable : ${JSON.stringify(notes.map((n) => n.title))}`);
    assert(note.body.includes('générosité'), 'corps de note non persisté');
    return `${notes.length} note(s)`;
  });

  await check('la note survit au rechargement', async () => {
    await page.reload({ waitUntil: 'networkidle' });
    await openApp(page, 'notes');
    await page.waitForTimeout(300);
    const title = await page.locator('[data-note-title]').inputValue();
    assert(/attention/.test(title), `titre après rechargement : « ${title} »`);
    const body = await page.locator('[data-note-body]').inputValue();
    assert(body.includes('générosité'), 'corps après rechargement');
    return title;
  });

  await check('suppression d’une note', async () => {
    await page.locator('[data-note-new]').click();
    await page.waitForTimeout(250);
    const before = await page.locator('[data-note-list] li').count();
    await page.locator('[data-note-del]').click();
    await page.waitForTimeout(300);
    const after = await page.locator('[data-note-list] li').count();
    assert(after < before, `notes : ${before} → ${after}`);
    return `${before} → ${after}`;
  });

  await check('aucune erreur console dans Tâches / Notes', async () => {
    reportBucket(bucket, 'tâches & notes');
  });

  await ctx.close();
}

async function testExtras(browser) {
  suite('9. Plein écran, Mode Zen, Respiration, Statistiques');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const bucket = newBucket();
  attachDiagnostics(page, bucket);
  await page.goto(`${BASE}/concentration/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-conc-desk]');

  await check('le mode Zen se bascule (bouton + raccourci Z)', async () => {
    await page.locator('[data-act="zen"]').click();
    await page.waitForTimeout(250);
    const on = await page.evaluate(() => document.body.classList.contains('is-zen'));
    assert(on, 'classe is-zen absente');
    assertEq(await page.locator('[data-act="zen"]').getAttribute('aria-pressed'), 'true', 'aria-pressed Zen');
    const persisted = await page.evaluate(() => localStorage.getItem('marges.concentration.zen.v1'));
    assertEq(persisted, 'true', 'persistance du mode Zen');
    await page.keyboard.press('z');
    await page.waitForTimeout(250);
    const off = await page.evaluate(() => document.body.classList.contains('is-zen'));
    assert(!off, 'le raccourci Z ne désactive pas le Zen');
    return 'bouton + raccourci Z';
  });

  await check('le mode Zen se quitte par le bouton flottant', async () => {
    await page.locator('[data-act="zen"]').click();
    // on éloigne la souris de la zone de survol de la barre supérieure
    await page.mouse.move(1200, 640);
    await page.waitForFunction(
      () => {
        const exitBtn = document.querySelector('[data-act="zen-exit"]');
        const top = document.querySelector('.conc-top');
        const dock = document.querySelector('.conc-dock');
        if (!exitBtn || !top || !dock) return false;
        return (
          document.body.classList.contains('is-zen') &&
          Number(getComputedStyle(exitBtn).opacity) > 0.9 &&
          Number(getComputedStyle(top).opacity) < 0.2 &&
          Number(getComputedStyle(dock).opacity) < 0.2
        );
      },
      null,
      { timeout: 8000 },
    );
    assert(await page.evaluate(() => document.body.classList.contains('is-zen')), 'Zen non activé');

    const exit = page.locator('[data-act="zen-exit"]');
    assertEq(await exit.count(), 1, 'bouton de sortie Zen présent');
    const style = await exit.evaluate((n) => {
      const cs = getComputedStyle(n);
      const r = n.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        opacity: Number(cs.opacity),
        visibility: cs.visibility,
        w: r.width,
        h: r.height,
        clickable: hit === n || n.contains(hit),
        topHidden: Number(getComputedStyle(document.querySelector('.conc-top')).opacity) < 0.2,
        dockHidden: Number(getComputedStyle(document.querySelector('.conc-dock')).opacity) < 0.2,
      };
    });
    assert(style.opacity > 0.9 && style.visibility === 'visible', `bouton de sortie invisible : ${JSON.stringify(style)}`);
    assert(style.w >= 40 && style.h >= 40, `cible tactile trop petite : ${style.w}×${style.h}`);
    assert(style.clickable, 'le bouton de sortie est masqué par un autre élément');
    assert(style.topHidden && style.dockHidden, 'barre / dock encore visibles en Zen');

    await exit.click();
    await page.waitForTimeout(300);
    assert(
      !(await page.evaluate(() => document.body.classList.contains('is-zen'))),
      'le bouton de sortie ne quitte pas le Zen'
    );
    assertEq(
      await page.locator('[data-act="zen"]').getAttribute('aria-pressed'),
      'false',
      'aria-pressed Zen après sortie'
    );
    return 'sortie en 1 clic';
  });

  await check('le mode Zen se quitte par la touche Échap (y compris champ focalisé)', async () => {
    await page.locator('[data-act="zen"]').click();
    await page.mouse.move(1200, 640);
    await page.waitForTimeout(350);
    assert(await page.evaluate(() => document.body.classList.contains('is-zen')), 'Zen non activé');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert(
      !(await page.evaluate(() => document.body.classList.contains('is-zen'))),
      'Échap ne quitte pas le Zen'
    );
    assertEq(
      await page.evaluate(() => localStorage.getItem('marges.concentration.zen.v1')),
      'false',
      'persistance Zen = false après Échap'
    );

    // Échap doit fonctionner même si un champ de saisie a le focus
    await page.locator('[data-act="zen"]').click();
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const i = document.querySelector('.conc-win.is-open input, .conc-win.is-open textarea');
      if (i) i.focus();
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert(
      !(await page.evaluate(() => document.body.classList.contains('is-zen'))),
      'Échap est ignoré quand un champ a le focus'
    );
    return 'Échap + champ focalisé';
  });

  await check('l’état Zen alterne correctement sur plusieurs cycles', async () => {
    let n = 0;
    for (let i = 0; i < 3; i++) {
      await page.locator('[data-act="zen"]').click();
      await page.waitForTimeout(180);
      assert(await page.evaluate(() => document.body.classList.contains('is-zen')), `cycle ${i} : entrée KO`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(180);
      assert(!(await page.evaluate(() => document.body.classList.contains('is-zen'))), `cycle ${i} : sortie KO`);
      n++;
    }
    return `${n} allers-retours`;
  });

  await check('les fenêtres superposées restent lisibles (Liquid Glass dense)', async () => {
    const style = await page.evaluate(() => {
      const wins = Array.from(document.querySelectorAll('.conc-win.is-open'));
      const w = wins[0];
      const cs = getComputedStyle(w);
      const focused = document.querySelector('.conc-win.is-focused');
      const fcs = focused ? getComputedStyle(focused) : null;
      return {
        bg: cs.backgroundImage,
        blur: cs.backdropFilter,
        shadowParts: (cs.boxShadow.match(/\brgba?\(/g) || []).length,
        rim: getComputedStyle(w, '::before').height,
        focusedBg: fcs ? fcs.backgroundImage : '',
        focusedShadow: fcs ? fcs.boxShadow : '',
      };
    });
    // fond semi-opaque dense (alpha ≥ 0.90) sur chaque couche du dégradé
    const alphas = [...style.bg.matchAll(/([0-9.]+)\)/g)].map((m) => Number(m[1]));
    assert(alphas.length > 0, 'aucun fond de fenêtre mesurable');
    const minAlpha = Math.min(...alphas);
    assert(minAlpha >= 0.9, `fond de fenêtre trop transparent (alpha min ${minAlpha})`);
    // flou Liquid Glass élevé + saturation
    assert(/blur\((3[0-9]|[4-9][0-9])px\)/.test(style.blur), `flou insuffisant : ${style.blur}`);
    assert(/saturate\((1\.[5-9]|[2-9])/.test(style.blur), `saturation insuffisante : ${style.blur}`);
    // ombre portée profonde multi-couches + liseré spéculaire
    assert(style.shadowParts >= 4, `ombre portée pas assez profonde (${style.shadowParts} couches)`);
    assert(style.rim === '1px', `liseré spéculaire absent (${style.rim})`);
    // la fenêtre active se détache
    assert(style.focusedBg && style.focusedBg !== style.bg, 'la fenêtre active n’a pas de fond distinct');

    // Test fonctionnel : dans la zone de recouvrement, c'est bien le contenu de
    // la fenêtre du dessus qui reçoit les clics (aucune pollution de la fenêtre
    // du dessous) et son fond est assez dense pour ne rien laisser transparaître.
    const overlap = await page.evaluate(() => {
      const wins = Array.from(document.querySelectorAll('.conc-win.is-open'));
      if (wins.length < 2) return null;
      const [a, b] = wins;
      a.style.cssText += ';transform:translate3d(60px,60px,0);width:520px;height:420px;z-index:41';
      b.style.cssText += ';transform:translate3d(320px,220px,0);width:520px;height:420px;z-index:999';
      const rb = b.getBoundingClientRect();
      const ra = a.getBoundingClientRect();
      // point situé dans l'intersection des deux fenêtres
      const x = Math.max(ra.left, rb.left) + 20;
      const y = Math.max(ra.top, rb.top) + 60;
      const hit = document.elementFromPoint(x, y);
      const inTop = b.contains(hit);
      const inBottom = a.contains(hit);
      const alphaB = [...getComputedStyle(b).backgroundImage.matchAll(/([0-9.]+)\)/g)].map((m) => Number(m[1]));
      return { inTop, inBottom, minAlphaB: Math.min(...alphaB), zA: Number(getComputedStyle(a).zIndex), zB: Number(getComputedStyle(b).zIndex) };
    });
    assert(overlap !== null, 'pas assez de fenêtres ouvertes pour le test de recouvrement');
    assert(overlap.inTop && !overlap.inBottom, `la zone de recouvrement ne cible pas la fenêtre du dessus : ${JSON.stringify(overlap)}`);
    assert(overlap.zB > overlap.zA, 'empilement des fenêtres incorrect');
    assert(overlap.minAlphaB >= 0.9, `la fenêtre du dessus laisse transparaître le dessous (alpha min ${overlap.minAlphaB})`);
    return `alpha ≥ ${minAlpha}, ${style.blur}, ${style.shadowParts} couches d’ombre`;
  });

  await check('le bouton Plein écran est câblé et réagit', async () => {
    const btn = page.locator('[data-act="fullscreen"]');
    assertEq(await btn.count(), 1, 'bouton plein écran');
    await btn.click();
    await page.waitForTimeout(500);
    const state = await page.evaluate(() => ({
      fs: Boolean(document.fullscreenElement),
      cls: document.body.classList.contains('is-fullscreen'),
      pressed: document.querySelector('[data-act="fullscreen"]')?.getAttribute('aria-pressed'),
    }));
    // en headless, requestFullscreen peut être refusé : on vérifie au moins l'absence d'erreur
    // et la cohérence entre l'état réel et l'état visuel.
    assertEq(state.cls, state.fs, `incohérence : classe ${state.cls} / fullscreen ${state.fs}`);
    assertEq(state.pressed, state.fs ? 'true' : 'false', 'aria-pressed plein écran');
    if (state.fs) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }
    return state.fs ? 'plein écran actif puis quitté' : 'refusé par le navigateur headless (géré sans erreur)';
  });

  await check('l’application Respiration démarre et se met en pause', async () => {
    await openApp(page, 'breath');
    const patterns = await page.locator('[data-breath-pattern]').count();
    assert(patterns >= 2, `seulement ${patterns} protocoles`);
    await page.locator('[data-breath-toggle]').click();
    await page.waitForTimeout(1200);
    const running = await page.locator('[data-breath]').evaluate((n) => n.classList.contains('is-running'));
    assert(running, 'la respiration ne démarre pas');
    const label = (await page.locator('[data-breath-label]').innerText()).trim();
    assert(label.length > 0, 'libellé de phase vide');
    await page.locator('[data-breath-toggle]').click();
    await page.waitForTimeout(250);
    const stopped = await page.locator('[data-breath]').evaluate((n) => n.classList.contains('is-running'));
    assert(!stopped, 'la respiration ne se met pas en pause');
    return `${patterns} protocoles, phase « ${label} »`;
  });

  await check('l’application Statistiques affiche des valeurs', async () => {
    await openApp(page, 'stats');
    await page.waitForTimeout(250);
    const values = await page.locator('[data-stats] .conc-stat__value').allInnerTexts();
    assert(values.length >= 3, `seulement ${values.length} statistiques`);
    assert(values.every((v) => v.trim().length > 0), `statistique vide : ${values.join(' | ')}`);
    return values.map((v) => v.trim()).join(' · ');
  });

  await check('les raccourcis clavier globaux ne cassent rien', async () => {
    await page.locator('[data-conc-desk]').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Space');
    await page.waitForTimeout(900);
    const running = await page.locator('[data-timer]').evaluate((n) => n.classList.contains('is-running'));
    assert(running, 'Espace ne démarre pas le timer');
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    const stopped = await page.locator('[data-timer]').evaluate((n) => n.classList.contains('is-running'));
    assert(!stopped, 'Espace ne met pas en pause');
    return 'Espace = démarrer / pause';
  });

  await check('aucune erreur console dans les extras', async () => {
    reportBucket(bucket, 'extras');
  });

  await ctx.close();
}

async function testMobileConcentration(browser) {
  suite('10. `/concentration` sur mobile');
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const page = await ctx.newPage();
  const bucket = newBucket();
  attachDiagnostics(page, bucket);

  await check('la page se charge sans erreur sur mobile', async () => {
    const res = await page.goto(`${BASE}/concentration/`, { waitUntil: 'networkidle' });
    assertEq(res.status(), 200, 'statut HTTP');
    await page.waitForSelector('[data-conc-desk]');
    reportBucket(bucket, 'concentration mobile');
  });

  await check('aucun débordement horizontal du document', async () => {
    const overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }));
    assert(
      overflow.scrollW <= overflow.clientW + 2,
      `débordement horizontal : ${overflow.scrollW} > ${overflow.clientW}`,
    );
    return `${overflow.scrollW} ≤ ${overflow.clientW}`;
  });

  await check('les fenêtres restent dans le viewport mobile', async () => {
    const bad = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('[data-window].is-open').forEach((n) => {
        const r = n.getBoundingClientRect();
        if (r.right > window.innerWidth + 2 || r.left < -2) {
          out.push(`${n.dataset.window} : ${Math.round(r.left)}→${Math.round(r.right)} (vw ${window.innerWidth})`);
        }
      });
      return out;
    });
    assert(bad.length === 0, `fenêtres hors écran : ${bad.join(' ; ')}`);
    return 'toutes dans le viewport';
  });

  await check('le dock est utilisable sur mobile', async () => {
    const count = await page.locator('[data-dock-app]').count();
    assertEq(count, 7, 'applications dans le dock');
    await page.locator(dockBtn('tasks')).click();
    await page.waitForTimeout(300);
    const open = await page.locator(win('tasks')).evaluate((n) => n.classList.contains('is-open'));
    assert(open, 'la fenêtre Tâches ne s’ouvre pas depuis le dock mobile');
    return `${count} apps`;
  });

  await check('le mode Zen se quitte au toucher sur mobile', async () => {
    await page.locator('[data-act="zen"]').click();
    await page.waitForFunction(
      () => {
        const b = document.querySelector('[data-act="zen-exit"]');
        if (!b) return false;
        const cs = getComputedStyle(b);
        return document.body.classList.contains('is-zen') && cs.opacity === '1' && cs.transform === 'none';
      },
      null,
      { timeout: 8000 }
    );
    await page.waitForTimeout(200);

    const exit = page.locator('[data-act="zen-exit"]');
    const box = await exit.boundingBox();
    assert(box && box.width >= 40 && box.height >= 40, `cible tactile insuffisante : ${JSON.stringify(box)}`);
    const clickable = await exit.evaluate((n) => {
      const r = n.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === n || n.contains(hit);
    });
    assert(clickable, 'bouton de sortie Zen non cliquable sur mobile');

    await exit.click();
    await page.waitForTimeout(400);
    assert(
      !(await page.evaluate(() => document.body.classList.contains('is-zen'))),
      'impossible de sortir du Zen sur mobile'
    );
    return `${Math.round(box.width)}×${Math.round(box.height)} px`;
  });

  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* main                                                                */
/* ------------------------------------------------------------------ */

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});

const started = Date.now();
try {
  await testHome(browser);
  await testConcentrationBoot(browser);
  await testWindows(browser);
  await testTimer(browser);
  await testAudio(browser);
  await testScenes(browser);
  await testTasksNotes(browser);
  await testExtras(browser);
  await testMobileConcentration(browser);
} finally {
  await browser.close();
}

/* ------------------------------------------------------------------ */
/* rapport                                                             */
/* ------------------------------------------------------------------ */

const pass = results.filter((r) => r.status === 'PASS').length;
const failed = results.filter((r) => r.status === 'FAIL');
const duration = ((Date.now() - started) / 1000).toFixed(1);

console.log(`\n${'─'.repeat(72)}`);
console.log(`\x1b[1mRÉSULTAT : ${pass}/${results.length} tests réussis\x1b[0m — ${duration}s`);
if (failed.length) {
  console.log(`\n\x1b[31m${failed.length} échec(s) :\x1b[0m`);
  for (const f of failed) console.log(`  • [${f.suite}] ${f.name}\n    ${f.extra}`);
  process.exitCode = 1;
} else {
  console.log('\x1b[32mTous les tests sont passés.\x1b[0m');
}
console.log(`${'─'.repeat(72)}\n`);
