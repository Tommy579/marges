import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProjectModule, closeAllViteServers } from './helpers/loadModule.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/courseTree.ts — subfolder tag filtering', () => {
  it('ignores icon:*, font:*, note, and sentinel tags when picking subfolder name', async () => {
    const { groupCoursesBySubject } = await loadProjectModule('src/utils/courseTree.ts');
    const courses = [
      {
        id: '1',
        title: 'Fiche Kant',
        body_md: 'Contenu',
        tags: ['Philosophie', 'icon:🦉', 'font:serif', 'note', 'Fiches'],
      },
      {
        id: '2',
        title: 'Sans sous-dossier',
        body_md: 'Contenu',
        tags: ['Philosophie', 'icon:📘', 'font:sans', 'note'],
      },
    ];
    const map = groupCoursesBySubject(courses);
    const philo = map.get('Philosophie');
    assert.ok(philo);
    const folders = Array.from(philo.folders.keys());
    assert.ok(!folders.some((f) => f.startsWith('icon:') || f.startsWith('font:') || f === 'note'), `Unexpected metadata folder: ${folders}`);
    assert.ok(folders.includes('Fiches'));
  });
});

describe('src/utils/courses.ts — filesystem scanning & URL encoding', () => {
  it('encodes special filename characters (#, ?, %, spaces) per segment and skips symlinks', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marges-courses-test-'));
    const secretFile = path.join(os.tmpdir(), `marges-secret-${Date.now()}.txt`);
    fs.writeFileSync(secretFile, 'SECRET');
    try {
      const subjDir = path.join(tmpDir, 'Maths #1');
      const tdDir = path.join(subjDir, 'TD 100%');
      fs.mkdirSync(tdDir, { recursive: true });
      fs.writeFileSync(path.join(tdDir, 'exo#2?.pdf'), '%PDF-1.4');
      fs.symlinkSync(secretFile, path.join(tdDir, 'leak.pdf'));

      const { scanSubjectsInDir } = await loadProjectModule('src/utils/courses.ts');
      const subjects = scanSubjectsInDir(tmpDir);
      assert.equal(subjects.length, 1);
      const files = subjects[0].folder.subfolders[0].files;
      assert.equal(files.length, 1, 'Symlink file must be skipped');
      assert.equal(files[0].name, 'exo#2?.pdf');
      assert.ok(files[0].url.includes('%23'), `Expected # to be encoded in url: ${files[0].url}`);
      assert.ok(files[0].url.includes('%3F'), `Expected ? to be encoded in url: ${files[0].url}`);
      assert.ok(files[0].url.includes('%25'), `Expected % to be encoded in url: ${files[0].url}`);
      assert.ok(!files[0].url.includes('#2'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(secretFile, { force: true });
    }
  });
});

describe('src/utils/courseImport.ts — grouping loose files & concurrency', () => {
  it('groups loose files without webkitRelativePath under a single default subject instead of one subject per filename', async () => {
    const { groupImportedFilesBySubject } = await loadProjectModule('src/utils/courseImport.ts');
    const f1 = { name: 'cours1.pdf', webkitRelativePath: '' };
    const f2 = { name: 'cours2.pdf', webkitRelativePath: '' };
    const f3 = { name: 'td1.pdf', webkitRelativePath: 'Physique/TD/td1.pdf' };

    const grouped = groupImportedFilesBySubject([f1, f2, f3], 'Cours importés');
    assert.ok(grouped.has('Physique'));
    assert.ok(grouped.has('Cours importés'));
    assert.equal(grouped.has('cours1.pdf'), false);
    assert.equal(grouped.get('Cours importés').length, 2);
    assert.equal(grouped.get('Physique')[0].folder, 'TD');
  });
});
