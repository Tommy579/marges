import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const COURS_SOURCE = process.env.COURS_DIR || '/home/tom/Documents/Cours';
const COURS_TARGET = path.resolve('public/cours-files');

export function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return 0;
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;

  for (const item of fs.readdirSync(src)) {
    if (item.startsWith('.')) continue;
    const s = path.join(src, item);
    const d = path.join(dest, item);
    const stat = fs.lstatSync(s);

    if (stat.isSymbolicLink()) continue;

    if (stat.isDirectory()) {
      count += copyRecursive(s, d);
    } else if (stat.isFile()) {
      let shouldCopy = true;
      if (fs.existsSync(d)) {
        try {
          const destStat = fs.lstatSync(d);
          if (!destStat.isSymbolicLink() && destStat.mtimeMs >= stat.mtimeMs && destStat.size === stat.size) {
            shouldCopy = false;
          }
        } catch {
          // Si erreur de stat sur la cible, on force la copie
        }
      }
      if (shouldCopy) {
        try {
          fs.copyFileSync(s, d);
          count++;
        } catch (err) {
          console.error(`⚠️ Erreur lors de la copie de ${item} :`, err.message);
        }
      }
    }
  }
  return count;
}

function runSyncCli() {
  console.log(`📡 Synchronisation des cours depuis : ${COURS_SOURCE}`);
  const copied = copyRecursive(COURS_SOURCE, COURS_TARGET);
  console.log(`✓ Synchronisation terminée (${copied} fichier(s) mis à jour).`);

  if (process.argv.includes('--commit')) {
    try {
      const status = execSync('git status --porcelain public/cours-files', { encoding: 'utf-8' }).trim();
      if (status) {
        console.log('📦 Fichiers modifiés détectés, création du commit...');
        execSync('git add public/cours-files');
        execSync('git commit -m "chore(cours): mise à jour automatique des supports de cours"');
        if (process.argv.includes('--push')) {
          console.log('🚀 Push vers origin main...');
          execSync('git push origin main');
        }
      } else {
        console.log('✨ Aucun nouveau fichier de cours à committer.');
      }
    } catch (err) {
      console.error('Erreur git:', err.message);
      process.exit(1);
    }
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  runSyncCli();
}
