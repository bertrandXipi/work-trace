/** Page d'options (T108/T109) : logique sans DOM, faux browser. */
import { describe, expect, it } from 'vitest';
import type { DiagnosisResponse } from '@work-trace/shared';
import { ADAPTER_OVERRIDES_STORAGE_KEY } from '../src/background/chat-catalog.js';
import { CHAT_METRICS_STORAGE_KEY, CHAT_SETTINGS_STORAGE_KEY } from '../src/background/chat-flow.js';
import { EXCLUSION_POLICY_STORAGE_KEY } from '../src/background/policy.js';
import { diagnoseHost, loadOptions, saveOptions, summarizeMetrics, type OptionsForm } from '../src/ui/options-model.js';
import { FakeBrowser } from './fake-browser.js';

const FORM: OptionsForm = {
  exclusionsJson: JSON.stringify({ version: 1, domains: ['bank.example'], urlPatterns: ['https://*.example.org/private/*'] }),
  adapterOverrides: { 'claude-ai-v1': 'enabled' },
  chatTimeoutSec: 240,
  chatStabilityMs: 2000,
  partialPolicy: 'refuse',
  nativeAttempts: 2,
  nativeTimeoutSec: 20,
};

describe('réglages (T108)', () => {
  it('valeurs par défaut sûres : adaptateur non validé inactif, confirmation des pages partielles', async () => {
    const fake = new FakeBrowser();
    const state = await loadOptions(fake.local);
    expect(state.adapters).toEqual([{ id: 'claude-ai-v1', validated: false, override: 'auto' }]);
    expect(state.partialPolicy).toBe('confirm');
    expect(state.chatTimeoutSec).toBe(180);
    expect(JSON.parse(state.exclusionsJson)).toMatchObject({ version: 1 });
  });

  it('enregistre après validation, relu à l’identique', async () => {
    const fake = new FakeBrowser();
    expect(await saveOptions(fake.local, FORM)).toEqual({ ok: true });
    const state = await loadOptions(fake.local);
    expect(state).toMatchObject({ chatTimeoutSec: 240, chatStabilityMs: 2000, partialPolicy: 'refuse', nativeAttempts: 2, nativeTimeoutSec: 20 });
    expect(state.adapters[0]?.override).toBe('enabled');
    expect((await fake.local.get(CHAT_SETTINGS_STORAGE_KEY))[CHAT_SETTINGS_STORAGE_KEY]).toEqual({ timeoutMs: 240_000, stabilityMs: 2000 });
  });

  it('valeur invalide → rien n’est écrit', async () => {
    const fake = new FakeBrowser();
    const result = await saveOptions(fake.local, { ...FORM, exclusionsJson: '{"version":1,"domains":[42]}', chatTimeoutSec: 5, adapterOverrides: { 'inconnu-v1': 'enabled' } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.length).toBeGreaterThanOrEqual(3);
    expect(await fake.local.get([EXCLUSION_POLICY_STORAGE_KEY, ADAPTER_OVERRIDES_STORAGE_KEY])).toEqual({});
  });

  it('aucun réglage de chemin d’écriture côté extension', () => {
    expect(Object.keys(FORM).some((k) => /path|vault|dir/i.test(k))).toBe(false);
  });
});

describe('diagnostic (T109)', () => {
  const diagnosis = (requestId: string): DiagnosisResponse => ({
    protocolVersion: 2,
    requestId,
    status: 'diagnosis',
    hostVersion: '0.2.0',
    supportedProtocolVersions: [2],
    repoStatus: 'ready',
    vaultPath: '/Users/test/work-memory',
    branch: 'main',
    lastCaptureCommit: { sha: 'a'.repeat(40), date: '2026-09-26T10:00:00+02:00' },
    captureCounts: { chats: 1, pages: 2, selections: 0, notes: 0, ideas: 0 },
    lockPresent: false,
    worker: null,
  });

  it('réponse diagnosis validée et rattachée', async () => {
    const fake = new FakeBrowser();
    fake.defaultNative = { type: 'respond', build: (r) => diagnosis(r.requestId) as never };
    const result = await diagnoseHost(fake.api, 1_000);
    expect(result).toMatchObject({ ok: true, diagnosis: { repoStatus: 'ready', branch: 'main' } });
    expect(fake.nativeMessages[0]).toMatchObject({ operation: 'diagnose', protocolVersion: 2 });
  });

  it('hôte absent → host_unavailable ; réponse d’une autre requête → invalid_response', async () => {
    const fake = new FakeBrowser();
    fake.defaultNative = { type: 'disconnect', error: 'No such native application work_trace_host' };
    expect(await diagnoseHost(fake.api, 1_000)).toEqual({ ok: false, reason: 'host_unavailable' });
    fake.defaultNative = { type: 'respond', build: () => diagnosis('7c9e6679-7425-40de-944b-e07fc1f90ae7') as never };
    expect(await diagnoseHost(fake.api, 1_000)).toEqual({ ok: false, reason: 'invalid_response' });
  });

  it('mesures de chat résumées sans contenu', async () => {
    const fake = new FakeBrowser();
    await fake.local.set({ [CHAT_METRICS_STORAGE_KEY]: [{ ok: true, precheckMs: 10, submitMs: 100, waitMs: 5000 }, { ok: false, code: 'REPLY_TIMEOUT' }, { ok: true, precheckMs: 5, submitMs: 50, waitMs: 1000 }] });
    expect(await summarizeMetrics(fake.local)).toEqual({ count: 3, okCount: 2, medianTotalMs: 5110, topErrors: [{ code: 'REPLY_TIMEOUT', count: 1 }] });
  });
});
