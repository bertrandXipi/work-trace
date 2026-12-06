/**
 * Intégration mode chat : background (faux browser) + VRAI contrôleur injecté
 * dans une page simulée claude.ai + faux hôte natif (T064–T086, AC-02..AC-07,
 * AC-10, AC-11, AC-14, AC-18).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CLOSING_PROMPT_VERSION, validateHostRequest, type SaveCaptureRequest } from '@work-trace/shared';
import { ADAPTER_OVERRIDES_STORAGE_KEY } from '../src/background/chat-catalog.js';
import { CHAT_METRICS_STORAGE_KEY, CHAT_OPERATIONS_STORAGE_KEY } from '../src/background/chat-flow.js';
import { registerListeners, type Handlers } from '../src/background/listeners.js';
import { EXCLUSION_POLICY_STORAGE_KEY } from '../src/background/policy.js';
import type { ChatWindow } from '../src/injected/chat-controller.js';
import { loadFixture, simulateChat, THREAD_URL, type ChatSim, type SimOptions } from './chat-sim.js';
import { COMMIT, FakeBrowser, savedFor, type FakeTab } from './fake-browser.js';

const FAST = { maxAttempts: 2, timeoutMs: 1_000, retryDelayMs: 0 };
const CHAT = { timeoutMs: 1_500, stabilityMs: 40, submissionConfirmMs: 300, pollMs: 10 };
const sims: ChatSim[] = [];

afterEach(async () => {
  while (sims.length > 0) await sims.pop()?.close();
});

async function setup(sim: SimOptions = {}, opts: { enable?: boolean; fixture?: string; chat?: Partial<typeof CHAT> } = {}) {
  const fake = new FakeBrowser();
  if (opts.enable !== false) await fake.local.set({ [ADAPTER_OVERRIDES_STORAGE_KEY]: { 'claude-ai-v1': 'enabled' } });
  const handlers = registerListeners(fake.api, { native: FAST, chat: { ...CHAT, ...opts.chat } });
  const tab = fake.addTab({ id: 21, url: THREAD_URL, title: 'Conversation fictive', active: true, selection: '' });
  const win = loadFixture(opts.fixture ?? 'thread-ready.html');
  const s = simulateChat(win, sim);
  sims.push(s);
  fake.chatWindows.set(tab.id, win as unknown as ChatWindow & Record<string, unknown>);
  return { fake, handlers, tab, sim: s, win };
}

function press(handlers: Handlers, fake: FakeBrowser, tab: FakeTab) {
  return handlers.onCommand('capture-close-current-tab', fake.view(tab));
}

async function until(predicate: () => boolean | Promise<boolean>, timeoutMs = 4_000): Promise<void> {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > timeoutMs) throw new Error('condition non atteinte');
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function ops(fake: FakeBrowser): Promise<Record<string, unknown>[]> {
  return ((await fake.session.get(CHAT_OPERATIONS_STORAGE_KEY))[CHAT_OPERATIONS_STORAGE_KEY] as Record<string, unknown>[] | undefined) ?? [];
}

describe('adaptateur non validé : inactif par défaut (T065)', () => {
  it('sans activation explicite → UNSUPPORTED_SITE, aucune injection, aucun prompt', async () => {
    const { fake, handlers, tab, sim } = await setup({}, { enable: false });
    expect(await press(handlers, fake, tab)).toMatchObject({ outcome: 'unsupported_site', code: 'UNSUPPORTED_SITE' });
    expect(fake.executeScriptCalls).toHaveLength(0);
    expect(sim.clicks).toBe(0);
  });

  it('override « disabled » → inactif', async () => {
    const { fake, handlers, tab } = await setup({}, { enable: false });
    await fake.local.set({ [ADAPTER_OVERRIDES_STORAGE_KEY]: { 'claude-ai-v1': 'disabled' } });
    expect(await press(handlers, fake, tab)).toMatchObject({ outcome: 'unsupported_site' });
  });
});

describe('chemin nominal (AC-02, AC-03, AC-04)', () => {
  it('un seul prompt, attente dans l’onglet, seule la note est committée, fermeture du bon onglet', async () => {
    const { fake, handlers, tab, sim } = await setup();
    const other = fake.addTab({ id: 22, url: 'https://example.org/', selection: 'x' });
    const first = await press(handlers, fake, tab);
    expect(first).toMatchObject({ outcome: 'chat_waiting' });
    expect(fake.executeScriptCalls.map((c) => c.files)).toEqual([['/injected/chat-controller.js']]);
    expect(fake.nativeMessages).toHaveLength(0);
    // L'utilisateur passe à un autre onglet pendant la génération (AC-11).
    fake.activate(other.id);
    await until(() => fake.removedByExtension.length === 1);
    expect(fake.removedByExtension).toEqual([21]);
    expect(fake.tabsById.has(other.id)).toBe(true);
    expect(sim.clicks).toBe(1);
    const [request] = fake.nativeMessages as SaveCaptureRequest[];
    expect(validateHostRequest(request).ok).toBe(true);
    expect(request?.capture).toMatchObject({ kind: 'chat_closing_summary', quality: 'summary_only', siteAdapter: 'claude-ai-v1', promptVersion: CLOSING_PROMPT_VERSION, sourceUrl: THREAD_URL });
    const capture = request?.capture as unknown as Record<string, unknown>;
    expect(String(capture['summaryMarkdown']).startsWith('CAPTURE_ARCHIVE_V1\n# Script de test fictif')).toBe(true);
    // Rien du fil brut (anciens messages) n'est envoyé à l'hôte (T081).
    expect(JSON.stringify(request)).not.toContain('Peux-tu m’aider');
    expect(capture['contentMarkdown']).toBeUndefined();
    expect(await ops(fake)).toHaveLength(0);
    const metrics = (await fake.local.get(CHAT_METRICS_STORAGE_KEY))[CHAT_METRICS_STORAGE_KEY] as Record<string, unknown>[];
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toMatchObject({ adapterId: 'claude-ai-v1', ok: true });
    expect(JSON.stringify(metrics)).not.toMatch(/claude\.ai|Script de test|CAPTURE_ARCHIVE/);
  });

  it('double appui pendant la génération → déjà en cours, un seul prompt, une seule note (AC-10)', async () => {
    const { fake, handlers, tab, sim } = await setup({ chunks: 6, chunkDelayMs: 40 });
    expect(await press(handlers, fake, tab)).toMatchObject({ outcome: 'chat_waiting' });
    expect(await press(handlers, fake, tab)).toMatchObject({ outcome: 'already_running' });
    expect(await press(handlers, fake, tab)).toMatchObject({ outcome: 'already_running' });
    await until(() => fake.removedByExtension.length === 1);
    expect(sim.clicks).toBe(1);
    expect(fake.nativeMessages).toHaveLength(1);
    expect(fake.chatStarts.filter((s) => s.options.mode === 'send')).toHaveLength(1);
  });

  it('deux appuis simultanés (avant la fin de la phase courte) → un seul prompt', async () => {
    const { fake, handlers, tab, sim } = await setup({ userEchoDelayMs: 50 });
    const [a, b] = await Promise.all([press(handlers, fake, tab), press(handlers, fake, tab)]);
    expect([a?.outcome, b?.outcome].sort()).toEqual(['already_running', 'chat_waiting']);
    await until(() => fake.removedByExtension.length === 1);
    expect(sim.clicks).toBe(1);
  });
});

describe('précontrôles et exclusions (AC-05, AC-14, AC-18)', () => {
  it('brouillon → DRAFT_PRESENT, onglet ouvert, rien envoyé ni à l’hôte, état effacé', async () => {
    const { fake, handlers, tab, sim } = await setup({}, { fixture: 'draft.html' });
    expect(await press(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'DRAFT_PRESENT' });
    expect(sim.clicks).toBe(0);
    expect(fake.nativeConnections).toHaveLength(0);
    expect(fake.tabsById.has(21)).toBe(true);
    expect(await ops(fake)).toHaveLength(0);
  });

  it('DOM changé → ADAPTER_BROKEN, onglet ouvert, sélection proposée', async () => {
    const { fake, handlers, tab } = await setup({}, { fixture: 'dom-changed.html' });
    expect(await press(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'ADAPTER_BROKEN' });
    expect(fake.notifications.at(-1)?.options.message).toContain('sélection');
    expect(fake.tabsById.has(21)).toBe(true);
  });

  it('chat exclu → EXCLUDED avant toute injection : aucun prompt (T070, T112)', async () => {
    const { fake, handlers, tab, sim } = await setup();
    await fake.local.set({ [EXCLUSION_POLICY_STORAGE_KEY]: { version: 1, domains: ['claude.ai'], urlPatterns: [] } });
    expect(await press(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'EXCLUDED' });
    expect(fake.executeScriptCalls).toHaveLength(0);
    expect(sim.clicks).toBe(0);
  });
});

describe('échecs après envoi : jamais de second prompt (AC-06, AC-07, T084)', () => {
  it('Git en échec après le prompt → onglet ouvert ; nouvel appui = même requête, zéro prompt', async () => {
    const { fake, handlers, tab, sim } = await setup();
    fake.defaultNative = {
      type: 'respond',
      build: (r) => ({ protocolVersion: 2, requestId: r.requestId, status: 'not_committed', captureId: r.capture.id, relativePath: null, code: 'GIT_FAILED', message: 'Échec Git' }),
    };
    await press(handlers, fake, tab);
    await until(() => fake.nativeMessages.length === 1);
    await until(async () => (await ops(fake))[0]?.['state'] === 'reply_ready');
    expect(fake.tabsById.has(21)).toBe(true);
    fake.defaultNative = { type: 'respond', build: (r) => savedFor(r) };
    const second = await press(handlers, fake, tab);
    expect(second).toMatchObject({ outcome: 'closed', commit: COMMIT });
    const [a, b] = fake.nativeMessages as SaveCaptureRequest[];
    expect(b).toEqual(a);
    expect(sim.clicks).toBe(1);
    expect(fake.chatStarts).toHaveLength(1);
  });

  it('timeout de génération → onglet ouvert ; nouvel appui = REPRISE (lecture seule) de la réponse terminée', async () => {
    const { fake, handlers, tab, sim } = await setup({ chunks: 4, chunkDelayMs: 120 }, { chat: { timeoutMs: 150 } });
    expect(await press(handlers, fake, tab)).toMatchObject({ outcome: 'chat_waiting' });
    await until(async () => (await ops(fake))[0]?.['state'] === 'failed_after_submit');
    expect(fake.tabsById.has(21)).toBe(true);
    expect(fake.nativeMessages).toHaveLength(0);
    expect(fake.notifications.some((n) => n.options.message.includes('Réappuie'))).toBe(true);
    await new Promise((r) => setTimeout(r, 600));
    const second = await press(handlers, fake, tab);
    expect(second).toMatchObject({ outcome: 'closed' });
    expect(fake.chatStarts.map((s) => s.options.mode)).toEqual(['send', 'recover']);
    expect(sim.clicks).toBe(1);
    const [request] = fake.nativeMessages as SaveCaptureRequest[];
    expect(request?.capture.kind).toBe('chat_closing_summary');
  });

  it('réponse hors format → INVALID_REPLY, aucun envoi à l’hôte, onglet ouvert', async () => {
    const { fake, handlers, tab } = await setup({ replyHtml: '<p>Voici un résumé libre sans le format demandé, trop vague.</p>' });
    await press(handlers, fake, tab);
    await until(async () => (await ops(fake))[0]?.['state'] === 'failed_after_submit');
    expect((await ops(fake))[0]?.['lastCode']).toBe('INVALID_REPLY');
    expect(fake.nativeMessages).toHaveLength(0);
    expect(fake.tabsById.has(21)).toBe(true);
  });

  it('envoi incertain → onglet ouvert ; nouvel appui sans prompt visible dans le fil → rien renvoyé automatiquement', async () => {
    const { fake, handlers, tab, sim } = await setup({ swallowMessage: true });
    expect(await press(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'SUBMISSION_UNCERTAIN' });
    expect((await ops(fake))[0]?.['state']).toBe('uncertain');
    const second = await press(handlers, fake, tab);
    expect(second).toEqual({ outcome: 'failed', code: 'NOT_SUBMITTED' });
    expect(sim.clicks).toBe(1);
    expect(fake.chatStarts.map((s) => s.options.mode)).toEqual(['send', 'recover']);
  });

  it('navigation vers un autre fil pendant l’attente → aucune note, onglet ouvert', async () => {
    const { fake, handlers, tab, sim } = await setup({ chunks: 6, chunkDelayMs: 60 });
    await press(handlers, fake, tab);
    sim.setUrl('https://claude.ai/chat/11111111-2222-4333-8444-555555555555');
    fake.navigate(21, 'https://claude.ai/chat/11111111-2222-4333-8444-555555555555');
    await until(async () => (await ops(fake))[0]?.['state'] === 'failed_after_submit');
    expect((await ops(fake))[0]?.['lastCode']).toBe('THREAD_CHANGED');
    expect(fake.nativeMessages).toHaveLength(0);
    expect(fake.removedByExtension).toHaveLength(0);
  });
});

describe('messages runtime (sécurité)', () => {
  it('jeton inconnu, autre onglet ou autre extension → ignoré', async () => {
    const { fake, handlers, tab } = await setup({ neverFinish: true });
    await press(handlers, fake, tab);
    const forged = { type: 'work-trace/chat-result', v: 1, token: 'faux', reply: { ok: true, summaryMarkdown: 'CAPTURE_ARCHIVE_V1\n# x', url: THREAD_URL, title: 't', threadId: 'x', metrics: {} } };
    expect(await handlers.onRuntimeMessage(forged, { id: FakeBrowser.EXTENSION_ID, tab: fake.view(tab) })).toBeNull();
    expect(await handlers.onRuntimeMessage(forged, { id: 'autre@extension', tab: fake.view(tab) })).toBeNull();
    expect(await handlers.onRuntimeMessage({ ...forged }, { id: FakeBrowser.EXTENSION_ID })).toBeNull();
    expect(await handlers.onRuntimeMessage('n’importe quoi', { id: FakeBrowser.EXTENSION_ID, tab: fake.view(tab) })).toBeNull();
    expect(fake.nativeMessages).toHaveLength(0);
  });
});
