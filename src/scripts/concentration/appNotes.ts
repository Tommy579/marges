/** Contrôleur de l'application Notes (carnet éditorial). */
import { copyToClipboard, downloadText, excerpt, loadNotes, newNote, saveNotes, slugify, wordCount, type Note } from './notes';
import { el, on } from './store';

export function initNotes(): void {
  const root = el<HTMLElement>('[data-notes]');
  if (!root) return;

  let notes: Note[] = loadNotes();
  let activeId = notes[0]?.id ?? '';

  const list = el<HTMLUListElement>('[data-note-list]', root);
  const titleInput = el<HTMLInputElement>('[data-note-title]', root);
  const bodyInput = el<HTMLTextAreaElement>('[data-note-body]', root);
  const words = el<HTMLElement>('[data-note-words]', root);
  const savedTag = el<HTMLElement>('[data-note-saved]', root);
  const tools = el<HTMLElement>('.conc-notes__tools', root);

  let saveTimer = 0;
  let dirty = false;
  let undoTimer = 0;
  let undoBtn: HTMLButtonElement | null = null;
  let deletedBackup: { note: Note; index: number } | null = null;

  function active(): Note | undefined {
    return notes.find((n) => n.id === activeId);
  }

  function markSaved(text: string): void {
    if (!savedTag) return;
    savedTag.textContent = text;
  }

  function flushSave(): void {
    if (!dirty && !saveTimer) return;
    window.clearTimeout(saveTimer);
    saveTimer = 0;
    dirty = false;
    saveNotes(notes);
    markSaved('enregistré');
  }

  function persist(immediate = false): void {
    window.clearTimeout(saveTimer);
    dirty = true;
    const run = () => {
      saveTimer = 0;
      dirty = false;
      saveNotes(notes);
      markSaved('enregistré');
    };
    markSaved('…');
    if (immediate) run();
    else saveTimer = window.setTimeout(run, 420);
  }

  function clearUndo(): void {
    window.clearTimeout(undoTimer);
    undoTimer = 0;
    deletedBackup = null;
    if (undoBtn) {
      undoBtn.remove();
      undoBtn = null;
    }
  }

  function showUndo(note: Note, index: number): void {
    clearUndo();
    if (!tools) return;
    deletedBackup = { note, index };
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'conc-chip is-active';
    btn.textContent = 'Annuler suppression';
    btn.addEventListener('click', () => {
      if (!deletedBackup) return;
      const { note: restored, index: idx } = deletedBackup;
      const clamped = Math.max(0, Math.min(idx, notes.length));
      notes.splice(clamped, 0, restored);
      activeId = restored.id;
      clearUndo();
      persist(true);
      select(restored.id);
    });
    tools.prepend(btn);
    undoBtn = btn;
    undoTimer = window.setTimeout(clearUndo, 5000);
  }

  function renderList(): void {
    if (!list) return;
    list.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const note of notes) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `conc-note-item${note.id === activeId ? ' is-active' : ''}`;
      btn.dataset.noteId = note.id;
      const t = document.createElement('span');
      t.className = 'conc-note-item__title';
      t.textContent = note.title || 'Sans titre';
      const e = document.createElement('span');
      e.className = 'conc-note-item__excerpt';
      e.textContent = excerpt(note);
      btn.append(t, e);
      btn.addEventListener('click', () => select(note.id));
      li.appendChild(btn);
      frag.appendChild(li);
    }
    list.appendChild(frag);
  }

  function updateActiveListItem(note: Note): void {
    if (!list) return;
    const item = list.querySelector<HTMLElement>(`[data-note-id="${note.id}"]`);
    if (!item) return;
    const t = item.querySelector<HTMLElement>('.conc-note-item__title');
    const e = item.querySelector<HTMLElement>('.conc-note-item__excerpt');
    if (t) t.textContent = note.title || 'Sans titre';
    if (e) e.textContent = excerpt(note);
  }

  function select(id: string): void {
    if (id !== activeId) flushSave();
    activeId = id;
    const note = active();
    if (titleInput) titleInput.value = note?.title ?? '';
    if (bodyInput) bodyInput.value = note?.body ?? '';
    updateWords();
    renderList();
  }

  function updateWords(): void {
    if (words) {
      const n = wordCount(bodyInput?.value ?? '');
      words.textContent = `${n} mot${n > 1 ? 's' : ''}`;
    }
  }

  on(titleInput, 'input', () => {
    const note = active();
    if (!note || !titleInput) return;
    note.title = titleInput.value;
    note.updatedAt = Date.now();
    persist();
    updateActiveListItem(note);
  });

  on(bodyInput, 'input', () => {
    const note = active();
    if (!note || !bodyInput) return;
    note.body = bodyInput.value;
    note.updatedAt = Date.now();
    updateWords();
    updateActiveListItem(note);
    persist();
  });

  on(el('[data-note-new]', root), 'click', () => {
    flushSave();
    clearUndo();
    const note = newNote(`Note ${notes.length + 1}`);
    notes = [note, ...notes];
    activeId = note.id;
    persist(true);
    select(note.id);
    titleInput?.focus();
    titleInput?.select();
  });

  on(el('[data-note-del]', root), 'click', () => {
    flushSave();
    if (notes.length <= 1) {
      const note = active();
      if (!note) return;
      note.title = 'Page vide';
      note.body = '';
      note.updatedAt = Date.now();
      persist(true);
      select(note.id);
      return;
    }
    const idx = notes.findIndex((n) => n.id === activeId);
    const removed = idx !== -1 ? notes[idx] : undefined;
    notes = notes.filter((n) => n.id !== activeId);
    activeId = notes[0]?.id ?? '';
    persist(true);
    select(activeId);
    if (removed) showUndo(removed, idx);
  });

  on(el('[data-note-copy]', root), 'click', async () => {
    const note = active();
    if (!note) return;
    const ok = await copyToClipboard(note.body);
    markSaved(ok ? 'copié' : 'copie impossible');
    window.setTimeout(() => markSaved(dirty ? '…' : 'enregistré'), 1600);
  });

  on(el('[data-note-md]', root), 'click', () => {
    const note = active();
    if (!note) return;
    const content = `# ${note.title || 'Sans titre'}\n\n${note.body}\n`;
    downloadText(`${slugify(note.title)}.md`, content, 'text/markdown');
  });

  on(el('[data-note-txt]', root), 'click', () => {
    const note = active();
    if (!note) return;
    downloadText(`${slugify(note.title)}.txt`, `${note.title}\n\n${note.body}\n`, 'text/plain');
  });

  document.addEventListener('conc:pagehide', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushSave();
  });

  select(activeId);
}
