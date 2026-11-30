import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProjectModule, closeAllViteServers, PROJECT_ROOT } from './helpers/loadModule.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('scripts/generate-article.mjs — frontmatter validation & YAML safety', () => {
  it('rejects unclosed frontmatter, invalid YAML, unsafe reference URLs, and empty body', async () => {
    const mod = await loadProjectModule('scripts/generate-article.mjs');
    assert.equal(typeof mod.validateFrontmatter, 'function');

    // Unclosed frontmatter
    assert.throws(() => mod.validateFrontmatter('---\ntitle: Test\nno closing fence'));

    // Malformed YAML syntax
    assert.throws(() =>
      mod.validateFrontmatter('---\ntitle: "unterminated\ndate: 2026-01-01\n---\n' + 'mot '.repeat(200))
    );

    // Unsafe javascript: reference URL
    const badRef = [
      '---',
      'title: "Test"',
      'subtitle: "Sous-titre"',
      'summary: "Une description philosophique."',
      'date: 2026-02-01',
      'type: essai',
      'themes: [attention]',
      'isAiGenerated: true',
      'references:',
      '  - author: "Auteur"',
      '    title: "Ouvrage"',
      '    url: "javascript:alert(1)"',
      '---',
      'mot '.repeat(200),
    ].join('\n');
    assert.throws(() => mod.validateFrontmatter(badRef));

    // Valid article passes
    const valid = [
      '---',
      'title: "La technique et le silence"',
      'subtitle: "Note sur la lenteur"',
      'summary: "Une réflexion philosophique."',
      'date: 2026-02-01',
      'type: essai',
      'themes: [attention, travail]',
      'isAiGenerated: true',
      'references:',
      '  - author: "Simone Weil"',
      '    title: "La Pesanteur et la Grâce"',
      '    url: "https://example.org/weil"',
      '---',
      '',
      'Paragraphe philosophique '.repeat(40),
    ].join('\n');
    assert.doesNotThrow(() => mod.validateFrontmatter(valid));
  });

  it('shouldTryNextModel retries next model on 404/model-unavailable errors as well as transient errors', async () => {
    const mod = await loadProjectModule('scripts/generate-article.mjs');
    assert.equal(typeof mod.shouldTryNextModel, 'function');
    assert.equal(mod.shouldTryNextModel({ status: 404, message: 'model not found' }), true);
    assert.equal(mod.shouldTryNextModel({ status: 503, message: 'overloaded' }), true);
    assert.equal(mod.shouldTryNextModel({ status: 429, message: 'quota' }), true);
    assert.equal(mod.shouldTryNextModel({ status: 401, message: 'invalid api key' }), false);
  });
});

describe('scripts/generate-histoire.mjs — YAML escaping & unquoting', () => {
  it('yamlString escapes newlines, carriage returns, quotes, and backslashes to prevent YAML injection', async () => {
    const mod = await loadProjectModule('scripts/generate-histoire.mjs');
    assert.equal(typeof mod.yamlString, 'function');
    const escaped = mod.yamlString('Ligne 1\ninjected: true\r"quote"\\slash');
    assert.ok(!escaped.includes('\n'), 'Escaped YAML string must not contain literal newline');
    assert.ok(!escaped.includes('\r'), 'Escaped YAML string must not contain literal CR');
    assert.equal(mod.unquote(escaped), 'Ligne 1\ninjected: true\r"quote"\\slash');
  });
});

describe('scripts/generate-og.mjs — imports & generation', () => {
  it('imports fs and path cleanly without ReferenceError and exports generateOg', async () => {
    const mod = await loadProjectModule('scripts/generate-og.mjs');
    assert.equal(typeof mod.generateOg, 'function');
    const tmpOut = path.join(os.tmpdir(), `marges-og-${Date.now()}.png`);
    try {
      await mod.generateOg(tmpOut);
      const stat = fs.statSync(tmpOut);
      assert.ok(stat.size > 1000, 'Generated PNG should be non-empty');
    } finally {
      fs.rmSync(tmpOut, { force: true });
    }
  });
});

