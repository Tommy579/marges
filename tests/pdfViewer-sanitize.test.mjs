import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectModule, closeAllViteServers } from './helpers/loadModule.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/pdfViewer.ts — XSS & URL sanitization helpers', () => {
  it('sanitizeViewerFileUrl allows safe relative/http(s)/blob URLs and rejects javascript:, data:, //evil.com', async () => {
    const { sanitizeViewerFileUrl } = await loadProjectModule('src/utils/pdfViewer.ts');
    assert.equal(sanitizeViewerFileUrl('/marges/cours-files/a.pdf'), '/marges/cours-files/a.pdf');
    assert.equal(sanitizeViewerFileUrl('https://cdn.example.com/a.pdf'), 'https://cdn.example.com/a.pdf');
    assert.equal(sanitizeViewerFileUrl('blob:https://tommy579.github.io/123'), 'blob:https://tommy579.github.io/123');
    assert.equal(sanitizeViewerFileUrl('//evil.com/x.pdf'), null);
    assert.equal(sanitizeViewerFileUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeViewerFileUrl('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(sanitizeViewerFileUrl('vbscript:msgbox(1)'), null);
  });

  it('appendPdfFitFragment does not produce malformed double-hash URLs', async () => {
    const { appendPdfFitFragment } = await loadProjectModule('src/utils/pdfViewer.ts');
    assert.equal(appendPdfFitFragment('/a.pdf'), '/a.pdf#view=FitH');
    assert.equal(appendPdfFitFragment('/a.pdf#page=2'), '/a.pdf#page=2');
    assert.equal(appendPdfFitFragment('/a.pdf#view=FitH'), '/a.pdf#view=FitH');
  });

  it('enforceSafePdfBlob forces application/pdf MIME type so HTML blobs cannot execute in iframe', async () => {
    const { enforceSafePdfBlob } = await loadProjectModule('src/utils/pdfViewer.ts');
    const malicious = new Blob(['<script>alert(1)</script>'], { type: 'text/html' });
    const safe = enforceSafePdfBlob(malicious);
    assert.equal(safe.type, 'application/pdf');
    assert.equal(safe.size, malicious.size);
  });

  it('sanitizeRenderedHtmlContainer removes dangerous elements, event handlers, and javascript: links', async () => {
    const { sanitizeRenderedHtmlContainer } = await loadProjectModule('src/utils/pdfViewer.ts');

    function makeNode(tagName, attrs = {}) {
      const attrMap = new Map(Object.entries(attrs));
      return {
        tagName: tagName.toUpperCase(),
        removed: false,
        get attributes() {
          return Array.from(attrMap.entries()).map(([name, value]) => ({ name, value }));
        },
        getAttribute(name) {
          return attrMap.get(name) ?? null;
        },
        removeAttribute(name) {
          attrMap.delete(name);
        },
        remove() {
          this.removed = true;
        },
      };
    }

    const scriptNode = makeNode('script');
    const iframeNode = makeNode('iframe', { src: 'https://evil.com' });
    const objectNode = makeNode('object', { data: 'evil.swf' });
    const linkBad = makeNode('a', { href: 'javascript:alert(1)', onclick: 'steal()' });
    const linkGood = makeNode('a', { href: 'https://example.com/doc', onmouseover: 'x()' });
    const imgBad = makeNode('img', { src: 'data:text/html,<script>', onerror: 'alert(1)' });

    const allNodes = [scriptNode, iframeNode, objectNode, linkBad, linkGood, imgBad];
    const container = {
      querySelectorAll(selector) {
        if (selector === '*') return allNodes.filter((n) => !n.removed);
        const tags = selector.split(',').map((s) => s.trim().toUpperCase());
        return allNodes.filter((n) => !n.removed && tags.includes(n.tagName));
      },
    };

    sanitizeRenderedHtmlContainer(container);

    assert.equal(scriptNode.removed, true);
    assert.equal(iframeNode.removed, true);
    assert.equal(objectNode.removed, true);
    assert.equal(linkBad.getAttribute('href'), null);
    assert.equal(linkBad.getAttribute('onclick'), null);
    assert.equal(linkGood.getAttribute('href'), 'https://example.com/doc');
    assert.equal(linkGood.getAttribute('onmouseover'), null);
    assert.equal(imgBad.getAttribute('src'), null);
    assert.equal(imgBad.getAttribute('onerror'), null);
  });

  it('encodeFilePathSegments encodes each segment with encodeURIComponent preserving slashes', async () => {
    const { encodeFilePathSegments } = await loadProjectModule('src/utils/pdfViewer.ts');
    assert.equal(encodeFilePathSegments('Maths #1/TD 100%/exo?.pdf'), 'Maths%20%231/TD%20100%25/exo%3F.pdf');
  });
});
