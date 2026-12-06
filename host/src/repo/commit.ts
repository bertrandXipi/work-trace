/**
 * Commit ciblé et vérifié, sans toucher aux changements indexés par
 * l'utilisateur (T042–T046, design §9.1).
 *
 * Séquence (toutes les commandes via execFile, environnement contrôlé) :
 *  1. blobs : `hash-object -w --no-filters --stdin` avec NOS octets (aucun
 *     filtre clean/smudge ni attribut du dépôt n'est exécuté) ;
 *  2. index temporaire (`GIT_INDEX_FILE` dans `.git/work-trace/`) initialisé par
 *     `read-tree <HEAD>` (ou `read-tree --empty` si la branche n'a aucun commit) ;
 *  3. `update-index --add --cacheinfo 100644,<blob>,<chemin>` pour nos seuls chemins ;
 *  4. `write-tree` puis `commit-tree <tree> -p <HEAD> --no-gpg-sign` ;
 *  5. `update-ref refs/heads/<branche> <nouveau> <ancien>` : échoue si la branche
 *     a bougé. Dans ce cas UNE reconstruction sur le nouvel HEAD, puis abandon
 *     propre (HEAD_CHANGED) — jamais de mise à jour forcée ;
 *  6. vérification : la branche pointe sur notre commit, parent = ancien HEAD,
 *     `diff-tree` = exactement nos chemins, blob committé = blob attendu =
 *     empreinte Git du fichier sur disque.
 *  7. synchronisation de l'index RÉEL pour nos seuls chemins (sinon `git status`
 *     afficherait la capture comme « supprimée » et un `git commit` ultérieur de
 *     l'utilisateur l'effacerait). Les autres entrées de l'index sont intactes.
 *
 * `commit-tree` n'exécute AUCUN hook (pre-commit, commit-msg…) : les contrôles
 * (validation, exclusions, scanner de secrets) sont faits par l'hôte avant.
 * Auteur/committer : `user.name`/`user.email` du vault ; à défaut
 * `Work Trace <work-trace@localhost>` (DEFAULT_AUTHOR).
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_AUTHOR } from '../config.js';
import type { GitRunner } from '../git.js';
import { trimOut } from '../git.js';
import { gitBlobHash } from '../hash.js';
import { HostError } from '../host-error.js';
import type { RepoInfo } from './preflight.js';

export interface CommitEntry {
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly bytes: Uint8Array;
}

export interface CommitHooks {
  /** Appelé entre `commit-tree` et `update-ref` (tests : simuler un HEAD concurrent). */
  beforeUpdateRef?(attempt: number): Promise<void>;
}

export interface CommitResult {
  readonly commit: string;
  readonly parent: string | null;
  readonly blobs: Readonly<Record<string, string>>;
  /** L'index réel a été synchronisé pour nos chemins. */
  readonly userIndexSynced: boolean;
}

export const WORK_DIR_NAME = 'work-trace';
const MAX_ATTEMPTS = 2;

function zeroOid(repo: RepoInfo): string {
  return '0'.repeat(repo.objectFormat === 'sha256' ? 64 : 40);
}

async function authorEnv(git: GitRunner, root: string): Promise<Record<string, string>> {
  const name = trimOut(await git.run(['config', '--get', 'user.name'], { cwd: root, allowFailure: true }));
  const email = trimOut(await git.run(['config', '--get', 'user.email'], { cwd: root, allowFailure: true }));
  if (name !== '' && email !== '') return {};
  const env: Record<string, string> = {};
  const n = name !== '' ? name : DEFAULT_AUTHOR.name;
  const e = email !== '' ? email : DEFAULT_AUTHOR.email;
  env['GIT_AUTHOR_NAME'] = n;
  env['GIT_COMMITTER_NAME'] = n;
  env['GIT_AUTHOR_EMAIL'] = e;
  env['GIT_COMMITTER_EMAIL'] = e;
  return env;
}

async function currentRef(git: GitRunner, repo: RepoInfo): Promise<string | null> {
  const out = await git.run(['rev-parse', '-q', '--verify', `${repo.ref}^{commit}`], { cwd: repo.root, allowFailure: true });
  return out.exitCode === 0 ? trimOut(out) : null;
}

