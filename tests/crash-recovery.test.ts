/**
 * Arrêts brutaux à chaque étape (T114) et reprises (T115) — bout en bout :
 * faux navigateur + VRAI contrôleur de chat sur page simulée + VRAI hôte
 * (dépôt Git temporaire). Invariants vérifiés partout :
 *  - jamais de deuxième prompt (un seul clic d'envoi) ;
 *  - jamais d'autre onglet fermé ;
 *  - au plus une note par capture (un seul commit de capture).
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { SaveCaptureRequest } from '@work-trace/shared';
import { handleMessage } from '../host/src/handler.js';
import { cleanupTemps, configFor, git, makeRepo, testGit } from '../host/test/helpers.js';
import { ADAPTER_OVERRIDES_STORAGE_KEY } from '../extension/src/background/chat-catalog.js';
import { CHAT_OPERATIONS_STORAGE_KEY } from '../extension/src/background/chat-flow.js';
import { createHandlers, registerListeners, type Handlers } from '../extension/src/background/listeners.js';
import type { ChatWindow } from '../extension/src/injected/chat-controller.js';
import { loadFixture, simulateChat, THREAD_URL, type ChatSim, type SimOptions } from '../extension/test/chat-sim.js';
import { FakeBrowser, type FakeTab } from '../extension/test/fake-browser.js';

const FAST = { maxAttempts: 2, timeoutMs: 2_000, retryDelayMs: 0 };
const CHAT = { timeoutMs: 1_500, stabilityMs: 30, submissionConfirmMs: 300, pollMs: 10, waitingMarginMs: 50 };
const sims: ChatSim[] = [];

afterEach(async () => {
  while (sims.length > 0) await sims.pop()?.close();
});
afterAll(() => cleanupTemps());

function realHost(vault: string) {
  return (request: SaveCaptureRequest) => handleMessage(JSON.stringify(request), { loadConfig: async () => configFor(vault), gitFor: () => testGit() });
}

async function world(sim: SimOptions = {}, listen = true) {
  const vault = makeRepo();
  const fake = new FakeBrowser();
  await fake.local.set({ [ADAPTER_OVERRIDES_STORAGE_KEY]: { 'claude-ai-v1': 'enabled' } });
  fake.defaultNative = { type: 'respondAsync', build: realHost(vault) };
  const handlers = listen ? registerListeners(fake.api, { native: FAST, chat: CHAT }) : createHandlers(fake.api, { native: FAST, chat: CHAT });
  const tab = fake.addTab({ id: 31, url: THREAD_URL, title: 'Fil fictif', active: true, selection: '' });
  const other = fake.addTab({ id: 32, url: 'https://example.org/', selection: 'x' });
  const win = loadFixture('thread-ready.html');
  const s = simulateChat(win, sim);
  sims.push(s);
  fake.chatWindows.set(tab.id, win as unknown as ChatWindow & Record<string, unknown>);
  return { vault, fake, handlers, tab, other, sim: s };
}

const press = (h: Handlers, fake: FakeBrowser, tab: FakeTab) => h.onCommand('capture-close-current-tab', fake.view(tab));

async function until(predicate: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > timeoutMs) throw new Error('condition non atteinte');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function captureCommits(vault: string): number {
  return Number(git(vault, ['rev-list', '--count', '--grep=^work-trace: chat_closing_summary', 'HEAD']));
}

async function opState(fake: FakeBrowser): Promise<unknown> {
  const ops = (await fake.session.get(CHAT_OPERATIONS_STORAGE_KEY))[CHAT_OPERATIONS_STORAGE_KEY] as Record<string, unknown>[] | undefined;
  return ops?.[0]?.['state'];
}

describe('arrêts brutaux (T114) et reprises sans second prompt (T115)', () => {
  it('avant envoi : contrôleur non injectable → rien envoyé, aucun état, onglet ouvert', async () => {
    const { fake, handlers, tab, sim, vault } = await world();
    fake.chatWindows.delete(tab.id);
    expect(await press(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'NOT_INJECTABLE' });
    expect(sim.clicks).toBe(0);
    expect(await opState(fake)).toBeUndefined();
    expect(captureCommits(vault)).toBe(0);
  });

  it('après envoi : background arrêté (résultat perdu) → reprise en lecture seule, une seule note', async () => {
    const env = await world({}, false);
    expect(await press(env.handlers, env.fake, env.tab)).toMatchObject({ outcome: 'chat_waiting' });
    await until(() => env.fake.runtimeMessages.length === 1);
    // L'event page redémarre : nouvelle instance, seul storage.session subsiste.
    const restarted = createHandlers(env.fake.api, { native: FAST, chat: CHAT });
    expect(await press(restarted, env.fake, env.tab)).toMatchObject({ outcome: 'already_running' });
    await new Promise((r) => setTimeout(r, CHAT.timeoutMs + CHAT.waitingMarginMs + 50));
    expect(await press(restarted, env.fake, env.tab)).toMatchObject({ outcome: 'closed', status: 'saved' });
    expect(env.sim.clicks).toBe(1);
    expect(env.fake.chatStarts.map((s) => s.options.mode)).toEqual(['send', 'recover']);
    expect(env.fake.removedByExtension).toEqual([31]);
    expect(captureCommits(env.vault)).toBe(1);
  });

  it('après réponse : hôte absent → onglet ouvert ; hôte revenu → même requête, une seule note', async () => {
    const env = await world();
    env.fake.defaultNative = { type: 'disconnect', error: 'No such native application work_trace_host' };
    await press(env.handlers, env.fake, env.tab);
    await until(async () => (await opState(env.fake)) === 'reply_ready');
    expect(env.fake.tabsById.has(31)).toBe(true);
    env.fake.defaultNative = { type: 'respondAsync', build: realHost(env.vault) };
    expect(await press(env.handlers, env.fake, env.tab)).toMatchObject({ outcome: 'closed', status: 'saved' });
    expect(env.sim.clicks).toBe(1);
    expect(captureCommits(env.vault)).toBe(1);
  });

  it('après commit : l’hôte meurt avant de répondre → retry mêmes IDs → already_saved, une seule note', async () => {
    const env = await world();
    env.fake.nativeBehaviors = [{ type: 'respondAsync', build: realHost(env.vault), drop: true }];
    await press(env.handlers, env.fake, env.tab);
    await until(() => env.fake.removedByExtension.length === 1);
    const [a, b] = env.fake.nativeMessages as SaveCaptureRequest[];
    expect(b).toEqual(a);
    expect(env.fake.removedByExtension).toEqual([31]);
    expect(env.fake.tabsById.has(env.other.id)).toBe(true);
    expect(env.sim.clicks).toBe(1);
    expect(captureCommits(env.vault)).toBe(1);
  });

  it('commit impossible (dépôt verrouillé par une autre opération) → onglet ouvert ; retry → une seule note', async () => {
    const env = await world();
    // Verrou tenu par un processus vivant : l'hôte refuse proprement (REPO_BUSY), rien n'est commité.
    const lockPath = `${git(env.vault, ['rev-parse', '--absolute-git-dir'])}/work-trace.lock`;
    const { writeFileSync, rmSync } = await import('node:fs');
    const { hostname } = await import('node:os');
    writeFileSync(lockPath, JSON.stringify({ v: 1, pid: process.pid, hostname: hostname(), createdAt: Date.now(), token: 'test' }));
    await press(env.handlers, env.fake, env.tab);
    await until(async () => (await opState(env.fake)) === 'reply_ready');
    expect(env.fake.tabsById.has(31)).toBe(true);
    expect(captureCommits(env.vault)).toBe(0);
    rmSync(lockPath);
    expect(await press(env.handlers, env.fake, env.tab)).toMatchObject({ outcome: 'closed' });
    expect(captureCommits(env.vault)).toBe(1);
    expect(env.sim.clicks).toBe(1);
  });
});
