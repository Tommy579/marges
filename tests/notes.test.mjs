import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectModule, closeAllViteServers } from './helpers/loadModule.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/notes.ts — isCourseNote filtering', () => {
  it('excludes TIMETABLE_SYNC_TITLE, SYSTEM_TAG, imported folders, and binary data URLs', async () => {
    const { isCourseNote } = await loadProjectModule('src/utils/notes.ts');

    assert.equal(isCourseNote({ title: '__USER_TIMETABLE_ICS__', body_md: 'BEGIN:VCALENDAR', tags: ['__system__'] }), false);
    assert.equal(isCourseNote({ title: 'Anything', body_md: 'x', tags: ['__system__'] }), false);
    assert.equal(isCourseNote({ title: 'Algèbre', body_md: '## Arborescence et documents de Algèbre\n- a.pdf', tags: ['Algèbre'] }), false);
    assert.equal(isCourseNote({ title: 'Cours.pdf', body_md: 'data:application/pdf;base64,AAA', tags: ['Info'] }), false);
    assert.equal(isCourseNote({ title: 'Cours.docx', body_md: '[Fichier local : Cours.docx]', tags: ['Info'] }), false);
    assert.equal(isCourseNote({ title: 'Fiche Kant', body_md: '# Critique de la raison pure', tags: ['Philo', 'note'] }), true);
    assert.equal(isCourseNote({ title: 'Note libre', body_md: 'Texte simple', tags: [] }), true);
  });
});

describe('src/utils/notes.ts — renderNotionMarkdown XSS & link safety', () => {
  it('escapes raw HTML tags and script injections', async () => {
    const { renderNotionMarkdown } = await loadProjectModule('src/utils/notes.ts');
    const html = renderNotionMarkdown('<script>alert(1)</script><img src=x onerror=alert(1)>');
    assert.ok(!html.includes('<script>'));
    assert.ok(!html.includes('<img'));
    assert.ok(html.includes('&lt;script&gt;'));
  });

  it('blocks javascript:, data:, vbscript:, and protocol-relative //evil.com links', async () => {
    const { renderNotionMarkdown } = await loadProjectModule('src/utils/notes.ts');
    const md = [
      '[bad1](javascript:alert(1))',
      '[bad2](data:text/html,<script>alert(1)</script>)',
      '[bad3](//evil.com/phish)',
      '[good1](https://example.com/a?x=1&y=2)',
      '[good2](/marges/cours/)',
    ].join('\n');
    const html = renderNotionMarkdown(md);
    assert.ok(!html.includes('href="javascript:'));
    assert.ok(!html.includes('href="data:'));
    assert.ok(!html.includes('href="//evil.com'));
    assert.ok(html.includes('href="https://example.com/a?x=1&amp;y=2"'));
    assert.ok(html.includes('href="/marges/cours/"'));
    assert.ok(html.includes('rel="noopener noreferrer"'));
  });

  it('prevents placeholder-in-href XSS breakout via code block tokens inside link URLs', async () => {
    const { renderNotionMarkdown } = await loadProjectModule('src/utils/notes.ts');
    const md = '```js\nalert(1)\n```\n[click](/@@NOTION_CODE_BLOCK_0@@)';
    const html = renderNotionMarkdown(md);
    // An attacker must never inject <div ...> or unescaped quotes inside an href attribute
    const hrefMatches = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    for (const href of hrefMatches) {
      assert.ok(!href.includes('<div'), `Unsafe HTML injected into href: ${href}`);
      assert.ok(!href.includes('<pre'), `Unsafe HTML injected into href: ${href}`);
    }
  });

  it('preserves URLs containing *, ~, _ without corrupting them via inline markdown emphasis', async () => {
    const { renderNotionMarkdown } = await loadProjectModule('src/utils/notes.ts');
    const md = '[profil](https://example.com/~alice/a_b_c/*star*)';
    const html = renderNotionMarkdown(md);
    assert.ok(html.includes('href="https://example.com/~alice/a_b_c/*star*"'), `Got: ${html}`);
    assert.ok(!html.includes('<em>'));
  });

  it('preserves headings, checklists, callouts, quotes, and fenced code blocks', async () => {
    const { renderNotionMarkdown } = await loadProjectModule('src/utils/notes.ts');
    const md = [
      '# Titre',
      '- [x] Fait',
      '- [ ] À faire',
      '> [!NOTE] Important',
      '```ts',
      'const a = 1 < 2;',
      '```',
    ].join('\n');
    const html = renderNotionMarkdown(md);
    assert.ok(html.includes('<h1'));
    assert.ok(html.includes('notion-todo-item completed'));
    assert.ok(html.includes('notion-callout'));
    assert.ok(html.includes('const a = 1 &lt; 2;'));
  });
});

describe('src/utils/notes.ts — dbCourseToNote / noteToDbCourse round-trip', () => {
  it('round-trips icon, font, subject, and category metadata cleanly', async () => {
    const { dbCourseToNote, noteToDbCourse } = await loadProjectModule('src/utils/notes.ts');
    const note = {
      id: 'n1',
      title: 'Chapitre 1',
      body_md: 'Contenu',
      subject: 'Histoire',
      category: 'Fiches de révisions',
      icon: '🏛️',
      font: 'serif',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    };
    const db = noteToDbCourse(note);
    const back = dbCourseToNote({ ...db, id: 'n1', updated_at: note.updated_at });
    assert.equal(back.title, 'Chapitre 1');
    assert.equal(back.subject, 'Histoire');
    assert.equal(back.category, 'Fiches de révisions');
    assert.equal(back.icon, '🏛️');
    assert.equal(back.font, 'serif');
  });
});
