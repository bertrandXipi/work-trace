/**
 * Verrou applicatif exclusif des opérations d'écriture du produit (T041).
 *
 * Fichier `<gitDir>/work-trace.lock` créé avec O_CREAT|O_EXCL (`wx`), contenant
 * `{ pid, hostname, createdAt, token }`. Hors de l'arbre suivi (dans `.git/`).
 *
 * Verrou orphelin (crash de l'hôte) — considéré comme tel si :
 *  - contenu illisible/corrompu ET fichier plus vieux que `staleMs` ;
 *  - même machine et PID mort (`kill(pid, 0)` → ESRCH) ;
 *  - ou âge > `staleMs` quelle que soit la vérification du PID (PID recyclé,
 *    autre machine sur un vault partagé).
 * Reprise : rename atomique vers `work-trace.lock.stale-<aléa>`, contrôle que
 * c'est bien le verrou évalué (même jeton), suppression, puis nouvelle tentative
 * exclusive. Si le fichier renommé n'est pas celui évalué (course avec un autre
 * hôte), on tente de le remettre en place et on renonce (REPO_BUSY).
 * Limite documentée : entre `staleMs` et la fin d'une opération réellement
 * très lente, deux hôtes pourraient se croire seuls ; `update-ref <new> <old>`
 * empêche toutefois toute perte de commit (ancien HEAD vérifié).
 */
import { randomBytes } from 'node:crypto';
import { link, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { TIMEOUTS } from '@work-trace/shared';
import { HostError, errnoCode } from '../host-error.js';

export const LOCK_FILE_NAME = 'work-trace.lock';

export interface LockOptions {
  readonly staleMs?: number;
  /** Attente maximale d'un verrou détenu par un autre processus vivant. */
  readonly waitMs?: number;
  readonly pollMs?: number;
  readonly now?: () => number;
  /** Test d'existence d'un PID (injectable pour les tests). */
  readonly isPidAlive?: (pid: number) => boolean;
}

interface LockContent {
  readonly pid: number;
  readonly hostname: string;
  readonly createdAt: number;
  readonly token: string;
}

export interface HeldLock {
  readonly path: string;
  readonly token: string;
  release(): Promise<void>;
}

export function defaultIsPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errnoCode(error) === 'EPERM';
  }
}

function parseLock(text: string): LockContent | null {
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    if (typeof data['pid'] === 'number' && typeof data['hostname'] === 'string' && typeof data['createdAt'] === 'number' && typeof data['token'] === 'string') {
      return { pid: data['pid'], hostname: data['hostname'], createdAt: data['createdAt'], token: data['token'] };
    }
  } catch {
    return null;
  }
  return null;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function tryCreate(path: string, content: LockContent): Promise<boolean> {
  let handle;
  try {
    handle = await open(path, 'wx', 0o600);
  } catch (error) {
    if (errnoCode(error) === 'EEXIST') return false;
    throw new HostError('WRITE_FAILED', `verrou (${errnoCode(error) ?? 'erreur'})`, { cause: error });
  }
  try {
    await handle.writeFile(JSON.stringify(content));
    await handle.sync();
  } finally {
    await handle.close();
  }
  return true;
}

/** Décide si le verrou existant est orphelin ; renvoie le jeton évalué ou null s'il est vivant. */
async function evaluateExisting(path: string, staleMs: number, now: number, isPidAlive: (pid: number) => boolean): Promise<{ stale: boolean; token: string | null } | 'gone'> {
  let text: string;
  let mtime: number;
  try {
    [text, mtime] = await Promise.all([readFile(path, 'utf8'), stat(path).then((s) => s.mtimeMs)]);
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return 'gone';
    throw error;
  }
  const content = parseLock(text);
  if (content === null) return { stale: now - mtime > staleMs, token: null };
  if (now - content.createdAt > staleMs) return { stale: true, token: content.token };
  if (content.hostname === hostname() && !isPidAlive(content.pid)) return { stale: true, token: content.token };
  return { stale: false, token: content.token };
}

async function breakStale(path: string, expectedToken: string | null): Promise<boolean> {
  const aside = `${path}.stale-${randomBytes(4).toString('hex')}`;
  try {
    await rename(path, aside);
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return true;
    throw error;
  }
  const moved = parseLock(await readFile(aside, 'utf8').catch(() => ''));
  if ((moved?.token ?? null) !== expectedToken) {
    // Ce n'était plus le verrou évalué : tentative de remise en place sans écraser.
    await link(aside, path).catch(() => undefined);
    await unlink(aside).catch(() => undefined);
    return false;
  }
  await unlink(aside).catch(() => undefined);
  return true;
}

export async function acquireLock(gitDir: string, options: LockOptions = {}): Promise<HeldLock> {
  const path = join(gitDir, LOCK_FILE_NAME);
  const staleMs = options.staleMs ?? TIMEOUTS.gitLockStaleMs;
  const waitMs = options.waitMs ?? 5_000;
  const pollMs = options.pollMs ?? 50;
  const now = options.now ?? Date.now;
  const isPidAlive = options.isPidAlive ?? defaultIsPidAlive;
  const token = randomBytes(12).toString('hex');
  const deadline = now() + waitMs;

  for (;;) {
    const content: LockContent = { pid: process.pid, hostname: hostname(), createdAt: now(), token };
    if (await tryCreate(path, content)) break;
    const state = await evaluateExisting(path, staleMs, now(), isPidAlive);
    if (state !== 'gone' && state.stale) {
      if (!(await breakStale(path, state.token))) throw new HostError('REPO_BUSY', 'lock_race');
      continue;
    }
    if (state !== 'gone' && now() >= deadline) throw new HostError('REPO_BUSY', 'lock_held');
    if (state !== 'gone') await sleep(pollMs);
  }

  let released = false;
  return {
    path,
    token,
    async release() {
      if (released) return;
      released = true;
      const current = parseLock(await readFile(path, 'utf8').catch(() => ''));
      if (current?.token === token) await unlink(path).catch(() => undefined);
    },
  };
}
