import { saveDocumentFile } from './fileStorage';
import { createBatchUserCourses, getCurrentUser, getCurrentUserCached } from './supabase';

export interface ImportFolderResult {
  subjectCount: number;
  fileCount: number;
  pdfCount: number;
}

export interface GroupedImportEntry<T = File> {
  file: T;
  fileName: string;
  folder: string;
}

/**
 * Regroupe les fichiers importés par matière et sous-dossier.
 * Les fichiers isolés (sans webkitRelativePath) sont regroupés sous `defaultSubject`
 * plutôt que de créer une matière distincte par fichier.
 */
export function groupImportedFilesBySubject<T extends { name: string; webkitRelativePath?: string }>(
  files: T[],
  defaultSubject = 'Cours importés'
): Map<string, GroupedImportEntry<T>[]> {
  const grouped = new Map<string, GroupedImportEntry<T>[]>();
  const paths = files.map((f) => (f.webkitRelativePath || '').split('/').filter(Boolean));
  const nestedPaths = paths.filter((p) => p.length >= 2);
  const topSegments = new Set(nestedPaths.map((p) => p[0]));
  const secondSegments = new Set(nestedPaths.filter((p) => p.length >= 3).map((p) => p[1]));
  const isWrappedInTopFolder =
    topSegments.size === 1 &&
    (nestedPaths.some((p) => p.length >= 4) || secondSegments.size > 1);

  for (let idx = 0; idx < files.length; idx++) {
    const fileObj = files[idx];
    const parts = paths[idx];
    let subjectName = defaultSubject;
    let folder = 'Documents généraux';
    let fileName = fileObj.name;

    if (parts.length >= 2) {
      fileName = parts[parts.length - 1];
      if (isWrappedInTopFolder) {
        subjectName = parts[1] || parts[0];
        if (parts.length >= 4) {
          folder = parts.slice(2, -1).join(' / ');
        }
      } else {
        subjectName = parts[0];
        if (parts.length >= 3) {
          folder = parts.slice(1, -1).join(' / ');
        }
      }
    }

    if (!grouped.has(subjectName)) grouped.set(subjectName, []);
    grouped.get(subjectName)!.push({ file: fileObj, fileName, folder });
  }

  return grouped;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Traite et enregistre l'arborescence complète d'un dossier sélectionné par l'utilisateur.
 * Sauvegarde les fichiers dans IndexedDB et Supabase Storage, puis crée les matières correspondantes dans Supabase.
 */
export async function processFolderUpload(
  fileList: FileList | File[],
  onProgress?: (message: string) => void
): Promise<ImportFolderResult> {
  const files = Array.from(fileList);
  if (files.length === 0) {
    throw new Error('Aucun fichier sélectionné.');
  }

  onProgress?.(`Analyse du dossier (${files.length} fichiers détectés)...`);

  const user = getCurrentUserCached() || (await getCurrentUser().catch(() => null));
  const userId = user?.id || '';

  let pdfCount = 0;
  for (const f of files) {
    if (f.name.toLowerCase().endsWith('.pdf')) pdfCount++;
  }

  // Détection de la hiérarchie relative (avec regroupement propre des fichiers isolés)
  const groupedBySubject = groupImportedFilesBySubject(files);
  const subjectsMap: Record<string, { subfolders: Record<string, string[]>; rootFiles: string[] }> = {};
  const saveTasks: Array<() => Promise<void>> = [];
  const embeddedFileCourses: Array<{ title: string; body_md: string; tags: string[] }> = [];

  for (const [subjectName, entries] of groupedBySubject.entries()) {
    if (!subjectsMap[subjectName]) {
      subjectsMap[subjectName] = { subfolders: {}, rootFiles: [] };
    }

    for (const { file: fileObj, fileName, folder: category } of entries) {
      if (fileObj) {
        saveTasks.push(async () => {
          await saveDocumentFile(fileObj, {
            userId,
            subject: subjectName,
            folder: category,
            fileName,
          }).catch((e) => console.warn('[courseImport] Erreur sauvegarde document:', fileName, e));
        });

        const ext = (fileName.split('.').pop() || '').toLowerCase();
        if (
          ['docx', 'doc', 'txt', 'md', 'c', 'h', 'cpp', 'java', 'py', 'sci', 'sce', 'm'].includes(ext) &&
          fileObj.size <= 1.5 * 1024 * 1024
        ) {
          try {
            const dataUrl = await fileToDataUrl(fileObj);
            if (dataUrl) {
              embeddedFileCourses.push({
                title: fileName,
                body_md: dataUrl,
                tags: [subjectName, category, 'Dossier importé'],
              });
            }
          } catch {}
        }
      }

      if (category === 'Documents généraux' || category === 'Documents') {
        subjectsMap[subjectName].rootFiles.push(fileName);
      } else {
        if (!subjectsMap[subjectName].subfolders[category]) {
          subjectsMap[subjectName].subfolders[category] = [];
        }
        subjectsMap[subjectName].subfolders[category].push(fileName);
      }
    }
  }

  // Exécution avec concurrence bornée (5 fichiers en parallèle max)
  const CONCURRENCY = 5;
  for (let i = 0; i < saveTasks.length; i += CONCURRENCY) {
    await Promise.all(saveTasks.slice(i, i + CONCURRENCY).map((task) => task()));
  }

  const newCourses: Array<{ title: string; body_md: string; tags: string[] }> = [];

  Object.entries(subjectsMap).forEach(([subjectName, data]) => {
    let md = `## Arborescence et documents de ${subjectName}\n\n`;
    const subCats = Object.entries(data.subfolders);
    if (subCats.length > 0) {
      subCats.forEach(([catName, fileNames]) => {
        md += `### ${catName}\n\n`;
        const sortedFiles = fileNames.slice().sort((a, b) =>
          a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' })
        );
        sortedFiles.forEach((fn) => {
          md += `- ${fn}\n`;
        });
        md += `\n`;
      });
    }
    if (data.rootFiles.length > 0) {
      md += `### Documents généraux\n\n`;
      const sortedRoot = data.rootFiles.slice().sort((a, b) =>
        a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' })
      );
      sortedRoot.forEach((fn) => {
        md += `- ${fn}\n`;
      });
      md += `\n`;
    }

    newCourses.push({
      title: subjectName,
      body_md: md,
      tags: [subjectName, 'Dossier importé'],
    });
  });

  if (newCourses.length === 0) {
    throw new Error('Aucune arborescence valide extraite.');
  }

  onProgress?.(`Enregistrement de ${newCourses.length} matière(s)...`);
  await createBatchUserCourses([...newCourses, ...embeddedFileCourses]);

  return {
    subjectCount: newCourses.length,
    fileCount: files.length,
    pdfCount,
  };
}
