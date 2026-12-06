/**
 * Bout en bout : le VRAI hôte (bundle dist/main.js lancé par le wrapper
 * bin/work-trace-host, comme Firefox le ferait) reçoit des messages framés
 * sur stdin et répond sur stdout. Vault et config en dossiers temporaires.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GECKO_EXTENSION_ID, NATIVE_HOST_NAME } from '@work-trace/shared';
import { buildManifest, installManifest } from '../src/install.js';
import { CAPTURE_ID, cleanupTemps, frame, git, isolatedGitEnv, makeRepo, pageCapture, REQUEST_ID, saveRequest, tempDir, unframeAll } from './helpers.js';

const HOST_DIR = resolve(__dirname, '..');
const WRAPPER = join(HOST_DIR, 'bin', 'work-trace-host');

interface RunResult {
  readonly responses: unknown[];
  readonly stdout: Buffer;
  readonly code: number | null;
}

function runHost(configPath: string, input: Buffer): Promise<RunResult> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(WRAPPER, ['/fake/manifest.json', GECKO_EXTENSION_ID], {
      env: { ...isolatedGitEnv(), PATH: process.env['PATH'] ?? '/usr/bin:/bin', WORK_TRACE_NODE: process.execPath, WORK_TRACE_HOST_CONFIG: configPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      const stdout = Buffer.concat(chunks);
      resolveRun({ responses: unframeAll(stdout), stdout, code });
    });
    child.stdin.end(input);
  });
}

function writeConfig(vault: string): string {
  const path = join(tempDir('wt-cfg-'), 'host.json');
  writeFileSync(path, JSON.stringify({ version: 1, vaultPath: vault }));
  return path;
}

beforeAll(() => {
  execFileSync(process.execPath, ['build.mjs'], { cwd: HOST_DIR, stdio: 'pipe' });
}, 60_000);
afterAll(() => cleanupTemps());

describe('e2e — binaire hôte réel via le wrapper', () => {
  it('ping puis saveCapture → saved avec un SHA vérifiable ; stdout ne contient que des trames', async () => {
    const vault = makeRepo();
    const config = writeConfig(vault);
    const ping = { protocolVersion: 2, requestId: '11111111-2222-4333-8444-555555555555', operation: 'ping' };
    const result = await runHost(config, Buffer.concat([frame(ping), frame(saveRequest())]));

    expect(result.code).toBe(0);
    expect(result.responses).toHaveLength(2);
    // Toutes les données de stdout ont été consommées par le décodage des trames.
    const consumed = result.responses.reduce<number>((n, r) => n + 4 + Buffer.byteLength(JSON.stringify(r)), 0);
    expect(consumed).toBe(result.stdout.length);

    const saved = result.responses[1] as Record<string, unknown>;
    expect(saved['status']).toBe('saved');
    expect(saved['requestId']).toBe(REQUEST_ID);
    expect(saved['captureId']).toBe(CAPTURE_ID);
    const sha = saved['commit'] as string;
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(git(vault, ['cat-file', '-t', sha])).toBe('commit');
    expect(git(vault, ['rev-parse', 'HEAD'])).toBe(sha);
    const files = git(vault, ['diff-tree', '--no-commit-id', '--name-only', '-r', sha]).split('\n');
    expect(files).toEqual([saved['relativePath']]);
    expect(readFileSync(join(vault, saved['relativePath'] as string), 'utf8')).toContain('CAPTURE_ARCHIVE_V1');
  }, 60_000);

  it('retry du même message (accusé perdu) → already_saved avec le même commit, un seul commit créé', async () => {
    const vault = makeRepo();
    const config = writeConfig(vault);
    const first = await runHost(config, frame(saveRequest(pageCapture())));
    const second = await runHost(config, frame(saveRequest(pageCapture())));
    const a = first.responses[0] as Record<string, unknown>;
    const b = second.responses[0] as Record<string, unknown>;
    expect(a['status']).toBe('saved');
    expect(b['status']).toBe('already_saved');
    expect(b['commit']).toBe(a['commit']);
    expect(git(vault, ['rev-list', '--count', 'HEAD'])).toBe('2');
  }, 60_000);

  it('trame invalide → réponse error INVALID_REQUEST, pas de crash, aucun commit', async () => {
    const vault = makeRepo();
    const config = writeConfig(vault);
    const head = git(vault, ['rev-parse', 'HEAD']);
    const result = await runHost(config, frame('{pas du json'));
    expect(result.code).toBe(0);
    const response = result.responses[0] as Record<string, unknown>;
    expect(response['status']).toBe('error');
    expect(response['code']).toBe('INVALID_REQUEST');
    expect(git(vault, ['rev-parse', 'HEAD'])).toBe(head);
  }, 60_000);
});

describe('T020 — manifest Native Messaging', () => {
  it('buildManifest : nom work_trace_host, type stdio, seule l’extension Gecko autorisée', () => {
    const manifest = buildManifest('/opt/wt/bin/work-trace-host');
    expect(manifest.name).toBe(NATIVE_HOST_NAME);
    expect(manifest.name).toBe('work_trace_host');
    expect(manifest.allowed_extensions).toEqual([GECKO_EXTENSION_ID]);
    expect(manifest).toMatchObject({ type: 'stdio', path: '/opt/wt/bin/work-trace-host' });
  });

  it('installManifest écrit dans le dossier cible fourni (jamais ~/Library pendant les tests)', async () => {
    const dir = tempDir('wt-nm-');
    const result = await installManifest({
      manifestDir: join(dir, 'NativeMessagingHosts'),
      wrapperPath: WRAPPER,
      nodePath: process.execPath,
      nodePathFile: join(dir, 'node-path'),
    });
    const manifestPath = join(dir, 'NativeMessagingHosts', `${NATIVE_HOST_NAME}.json`);
    expect(existsSync(manifestPath)).toBe(true);
    expect(JSON.parse(readFileSync(manifestPath, 'utf8'))).toMatchObject({ name: NATIVE_HOST_NAME, path: WRAPPER, allowed_extensions: [GECKO_EXTENSION_ID] });
    expect(readFileSync(join(dir, 'node-path'), 'utf8').trim()).toBe(process.execPath);
    expect(JSON.stringify(result)).not.toContain('Library/Application Support');
  });

  it('chemins relatifs refusés', async () => {
    await expect(installManifest({ manifestDir: 'relatif', wrapperPath: WRAPPER, nodePath: process.execPath, nodePathFile: '/tmp/x' })).rejects.toThrow();
  });
});
