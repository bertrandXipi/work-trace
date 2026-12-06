/**
 * Worker local facultatif : `work-trace-worker process-pending [--dry-run] [--limit N]`
 * et `work-trace-worker status`. Exécutable à la main ou par un LaunchAgent
 * (docs/worker.md). Sortie : résumé JSON sans contenu capturé ni clé.
 */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGitRunner, loadHostConfig } from '@work-trace/host/lib';
import { loadWorkerConfig, readApiKey, type WorkerConfig } from './config.js';
import { processPending } from './process.js';
import { createLocalProvider, createRemoteProvider, type LlmProvider } from './providers.js';
import { loadState } from './state.js';

export async function providerFor(config: WorkerConfig, env: NodeJS.ProcessEnv): Promise<LlmProvider | null> {
  if (config.aiMode === 'remote' && config.remote !== null) {
    const key = await readApiKey(config.remote, env);
    return key === null ? null : createRemoteProvider(config.remote, key);
  }
  if (config.aiMode === 'local' && config.local !== null) return createLocalProvider(config.local);
  return null;
}

export async function main(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const [command, ...rest] = argv;
  if (command !== 'process-pending' && command !== 'status') {
    process.stderr.write('usage : work-trace-worker process-pending [--dry-run] [--limit N] | status\n');
    return 64;
  }
  const host = await loadHostConfig();
  const worker = await loadWorkerConfig(env, host.vaultPath);
  if (command === 'status') {
    const state = await loadState(worker.statePath, new Date());
    const counts: Record<string, number> = {};
    for (const t of Object.values(state.tasks)) counts[t.status] = (counts[t.status] ?? 0) + 1;
    process.stdout.write(`${JSON.stringify({ aiMode: worker.aiMode, tasks: counts, usage: state.usage, budgets: worker.budgets }, null, 2)}\n`);
    return 0;
  }
  const limitIndex = rest.indexOf('--limit');
  const limit = limitIndex >= 0 ? Number(rest[limitIndex + 1]) : undefined;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    process.stderr.write('--limit : entier ≥ 1\n');
    return 64;
  }
  const summary = await processPending(
    { host, worker, git: createGitRunner(host.gitPath), now: () => new Date(), provider: await providerFor(worker, env) },
    { dryRun: rest.includes('--dry-run'), ...(limit === undefined ? {} : { limit }) },
  );
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  return 0;
}

const invokedDirectly = process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`échec : ${error instanceof Error ? error.message : 'erreur'}\n`);
      process.exitCode = 1;
    },
  );
}
