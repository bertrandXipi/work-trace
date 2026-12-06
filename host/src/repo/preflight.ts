/**
 * Précontrôles du dépôt (T033). Aucune écriture : on refuse tout état non géré
 * plutôt que de risquer de corrompre le dépôt de l'utilisateur.
 *
 * Refus (HostError REPO_INVALID + raison) : git absent, vault absent ou non
 * dossier, pas un dépôt, vault ≠ racine du dépôt, dépôt nu, HEAD détaché,
 * branche différente de celle attendue, rebase/merge/cherry-pick/revert/bisect
 * en cours, droits d'écriture manquants.
 */
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { RepoStatus } from '@work-trace/shared';
import type { GitRunner } from '../git.js';
import { trimOut } from '../git.js';
import type { ObjectFormat } from '../hash.js';
import { HostError, errnoCode } from '../host-error.js';

export interface RepoInfo {
  /** Racine réelle (realpath) du dépôt = du vault. */
  readonly root: string;
  /** Dossier Git absolu (`.git`). */
  readonly gitDir: string;
  readonly branch: string;
  readonly ref: string;
  /** SHA du commit HEAD, ou null si la branche n'a encore aucun commit. */
  readonly head: string | null;
  readonly objectFormat: ObjectFormat;
}

export type PreflightReason =
  | 'git_missing'
  | 'vault_missing'
  | 'vault_not_directory'
  | 'not_a_repo'
  | 'not_toplevel'
  | 'bare_repository'
  | 'detached_head'
  | 'branch_mismatch'
  | 'operation_in_progress'
  | 'not_writable'
  | 'unsupported_object_format';

/** Marqueurs d'opérations en cours dans le dossier Git. */
export const IN_PROGRESS_MARKERS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'sequencer'] as const;

function fail(reason: PreflightReason, cause?: unknown): never {
  throw new HostError('REPO_INVALID', reason, cause === undefined ? undefined : { cause });
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (errnoCode(error) === 'ENOENT' || errnoCode(error) === 'ENOTDIR') return false;
    throw error;
  }
}

export interface PreflightOptions {
  readonly expectedBranch?: string | null;
}

export async function preflight(git: GitRunner, vaultPath: string, options: PreflightOptions = {}): Promise<RepoInfo> {
  try {
    await git.run(['--version'], { cwd: '/' });
  } catch (error) {
    fail('git_missing', error);
  }

  let root: string;
  try {
    root = await realpath(vaultPath);
    if (!(await stat(root)).isDirectory()) fail('vault_not_directory');
  } catch (error) {
    if (error instanceof HostError) throw error;
    fail('vault_missing', error);
  }

  const inside = await git.run(['rev-parse', '--is-inside-work-tree'], { cwd: root, allowFailure: true });
  if (inside.exitCode !== 0 || trimOut(inside) !== 'true') {
    const bare = await git.run(['rev-parse', '--is-bare-repository'], { cwd: root, allowFailure: true });
    if (bare.exitCode === 0 && trimOut(bare) === 'true') fail('bare_repository');
    fail('not_a_repo');
  }
  const top = await realpath(trimOut(await git.run(['rev-parse', '--show-toplevel'], { cwd: root })));
  if (top !== root) fail('not_toplevel');

  const gitDir = trimOut(await git.run(['rev-parse', '--absolute-git-dir'], { cwd: root }));

  const formatOut = await git.run(['rev-parse', '--show-object-format'], { cwd: root, allowFailure: true });
  const format = formatOut.exitCode === 0 ? trimOut(formatOut) : 'sha1';
  if (format !== 'sha1' && format !== 'sha256') fail('unsupported_object_format');

  const symbolic = await git.run(['symbolic-ref', '-q', 'HEAD'], { cwd: root, allowFailure: true });
  const ref = trimOut(symbolic);
  if (symbolic.exitCode !== 0 || !ref.startsWith('refs/heads/')) fail('detached_head');
  const branch = ref.slice('refs/heads/'.length);
  if (options.expectedBranch !== undefined && options.expectedBranch !== null && options.expectedBranch !== branch) fail('branch_mismatch');

  for (const marker of IN_PROGRESS_MARKERS) {
    if (await exists(join(gitDir, marker))) fail('operation_in_progress');
  }

  try {
    await access(root, constants.W_OK);
    await access(gitDir, constants.W_OK);
  } catch (error) {
    fail('not_writable', error);
  }

  const headOut = await git.run(['rev-parse', '-q', '--verify', `${ref}^{commit}`], { cwd: root, allowFailure: true });
  const head = headOut.exitCode === 0 ? trimOut(headOut) : null;

  return Object.freeze({ root, gitDir, branch, ref, head, objectFormat: format });
}

/** Traduit une erreur de preflight en état synthétique pour `ping` (sans détail privé). */
export function repoStatusFromError(error: unknown): RepoStatus {
  if (!(error instanceof HostError)) return 'unsupported_state';
  if (error.code === 'CONFIG_INVALID') return 'config_invalid';
  switch (error.reason as PreflightReason) {
    case 'git_missing':
      return 'git_missing';
    case 'vault_missing':
      return 'vault_missing';
    case 'vault_not_directory':
    case 'not_a_repo':
    case 'not_toplevel':
    case 'bare_repository':
      return 'not_a_repo';
    case 'not_writable':
      return 'not_writable';
    default:
      return 'unsupported_state';
  }
}
