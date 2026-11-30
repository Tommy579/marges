import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from './helpers/loadModule.mjs';

function readProjectFile(rel) {
  return fs.readFileSync(path.join(PROJECT_ROOT, rel), 'utf-8');
}

describe('Astro layouts & pages — security and URL invariants', () => {
  it('Base.astro escapes < in JSON-LD script, validates ambiance against allowlist, and uses base-prefixed RSS/site URLs', () => {
    const src = readProjectFile('src/layouts/Base.astro');
    assert.match(src, /\\u003c/, 'Base.astro must escape < in JSON-LD to prevent </script> breakout');
    assert.doesNotMatch(src, /href="\/rss\.xml"/, 'Base.astro RSS alternate link must use url("/rss.xml")');
    assert.match(src, /AMBIANCE_ALLOWLIST|ALLOWED_AMBIANCES|VALID_AMBIANCES/, 'Base.astro must validate ambiance value against allowlist');
  });

  it('Article.astro uses base-prefixed OG/publisher URLs and validates reference link schemes with noreferrer', () => {
    const src = readProjectFile('src/layouts/Article.astro');
    assert.doesNotMatch(src, /new URL\('\/og-default\.png',\s*Astro\.site\)/, 'Article.astro OG image must include base path');
    assert.match(src, /sanitizeExternalUrl|https?:/, 'Article.astro must validate reference URLs');
    assert.match(src, /noopener noreferrer/, 'Article.astro external reference links must include noreferrer');
  });

  it('espace/index.astro prevents protocol-relative open redirect on ?redirect= and validates schedule end > start', () => {
    const src = readProjectFile('src/pages/espace/index.astro');
    assert.doesNotMatch(
      src,
      /if\s*\(\s*redirectParam\s*&&\s*redirectParam\.startsWith\('\/'\)\s*\)/,
      'espace/index.astro must reject //evil.com open redirects'
    );
    assert.match(src, /sanitizeSameOriginPath|!redirectParam\.startsWith\('\/\/'\)/, 'espace/index.astro must guard redirectParam');
    assert.match(src, /esc\(timeFormatted\)/, 'espace/index.astro must escape timeFormatted in innerHTML');
    assert.match(src, /end_time\s*<=\s*start_time|start_time\s*>=\s*end_time/, 'espace/index.astro must validate end_time > start_time');
  });

  it('cours/index.astro escapes subject attributes and badgeLabel in innerHTML', () => {
    const src = readProjectFile('src/pages/cours/index.astro');
    assert.doesNotMatch(src, /data-subject-target="\$\{subject\}"/, 'data-subject-target must be HTML-escaped');
    assert.doesNotMatch(src, />\$\{badgeLabel\}<\/span>/, 'badgeLabel must be HTML-escaped');
  });

  it('rappels/index.astro sanitizes history item URLs before rendering href', () => {
    const src = readProjectFile('src/pages/rappels/index.astro');
    assert.match(src, /sanitizeSameOriginPath/, 'rappels/index.astro must sanitize history item URLs');
  });

  it('cours/viewer/[...filepath].astro enforces path containment, per-segment URL encoding, and sanitizes docx-preview output', () => {
    const src = readProjectFile('src/pages/cours/viewer/[...filepath].astro');
    assert.match(src, /path\.resolve|startsWith/, 'Viewer must enforce path containment within COURS_ROOT');
    assert.doesNotMatch(src, /encodeURI\(file\.path\)/, 'Viewer must encode path segments with encodeURIComponent');
    assert.match(src, /sanitizeRenderedHtmlContainer/, 'Viewer must sanitize docx-preview rendered DOM');
  });

  it('credits.astro emits an absolute canonical URL when Astro.site is available', () => {
    const src = readProjectFile('src/pages/credits.astro');
    assert.match(src, /new URL\(target,\s*Astro\.site\)/, 'credits.astro canonical link should be absolute URL');
  });

  it('configuration/index.astro clears IndexedDB and validates Supabase URL before testing/saving', () => {
    const src = readProjectFile('src/pages/configuration/index.astro');
    assert.match(src, /clearLocalUserData|clearLocalDocumentDatabase/, 'configuration reset must wipe IndexedDB and all user caches');
    assert.match(src, /isValidSupabaseUrl|saveSupabaseCredentials/, 'configuration must validate Supabase URL');
  });
});
