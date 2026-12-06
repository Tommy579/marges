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

  let saveTimer = 0;

  function active(): Note | undefined {
    return notes.find((n) => n.id === activeId);
  }

  function markSaved(text: string): void {
    if (!savedTag) return;
    savedTag.textContent = text;
  }

  function persist(immediate = false): void {
    window.clearTimeout(saveTimer);
    const run = () => {
      saveNotes(notes);
      markSaved('enregistré');
    };
    markSaved('…');
    if (immediate) run();
    else saveTimer = window.setTimeout(run, 420);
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

  function select(id: string): void {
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
    renderList();
  });

  on(bodyInput, 'input', () => {
    const note = active();
    if (!note || !bodyInput) return;
    note.body = bodyInput.value;
    note.updatedAt = Date.now();
    updateWords();
    persist();
  });

  on(el('[data-note-new]', root), 'click', () => {
    const note = newNote(`Note ${notes.length + 1}`);
    notes = [note, ...notes];
    activeId = note.id;
    persist(true);
    select(note.id);
    titleInput?.focus();
    titleInput?.select();
  });

  on(el('[data-note-del]', root), 'click', () => {
    if (notes.length <= 1) {
      const note = active();
      if (!note) return;
      note.title = 'Page vide';
      note.body = '';
      persist(true);
      select(note.id);
      return;
    }
    notes = notes.filter((n) => n.id !== activeId);
    activeId = notes[0]?.id ?? '';
    persist(true);
    select(activeId);
  });

  on(el('[data-note-copy]', root), 'click', async () => {
    const note = active();
    if (!note) return;
    const ok = await copyToClipboard(note.body);
    markSaved(ok ? 'copié' : 'copie impossible');
    window.setTimeout(() => markSaved('enregistré'), 1600);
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

  select(activeId);
}
