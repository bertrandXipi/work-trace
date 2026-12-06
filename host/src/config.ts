/**
 * Configuration de l'hôte, lue depuis un fichier JSON HORS dépôt :
 *  - `$WORK_TRACE_HOST_CONFIG` s'il est défini (tests, installations multiples) ;
 *  - sinon `~/.config/work-trace/host.json`.
 *
 * Fichier absent (et variable non définie) ⇒ valeurs par défaut : vault
 * `~/work-memory`, qui n'est JAMAIS créé implicitement (commande explicite
 * `init-vault`). Fichier illisible ou invalide ⇒ CONFIG_INVALID (fail-closed).
 * Aucune option de remote ni de push n'existe : ces clés sont refusées.
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize } from 'node:path';
import { DEFAULT_VAULT_PATH, EMPTY_EXCLUSION_POLICY, TIMEOUTS, expandHome, parseExclusionPolicyJson, type ExclusionPolicy } from '@work-trace/shared';
import { HostError, errnoCode } from './host-error.js';

export const HOST_CONFIG_VERSION = 1;
export const HOST_CONFIG_ENV = 'WORK_TRACE_HOST_CONFIG';
export const DEFAULT_HOST_CONFIG_RELATIVE = '.config/work-trace/host.json';
/** Auteur/committer utilisés seulement si le vault n'a ni user.name ni user.email. */
export const DEFAULT_AUTHOR = Object.freeze({ name: 'Work Trace', email: 'work-trace@localhost' });

const MAX_CONFIG_BYTES = 64 * 1024;
const BRANCH_NAME = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[A-Za-z0-9._/-]{1,100}(?<![./])$/;
const LOCK_STALE_MIN_MS = 10_000;
const LOCK_STALE_MAX_MS = 3_600_000;

export interface HostConfig {
  /** Chemin absolu du vault (tilde développé, non résolu : le realpath est fait au preflight). */
  readonly vaultPath: string;
  /** Branche exigée ; null = la branche courante, pourvu qu'elle soit attachée. */
  readonly expectedBranch: string | null;
  readonly exclusions: ExclusionPolicy;
  /** Âge au-delà duquel un verrou dont le PID est invérifiable est orphelin. */
  readonly lockStaleMs: number;
  /** Binaire git (chemin absolu) ou `git` résolu via le PATH fixe. */
  readonly gitPath: string;
  /** Fichier lu, ou null si valeurs par défaut. */
  readonly source: string | null;
}

export interface ConfigEnvironment {
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir: string;
}

export function defaultEnvironment(): ConfigEnvironment {
  return { env: process.env, homeDir: homedir() };
}

function absolutePath(value: unknown, home: string, field: string, errors: string[]): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024) {
    errors.push(`${field} : chemin attendu`);
    return null;
  }
  // eslint-disable-next-line no-control-regex -- refus volontaire des caractères de contrôle
  if (/[\u0000-\u001f]/.test(value)) {
    errors.push(`${field} : caractères de contrôle interdits`);
    return null;
  }
  const expanded = expandHome(value, home);
  if (!isAbsolute(expanded) || expanded.split('/').includes('..')) {
    errors.push(`${field} : chemin absolu ou ~/… sans ".." attendu`);
    return null;
  }
  return normalize(expanded);
}

async function readSmallFile(path: string, what: string): Promise<string> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new HostError('CONFIG_INVALID', `${what} illisible (${errnoCode(error) ?? 'erreur'})`, { cause: error });
  }
  if (Buffer.byteLength(text) > MAX_CONFIG_BYTES) throw new HostError('CONFIG_INVALID', `${what} trop volumineux`);
  return text;
}

/** Valide l'objet de configuration (sans accès disque hormis la politique d'exclusion). */
export async function parseHostConfig(input: unknown, home: string, source: string | null): Promise<HostConfig> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new HostError('CONFIG_INVALID', 'objet JSON attendu');
  const rec = input as Record<string, unknown>;
  const errors: string[] = [];
  const allowed = new Set(['version', 'vaultPath', 'expectedBranch', 'exclusionsPath', 'lockStaleMs', 'gitPath', '$comment']);
  for (const key of Object.keys(rec)) if (!allowed.has(key)) errors.push(`clé inconnue : ${key}`);
  if (rec['version'] !== HOST_CONFIG_VERSION) errors.push(`version doit valoir ${HOST_CONFIG_VERSION}`);

  const vaultPath = absolutePath(rec['vaultPath'] ?? DEFAULT_VAULT_PATH, home, 'vaultPath', errors);

  const branch = rec['expectedBranch'] ?? null;
  if (branch !== null && (typeof branch !== 'string' || !BRANCH_NAME.test(branch) || branch.endsWith('.lock'))) errors.push('expectedBranch : nom de branche invalide');

  const lockStaleMs = rec['lockStaleMs'] ?? TIMEOUTS.gitLockStaleMs;
  if (typeof lockStaleMs !== 'number' || !Number.isInteger(lockStaleMs) || lockStaleMs < LOCK_STALE_MIN_MS || lockStaleMs > LOCK_STALE_MAX_MS) {
    errors.push(`lockStaleMs : entier entre ${LOCK_STALE_MIN_MS} et ${LOCK_STALE_MAX_MS}`);
  }

  let gitPath = 'git';
  if (rec['gitPath'] !== undefined) {
    const resolved = absolutePath(rec['gitPath'], home, 'gitPath', errors);
    if (resolved !== null) gitPath = resolved;
  }

  let exclusionsPath: string | null = null;
  if (rec['exclusionsPath'] !== undefined && rec['exclusionsPath'] !== null) exclusionsPath = absolutePath(rec['exclusionsPath'], home, 'exclusionsPath', errors);

  if (errors.length > 0) throw new HostError('CONFIG_INVALID', errors.join(' ; '));

  let exclusions: ExclusionPolicy = EMPTY_EXCLUSION_POLICY;
  if (exclusionsPath !== null) {
    const parsed = parseExclusionPolicyJson(await readSmallFile(exclusionsPath, 'politique d’exclusion'));
    if (!parsed.ok) throw new HostError('CONFIG_INVALID', `politique d’exclusion invalide : ${parsed.errors.slice(0, 3).join(' ; ')}`);
    exclusions = parsed.value;
  }

  return Object.freeze({
    vaultPath: vaultPath as string,
    expectedBranch: branch as string | null,
    exclusions,
    lockStaleMs: lockStaleMs as number,
    gitPath,
    source,
  });
}

/** Charge la configuration selon l'environnement (voir en-tête). */
export async function loadHostConfig(environment: ConfigEnvironment = defaultEnvironment()): Promise<HostConfig> {
  const override = environment.env[HOST_CONFIG_ENV];
  const explicit = override !== undefined && override !== '';
  const path = explicit ? override : join(environment.homeDir, DEFAULT_HOST_CONFIG_RELATIVE);
  if (!isAbsolute(path)) throw new HostError('CONFIG_INVALID', `${HOST_CONFIG_ENV} doit être un chemin absolu`);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (!explicit && errnoCode(error) === 'ENOENT') return parseHostConfig({ version: HOST_CONFIG_VERSION }, environment.homeDir, null);
    throw new HostError('CONFIG_INVALID', `configuration illisible (${errnoCode(error) ?? 'erreur'})`, { cause: error });
  }
  if (Buffer.byteLength(text) > MAX_CONFIG_BYTES) throw new HostError('CONFIG_INVALID', 'configuration trop volumineuse');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HostError('CONFIG_INVALID', 'configuration : JSON invalide');
  }
  return parseHostConfig(data, environment.homeDir, path);
}
