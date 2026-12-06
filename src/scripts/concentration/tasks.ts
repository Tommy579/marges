/** Tâches de la session de concentration. */
import { KEYS, readJSON, uid, writeJSON } from './store';

export interface Task {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
}

export type TaskFilter = 'all' | 'active' | 'done';

export function loadTasks(): Task[] {
  const data = readJSON<Task[]>(KEYS.tasks, []);
  if (!Array.isArray(data)) return [];
  return data.filter((t) => t && typeof t.text === 'string');
}

export function saveTasks(tasks: Task[]): void {
  writeJSON(KEYS.tasks, tasks);
}

export function addTask(tasks: Task[], text: string): Task[] {
  const clean = text.trim();
  if (!clean) return tasks;
  return [{ id: uid('t'), text: clean.slice(0, 400), done: false, createdAt: Date.now() }, ...tasks];
}

export function toggleTask(tasks: Task[], id: string): Task[] {
  return tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t));
}

export function removeTask(tasks: Task[], id: string): Task[] {
  return tasks.filter((t) => t.id !== id);
}

export function clearDone(tasks: Task[]): Task[] {
  return tasks.filter((t) => !t.done);
}

export function filterTasks(tasks: Task[], filter: TaskFilter): Task[] {
  if (filter === 'active') return tasks.filter((t) => !t.done);
  if (filter === 'done') return tasks.filter((t) => t.done);
  return tasks;
}

export function progress(tasks: Task[]): number {
  if (!tasks.length) return 0;
  return Math.round((tasks.filter((t) => t.done).length / tasks.length) * 100);
}
