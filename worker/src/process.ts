/**
 * `process-pending` (T096–T107) : réconcilie la file depuis les notes
 * committées, puis — seulement si un mode IA est configuré et dans le budget —
 * produit notes dérivées et idées privées, chacune dans un commit séparé.
 *
 * Ne participe JAMAIS à la fermeture d'un onglet. `aiMode: off` : aucun appel,
 * les tâches restent en attente. Les notes de chat ne sont pas résumées à
 * nouveau (T100) ; elles ne peuvent servir qu'aux idées si `includeChats`.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isExcluded } from '@work-trace/shared';
import type { GitRunner, HostConfig } from '@work-trace/host/lib';
import { checkBudget, recordUsage } from './budget.js';
import type { WorkerConfig } from './config.js';
import { checkDerivedOutput, derivePrompt, renderDerivedNote, DERIVE_PROMPT_VERSION } from './derive.js';
import { filterIdeas, ideasPrompt, renderIdea } from './editorial.js';
import { estimateTokens, selectPassages } from './extract.js';
import { ProviderError, type CompletionRequest, type LlmProvider } from './providers.js';
import { loadState, saveState, withTask, withUsage, type Task, type TaskKind, type WorkerState } from './state.js';
import { commitNewFiles, derivedNotePath, ideaPath, listNotes, parseFrontMatter, VaultWriteError } from './vault-io.js';

export const MAX_ATTEMPTS = 5;
export const DEFAULT_EDITORIAL_POLICY = 'Idées privées uniquement ; aucun client, secret, chiffre inventé ni contenu confidentiel ; validation humaine obligatoire.';

export interface ProcessDeps {
  readonly host: HostConfig;
  readonly worker: WorkerConfig;
  readonly git: GitRunner;
  readonly now: () => Date;
  /** Fournisseur configuré, ou null si indisponible (ex. clé absente). */
  readonly provider: LlmProvider | null;
}

export interface ProcessOptions {
  readonly dryRun?: boolean;
  readonly limit?: number;
}

export interface ProcessSummary {
  readonly aiMode: WorkerConfig['aiMode'];
  readonly reconciled: number;
  readonly pending: number;
  readonly processed: number;
  readonly done: number;
  readonly skipped: number;
  readonly failed: number;
  readonly calls: number;
  readonly suspended: string | null;
  readonly planned: readonly string[];
  readonly usage: WorkerState['usage'];
}

function newTask(kind: TaskKind, captureId: string, sourcePath: string, now: Date): Task {
  return { key: `${kind}:${captureId}`, kind, captureId, sourcePath, status: 'pending', attempts: 0, lastError: null, result: null, updatedAt: now.toISOString() };
}

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

/** Réconciliation depuis le dépôt : idempotente, jamais de doublon (T096, T107). */
export async function reconcile(state: WorkerState, deps: ProcessDeps): Promise<{ state: WorkerState; added: number }> {
  const root = deps.host.vaultPath;
  let next = state;
  let added = 0;
  const now = deps.now();
  const add = async (kind: TaskKind, id: string, sourcePath: string, doneMarker: string) => {
    const key = `${kind}:${id}`;
    if (next.tasks[key] !== undefined) return;
    if (await exists(join(root, doneMarker))) {
      next = withTask(next, { ...newTask(kind, id, sourcePath, now), status: 'done', result: 'already_in_repo' });
      return;
    }
    next = withTask(next, newTask(kind, id, sourcePath, now));
    added++;
  };
  for (const page of await listNotes(root, 'pages')) if (page.kind === 'web_page') await add('derive_page', page.id, page.relativePath, derivedNotePath(page.id));
  if (deps.worker.editorial.enabled) {
    for (const note of await listNotes(root, 'notes')) if (note.kind === 'derived_note') await add('ideas', note.id, note.relativePath, ideaPath(note.id, 1));
    if (deps.worker.editorial.includeChats) for (const chat of await listNotes(root, 'chats')) if (chat.kind === 'chat_closing_summary') await add('ideas', chat.id, chat.relativePath, ideaPath(chat.id, 1));
  }
  return { state: next, added };
}

function update(task: Task, patch: Partial<Task>, now: Date): Task {
  return { ...task, ...patch, updatedAt: now.toISOString() };
}