describe('scripts/sync-cours.mjs — symlink safety', () => {
  it('skips symbolic links when copying courses recursively', async () => {
    const mod = await loadProjectModule('scripts/sync-cours.mjs');
    assert.equal(typeof mod.copyRecursive, 'function');

    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'marges-sync-src-'));
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'marges-sync-dest-'));
    const outsideFile = path.join(os.tmpdir(), `marges-outside-${Date.now()}.txt`);
    fs.writeFileSync(outsideFile, 'OUTSIDE_SECRET');
    try {
      fs.writeFileSync(path.join(src, 'ok.pdf'), '%PDF-1.4');
      fs.symlinkSync(outsideFile, path.join(src, 'symlink.pdf'));
      const count = mod.copyRecursive(src, dest);
      assert.equal(count, 1);
      assert.equal(fs.existsSync(path.join(dest, 'ok.pdf')), true);
      assert.equal(fs.existsSync(path.join(dest, 'symlink.pdf')), false);
    } finally {
      fs.rmSync(src, { recursive: true, force: true });
      fs.rmSync(dest, { recursive: true, force: true });
      fs.rmSync(outsideFile, { force: true });
    }
  });
});

describe('supabase/schema.sql — integrity constraints, triggers & bucket limits', () => {
  it('enforces updated_at trigger, time range check, ambiance check, days_of_week check, timetable unique index, and bucket limits', () => {
    const sql = fs.readFileSync(path.join(PROJECT_ROOT, 'supabase/schema.sql'), 'utf-8');
    assert.match(sql, /end_time\s*>\s*start_time/i, 'schedule_events must enforce end_time > start_time');
    assert.match(sql, /ambiance_color\s+in\s*\(/i, 'profiles.ambiance_color must be constrained by CHECK');
    assert.match(sql, /before\s+update\s+on\s+public\.courses/i, 'courses must have BEFORE UPDATE trigger for updated_at');
    assert.match(sql, /__USER_TIMETABLE_ICS__/, 'courses must have partial unique index for timetable row');
    assert.match(sql, /file_size_limit/i, 'storage bucket course-files must configure file_size_limit');
    assert.match(sql, /allowed_mime_types/i, 'storage bucket course-files must configure allowed_mime_types');
    assert.match(sql, /cardinality\s*\(\s*days_of_week\s*\)/i, 'reminders.days_of_week must have non-empty/range constraint');
  });
});

describe('astro.config.mjs, RSS & GitHub Actions workflow — build & security checks', () => {
  it('astro.config.mjs uses Astro 7 unified() markdown processor and imports calendarProxy', () => {
    const cfg = fs.readFileSync(path.join(PROJECT_ROOT, 'astro.config.mjs'), 'utf-8');
    assert.match(cfg, /unified\s*\(/, 'astro.config.mjs should use unified() processor to remove Astro 7 deprecation');
    assert.match(cfg, /calendarProxy/, 'astro.config.mjs dev middleware should delegate to calendarProxy');
    assert.doesNotMatch(cfg, /Access-Control-Allow-Origin['"]?\s*:\s*['"]\*['"]/, 'Dev proxy must not send wildcard CORS');
  });

  it('src/pages/rss.xml.js includes BASE_URL (/marges) in item links', () => {
    const rssSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'src/pages/rss.xml.js'), 'utf-8');
    assert.match(rssSrc, /BASE_URL|url\(/, 'RSS links must include BASE_URL so GitHub Pages links do not 404');
  });

  it('src/content.config.ts validates reference URLs as http(s) only', () => {
    const contentCfg = fs.readFileSync(path.join(PROJECT_ROOT, 'src/content.config.ts'), 'utf-8');
    assert.match(contentCfg, /https?:/, 'content.config.ts must restrict reference URLs to http(s)');
  });

  it('.github/workflows/deploy-pages.yml runs check/test, avoids cancel-in-progress data loss, and avoids shell injection', () => {
    const wf = fs.readFileSync(path.join(PROJECT_ROOT, '.github/workflows/deploy-pages.yml'), 'utf-8');
    assert.doesNotMatch(wf, /cancel-in-progress:\s*true/, 'cancel-in-progress should be false to avoid aborting deploys/commits');
    assert.match(wf, /npm run check/, 'CI workflow should run astro check');
    assert.match(wf, /npm test/, 'CI workflow should run automated test suite');
    assert.doesNotMatch(wf, /git push origin \$\{\{\s*github\.ref_name\s*\}\}/, 'Do not interpolate github.ref_name directly inside shell run:');
    assert.match(wf, /--max-time/, 'Supabase keep-alive curl must specify --max-time');
  });
});
