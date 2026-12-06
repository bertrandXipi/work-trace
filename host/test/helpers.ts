/**
 * Outils de test : dépôts Git temporaires (mkdtemp) isolés de la configuration
 * Git globale de la machine. Aucun test n'utilise ~/work-memory.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EMPTY_EXCLUSION_POLICY, type Capture, type SaveCaptureRequest } from '@work-trace/shared';
import type { HostConfig } from '../src/config.js';
import { createGitRunner, type GitRunner } from '../src/git.js';

const cleanups: string[] = [];

export function tempDir(prefix = 'wt-host-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  cleanups.push(dir);
  return dir;
}

export function cleanupTemps(): void {
  while (cleanups.length > 0) {
    const dir = cleanups.pop() as string;
    try {
      execFileSync('chmod', ['-R', 'u+rwx', dir]);
    } catch {
      // dossier déjà supprimé
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

let globalConfig: string | null = null;

/** Fichier de config Git globale vide, pour isoler les tests du poste. */
export function isolatedGitEnv(): NodeJS.ProcessEnv {
  if (globalConfig === null) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'wt-gitcfg-')));
    globalConfig = join(dir, 'gitconfig');
    writeFileSync(globalConfig, '[init]\n\tdefaultBranch = main\n');
  }
  return { HOME: tmpdir(), GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1' };
}

export function testGit(): GitRunner {
  return createGitRunner('git', isolatedGitEnv());
}

/** Exécute git de façon synchrone dans `cwd` (préparation/inspection des tests). */
export function git(cwd: string, args: string[], input?: string): string {
  return execFileSync('git', args, { cwd, env: { ...isolatedGitEnv(), PATH: process.env['PATH'] ?? '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' }, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).replace(/\n$/, '');
}

export interface RepoOptions {
  readonly commit?: boolean;
  readonly identity?: boolean;
}

export function makeRepo(options: RepoOptions = {}): string {
  const root = tempDir('wt-vault-');
  git(root, ['init', '-q', '-b', 'main']);
  if (options.identity !== false) {
    git(root, ['config', 'user.name', 'Test User']);
    git(root, ['config', 'user.email', 'test@example.invalid']);
  }
  if (options.commit !== false) {
    writeFileSync(join(root, 'README.md'), '# vault\n');
    git(root, ['add', 'README.md']);
    git(root, ['-c', 'user.name=Setup', '-c', 'user.email=setup@example.invalid', 'commit', '-q', '-m', 'init']);
  }
  return root;
}

export function configFor(vaultPath: string, overrides: Partial<HostConfig> = {}): HostConfig {
  return { vaultPath, expectedBranch: null, exclusions: EMPTY_EXCLUSION_POLICY, lockStaleMs: 120_000, gitPath: 'git', source: null, ...overrides };
}

export const REQUEST_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
export const REQUEST_ID_2 = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
export const CAPTURE_ID = 'cap_20260926T080800Z_1a2b3c';
export const CAPTURE_ID_2 = 'cap_20260926T090000Z_abcdef';

export const SUMMARY = [
  'CAPTURE_ARCHIVE_V1',
  '# Architecture de l’extension',
  '## Objectif',
  'Concevoir la sauvegarde fiable.',
  '## Ce qui a réellement été fait ou testé',
  '- Test du commit isolé (rapporté par l’utilisateur).',
  '## Résultats et éléments réutilisables',
  '```sh',
  'git commit-tree',
  '```',
  '## Décisions prises et raisons',
  'Index temporaire.',
  '## Incertitudes et éléments non faits',
  'Aucun test réel sur Firefox.',
  '## Prochaine action',
  'Écrire les tests.',
].join('\n');

export function chatCapture(overrides: Partial<Record<string, unknown>> = {}): Capture {
  return {
    id: CAPTURE_ID,
    kind: 'chat_closing_summary',
    capturedAt: '2026-09-26T10:08:00+02:00',
    sourceTitle: 'Architecture de l’extension',
    sourceUrl: 'https://chat.example/conversation/123',
    siteAdapter: 'example-v1',
    promptVersion: 'chat-closing-v1',
    summaryMarkdown: SUMMARY,
    quality: 'summary_only',
    userNote: null,
    ...overrides,
  } as Capture;
}

export function pageCapture(overrides: Partial<Record<string, unknown>> = {}): Capture {
  return {
    id: CAPTURE_ID_2,
    kind: 'web_page',
    capturedAt: '2026-09-26T09:00:00Z',
    sourceTitle: 'Un article',
    sourceUrl: 'https://blog.example/article?utm_source=x&id=4',
    contentMarkdown: '# Article\n\nTexte utile.\n',
    quality: 'complete',
    truncated: false,
    partialConfirmed: false,
    lang: 'fr',
    userNote: null,
    ...overrides,
  } as Capture;
}

export function saveRequest(capture: Capture = chatCapture(), requestId = REQUEST_ID): SaveCaptureRequest {
  return { protocolVersion: 2, requestId, operation: 'saveCapture', capture };
}

export function frame(value: unknown): Buffer {
  const body = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

/** Décode une suite de réponses framées. */
export function unframeAll(data: Buffer): unknown[] {
  const out: unknown[] = [];
  let offset = 0;
  while (offset + 4 <= data.length) {
    const length = data.readUInt32LE(offset);
    out.push(JSON.parse(data.subarray(offset + 4, offset + 4 + length).toString('utf8')));
    offset += 4 + length;
  }
  return out;
}
