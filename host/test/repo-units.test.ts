/**
 * Tests unitaires des briques du dépôt : verrou, écriture atomique, chemins, preflight.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostError } from '../src/host-error.js';
import { writeFileAtomic } from '../src/repo/atomic-write.js';
import { acquireLock, LOCK_FILE_NAME } from '../src/repo/lock.js';
import { computeCapturePath, prepareCapturePath } from '../src/repo/paths.js';
import { IN_PROGRESS_MARKERS, preflight, repoStatusFromError } from '../src/repo/preflight.js';
import { CAPTURE_ID, cleanupTemps, git, makeRepo, tempDir, testGit } from './helpers.js';

vi.setConfig({ testTimeout: 30_000 });
afterEach(cleanupTemps);

async function rejection(promise: Promise<unknown>): Promise<HostError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HostError);
  return error as HostError;
}

describe('verrou (T041)', () => {
  it('exclusif : un second acquéreur attend puis échoue en REPO_BUSY ; libération', async () => {
    const dir = tempDir();
    const first = await acquireLock(dir);
    const content = JSON.parse(readFileSync(join(dir, LOCK_FILE_NAME), 'utf8')) as Record<string, unknown>;
    expect(content).toMatchObject({ pid: process.pid, hostname: hostname() });
    const err = await rejection(acquireLock(dir, { waitMs: 60, pollMs: 10 }));
    expect(err).toMatchObject({ code: 'REPO_BUSY', reason: 'lock_held' });
    await first.release();
    expect(existsSync(join(dir, LOCK_FILE_NAME))).toBe(false);
    const second = await acquireLock(dir);
    await second.release();
  });

  it('verrou orphelin (PID mort) repris', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, LOCK_FILE_NAME), JSON.stringify({ pid: 999_999, hostname: hostname(), createdAt: Date.now(), token: 'old' }));
    const lock = await acquireLock(dir, { isPidAlive: () => false });
    expect(JSON.parse(readFileSync(join(dir, LOCK_FILE_NAME), 'utf8'))).toMatchObject({ token: lock.token });
    await lock.release();
    expect(readdirSync(dir)).toEqual([]);
  });

  it('verrou trop ancien repris même si le PID semble vivant (PID recyclé)', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, LOCK_FILE_NAME), JSON.stringify({ pid: process.pid, hostname: hostname(), createdAt: Date.now() - 200_000, token: 'old' }));
    const lock = await acquireLock(dir, { staleMs: 120_000 });
    await lock.release();
  });

  it('verrou corrompu récent → attente (REPO_BUSY) ; ancien → repris', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, LOCK_FILE_NAME), 'garbage');
    expect((await rejection(acquireLock(dir, { waitMs: 30, pollMs: 10 }))).code).toBe('REPO_BUSY');
    const lock = await acquireLock(dir, { staleMs: 10_000, now: () => Date.now() + 60_000 });
    await lock.release();
  });

  it('release ne supprime pas le verrou d’un autre détenteur', async () => {
    const dir = tempDir();
    const lock = await acquireLock(dir);
    writeFileSync(join(dir, LOCK_FILE_NAME), JSON.stringify({ pid: 1, hostname: 'x', createdAt: Date.now(), token: 'autre' }));
    await lock.release();
    expect(existsSync(join(dir, LOCK_FILE_NAME))).toBe(true);
  });
});

describe('écriture atomique (T040)', () => {
  it('écrit, relit, et ne laisse aucun temporaire', async () => {
    const dir = tempDir();
    const target = join(dir, 'a.md');
    await writeFileAtomic(target, Buffer.from('contenu é\n'));
    expect(readFileSync(target, 'utf8')).toBe('contenu é\n');
    expect(readdirSync(dir)).toEqual(['a.md']);
  });

  it('crash avant rename : cible absente, temporaire supprimé', async () => {
    const dir = tempDir();
    const target = join(dir, 'a.md');
    const err = await rejection(
      writeFileAtomic(target, Buffer.from('x'), {
        write: async (h, d) => void (await h.write(d)),
        beforeRename: () => Promise.reject(new HostError('WRITE_FAILED', 'crash simulé')),
      }),
    );
    expect(err.code).toBe('WRITE_FAILED');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('dossier en lecture seule → WRITE_FAILED', async () => {
    const dir = tempDir();
    chmodSync(dir, 0o500);
    expect((await rejection(writeFileAtomic(join(dir, 'a.md'), Buffer.from('x')))).code).toBe('WRITE_FAILED');
  });
});

describe('chemins (T034)', () => {
  it('calculé uniquement depuis kind + ID', () => {
    const root = '/vault';
    expect(computeCapturePath(root, 'chat_closing_summary', CAPTURE_ID)).toEqual({
      relativePath: `chats/2026/09/${CAPTURE_ID}.md`,
      absolutePath: `/vault/chats/2026/09/${CAPTURE_ID}.md`,
      directory: '/vault/chats/2026/09',
    });
    expect(computeCapturePath(root, 'web_page', CAPTURE_ID).relativePath).toBe(`pages/2026/09/${CAPTURE_ID}.md`);
    expect(computeCapturePath(root, 'selection', CAPTURE_ID).relativePath).toBe(`selections/2026/09/${CAPTURE_ID}.md`);
  });

  it('ID forgé avec ../ ou chemin absolu → refus', () => {
    for (const id of ['../../etc/passwd', '/etc/passwd', 'cap_20260926T080800Z_1a2b3c/../../x', 'cap_20261301T000000Z_000000']) {
      expect(() => computeCapturePath('/vault', 'chat_closing_summary', id)).toThrow();
    }
  });

  it('lien symbolique interne également refusé ; dossier à la place de la cible refusé', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'ailleurs'));
    symlinkSync(join(root, 'ailleurs'), join(root, 'chats'));
    const target = computeCapturePath(root, 'chat_closing_summary', CAPTURE_ID);
    expect((await rejection(prepareCapturePath(root, target, true))).reason).toBe('unsafe_path:symlink');

    const root2 = tempDir();
    const target2 = computeCapturePath(root2, 'chat_closing_summary', CAPTURE_ID);
    mkdirSync(target2.absolutePath, { recursive: true });
    expect((await rejection(prepareCapturePath(root2, target2, true))).reason).toBe('unsafe_path:not_regular_file');
  });

  it('crée les dossiers manquants et signale une cible absente/présente', async () => {
    const root = tempDir();
    const target = computeCapturePath(root, 'web_page', CAPTURE_ID);
    expect(await prepareCapturePath(root, target, false)).toBe('absent');
    expect(existsSync(target.directory)).toBe(false);
    expect(await prepareCapturePath(root, target, true)).toBe('absent');
    expect(existsSync(target.directory)).toBe(true);
    writeFileSync(target.absolutePath, 'x');
    expect(await prepareCapturePath(root, target, true)).toBe('file');
  });
});

describe('preflight (T033)', () => {
  it('dépôt propre : branche, HEAD, format', async () => {
    const root = makeRepo();
    const info = await preflight(testGit(), root);
    expect(info).toMatchObject({ root, branch: 'main', ref: 'refs/heads/main', head: git(root, ['rev-parse', 'HEAD']), objectFormat: 'sha1', gitDir: join(root, '.git') });
  });

  it('dépôt sans commit : head null', async () => {
    expect((await preflight(testGit(), makeRepo({ commit: false }))).head).toBeNull();
  });

  it.each(IN_PROGRESS_MARKERS)('opération en cours (%s) → operation_in_progress', async (marker) => {
    const root = makeRepo();
    const path = join(root, '.git', marker);
    if (marker.includes('-') || marker === 'sequencer') mkdirSync(path);
    else writeFileSync(path, 'x\n');
    expect((await rejection(preflight(testGit(), root))).reason).toBe('operation_in_progress');
  });

  it('refus typés : detached, branche inattendue, pas un dépôt, sous-dossier, absent, non inscriptible', async () => {
    const root = makeRepo();
    git(root, ['checkout', '-q', '--detach']);
    expect((await rejection(preflight(testGit(), root))).reason).toBe('detached_head');

    const other = makeRepo();
    expect((await rejection(preflight(testGit(), other, { expectedBranch: 'notes' }))).reason).toBe('branch_mismatch');

    const plain = tempDir();
    expect((await rejection(preflight(testGit(), plain))).reason).toBe('not_a_repo');

    const parent = makeRepo();
    mkdirSync(join(parent, 'sub'));
    expect((await rejection(preflight(testGit(), join(parent, 'sub')))).reason).toBe('not_toplevel');

    const missing = join(tempDir(), 'absent');
    const err = await rejection(preflight(testGit(), missing));
    expect(err).toMatchObject({ code: 'REPO_INVALID', reason: 'vault_missing' });
    expect(repoStatusFromError(err)).toBe('vault_missing');

    const ro = makeRepo();
    chmodSync(ro, 0o555);
    expect((await rejection(preflight(testGit(), ro))).reason).toBe('not_writable');
  });

  it('git introuvable → git_missing', async () => {
    const { createGitRunner } = await import('../src/git.js');
    const err = await rejection(preflight(createGitRunner('/nonexistent/git'), makeRepo()));
    expect(err.reason).toBe('git_missing');
    expect(repoStatusFromError(err)).toBe('git_missing');
  });
});
