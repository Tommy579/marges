import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectModule, closeAllViteServers } from './helpers/loadModule.mjs';
import { installBrowserEnv } from './helpers/browserEnv.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/url.ts', () => {
  it('prefixes relative and leading-slash paths with BASE_URL', async () => {
    const { url } = await loadProjectModule('src/utils/url.ts', { base: '/marges/' });
    assert.equal(url('/'), '/marges/');
    assert.equal(url('/cours/'), '/marges/cours/');
    assert.equal(url('textes/foo/'), '/marges/textes/foo/');
  });

  it('does not double-prefix paths that already start with BASE_URL', async () => {
    const { url } = await loadProjectModule('src/utils/url.ts', { base: '/marges/' });
    assert.equal(url('/marges/'), '/marges/');
    assert.equal(url('/marges/cours/'), '/marges/cours/');
    assert.equal(url('/marges'), '/marges/');
  });

  it('still prefixes paths that merely share a prefix string with BASE_URL (e.g. /marges-extra/)', async () => {
    const { url } = await loadProjectModule('src/utils/url.ts', { base: '/marges/' });
    assert.equal(url('/marges-extra/'), '/marges/marges-extra/');
  });

  it('works cleanly when BASE_URL is root /', async () => {
    const { url } = await loadProjectModule('src/utils/url.ts', { base: '/' });
    assert.equal(url('/'), '/');
    assert.equal(url('/cours/'), '/cours/');
    assert.equal(url('cours/'), '/cours/');
  });

  it('sanitizeSameOriginPath rejects protocol-relative, javascript:, data:, and external URLs', async () => {
    const { sanitizeSameOriginPath } = await loadProjectModule('src/utils/url.ts', { base: '/marges/' });
    assert.equal(sanitizeSameOriginPath('/marges/cours/'), '/marges/cours/');
    assert.equal(sanitizeSameOriginPath('/cours/?id=42#top'), '/cours/?id=42#top');
    assert.equal(sanitizeSameOriginPath('//evil.com/phish', '/marges/'), '/marges/');
    assert.equal(sanitizeSameOriginPath('/\\evil.com', '/marges/'), '/marges/');
    assert.equal(sanitizeSameOriginPath('javascript:alert(1)', '/marges/'), '/marges/');
    assert.equal(sanitizeSameOriginPath('data:text/html,<script>alert(1)</script>', '/marges/'), '/marges/');
    assert.equal(sanitizeSameOriginPath('https://evil.com/steal', '/marges/'), '/marges/');
    assert.equal(sanitizeSameOriginPath('', '/marges/'), '/marges/');
  });

  it('sanitizeExternalUrl allows only http/https and rejects javascript/data/vbscript', async () => {
    const { sanitizeExternalUrl } = await loadProjectModule('src/utils/url.ts', { base: '/marges/' });
    assert.equal(sanitizeExternalUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
    assert.equal(sanitizeExternalUrl('http://example.org'), 'http://example.org/');
    assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeExternalUrl('data:text/html,hi'), null);
    assert.equal(sanitizeExternalUrl('vbscript:msgbox(1)'), null);
    assert.equal(sanitizeExternalUrl('//evil.com'), null);
    assert.equal(sanitizeExternalUrl('not a url'), null);
  });
});

describe('src/utils/escape.ts', () => {
  it('escapes all 5 HTML/attribute characters and handles nullish values', async () => {
    const { esc } = await loadProjectModule('src/utils/escape.ts');
    assert.equal(esc('<script>"\'&</script>'), '&lt;script&gt;&quot;&#39;&amp;&lt;/script&gt;');
    assert.equal(esc(null), '');
    assert.equal(esc(undefined), '');
    assert.equal(esc(42), '42');
  });
});

