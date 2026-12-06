/**
 * Scénarios Git de bout en bout sur dépôts temporaires (T027, T047–T051, T110, T111).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseExclusionPolicy, sanitizeUrl, validateHostResponse, type HostResponse, type SavedResponse } from '@work-trace/shared';
import { gitBlobHash } from '../src/hash.js';
import { receiptsPath } from '../src/receipts.js';
import { saveCapture, type SaveContext } from '../src/save.js';
import { initVault } from '../src/vault.js';
import {
  CAPTURE_ID,
  REQUEST_ID,
  REQUEST_ID_2,
  SUMMARY,
  chatCapture,
  cleanupTemps,
  configFor,
  git,
  makeRepo,
  pageCapture,
  saveRequest,
  tempDir,
  testGit,
} from './helpers.js';

vi.setConfig({ testTimeout: 30_000 });
afterEach(cleanupTemps);

const REL = 'chats/2026/09/cap_20260926T080800Z_1a2b3c.md';

function ctx(root: string, extra: Partial<SaveContext> = {}): SaveContext {
  return { git: testGit(), config: configFor(root), ...extra };
}

async function save(root: string, request = saveRequest(), extra: Partial<SaveContext> = {}): Promise<HostResponse> {
  const response = await saveCapture(request, (sanitizeUrl(request.capture.sourceUrl)?.url as string), ctx(root, extra));
  expect(validateHostResponse(response).ok).toBe(true);
  return response;
}

function expectSaved(response: HostResponse, status: 'saved' | 'already_saved' = 'saved'): SavedResponse {
  expect(response.status).toBe(status);
  return response as SavedResponse;
}

function lsStage(root: string): string {
  return git(root, ['ls-files', '-s']);
}

describe('saveCapture — dépôt propre', () => {
  it('écrit, committe exactement notre fichier et répond saved avec un SHA vérifiable', async () => {
    const root = makeRepo();
    const headBefore = git(root, ['rev-parse', 'HEAD']);
    const res = expectSaved(await save(root));
    expect(res.relativePath).toBe(REL);
    expect(res.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(git(root, ['cat-file', '-t', res.commit])).toBe('commit');
    expect(git(root, ['rev-parse', 'HEAD'])).toBe(res.commit);
    expect(git(root, ['rev-parse', `${res.commit}^`])).toBe(headBefore);
    expect(git(root, ['diff-tree', '-r', '--no-commit-id', '--name-only', res.commit])).toBe(REL);
    const bytes = readFileSync(join(root, REL));
    expect(git(root, ['rev-parse', `${res.commit}:${REL}`])).toBe(gitBlobHash(bytes, 'sha1'));
    expect(git(root, ['log', '-1', '--format=%an <%ae>'])).toBe('Test User <test@example.invalid>');
    // Arbre de travail propre : l'index réel connaît la capture.
    expect(git(root, ['status', '--porcelain'])).toBe('');
  });

  it('page web : pages/YYYY/MM et URL re-nettoyée', async () => {
    const root = makeRepo();
    const res = expectSaved(await save(root, saveRequest(pageCapture())));
    expect(res.relativePath).toBe('pages/2026/09/cap_20260926T090000Z_abcdef.md');
    const text = readFileSync(join(root, res.relativePath), 'utf8');
    expect(text).toContain('source_url: "https://blog.example/article?id=4"');
  });
});

describe('saveCapture — dépôt sans commit', () => {
  it('crée le premier commit (sans parent) sur la branche non née', async () => {
    const root = makeRepo({ commit: false });
    const res = expectSaved(await save(root));
    expect(git(root, ['rev-list', '--parents', '-n', '1', res.commit])).toBe(res.commit);
    expect(git(root, ['rev-parse', 'refs/heads/main'])).toBe(res.commit);
    expect(git(root, ['ls-tree', '-r', '--name-only', res.commit])).toBe(REL);
  });
});

describe('T050 — index utilisateur prérempli et fichiers modifiés non indexés', () => {
  it('le commit de capture n’embarque pas le fichier indexé ; l’index utilisateur reste intact', async () => {
    const root = makeRepo();
    writeFileSync(join(root, 'staged.md'), 'travail en cours\n');
    writeFileSync(join(root, 'README.md'), '# vault modifié, indexé\n');
    git(root, ['add', 'staged.md', 'README.md']);
    const stageBefore = lsStage(root);
    const cachedBefore = git(root, ['diff', '--cached', '--name-only']);

    const res = expectSaved(await save(root));
    expect(git(root, ['diff-tree', '-r', '--no-commit-id', '--name-only', res.commit])).toBe(REL);
    expect(git(root, ['ls-tree', '-r', '--name-only', res.commit])).not.toContain('staged.md');
    expect(git(root, ['show', `${res.commit}:README.md`])).toBe('# vault');

    // Toutes les entrées préexistantes de l'index sont identiques ; seule la capture s'ajoute.
    const stageAfter = lsStage(root).split('\n').filter((l) => !l.endsWith(REL)).join('\n');
    expect(stageAfter).toBe(stageBefore);
    expect(git(root, ['diff', '--cached', '--name-only'])).toBe(cachedBefore);
    expect(git(root, ['diff', '--cached', '--name-only'])).not.toContain('chats/');
  });

  it('un fichier modifié non indexé n’est ni committé ni touché', async () => {
    const root = makeRepo();
    writeFileSync(join(root, 'README.md'), '# édition non indexée\n');
    const res = expectSaved(await save(root));
    expect(git(root, ['show', `${res.commit}:README.md`])).toBe('# vault');
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('# édition non indexée\n');
    expect(git(root, ['status', '--porcelain'])).toBe(' M README.md');
  });
});

describe('T046 — HEAD avancé en concurrence', () => {
  it('reconstruit une fois sur le nouvel HEAD', async () => {
    const root = makeRepo();
    let concurrent = '';
    const res = expectSaved(
      await save(root, saveRequest(), {
        hooks: {
          async beforeUpdateRef(attempt) {
            if (attempt === 0) {
              git(root, ['commit', '-q', '--allow-empty', '-m', 'concurrent']);
              concurrent = git(root, ['rev-parse', 'HEAD']);
            }
          },
        },
      }),
    );
    expect(git(root, ['rev-parse', `${res.commit}^`])).toBe(concurrent);
    expect(git(root, ['diff-tree', '-r', '--no-commit-id', '--name-only', res.commit])).toBe(REL);
  });

  it('abandonne proprement (not_committed HEAD_CHANGED) si HEAD bouge encore, sans forcer la branche', async () => {
    const root = makeRepo();
    let last = '';
    const res = await save(root, saveRequest(), {
      hooks: {
        async beforeUpdateRef() {
          git(root, ['commit', '-q', '--allow-empty', '-m', 'concurrent']);
          last = git(root, ['rev-parse', 'HEAD']);
        },
      },
    });
    expect(res.status).toBe('not_committed');
    expect(res).toMatchObject({ code: 'HEAD_CHANGED', relativePath: REL });
    expect(git(root, ['rev-parse', 'HEAD'])).toBe(last);
    expect(existsSync(join(root, REL))).toBe(true);
    // Retry avec les mêmes IDs : reprise du fichier non committé.
    const retry = expectSaved(await save(root));
    expect(git(root, ['rev-parse', `${retry.commit}^`])).toBe(last);
  });
});

describe('T033 — états de dépôt refusés', () => {
  it('rebase en cours → error REPO_INVALID, rien d’écrit', async () => {
    const root = makeRepo();
    mkdirSync(join(root, '.git', 'rebase-merge'));
    const res = await save(root);
    expect(res).toMatchObject({ status: 'error', code: 'REPO_INVALID' });
    expect(existsSync(join(root, 'chats'))).toBe(false);
  });

  it('HEAD détaché → error REPO_INVALID', async () => {
    const root = makeRepo();
    git(root, ['checkout', '-q', '--detach']);
    const res = await save(root);
    expect(res).toMatchObject({ status: 'error', code: 'REPO_INVALID' });
    expect((res as { message: string }).message).toContain('detached_head');
  });

  it('vault absent → error REPO_INVALID, jamais créé implicitement', async () => {
    const missing = join(tempDir(), 'work-memory');
    const res = await save(missing);
    expect(res).toMatchObject({ status: 'error', code: 'REPO_INVALID' });
    expect(existsSync(missing)).toBe(false);
  });
});

describe('T040/T048 — pannes d’écriture et de commit', () => {
  it('disque plein simulé → error WRITE_FAILED, aucun fichier ni temporaire', async () => {
    const root = makeRepo();
    const res = await save(root, saveRequest(), {
      hooks: {
        writeIo: {
          async write() {
            throw Object.assign(new Error('No space left on device'), { code: 'ENOSPC' });
          },
        },
      },
    });
    expect(res).toMatchObject({ status: 'error', code: 'WRITE_FAILED', retryable: true });
    expect(existsSync(join(root, REL))).toBe(false);
    expect(readdirSync(join(root, 'chats/2026/09'))).toEqual([]);
    expect(git(root, ['rev-list', '--count', 'HEAD'])).toBe('1');
  });

  it('écriture OK + commit KO → not_committed avec relativePath, fichier conservé puis reprise', async () => {
    const root = makeRepo();
    const res = await save(root, saveRequest(), {
      hooks: {
        async beforeUpdateRef() {
          throw Object.assign(new Error('simulated'), { code: 'EIO' });
        },
      },
    });
    expect(res).toMatchObject({ status: 'not_committed', relativePath: REL, code: 'NOT_COMMITTED' });
    expect(existsSync(join(root, REL))).toBe(true);
    expect(git(root, ['rev-list', '--count', 'HEAD'])).toBe('1');
    const retry = expectSaved(await save(root));
    expect(git(root, ['diff-tree', '-r', '--no-commit-id', '--name-only', retry.commit])).toBe(REL);
  });
});

describe('T047 — idempotence et retries', () => {
  it('retry mêmes IDs + même hash → already_saved avec le commit existant, aucun nouveau commit', async () => {
    const root = makeRepo();
    const first = expectSaved(await save(root));
    const count = git(root, ['rev-list', '--count', 'HEAD']);
    const second = expectSaved(await save(root), 'already_saved');
    expect(second.commit).toBe(first.commit);
    expect(second.contentSha256).toBe(first.contentSha256);
    expect(git(root, ['rev-list', '--count', 'HEAD'])).toBe(count);
    const third = expectSaved(await save(root, saveRequest(chatCapture(), REQUEST_ID_2)), 'already_saved');
    expect(third).toMatchObject({ requestId: REQUEST_ID_2, commit: first.commit });
  });

  it('coupure après commit avant réponse et avant reçu → retry already_saved via HEAD', async () => {
    const root = makeRepo();
    await expect(
      saveCapture(saveRequest(), 'https://chat.example/conversation/123', ctx(root, { hooks: { afterCommit: () => Promise.reject(new Error('crash simulé')) } })),
    ).rejects.toThrow('crash simulé');
    const committed = git(root, ['rev-parse', 'HEAD']);
    expect(existsSync(receiptsPath(join(root, '.git')))).toBe(false);
    const retry = expectSaved(await save(root), 'already_saved');
    expect(retry.commit).toBe(committed);
    expect(readFileSync(receiptsPath(join(root, '.git')), 'utf8')).toContain(committed);
    expect(existsSync(join(root, '.git', 'work-trace.lock'))).toBe(false);
  });

  it('même captureId + contenu différent → error ID_CONFLICT (reçu)', async () => {
    const root = makeRepo();
    expectSaved(await save(root));
    const res = await save(root, saveRequest(chatCapture({ summaryMarkdown: `${SUMMARY}\nAjout.` })));
    expect(res).toMatchObject({ status: 'error', code: 'ID_CONFLICT', retryable: false });
  });

  it('même captureId + contenu différent, sans reçu → ID_CONFLICT (HEAD)', async () => {
    const root = makeRepo();
    expectSaved(await save(root));
    rmSync(receiptsPath(join(root, '.git')));
    const res = await save(root, saveRequest(chatCapture({ summaryMarkdown: `${SUMMARY}\nAjout.` })));
    expect(res).toMatchObject({ status: 'error', code: 'ID_CONFLICT' });
  });

  it('fichier non committé au contenu différent → ID_CONFLICT, fichier intact', async () => {
    const root = makeRepo();
    mkdirSync(join(root, 'chats/2026/09'), { recursive: true });
    writeFileSync(join(root, REL), 'autre contenu\n');
    const res = await save(root);
    expect(res).toMatchObject({ status: 'error', code: 'ID_CONFLICT' });
    expect(readFileSync(join(root, REL), 'utf8')).toBe('autre contenu\n');
  });

  it('les reçus vivent dans .git/work-trace et sont lisibles', async () => {
    const root = makeRepo();
    const res = expectSaved(await save(root));
    const lines = readFileSync(receiptsPath(join(root, '.git')), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] as string)).toMatchObject({ requestId: REQUEST_ID, captureId: CAPTURE_ID, commit: res.commit, relativePath: REL, contentSha256: res.contentSha256 });
  });
});

describe('T034 — chemins et liens symboliques', () => {
  it('lien symbolique malveillant vers l’extérieur du vault → refus, rien écrit dehors', async () => {
    const root = makeRepo();
    const outside = tempDir('wt-outside-');
    symlinkSync(outside, join(root, 'chats'));
    const res = await save(root);
    expect(res).toMatchObject({ status: 'error', code: 'REPO_INVALID' });
    expect((res as { message: string }).message).toContain('unsafe_path:symlink');
    expect(readdirSync(outside)).toEqual([]);
  });

  it('cible remplacée par un lien → refus', async () => {
    const root = makeRepo();
    mkdirSync(join(root, 'chats/2026/09'), { recursive: true });
    symlinkSync('/etc/hosts', join(root, REL));
    const res = await save(root);
    expect(res).toMatchObject({ status: 'error', code: 'REPO_INVALID' });
  });
});

describe('T027/T044/T110 — politiques avant écriture', () => {
  it('domaine exclu → blocked EXCLUDED, aucun fichier', async () => {
    const root = makeRepo();
    const policy = parseExclusionPolicy({ version: 1, domains: ['chat.example'], urlPatterns: [] });
    if (!policy.ok) throw new Error('politique');
    const res = await save(root, saveRequest(), { config: configFor(root, { exclusions: policy.value }) });
    expect(res).toMatchObject({ status: 'blocked', code: 'EXCLUDED' });
    expect(existsSync(join(root, 'chats'))).toBe(false);
  });

  it('secret détecté → blocked SECRET_DETECTED, fichier NON écrit, aucun commit, valeur jamais renvoyée', async () => {
    const root = makeRepo();
    const secret = 'AKIAIOSFODNN7EXAMPLE';
    const res = await save(root, saveRequest(chatCapture({ summaryMarkdown: `${SUMMARY}\nclé : ${secret}` })));
    expect(res).toMatchObject({ status: 'blocked', code: 'SECRET_DETECTED' });
    expect(JSON.stringify(res)).not.toContain(secret);
    expect(existsSync(join(root, 'chats'))).toBe(false);
    expect(git(root, ['rev-list', '--count', 'HEAD'])).toBe('1');
  });
});

describe('Verrou', () => {
  it('verrou détenu par un processus vivant → error REPO_BUSY (retryable), rien écrit', async () => {
    const root = makeRepo();
    writeFileSync(join(root, '.git', 'work-trace.lock'), JSON.stringify({ pid: process.pid, hostname: (await import('node:os')).hostname(), createdAt: Date.now(), token: 'x' }));
    const res = await save(root, saveRequest(), { hooks: { lock: { waitMs: 100, pollMs: 10 } } });
    expect(res).toMatchObject({ status: 'error', code: 'REPO_BUSY', retryable: true });
    expect(existsSync(join(root, 'chats'))).toBe(false);
  });
});

describe('Auteur par défaut', () => {
  it('sans user.name/user.email : Work Trace <work-trace@localhost>', async () => {
    const root = makeRepo({ identity: false });
    const res = expectSaved(await save(root));
    expect(git(root, ['log', '-1', '--format=%an <%ae>|%cn <%ce>', res.commit])).toBe('Work Trace <work-trace@localhost>|Work Trace <work-trace@localhost>');
  });
});

describe('T051 — aucun push, aucun remote', () => {
  it('après init-vault et plusieurs captures : aucun remote, aucune config de push', async () => {
    const vault = join(tempDir(), 'vault');
    await initVault(testGit(), vault);
    git(vault, ['config', 'user.name', 'T']);
    git(vault, ['config', 'user.email', 't@example.invalid']);
    expectSaved(await save(vault));
    expectSaved(await save(vault, saveRequest(pageCapture())));
    expect(git(vault, ['remote'])).toBe('');
    expect(() => git(vault, ['config', '--get-regexp', '^(remote|branch)\\..*\\.(url|pushurl|remote|pushremote)$'])).toThrow();
    expect(() => git(vault, ['config', '--get', 'remote.pushDefault'])).toThrow();
  });

  it('le code de l’hôte n’invoque jamais git push ni remote', () => {
    const srcDir = join(import.meta.dirname, '..', 'src');
    const files = (readdirSync(srcDir, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'));
    for (const file of files) {
      const text = readFileSync(join(srcDir, file), 'utf8');
      expect(text, file).not.toMatch(/['"](push|remote|fetch|pull|clone)['"]/);
    }
  });
});

describe('T111 — rien de sensible ni d’état interne dans l’arbre suivi', () => {
  it('seules des notes Markdown sont suivies ; temporaires, verrou, reçus hors arbre', async () => {
    const vault = join(tempDir(), 'vault');
    await initVault(testGit(), vault);
    git(vault, ['config', 'user.name', 'T']);
    git(vault, ['config', 'user.email', 't@example.invalid']);
    expectSaved(await save(vault));
    const tracked = git(vault, ['ls-files']).split('\n');
    for (const path of tracked) expect(path, path).toMatch(/(\.md|\.gitkeep|^\.gitignore)$/);
    expect(git(vault, ['status', '--porcelain', '--untracked-files=all'])).toBe('');
    expect(existsSync(join(vault, '.git', 'work-trace', 'receipts.jsonl'))).toBe(true);
    // Les motifs sensibles sont ignorés par le .gitignore du vault.
    for (const path of ['.chats.md.123.ab.tmp', 'x.lock', 'host.log', '.env', '.env.local', 'id_rsa', 'cle.pem', 'a.key', '.work-trace/queue.json', 'queue/job.json', '.obsidian/workspace.json']) {
      expect(git(vault, ['check-ignore', '--no-index', path]), path).toBe(path);
    }
  });
});