export async function processPending(deps: ProcessDeps, options: ProcessOptions = {}): Promise<ProcessSummary> {
  const { worker, host, git } = deps;
  let state = await loadState(worker.statePath, deps.now());
  const reconciled = await reconcile(state, deps);
  state = reconciled.state;
  await saveState(worker.statePath, state);

  const pendingTasks = () => Object.values(state.tasks).filter((t) => t.status === 'pending').sort((a, b) => a.key.localeCompare(b.key));
  const counters = { processed: 0, done: 0, skipped: 0, failed: 0, calls: 0 };
  const planned: string[] = [];
  let suspended: string | null = null;

  const finish = (): ProcessSummary => ({ aiMode: worker.aiMode, reconciled: reconciled.added, pending: pendingTasks().length, ...counters, suspended, planned, usage: state.usage });

  // AC-17 / T095 : IA désactivée → aucune tentative d'appel.
  if (worker.aiMode === 'off') return finish();
  if (deps.provider === null) {
    suspended = 'provider_unavailable';
    return finish();
  }
  const provider = deps.provider;
  const policyText = await readFile(join(host.vaultPath, 'rules', 'editorial-policy.md'), 'utf8').catch(() => DEFAULT_EDITORIAL_POLICY);

  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  // File recalculée à chaque tour : une note dérivée produite ici peut
  // engendrer sa tâche d'idées dans le même passage ; chaque tâche n'est
  // tentée qu'une fois par exécution.
  const attempted = new Set<string>();
  for (;;) {
    const task = pendingTasks().find((t) => !attempted.has(t.key));
    if (task === undefined) break;
    attempted.add(task.key);
    if (counters.processed >= limit) break;
    const now = deps.now();
    const sourceText = await readFile(join(host.vaultPath, task.sourcePath), 'utf8').catch(() => null);
    const parsed = sourceText === null ? null : parseFrontMatter(sourceText);
    if (parsed === null) {
      state = withTask(state, update(task, { status: 'skipped', lastError: 'source_unreadable' }, now));
      counters.skipped++;
      await saveState(worker.statePath, state);
      continue;
    }
    const sourceUrl = typeof parsed.data['source_url'] === 'string' ? parsed.data['source_url'] : '';
    const visibility = String(parsed.data['visibility'] ?? 'private');
    // T102 : capture locale ou domaine exclu → jamais d'appel distant.
    if (provider.remote && (visibility === 'local_only' || (sourceUrl !== '' && isExcluded(sourceUrl, host.exclusions).excluded))) {
      state = withTask(state, update(task, { status: 'skipped', lastError: 'remote_blocked_by_policy' }, now));
      counters.skipped++;
      await saveState(worker.statePath, state);
      continue;
    }

    const sourceTitle = typeof parsed.data['source_title'] === 'string' ? parsed.data['source_title'] : '';
    const overhead = 600;
    const selection = selectPassages(parsed.body, Math.max(100, worker.budgets.maxInputTokensPerTask - overhead));
    const request: CompletionRequest =
      task.kind === 'derive_page' ? derivePrompt(sourceTitle, selection, worker.budgets.maxOutputTokensPerTask) : ideasPrompt(policyText, selection.text, Math.min(worker.budgets.maxOutputTokensPerTask, 600));
    const estimatedInput = estimateTokens(request.system + request.user);
    const decision = checkBudget(state.usage, estimatedInput, worker.budgets, worker.remote);
    if (!decision.ok) {
      if (decision.reason === 'task_input_over_budget') {
        state = withTask(state, update(task, { status: 'skipped', lastError: 'task_input_over_budget' }, now));
        counters.skipped++;
        await saveState(worker.statePath, state);
        continue;
      }
      // Plafond mensuel : suspension, tout reste en attente.
      suspended = decision.reason;
      break;
    }
    counters.processed++;
    if (options.dryRun === true) {
      planned.push(`${task.key} ~${estimatedInput} tokens`);
      continue;
    }

    let completion;
    try {
      completion = await provider.complete(request);
      counters.calls++;
    } catch (error) {
      const reason = error instanceof ProviderError ? error.reason : 'unavailable';
      const attempts = task.attempts + 1;
      state = withTask(state, update(task, { attempts, lastError: `provider:${reason}`, status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending' }, now));
      if (attempts >= MAX_ATTEMPTS) counters.failed++;
      await saveState(worker.statePath, state);
      if (reason === 'unavailable' || reason === 'timeout' || reason === 'refused' || reason === 'no_key') {
        suspended = `provider_${reason}`;
        break;
      }
      continue;
    }
    state = withUsage(state, recordUsage(state.usage, completion.inputTokens, completion.outputTokens, provider.remote ? worker.remote : null));

    try {
      if (task.kind === 'derive_page') {
        const checked = checkDerivedOutput(completion.text);
        if (!checked.ok) throw new VaultWriteError('conflict', checked.reason);
        const text = renderDerivedNote({ captureId: task.captureId, sourcePath: task.sourcePath, sourceTitle, provider: provider.name, model: provider.model, selection, markdown: checked.markdown, createdAt: now, usage: completion });
        const commit = await commitNewFiles(git, host, [{ relativePath: derivedNotePath(task.captureId), text }], `work-trace: note dérivée ${task.captureId} (${DERIVE_PROMPT_VERSION})\n`);
        state = withTask(state, update(task, { status: 'done', result: commit, lastError: null }, now));
        counters.done++;
        if (worker.editorial.enabled && state.tasks[`ideas:${task.captureId}`] === undefined) state = withTask(state, newTask('ideas', task.captureId, derivedNotePath(task.captureId), now));
      } else {
        const { ideas } = filterIdeas(completion.text, { sourceText: parsed.body, denylist: worker.editorial.denylist });
        if (ideas.length === 0) {
          state = withTask(state, update(task, { status: 'done', result: 'no_ideas', lastError: null }, now));
        } else {
          const files = ideas.map((idea, i) => ({ relativePath: ideaPath(task.captureId, i + 1), text: renderIdea({ captureId: task.captureId, index: i + 1, sourcePath: task.sourcePath, idea, model: provider.model, provider: provider.name, createdAt: now }) }));
          const commit = await commitNewFiles(git, host, files, `work-trace: ${ideas.length} idée(s) privée(s) ${task.captureId}\n`);
          state = withTask(state, update(task, { status: 'done', result: commit, lastError: null }, now));
        }
        counters.done++;
      }
    } catch (error) {
      const reason = error instanceof VaultWriteError ? error.reason : 'git';
      const attempts = task.attempts + 1;
      const final = reason === 'secret_detected' || attempts >= MAX_ATTEMPTS;
      state = withTask(state, update(task, { attempts, lastError: reason, status: final ? 'failed' : 'pending' }, now));
      if (final) counters.failed++;
    }
    await saveState(worker.statePath, state);
  }
  await saveState(worker.statePath, state);
  return finish();
}
