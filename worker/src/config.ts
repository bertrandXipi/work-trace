/**
 * Configuration du worker facultatif (T095, T101), lue HORS dépôt :
 * `$WORK_TRACE_WORKER_CONFIG` ou `~/.config/work-trace/worker.json`.
 *
 * - `aiMode: off` par défaut : aucun appel LLM additionnel du produit ;
 * - `local` : commande locale explicite (ex. `ollama run <modèle>`) ;
 * - `remote` : API compatible Anthropic Messages, clé lue dans une variable
 *   d'environnement ou un fichier HORS vault et hors extension, jamais dans Git ;
 * - budgets par tâche et mensuel obligatoires dès qu'un mode IA est actif.
 * Fichier absent ⇒ valeurs par défaut (off). Fichier invalide ⇒ erreur (fail-closed).
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize, relative } from 'node:path';
import { AI_MODES, type AiMode } from '@work-trace/shared';

export const WORKER_CONFIG_ENV = 'WORK_TRACE_WORKER_CONFIG';
export const WORKER_STATE_ENV = 'WORK_TRACE_WORKER_STATE';
export const DEFAULT_WORKER_CONFIG_RELATIVE = '.config/work-trace/worker.json';
export const DEFAULT_STATE_RELATIVE = '.local/state/work-trace/worker-state.json';

export interface RemoteProviderConfig {
  readonly endpoint: string;
  readonly model: string;
  /** Nom de la variable d'environnement contenant la clé (défaut ANTHROPIC_API_KEY). */
  readonly apiKeyEnv: string;
  /** Alternative : fichier contenant la clé, hors vault. */
  readonly apiKeyFile: string | null;
  readonly timeoutMs: number;
  /** Prix en USD par million de tokens, pour le plafond mensuel. */
  readonly inputUsdPerMTok: number;
  readonly outputUsdPerMTok: number;
}

export interface LocalProviderConfig {
  /** Commande et arguments (sans shell) ; le prompt est passé sur stdin. */
  readonly command: readonly string[];
  readonly model: string;
  readonly timeoutMs: number;
}

export interface Budgets {
  readonly maxInputTokensPerTask: number;
  readonly maxOutputTokensPerTask: number;
  readonly monthlyTokenBudget: number;
  readonly monthlyUsdBudget: number;
}

export interface WorkerConfig {
  readonly aiMode: AiMode;
  readonly remote: RemoteProviderConfig | null;
  readonly local: LocalProviderConfig | null;
  readonly budgets: Budgets;
  readonly editorial: { readonly enabled: boolean; readonly includeChats: boolean; readonly denylist: readonly string[] };
  readonly statePath: string;
  readonly source: string | null;
}

export const DEFAULT_BUDGETS: Budgets = Object.freeze({ maxInputTokensPerTask: 3_000, maxOutputTokensPerTask: 800, monthlyTokenBudget: 200_000, monthlyUsdBudget: 2 });

const MAX_CONFIG_BYTES = 64 * 1024;

export class WorkerConfigError extends Error {
  override readonly name = 'WorkerConfigError';
}

function int(value: unknown, field: string, min: number, max: number, fallback: number, errors: string[]): number {
  const v = value ?? fallback;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    errors.push(`${field} : nombre entre ${min} et ${max}`);
    return fallback;
  }
  return v;
}

function absPath(value: unknown, home: string, field: string, errors: string[]): string | null {
  if (typeof value !== 'string' || value === '') {
    errors.push(`${field} : chemin attendu`);
    return null;
  }
  const expanded = value.startsWith('~/') ? join(home, value.slice(2)) : value;
  if (!isAbsolute(expanded) || expanded.split('/').includes('..')) {
    errors.push(`${field} : chemin absolu attendu`);
    return null;
  }
  return normalize(expanded);
}

