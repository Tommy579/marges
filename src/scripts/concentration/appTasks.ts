/** Contrôleur de l'application Tâches. */
import { addTask, clearDone, filterTasks, loadTasks, progress, removeTask, saveTasks, toggleTask, type Task, type TaskFilter } from './tasks';
import { setTasksDone } from './stats';
import { el, on } from './store';

export interface TasksApi {
  snapshot(): { total: number; done: number };
}

export function initTasks(): TasksApi {
  const found = el<HTMLElement>('[data-tasks]');
  let tasks: Task[] = loadTasks();
  let filter: TaskFilter = 'all';

  if (!found) return { snapshot: () => ({ total: 0, done: 0 }) };
  const root: HTMLElement = found;

  const list = el<HTMLUListElement>('[data-task-list]', root);
  const empty = el<HTMLElement>('[data-task-empty]', root);
  const count = el<HTMLElement>('[data-task-count]', root);
  const bar = el<HTMLElement>('[data-task-progress]', root);
  const form = el<HTMLFormElement>('[data-task-form]', root);
  const input = el<HTMLInputElement>('[data-task-input]', root);

  function commit(): void {
    saveTasks(tasks);
    const snap = { total: tasks.length, done: tasks.filter((t) => t.done).length };
    setTasksDone(snap.done);
    document.dispatchEvent(new CustomEvent('conc:stats'));
  }

  function render(): void {
    if (!list) return;
    const visible = filterTasks(tasks, filter);
    list.innerHTML = '';
    const frag = document.createDocumentFragment();

    for (const task of visible) {
      const li = document.createElement('li');
      li.className = `conc-task${task.done ? ' is-done' : ''}`;
      li.dataset.taskId = task.id;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'conc-task__check';
      cb.checked = task.done;
      cb.setAttribute('aria-label', `Marquer « ${task.text} » comme ${task.done ? 'à faire' : 'terminée'}`);
      cb.addEventListener('change', () => {
        tasks = toggleTask(tasks, task.id);
        commit();
        render();
      });

      const span = document.createElement('span');
      span.className = 'conc-task__text';
      span.textContent = task.text;
      span.title = task.text;
      span.addEventListener('click', () => {
        tasks = toggleTask(tasks, task.id);
        commit();
        render();
      });

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'conc-task__del';
      del.textContent = '✕';
      del.title = 'Supprimer la tâche';
      del.setAttribute('aria-label', `Supprimer « ${task.text} »`);
      del.addEventListener('click', () => {
        tasks = removeTask(tasks, task.id);
        commit();
        render();
      });

      li.append(cb, span, del);
      frag.appendChild(li);
    }
    list.appendChild(frag);

    const total = tasks.length;
    const done = tasks.filter((t) => t.done).length;
    if (empty) empty.hidden = visible.length > 0;
    if (count) count.textContent = total === 0 ? 'Aucune tâche' : `${done} / ${total} terminée${done > 1 ? 's' : ''}`;
    if (bar) bar.style.width = `${progress(tasks)}%`;
    root.querySelectorAll<HTMLButtonElement>('[data-task-filter]').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.taskFilter === filter ? 'true' : 'false');
    });
  }

  on(form, 'submit', (ev) => {
    ev.preventDefault();
    if (!input) return;
    const before = tasks.length;
    tasks = addTask(tasks, input.value);
    if (tasks.length !== before) {
      input.value = '';
      commit();
      render();
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-task-filter]').forEach((btn) => {
    on(btn, 'click', () => {
      filter = (btn.dataset.taskFilter as TaskFilter) ?? 'all';
      render();
    });
  });

  on(el('[data-task-clear]', root), 'click', () => {
    tasks = clearDone(tasks);
    commit();
    render();
  });

  render();

  return {
    snapshot: () => ({ total: tasks.length, done: tasks.filter((t) => t.done).length }),
  };
}