async function buildCommit(git: GitRunner, repo: RepoInfo, parent: string | null, blobs: Readonly<Record<string, string>>, message: string, env: Record<string, string>): Promise<string> {
  const workDir = join(repo.gitDir, WORK_DIR_NAME);
  await mkdir(workDir, { recursive: true, mode: 0o700 });
  const indexFile = join(workDir, `index-${process.pid}-${randomBytes(4).toString('hex')}`);
  const idxEnv = { ...env, GIT_INDEX_FILE: indexFile };
  try {
    await git.run(parent === null ? ['read-tree', '--empty'] : ['read-tree', parent], { cwd: repo.root, env: idxEnv });
    for (const [path, blob] of Object.entries(blobs)) {
      await git.run(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { cwd: repo.root, env: idxEnv });
    }
    const tree = trimOut(await git.run(['write-tree'], { cwd: repo.root, env: idxEnv }));
    const args = ['commit-tree', tree, ...(parent === null ? [] : ['-p', parent]), '--no-gpg-sign', '-F', '-'];
    return trimOut(await git.run(args, { cwd: repo.root, env, input: message }));
  } finally {
    await unlink(indexFile).catch(() => undefined);
    await unlink(`${indexFile}.lock`).catch(() => undefined);
  }
}

async function verifyCommit(git: GitRunner, repo: RepoInfo, commit: string, parent: string | null, entries: readonly CommitEntry[], blobs: Readonly<Record<string, string>>): Promise<void> {
  const failVerify = (what: string): never => {
    throw new HostError('GIT_FAILED', `verification:${what}`);
  };
  if ((await currentRef(git, repo)) !== commit) failVerify('ref');
  const parents = trimOut(await git.run(['rev-list', '--parents', '-n', '1', commit], { cwd: repo.root })).split(' ').slice(1);
  if (parents.length !== (parent === null ? 0 : 1) || (parent !== null && parents[0] !== parent)) failVerify('parent');
  const changed = (await git.run(['diff-tree', '-r', '--root', '--no-commit-id', '--name-only', '--no-renames', '-z', commit], { cwd: repo.root })).stdout
    .split('\0')
    .filter((p) => p !== '')
    .sort();
  const expected = entries.map((e) => e.relativePath).sort();
  if (changed.length !== expected.length || changed.some((p, i) => p !== expected[i])) failVerify('paths');
  for (const entry of entries) {
    const committed = trimOut(await git.run(['rev-parse', '--verify', `${commit}:${entry.relativePath}`], { cwd: repo.root }));
    if (committed !== blobs[entry.relativePath]) failVerify('blob');
    const onDisk = gitBlobHash(await readFile(entry.absolutePath), repo.objectFormat);
    if (onDisk !== committed) failVerify('file');
  }
}

/** Ajoute nos chemins à l'index réel sans toucher aux autres entrées. Échec non bloquant. */
async function syncUserIndex(git: GitRunner, repo: RepoInfo, blobs: Readonly<Record<string, string>>): Promise<boolean> {
  try {
    for (const [path, blob] of Object.entries(blobs)) {
      await git.run(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { cwd: repo.root });
    }
    return true;
  } catch {
    return false;
  }
}

export async function commitFiles(git: GitRunner, repo: RepoInfo, entries: readonly CommitEntry[], message: string, hooks: CommitHooks = {}): Promise<CommitResult> {
  if (entries.length === 0) throw new HostError('INTERNAL', 'aucun chemin à committer');
  const env = await authorEnv(git, repo.root);

  const blobs: Record<string, string> = {};
  for (const entry of entries) {
    const expected = gitBlobHash(entry.bytes, repo.objectFormat);
    const written = trimOut(await git.run(['hash-object', '-w', '--no-filters', '--stdin'], { cwd: repo.root, env, input: Buffer.from(entry.bytes) }));
    if (written !== expected) throw new HostError('GIT_FAILED', 'hash-object: empreinte inattendue');
    blobs[entry.relativePath] = written;
  }

  let parent = repo.head;
  let commit: string | null = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS && commit === null; attempt++) {
    const candidate = await buildCommit(git, repo, parent, blobs, message, env);
    await hooks.beforeUpdateRef?.(attempt);
    const symbolic = trimOut(await git.run(['symbolic-ref', '-q', 'HEAD'], { cwd: repo.root, allowFailure: true }));
    if (symbolic !== repo.ref) throw new HostError('HEAD_CHANGED', 'branch_switched');
    const update = await git.run(['update-ref', '-m', 'work-trace: capture', repo.ref, candidate, parent ?? zeroOid(repo)], { cwd: repo.root, allowFailure: true });
    if (update.exitCode === 0) {
      commit = candidate;
      break;
    }
    const now = await currentRef(git, repo);
    if (now === parent) throw new HostError('GIT_FAILED', 'update-ref');
    if (attempt + 1 >= MAX_ATTEMPTS) throw new HostError('HEAD_CHANGED', 'head_moved');
    parent = now;
  }
  if (commit === null) throw new HostError('HEAD_CHANGED', 'head_moved');

  await verifyCommit(git, repo, commit, parent, entries, blobs);
  const userIndexSynced = await syncUserIndex(git, repo, blobs);
  return { commit, parent, blobs, userIndexSynced };
}