describe('src/utils/persistence.ts', () => {
  it('sets Secure flag on cookies when running over HTTPS', async () => {
    const env = installBrowserEnv({ protocol: 'https:' });
    try {
      const { setCookie } = await loadProjectModule('src/utils/persistence.ts', { fresh: true });
      setCookie('test_key', 'val');
      assert.match(env.cookieJar.history[0], /;\s*Secure\b/i);
      assert.match(env.cookieJar.history[0], /;\s*SameSite=Lax\b/i);
    } finally {
      env.restore();
    }
  });

  it('omits Secure flag on plain HTTP localhost', async () => {
    const env = installBrowserEnv({ origin: 'http://localhost:4321', protocol: 'http:' });
    try {
      const { setCookie } = await loadProjectModule('src/utils/persistence.ts', { fresh: true });
      setCookie('test_key', 'val');
      assert.doesNotMatch(env.cookieJar.history[0], /;\s*Secure\b/i);
    } finally {
      env.restore();
    }
  });

  it('getCookie does not throw on malformed percent-encoding in document.cookie', async () => {
    const env = installBrowserEnv();
    try {
      env.document.cookie = 'broken=%E0%A4%A';
      const { getCookie } = await loadProjectModule('src/utils/persistence.ts', { fresh: true });
      assert.doesNotThrow(() => getCookie('broken'));
      assert.equal(getCookie('broken'), null);
    } finally {
      env.restore();
    }
  });

  it('savePersistent checks encoded length before writing a cookie so multi-byte strings never exceed 4KB', async () => {
    const env = installBrowserEnv();
    try {
      const { savePersistent, getCookie } = await loadProjectModule('src/utils/persistence.ts', { fresh: true });
      // 1500 'é' characters = 1500 raw chars, but encodeURIComponent makes it 9000 bytes!
      const largeUnicode = 'é'.repeat(1500);
      savePersistent('unicode_key', largeUnicode);
      assert.equal(env.localStorage.getItem('unicode_key'), largeUnicode);
      assert.equal(getCookie('unicode_key'), null);
      assert.ok(getCookie('unicode_key_meta'));
    } finally {
      env.restore();
    }
  });

  it('loadPersistent respects an intentionally saved empty string instead of falling back to stale cookie', async () => {
    const env = installBrowserEnv();
    try {
      const { savePersistent, loadPersistent, setCookie } = await loadProjectModule('src/utils/persistence.ts', { fresh: true });
      setCookie('empty_key', 'stale_value');
      savePersistent('empty_key', '');
      assert.equal(loadPersistent('empty_key'), '');
    } finally {
      env.restore();
    }
  });
});

describe('src/utils/readingTime.ts', () => {
  it('computes reading time ignoring frontmatter and footnotes', async () => {
    const { readingTime } = await loadProjectModule('src/utils/readingTime.ts');
    const md = `---\ntitle: Test\n---\n${'mot '.repeat(440)}[^1]`;
    assert.equal(readingTime(md, 220), 2);
  });

  it('handles non-positive or NaN wpm safely without returning Infinity or NaN', async () => {
    const { readingTime } = await loadProjectModule('src/utils/readingTime.ts');
    assert.equal(Number.isFinite(readingTime('bonjour le monde', 0)), true);
    assert.equal(readingTime('bonjour le monde', -50), 1);
    assert.equal(readingTime('bonjour le monde', Number.NaN), 1);
  });
});

describe('src/utils/documentKind.ts', () => {
  it('prioritizes explicit ext over title, URL, and text content', async () => {
    const { detectDocumentKind } = await loadProjectModule('src/utils/documentKind.ts');
    assert.deepEqual(detectDocumentKind({ ext: 'note', title: 'Fiche Kant', content: '# Kant' }), {
      ext: 'note',
      kind: 'markdown',
    });
    assert.deepEqual(detectDocumentKind({ title: 'Cours.PDF' }), { ext: 'pdf', kind: 'pdf' });
    assert.deepEqual(detectDocumentKind({ fileUrl: 'https://x.test/a/b/tp.py?token=1' }), {
      ext: 'py',
      kind: 'code',
    });
    assert.deepEqual(detectDocumentKind({ title: 'Sans extension', content: 'Du texte' }), {
      ext: 'md',
      kind: 'markdown',
    });
  });
});

describe('src/utils/rehype-french-typography.mjs', () => {
  it('applies French thin non-breaking spaces and curly apostrophes while skipping code/pre/script', async () => {
    const mod = await loadProjectModule('src/utils/rehype-french-typography.mjs');
    assert.equal(mod.frenchTypography("Qu'est-ce : « oui » !"), 'Qu’est-ce : « oui » !');
    assert.equal(mod.frenchTypography('https://example.com 10:30'), 'https://example.com 10:30');

    const tree = {
      type: 'root',
      children: [
        { type: 'element', tagName: 'p', children: [{ type: 'text', value: "L'IA : bien ?" }] },
        { type: 'element', tagName: 'code', children: [{ type: 'text', value: "const x = 'a : b';" }] },
      ],
    };
    mod.default()(tree);
    assert.equal(tree.children[0].children[0].value, 'L’IA : bien ?');
    assert.equal(tree.children[1].children[0].value, "const x = 'a : b';");
  });
});
