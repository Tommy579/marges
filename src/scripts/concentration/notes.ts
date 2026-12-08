/** Carnet éditorial multi-notes. */
import { KEYS, readJSON, uid, writeJSON } from './store';

export interface Note {
  id: string;
  title: string;
  body: string;
  updatedAt: number;
}

export function newNote(title = 'Note sans titre'): Note {
  return { id: uid('note'), title, body: '', updatedAt: Date.now() };
}

export function loadNotes(): Note[] {
  const data = readJSON<Note[]>(KEYS.notes, []);
  if (!Array.isArray(data) || !data.length) return [newNote('Première page')];
  const valid = data.filter((n) => n && typeof n.id === 'string');
  return valid.length ? valid : [newNote('Première page')];
}

export function saveNotes(notes: Note[]): void {
  writeJSON(KEYS.notes, notes);
}

export function wordCount(text: string): number {
  const t = text.trim();
  if (!t) return 0;
  return t.split(/\s+/).length;
}

export function excerpt(note: Note, max = 76): string {
  const t = note.body.replace(/\s+/g, ' ').trim();
  if (!t) return 'Page vide';
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  // API moderne uniquement : pas de fallback document.execCommand (déprécié)
  const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (!clip || typeof clip.writeText !== 'function') return false;
  try {
    await clip.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function downloadText(filename: string, content: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function slugify(s: string): string {
  return (
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'note'
  );
}
