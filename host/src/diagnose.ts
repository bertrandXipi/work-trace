/**
 * Opération `diagnose` (T109) : état local pour la page d'options. Renvoie
 * uniquement des métadonnées (version, état/branche du dépôt, dernier commit
 * work-trace, compteurs de fichiers, verrou, état du worker) : aucun texte
 * capturé, aucun titre, aucune URL, rien n'est journalisé.
 */
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AI_MODES, CAPTURE_COUNT_KEYS, PROTOCOL_VERSION, type DiagnosisResponse, type RepoStatus } from '@work-trace/shared';
import type { HostConfig } from './config.js';
import { trimOut, type GitRunner } from './git.js';
import { LOCK_FILE_NAME } from './repo/lock.js';
import { preflight, repoStatusFromError } from './repo/preflight.js';
import { HOST_VERSION } from './version.js';

export type WorkerInfo = DiagnosisResponse['worker'];

const COUNT_DIRS: Readonly<Record<(typeof CAPTURE_COUNT_KEYS)[number], string>> = { chats: 'chats/', pages: 'pages/', selections: 'selections/', notes: 'notes/', ideas: 'content/ideas/' };

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    const text = await readFile(path, 'utf8');
    if (text.length > 5 * 1024 * 1024) return null;
    const data = JSON.parse(text) as unknown;
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Lecture seule de la config et de l'état du worker facultatif (null s'il n'est pas utilisé). */
export async function readWorkerInfo(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): Promise<WorkerInfo> {
  const configPath = env['WORK_TRACE_WORKER_CONFIG'] || join(home, '.config/work-trace/worker.json');
  const config = await readJson(configPath);
  const statePath = (typeof config?.['statePath'] === 'string' ? config['statePath'].replace(/^~\//, `${home}/`) : null) ?? (env['WORK_TRACE_WORKER_STATE'] || join(home, '.local/state/work-trace/worker-state.json'));
  const state = await readJson(statePath);
  if (config === null && state === null) return null;
  const tasks = state !== null && typeof state['tasks'] === 'object' && state['tasks'] !== null ? Object.values(state['tasks'] as Record<string, { status?: unknown }>) : [];
  const usage = (state?.['usage'] ?? {}) as Record<string, unknown>;
  const tokens = (Number.isInteger(usage['inputTokens']) ? (usage['inputTokens'] as number) : 0) + (Number.isInteger(usage['outputTokens']) ? (usage['outputTokens'] as number) : 0);
  const aiMode = config?.['aiMode'];
  return { aiMode: typeof aiMode === 'string' && (AI_MODES as readonly string[]).includes(aiMode) ? aiMode : 'off', pending: tasks.filter((t) => t?.status === 'pending').length, monthTokens: tokens };
}

export async function buildDiagnosis(requestId: string, config: HostConfig | null, git: GitRunner | null, worker: WorkerInfo): Promise<DiagnosisResponse> {
  const empty = Object.fromEntries(CAPTURE_COUNT_KEYS.map((k) => [k, 0])) as DiagnosisResponse['captureCounts'];
  const base = { protocolVersion: PROTOCOL_VERSION, requestId, status: 'diagnosis', hostVersion: HOST_VERSION, supportedProtocolVersions: [PROTOCOL_VERSION] } as const;
  if (config === null || git === null) {
    return { ...base, repoStatus: 'config_invalid', vaultPath: null, branch: null, lastCaptureCommit: null, captureCounts: empty, lockPresent: false, worker };
  }
  let repo;
  try {
    repo = await preflight(git, config.vaultPath, { expectedBranch: config.expectedBranch });
  } catch (error) {
    const status: RepoStatus = repoStatusFromError(error);
    return { ...base, repoStatus: status, vaultPath: config.vaultPath, branch: null, lastCaptureCommit: null, captureCounts: empty, lockPresent: false, worker };
  }
  const branch = repo.ref.replace(/^refs\/heads\//, '');
  const lockPresent = await stat(join(repo.gitDir, LOCK_FILE_NAME)).then(
    () => true,
    () => false,
  );
  if (repo.head === null) return { ...base, repoStatus: 'empty', vaultPath: repo.root, branch, lastCaptureCommit: null, captureCounts: empty, lockPresent, worker };

  const log = trimOut(await git.run(['log', '-1', '--format=%H %cI', '--grep=^work-trace: ', repo.head], { cwd: repo.root, allowFailure: true }));
  const [sha, date] = log.split(' ');
  const lastCaptureCommit = sha !== undefined && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha) && date !== undefined ? { sha, date } : null;

  const files = (await git.run(['ls-tree', '-r', '--name-only', '-z', repo.head], { cwd: repo.root, allowFailure: true })).stdout.split('\0');
  const counts = { ...empty } as Record<(typeof CAPTURE_COUNT_KEYS)[number], number>;
  for (const f of files) {
    if (!f.endsWith('.md')) continue;
    for (const key of CAPTURE_COUNT_KEYS) if (f.startsWith(COUNT_DIRS[key])) counts[key]++;
  }
  return { ...base, repoStatus: 'ready', vaultPath: repo.root, branch, lastCaptureCommit, captureCounts: counts, lockPresent, worker };
}
