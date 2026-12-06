/**
 * État durable du worker HORS dépôt (T096, T099) : file des tâches et
 * consommation observée. Écriture atomique (fichier temporaire + rename).
 * Le dépôt reste la source de vérité : l'état est reconstructible par
 * réconciliation depuis les notes committées.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

export type TaskKind = 'derive_page' | 'ideas';
export type TaskStatus = 'pending' | 'done' | 'skipped' | 'failed';

export interface Task {
  readonly key: string;
  readonly kind: TaskKind;
  readonly captureId: string;
  readonly sourcePath: string;
  readonly status: TaskStatus;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly result: string | null;
  readonly updatedAt: string;
}

export interface Usage {
  readonly month: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly calls: number;
}

export interface WorkerState {
  readonly version: 1;
  readonly tasks: Readonly<Record<string, Task>>;
  readonly usage: Usage;
}

export function monthOf(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export function emptyState(now: Date): WorkerState {
  return { version: 1, tasks: {}, usage: { month: monthOf(now), inputTokens: 0, outputTokens: 0, costUsd: 0, calls: 0 } };
}

export async function loadState(path: string, now: Date): Promise<WorkerState> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState(now);
    throw error;
  }
  const data = JSON.parse(text) as WorkerState;
  if (data.version !== 1 || typeof data.tasks !== 'object' || typeof data.usage !== 'object') throw new Error('état du worker invalide');
  // Nouveau mois : compteurs remis à zéro, tâches conservées.
  if (data.usage.month !== monthOf(now)) return { ...data, usage: emptyState(now).usage };
  return data;
}

export async function saveState(path: string, state: WorkerState): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await rename(tmp, path);
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    throw error;
  }
}

export function withTask(state: WorkerState, task: Task): WorkerState {
  return { ...state, tasks: { ...state.tasks, [task.key]: task } };
}

export function withUsage(state: WorkerState, usage: Usage): WorkerState {
  return { ...state, usage };
}
