/**
 * Opération `saveCapture` de bout en bout. `saved` n'est renvoyé qu'après :
 * fichier durable (écriture atomique + relecture), commit isolé créé,
 * branche avancée depuis l'ancien HEAD attendu, et vérification du commit.
 *
 * Ordre : exclusions (T027) → rendu → scanner de secrets (T044/T110) → dépôt
 * (preflight, verrou) → idempotence (T047) → écriture (T040) → commit (T042–T046).
 * Politiques et secrets sont vérifiés AVANT toute écriture : un refus ne laisse
 * aucun fichier dans le vault.
 *
 * Idempotence :
 *  - reçu existant, même hash, commit toujours dans la branche → `already_saved` ;
 *  - reçu ou fichier existant avec un AUTRE contenu → `error` ID_CONFLICT ;
 *  - pas de reçu mais capture déjà dans HEAD (crash entre commit et reçu) →
 *    `already_saved` avec le commit qui l'a introduite ;
 *  - fichier présent, identique, non committé (échec Git précédent) → nouvelle
 *    tentative de commit sans réécrire.
 * Écriture réussie + commit échoué → `not_committed` (fichier conservé, T048).
 */
import { readFile } from 'node:fs/promises';
import { isExcluded, type HostResponse, type SaveCaptureRequest } from '@work-trace/shared';
import type { HostConfig } from './config.js';
import type { GitRunner } from './git.js';
import { trimOut } from './git.js';
import { gitBlobHash } from './hash.js';
import { isHostError } from './host-error.js';
import type { Logger } from './log.js';
import { silentLogger } from './log.js';
import { appendReceipt, findReceipt } from './receipts.js';
import { renderCapture, capturedContent } from './render.js';
import { writeFileAtomic, type AtomicWriteIo } from './repo/atomic-write.js';
import { commitFiles, type CommitHooks } from './repo/commit.js';
import { acquireLock, type LockOptions } from './repo/lock.js';
import { computeCapturePath, prepareCapturePath } from './repo/paths.js';
import { preflight, type RepoInfo } from './repo/preflight.js';
import { blockedResponse, errorResponse, notCommittedResponse, savedResponse } from './responses.js';
import { describeFindings, scanFields } from './secrets.js';

export interface SaveHooks extends CommitHooks {
  readonly writeIo?: AtomicWriteIo;
  /** Appelé après le commit vérifié, avant le reçu et la réponse (tests : coupure). */
  afterCommit?(): Promise<void>;
  readonly lock?: Omit<LockOptions, 'staleMs'>;
}

export interface SaveContext {
  readonly git: GitRunner;
  readonly config: HostConfig;
  readonly logger?: Logger;
  readonly hooks?: SaveHooks;
  readonly now?: () => Date;
}

const CONTENT_SHA_LINE = /^content_sha256: "([0-9a-f]{64})"$/m;

function commitMessage(request: SaveCaptureRequest): string {
  return `work-trace: ${request.capture.kind} ${request.capture.id}\n\nCapture enregistrée localement par work-trace-host (aucun envoi distant).\n`;
}

async function blobAt(git: GitRunner, repo: RepoInfo, path: string): Promise<string | null> {
  if (repo.head === null) return null;
  const out = await git.run(['rev-parse', '-q', '--verify', `${repo.head}:${path}`], { cwd: repo.root, allowFailure: true });
  return out.exitCode === 0 ? trimOut(out) : null;
}

async function isInBranch(git: GitRunner, repo: RepoInfo, commit: string): Promise<boolean> {
  if (repo.head === null) return false;
  const out = await git.run(['merge-base', '--is-ancestor', commit, repo.head], { cwd: repo.root, allowFailure: true });
  return out.exitCode === 0;
}

/** Commit ayant introduit le chemin dans la branche (le plus ancien ajout). */
async function introducingCommit(git: GitRunner, repo: RepoInfo, path: string): Promise<string | null> {
  if (repo.head === null) return null;
  const out = trimOut(await git.run(['log', '--diff-filter=A', '--format=%H', repo.head, '--', path], { cwd: repo.root }));
  const lines = out.split('\n').filter((l) => l !== '');
  return lines.at(-1) ?? null;
}

async function committedContentSha(git: GitRunner, repo: RepoInfo, blob: string): Promise<string | null> {
  const text = (await git.run(['cat-file', 'blob', blob], { cwd: repo.root })).stdout;
  return CONTENT_SHA_LINE.exec(text)?.[1] ?? null;
}