function within(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export function parseWorkerConfig(input: unknown, home: string, source: string | null, env: NodeJS.ProcessEnv, vaultPath: string): WorkerConfig {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new WorkerConfigError('objet JSON attendu');
  const rec = input as Record<string, unknown>;
  const errors: string[] = [];
  const allowed = new Set(['version', 'aiMode', 'remote', 'local', 'budgets', 'editorial', 'statePath', '$comment']);
  for (const key of Object.keys(rec)) if (!allowed.has(key)) errors.push(`clé inconnue : ${key}`);
  if (rec['version'] !== 1) errors.push('version doit valoir 1');
  const aiMode = rec['aiMode'] ?? 'off';
  if (!(AI_MODES as readonly unknown[]).includes(aiMode)) errors.push('aiMode : "off", "local" ou "remote"');

  let remote: RemoteProviderConfig | null = null;
  if (rec['remote'] !== undefined && rec['remote'] !== null) {
    const r = rec['remote'] as Record<string, unknown>;
    const endpoint = typeof r['endpoint'] === 'string' ? r['endpoint'] : '';
    let url: URL | null = null;
    try {
      url = new URL(endpoint);
    } catch {
      errors.push('remote.endpoint : URL invalide');
    }
    if (url !== null && url.protocol !== 'https:' && !(url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost'))) errors.push('remote.endpoint : https requis (http seulement en local)');
    if (typeof r['model'] !== 'string' || r['model'] === '') errors.push('remote.model requis');
    if ('apiKey' in r) errors.push('remote.apiKey interdit : utiliser apiKeyEnv ou apiKeyFile (hors dépôt)');
    const apiKeyFile = r['apiKeyFile'] === undefined || r['apiKeyFile'] === null ? null : absPath(r['apiKeyFile'], home, 'remote.apiKeyFile', errors);
    if (apiKeyFile !== null && within(vaultPath, apiKeyFile)) errors.push('remote.apiKeyFile : doit être hors du vault');
    remote = {
      endpoint,
      model: String(r['model'] ?? ''),
      apiKeyEnv: typeof r['apiKeyEnv'] === 'string' && /^[A-Z_][A-Z0-9_]{0,63}$/.test(r['apiKeyEnv']) ? r['apiKeyEnv'] : 'ANTHROPIC_API_KEY',
      apiKeyFile,
      timeoutMs: int(r['timeoutMs'], 'remote.timeoutMs', 1_000, 300_000, 60_000, errors),
      inputUsdPerMTok: int(r['inputUsdPerMTok'], 'remote.inputUsdPerMTok', 0, 1_000, 3, errors),
      outputUsdPerMTok: int(r['outputUsdPerMTok'], 'remote.outputUsdPerMTok', 0, 1_000, 15, errors),
    };
  }

  let local: LocalProviderConfig | null = null;
  if (rec['local'] !== undefined && rec['local'] !== null) {
    const l = rec['local'] as Record<string, unknown>;
    const command = l['command'];
    if (!Array.isArray(command) || command.length === 0 || !command.every((c) => typeof c === 'string' && c !== '') || !isAbsolute(command[0] as string)) errors.push('local.command : tableau non vide, exécutable en chemin absolu');
    local = { command: Array.isArray(command) ? (command as string[]) : [], model: String(l['model'] ?? 'local'), timeoutMs: int(l['timeoutMs'], 'local.timeoutMs', 1_000, 600_000, 120_000, errors) };
  }

  const b = (rec['budgets'] ?? {}) as Record<string, unknown>;
  const budgets: Budgets = {
    maxInputTokensPerTask: int(b['maxInputTokensPerTask'], 'budgets.maxInputTokensPerTask', 100, 100_000, DEFAULT_BUDGETS.maxInputTokensPerTask, errors),
    maxOutputTokensPerTask: int(b['maxOutputTokensPerTask'], 'budgets.maxOutputTokensPerTask', 50, 8_000, DEFAULT_BUDGETS.maxOutputTokensPerTask, errors),
    monthlyTokenBudget: int(b['monthlyTokenBudget'], 'budgets.monthlyTokenBudget', 0, 100_000_000, DEFAULT_BUDGETS.monthlyTokenBudget, errors),
    monthlyUsdBudget: int(b['monthlyUsdBudget'], 'budgets.monthlyUsdBudget', 0, 10_000, DEFAULT_BUDGETS.monthlyUsdBudget, errors),
  };

  const e = (rec['editorial'] ?? {}) as Record<string, unknown>;
  const denylist = Array.isArray(e['denylist']) ? (e['denylist'] as unknown[]).filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : [];
  const editorial = { enabled: e['enabled'] === true, includeChats: e['includeChats'] === true, denylist };

  const envState = env[WORKER_STATE_ENV];
  const statePath = rec['statePath'] !== undefined ? absPath(rec['statePath'], home, 'statePath', errors) : envState !== undefined && envState !== '' ? absPath(envState, home, WORKER_STATE_ENV, errors) : join(home, DEFAULT_STATE_RELATIVE);
  if (statePath !== null && within(vaultPath, statePath)) errors.push('statePath : doit être hors du vault');

  if (aiMode === 'remote' && remote === null) errors.push('aiMode remote : section remote requise');
  if (aiMode === 'local' && local === null) errors.push('aiMode local : section local requise');
  if (errors.length > 0) throw new WorkerConfigError(errors.join(' ; '));
  return Object.freeze({ aiMode: aiMode as AiMode, remote, local, budgets, editorial, statePath: statePath as string, source });
}

export async function loadWorkerConfig(env: NodeJS.ProcessEnv, vaultPath: string, home: string = homedir()): Promise<WorkerConfig> {
  const override = env[WORKER_CONFIG_ENV];
  const explicit = override !== undefined && override !== '';
  const path = explicit ? override : join(home, DEFAULT_WORKER_CONFIG_RELATIVE);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (!explicit && (error as NodeJS.ErrnoException).code === 'ENOENT') return parseWorkerConfig({ version: 1 }, home, null, env, vaultPath);
    throw new WorkerConfigError('configuration du worker illisible');
  }
  if (Buffer.byteLength(text) > MAX_CONFIG_BYTES) throw new WorkerConfigError('configuration trop volumineuse');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new WorkerConfigError('configuration : JSON invalide');
  }
  return parseWorkerConfig(data, home, path, env, vaultPath);
}

/** Clé API : variable d'environnement ou fichier hors vault. Jamais journalisée. */
export async function readApiKey(remote: RemoteProviderConfig, env: NodeJS.ProcessEnv): Promise<string | null> {
  if (remote.apiKeyFile !== null) {
    try {
      const key = (await readFile(remote.apiKeyFile, 'utf8')).trim();
      return key === '' ? null : key;
    } catch {
      return null;
    }
  }
  const key = env[remote.apiKeyEnv];
  return key === undefined || key.trim() === '' ? null : key.trim();
}
