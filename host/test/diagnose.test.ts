/** Opération diagnose (T109) : métadonnées seulement, jamais de contenu. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { validateHostResponse } from '@work-trace/shared';
import { handleMessage } from '../src/handler.js';
import { readWorkerInfo } from '../src/diagnose.js';
import { chatCapture, cleanupTemps, configFor, makeRepo, pageCapture, REQUEST_ID, REQUEST_ID_2, saveRequest, tempDir, testGit } from './helpers.js';

afterAll(() => cleanupTemps());

const DIAG = { protocolVersion: 2, requestId: '11111111-2222-4333-8444-555555555555', operation: 'diagnose' };

describe('diagnose', () => {
  it('dépôt prêt : branche, dernier commit work-trace, compteurs, sans titre ni contenu', async () => {
    const vault = makeRepo();
    const deps = { loadConfig: async () => configFor(vault), gitFor: () => testGit(), workerInfo: async () => null };
    await handleMessage(JSON.stringify(saveRequest(chatCapture(), REQUEST_ID)), deps);
    const saved = await handleMessage(JSON.stringify(saveRequest(pageCapture(), REQUEST_ID_2)), deps);
    const response = await handleMessage(JSON.stringify(DIAG), deps);
    expect(validateHostResponse(response).ok).toBe(true);
    expect(response).toMatchObject({ status: 'diagnosis', repoStatus: 'ready', branch: 'main', vaultPath: vault, lockPresent: false, worker: null, captureCounts: { chats: 1, pages: 1, selections: 0, notes: 0, ideas: 0 } });
    if (response.status === 'diagnosis' && saved.status === 'saved') expect(response.lastCaptureCommit?.sha).toBe(saved.commit);
    const text = JSON.stringify(response);
    expect(text).not.toContain('Architecture');
    expect(text).not.toContain('Texte utile');
    expect(text).not.toContain('chat.example');
  });

  it('configuration invalide → diagnosis config_invalid (pas d’erreur opaque)', async () => {
    const response = await handleMessage(JSON.stringify(DIAG), { loadConfig: async () => { throw new Error('x'); }, workerInfo: async () => null });
    expect(response).toMatchObject({ status: 'diagnosis', repoStatus: 'config_invalid', vaultPath: null });
  });

  it('vault absent → vault_missing', async () => {
    const response = await handleMessage(JSON.stringify(DIAG), { loadConfig: async () => configFor(join(tempDir(), 'absent')), gitFor: () => testGit(), workerInfo: async () => null });
    expect(response).toMatchObject({ status: 'diagnosis', repoStatus: 'vault_missing' });
  });

  it('état du worker lu hors dépôt (mode, tâches en attente, tokens du mois)', async () => {
    const home = tempDir('wt-home-');
    const config = join(home, 'worker.json');
    const state = join(home, 'state.json');
    writeFileSync(config, JSON.stringify({ version: 1, aiMode: 'remote', statePath: state }));
    writeFileSync(state, JSON.stringify({ version: 1, tasks: { a: { status: 'pending' }, b: { status: 'done' } }, usage: { inputTokens: 10, outputTokens: 5 } }));
    expect(await readWorkerInfo({ WORK_TRACE_WORKER_CONFIG: config }, home)).toEqual({ aiMode: 'remote', pending: 1, monthTokens: 15 });
    expect(await readWorkerInfo({}, tempDir('wt-empty-'))).toBeNull();
  });
});