export async function saveCapture(request: SaveCaptureRequest, sanitizedUrl: string, ctx: SaveContext): Promise<HostResponse> {
  const { git, config } = ctx;
  const logger = ctx.logger ?? silentLogger;
  const { requestId } = request;
  const captureId = request.capture.id;

  // 1. Politique d'exclusion (URL brute reçue + URL re-nettoyée).
  for (const url of new Set([request.capture.sourceUrl, sanitizedUrl])) {
    const decision = isExcluded(url, config.exclusions);
    if (decision.excluded) {
      logger.info('capture_excluded', { captureId, reason: decision.reason });
      return blockedResponse(requestId, captureId, 'EXCLUDED');
    }
  }

  // 2. Rendu déterministe + scanner de secrets, avant toute écriture.
  const rendered = renderCapture({ capture: request.capture, sourceUrl: sanitizedUrl });
  const findings = scanFields({
    sourceTitle: request.capture.sourceTitle,
    sourceUrl: sanitizedUrl,
    content: capturedContent(request.capture),
    userNote: request.capture.userNote,
  });
  if (findings.length > 0) {
    logger.warn('secret_detected', { captureId, rules: describeFindings(findings) });
    return blockedResponse(requestId, captureId, 'SECRET_DETECTED', describeFindings(findings));
  }

  // 3. Dépôt : preflight, verrou, preflight frais sous verrou.
  let repo: RepoInfo;
  try {
    repo = await preflight(git, config.vaultPath, { expectedBranch: config.expectedBranch });
  } catch (error) {
    if (isHostError(error)) return errorResponse(requestId, captureId, error.code === 'REPO_INVALID' ? 'REPO_INVALID' : 'GIT_FAILED', error.reason);
    throw error;
  }
  let lock;
  try {
    lock = await acquireLock(repo.gitDir, { ...ctx.hooks?.lock, staleMs: config.lockStaleMs });
  } catch (error) {
    if (isHostError(error)) return errorResponse(requestId, captureId, error.code === 'REPO_BUSY' ? 'REPO_BUSY' : 'WRITE_FAILED', error.reason);
    throw error;
  }

  try {
    repo = await preflight(git, config.vaultPath, { expectedBranch: config.expectedBranch });
    const target = computeCapturePath(repo.root, request.capture.kind, captureId);
    const ourBlob = gitBlobHash(rendered.bytes, repo.objectFormat);
    const saved = (status: 'saved' | 'already_saved', commit: string) => savedResponse(status, requestId, captureId, target.relativePath, commit, rendered.contentSha256);

    // 4. Idempotence par reçu.
    const receipt = await findReceipt(repo.gitDir, captureId);
    if (receipt !== null) {
      if (receipt.contentSha256 !== rendered.contentSha256 || receipt.relativePath !== target.relativePath) {
        logger.warn('id_conflict', { captureId, source: 'receipt' });
        return errorResponse(requestId, captureId, 'ID_CONFLICT');
      }
      if ((await isInBranch(git, repo, receipt.commit)) && (await blobAt(git, repo, target.relativePath)) !== null) {
        logger.info('already_saved', { captureId, commit: receipt.commit, source: 'receipt' });
        return saved('already_saved', receipt.commit);
      }
      logger.warn('receipt_not_in_branch', { captureId, commit: receipt.commit });
    }

    // 5. Capture déjà dans HEAD sans reçu (coupure entre commit et reçu).
    const tracked = await blobAt(git, repo, target.relativePath);
    if (tracked !== null) {
      const same = tracked === ourBlob || (await committedContentSha(git, repo, tracked)) === rendered.contentSha256;
      if (!same) {
        logger.warn('id_conflict', { captureId, source: 'head' });
        return errorResponse(requestId, captureId, 'ID_CONFLICT');
      }
      const commit = await introducingCommit(git, repo, target.relativePath);
      if (commit === null) return errorResponse(requestId, captureId, 'GIT_FAILED', 'introducing_commit');
      await appendReceipt(repo.gitDir, { v: 1, requestId, captureId, relativePath: target.relativePath, contentSha256: rendered.contentSha256, blob: tracked, commit, savedAt: (ctx.now?.() ?? new Date()).toISOString() }).catch(() => undefined);
      logger.info('already_saved', { captureId, commit, source: 'head' });
      return saved('already_saved', commit);
    }

    // 6. Écriture atomique (ou reprise d'un fichier identique non committé).
    const state = await prepareCapturePath(repo.root, target, true);
    if (state === 'file') {
      const existing = await readFile(target.absolutePath);
      if (!existing.equals(rendered.bytes)) {
        logger.warn('id_conflict', { captureId, source: 'worktree' });
        return errorResponse(requestId, captureId, 'ID_CONFLICT');
      }
      logger.info('resume_uncommitted', { captureId });
    } else {
      await writeFileAtomic(target.absolutePath, rendered.bytes, ctx.hooks?.writeIo);
    }

    // 7. Commit isolé et vérifié.
    let result;
    try {
      result = await commitFiles(git, repo, [{ relativePath: target.relativePath, absolutePath: target.absolutePath, bytes: rendered.bytes }], commitMessage(request), ctx.hooks);
    } catch (error) {
      const code = isHostError(error) && (error.code === 'HEAD_CHANGED' || error.code === 'GIT_FAILED' || error.code === 'REPO_BUSY') ? error.code : 'NOT_COMMITTED';
      logger.error('not_committed', { captureId, code, reason: isHostError(error) ? error.reason : 'unexpected' });
      return notCommittedResponse(requestId, captureId, target.relativePath, code, isHostError(error) ? error.reason : undefined);
    }
    if (!result.userIndexSynced) logger.warn('user_index_not_synced', { captureId });
    await ctx.hooks?.afterCommit?.();

    // 8. Reçu durable (échec non bloquant : HEAD fait foi au retry).
    try {
      await appendReceipt(repo.gitDir, { v: 1, requestId, captureId, relativePath: target.relativePath, contentSha256: rendered.contentSha256, blob: ourBlob, commit: result.commit, savedAt: (ctx.now?.() ?? new Date()).toISOString() });
    } catch {
      logger.warn('receipt_write_failed', { captureId });
    }
    logger.info('saved', { captureId, commit: result.commit });
    return saved('saved', result.commit);
  } catch (error) {
    if (isHostError(error)) {
      logger.error('save_failed', { captureId, code: error.code, reason: error.reason });
      if (error.code === 'WRITE_FAILED' || error.code === 'REPO_INVALID' || error.code === 'GIT_FAILED' || error.code === 'REPO_BUSY' || error.code === 'HEAD_CHANGED') {
        return errorResponse(requestId, captureId, error.code, error.reason);
      }
    }
    throw error;
  } finally {
    await lock.release();
  }
}

