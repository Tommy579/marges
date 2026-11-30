import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectModule, closeAllViteServers } from './helpers/loadModule.mjs';
import { installBrowserEnv } from './helpers/browserEnv.mjs';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/fileStorage.ts — path & MIME security', () => {
  it('sanitizeStorageSegment blocks path traversal segments like .. and . and leading dots', async () => {
    const { sanitizeStorageSegment } = await loadProjectModule('src/utils/fileStorage.ts');
    assert.notEqual(sanitizeStorageSegment('..'), '..');
    assert.notEqual(sanitizeStorageSegment('.'), '.');
    assert.ok(!sanitizeStorageSegment('../secret.pdf').includes('..'));
    assert.ok(!sanitizeStorageSegment('foo/../../bar.pdf').includes('..'));
    assert.ok(!sanitizeStorageSegment('.hidden').startsWith('.'));
    assert.equal(sanitizeStorageSegment('TD 1 - Économie.pdf'), 'TD_1_-_Economie.pdf');
  });

  it('buildStoragePath validates userId as UUID to prevent cross-folder traversal', async () => {
    const { buildStoragePath } = await loadProjectModule('src/utils/fileStorage.ts');
    assert.equal(
      buildStoragePath(USER_A, 'Math', 'TD 1', 'exo.pdf'),
      `${USER_A}/Math/TD_1/exo.pdf`
    );
    assert.equal(buildStoragePath('../other-user', 'Math', 'TD', 'exo.pdf'), '');
    assert.equal(buildStoragePath('not-a-uuid', 'Math', 'TD', 'exo.pdf'), '');
  });

  it('getCandidateStoragePaths returns empty array for non-UUID userId', async () => {
    const { getCandidateStoragePaths } = await loadProjectModule('src/utils/fileStorage.ts');
    assert.deepEqual(
      getCandidateStoragePaths('../../etc', 'x', 'y', 'passwd'),
      []
    );
    const valid = getCandidateStoragePaths(USER_A, 'Info', 'CM', 'a.pdf');
    assert.ok(valid.length >= 1);
    assert.ok(valid.every((p) => p.startsWith(`${USER_A}/`) && !p.includes('..')));
  });

  it('dataUrlToBlob validates format and neutralizes executable HTML/SVG/JS MIME types', async () => {
    const { dataUrlToBlob } = await loadProjectModule('src/utils/fileStorage.ts');
    assert.equal(dataUrlToBlob('not-a-data-url'), null);
    assert.equal(dataUrlToBlob('data:text/plain,not-base64'), null);
    assert.equal(dataUrlToBlob('data:application/pdf;base64,!!!invalid!!!'), null);

    const pdfBlob = dataUrlToBlob(`data:application/pdf;base64,${Buffer.from('%PDF-1.4').toString('base64')}`);
    assert.ok(pdfBlob);
    assert.equal(pdfBlob.type, 'application/pdf');

    const htmlBlob = dataUrlToBlob(
      `data:text/html;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`
    );
    assert.ok(htmlBlob);
    assert.notEqual(htmlBlob.type, 'text/html');
    assert.equal(htmlBlob.type, 'application/octet-stream');

    const svgBlob = dataUrlToBlob(
      `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)/>').toString('base64')}`
    );
    assert.ok(svgBlob);
    assert.notEqual(svgBlob.type, 'image/svg+xml');
    assert.equal(svgBlob.type, 'application/octet-stream');
  });
});

describe('src/utils/fileStorage.ts — IndexedDB account isolation & lifecycle', () => {
  it('findDocumentBlob never leaks User A cached files to User B', async () => {
    const env = installBrowserEnv();
    try {
      const fsMod = await loadProjectModule('src/utils/fileStorage.ts', { fresh: true });
      const blobA = new Blob(['secret-user-a'], { type: 'application/pdf' });
      await fsMod.saveDocumentFile(blobA, {
        userId: USER_A,
        subject: 'Droit',
        folder: 'CM',
        fileName: 'cours1.pdf',
      });

      const foundForA = await fsMod.findDocumentBlob(USER_A, 'Droit', 'CM', 'cours1.pdf');
      assert.ok(foundForA);
      assert.equal(await foundForA.text(), 'secret-user-a');

      const foundForB = await fsMod.findDocumentBlob(USER_B, 'Droit', 'CM', 'cours1.pdf');
      assert.equal(foundForB, null);
    } finally {
      env.restore();
    }
  });

  it('selectSyncableFiles filters entries to the current userId only', async () => {
    const { selectSyncableFiles } = await loadProjectModule('src/utils/fileStorage.ts');
    const entries = [
      { key: `doc:${USER_A}:droit:cm:a.pdf`, blob: new Blob(['a']) },
      { key: `doc:${USER_B}:droit:cm:b.pdf`, blob: new Blob(['b']) },
      { key: `doc::droit:cm:anon.pdf`, blob: new Blob(['c']) },
    ];
    const { files } = selectSyncableFiles(entries, new Map(), new Set(['Droit']), USER_A);
    assert.deepEqual(files.map((e) => e.fileName), ['a.pdf']);
  });

  it('clearLocalDocumentDatabase wipes all cached IndexedDB blobs cleanly', async () => {
    const env = installBrowserEnv();
    try {
      const fsMod = await loadProjectModule('src/utils/fileStorage.ts', { fresh: true });
      await fsMod.saveDocumentFile(new Blob(['hello']), {
        userId: USER_A,
        subject: 'Philo',
        folder: 'CM',
        fileName: 'kant.pdf',
      });
      assert.equal((await fsMod.getAllLocalDocumentEntries()).length, 1);

      await fsMod.clearLocalDocumentDatabase();
      assert.equal((await fsMod.getAllLocalDocumentEntries()).length, 0);
    } finally {
      env.restore();
    }
  });

  it('does not leak open IndexedDB connections across repeated operations', async () => {
    const env = installBrowserEnv();
    try {
      const fsMod = await loadProjectModule('src/utils/fileStorage.ts', { fresh: true });
      for (let i = 0; i < 5; i++) {
        await fsMod.saveDocumentFile(new Blob([`doc-${i}`]), {
          userId: USER_A,
          subject: 'Info',
          folder: 'TP',
          fileName: `f${i}.pdf`,
        });
      }
      await fsMod.getAllLocalDocumentEntries();
      const stats = env.indexedDB.getStats();
      assert.ok(stats.activeConnections <= 1, `Expected <=1 active IDB connection, got ${stats.activeConnections}`);
    } finally {
      env.restore();
    }
  });
});
