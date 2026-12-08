/** Contrôleur de l'application Tâches. */
import { addTask, clearDone, filterTasks, loadTasks, progress, removeTask, saveTasks, toggleTask, type Task, type TaskFilter } from './tasks';
import { adjustTasksDone } from './stats';
import { el, on } from './store';

export interface TasksApi {
  snapshot(): { total: number; done: number };
}

const EMPTY_MSG: Record<TaskFilter, string> = {
  all: 'Rien en vue. Une seule chose à la fois suffit.',
  active: 'Aucune tâche en cours.',
  done: 'Aucune tâche terminée pour le moment.',
};

function createCloseIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.4');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3 3l6 6M9 3l-6 6');
  svg.appendChild(path);
  return svg;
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
  const clearBtn = el<HTMLButtonElement>('[data-task-clear]', root);

  function commit(doneDelta = 0): void {
    saveTasks(tasks);
    if (doneDelta !== 0) adjustTasksDone(doneDelta);
    document.dispatchEvent(new CustomEvent('conc:stats'));
  }

  function handleToggle(task: Task): void {
    const delta = task.done ? -1 : 1;
    tasks = toggleTask(tasks, task.id);
    commit(delta);
    render();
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
      cb.addEventListener('change', () => handleToggle(task));

      const span = document.createElement('span');
      span.className = 'conc-task__text';
      span.textContent = task.text;
      span.title = task.text;
      span.addEventListener('click', () => handleToggle(task));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'conc-task__del';
      del.title = 'Supprimer la tâche';
      del.setAttribute('aria-label', `Supprimer « ${task.text} »`);
      del.appendChild(createCloseIcon());
      del.addEventListener('click', () => {
        tasks = removeTask(tasks, task.id);
        commit(0);
        render();
      });

      li.append(cb, span, del);
      frag.appendChild(li);
    }
    list.appendChild(frag);

    const total = tasks.length;
    const done = tasks.filter((t) => t.done).length;
    if (empty) {
      empty.hidden = visible.length > 0;
      empty.textContent = EMPTY_MSG[filter];
    }
    if (count) count.textContent = total === 0 ? 'Aucune tâche' : `${done} / ${total} terminée${done > 1 ? 's' : ''}`;
    if (bar) bar.style.width = `${progress(tasks)}%`;
    if (clearBtn) clearBtn.disabled = done === 0;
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
      commit(0);
      render();
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-task-filter]').forEach((btn) => {
    on(btn, 'click', () => {
      filter = (btn.dataset.taskFilter as TaskFilter) ?? 'all';
      render();
    });
  });

  on(clearBtn, 'click', () => {
    const before = tasks.length;
    tasks = clearDone(tasks);
    if (tasks.length !== before) {
      commit(0);
      render();
    }
  });

  render();

  return {
    snapshot: () => ({ total: tasks.length, done: tasks.filter((t) => t.done).length }),
  };
}
