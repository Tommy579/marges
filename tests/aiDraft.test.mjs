import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectModule, closeAllViteServers } from './helpers/loadModule.mjs';
import { installBrowserEnv } from './helpers/browserEnv.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/aiDraft.ts — API key hygiene, timeouts & provider fallback', () => {
  it('sends Gemini API key in x-goog-api-key header instead of URL query string', async () => {
    const env = installBrowserEnv();
    let capturedUrl = '';
    let capturedHeader = '';
    let receivedSignal = false;

    globalThis.fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = init?.headers || {};
      capturedHeader = headers['x-goog-api-key'] || headers['X-Goog-Api-Key'] || '';
      receivedSignal = Boolean(init?.signal);
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: '# Fiche\nContenu généré' }] } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    try {
      const aiMod = await loadProjectModule('src/utils/aiDraft.ts', { fresh: true });
      aiMod.saveAiSettings({ provider: 'gemini', geminiKey: 'AIza-test-secret-key', groqKey: '' });

      const res = await aiMod.generateCourseDraft({
        title: 'Descartes',
        notes: 'Cogito ergo sum, doute méthodique et fondement de la connaissance certaine.',
        mode: 'fiche',
        provider: 'gemini',
      });

      assert.match(res.providerUsed, /Gemini/i);
      assert.equal(res.text, '# Fiche\nContenu généré');
      assert.ok(!capturedUrl.includes('AIza-test-secret-key'), `API key leaked into URL: ${capturedUrl}`);
      assert.ok(!capturedUrl.includes('?key='), `Query param ?key= must not be used: ${capturedUrl}`);
      assert.equal(capturedHeader, 'AIza-test-secret-key');
      assert.equal(receivedSignal, true, 'fetch must pass an AbortSignal timeout');
    } finally {
      env.restore();
    }
  });

  it('throws a clear missing-key error when user explicitly chooses gemini or groq without a key', async () => {
    const env = installBrowserEnv();
    try {
      const aiMod = await loadProjectModule('src/utils/aiDraft.ts', { fresh: true });
      aiMod.saveAiSettings({ provider: 'gemini', geminiKey: '', groqKey: '' });

      await assert.rejects(
        () =>
          aiMod.generateCourseDraft({
            title: 'Test',
            notes: 'Notes suffisamment longues pour passer la validation minimale.',
            mode: 'fiche',
            provider: 'gemini',
          }),
        /Gemini/i
      );

      await assert.rejects(
        () =>
          aiMod.generateCourseDraft({
            title: 'Test',
            notes: 'Notes suffisamment longues pour passer la validation minimale.',
            mode: 'fiche',
            provider: 'groq',
          }),
        /Groq/i
      );
    } finally {
      env.restore();
    }
  });

  it('allows retrying Puter script load after a transient failure instead of caching the rejected promise forever', async () => {
    const env = installBrowserEnv();
    let appendCount = 0;
    env.document.head.appendChild = (scriptEl) => {
      appendCount++;
      queueMicrotask(() => {
        if (appendCount === 1) {
          scriptEl.onerror?.(new Error('network blip'));
        } else {
          env.window.puter = {
            ai: {
              chat: async () => ({ message: { content: 'Texte IA réussi' } }),
            },
          };
          scriptEl.onload?.();
        }
      });
    };
    env.document.createElement = () => ({ async: false, src: '', onload: null, onerror: null });

    try {
      const aiMod = await loadProjectModule('src/utils/aiDraft.ts', { fresh: true });
      const sampleNotes = 'Notes suffisamment longues pour déclencher la génération IA sans erreur.';
      await assert.rejects(() =>
        aiMod.generateCourseDraft({ title: 'T', notes: sampleNotes, mode: 'fiche', provider: 'puter' })
      );
      // Second attempt must retry loading the script and succeed
      const res = await aiMod.generateCourseDraft({ title: 'T', notes: sampleNotes, mode: 'fiche', provider: 'puter' });
      assert.equal(res.text, 'Texte IA réussi');
      assert.equal(appendCount, 2);
    } finally {
      env.restore();
    }
  });
});
