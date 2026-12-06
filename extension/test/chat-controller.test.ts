/**
 * Contrôleur de chat + adaptateur claude-ai-v1 sur fixtures simulées (T066–T079, T083).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { closingPrompt } from '@work-trace/shared';
import { claudeAiAdapter } from '../src/injected/chat-adapters/claude-ai.js';
import { activeWaits } from '../src/injected/chat-adapters/dom-wait.js';
import { ACTIVE_MARKER_ATTRIBUTE, createChatController, type ChatWindow } from '../src/injected/chat-controller.js';
import { CHAT_PROTOCOL_VERSION, type ChatResultMessage, type ChatStartOptions } from '../src/injected/chat-protocol.js';
import { addMessages, addOldClosingExchange, loadFixture, simulateChat, THREAD_URL, type ChatSim, type SimOptions } from './chat-sim.js';

const PROMPT = closingPrompt().text;
const sims: ChatSim[] = [];

afterEach(async () => {
  while (sims.length > 0) await sims.pop()?.close();
});

function options(overrides: Partial<ChatStartOptions> = {}): ChatStartOptions {
  return { v: CHAT_PROTOCOL_VERSION, token: 'tok-1', adapterId: 'claude-ai-v1', prompt: PROMPT, mode: 'send', timeoutMs: 1_500, stabilityMs: 40, submissionConfirmMs: 300, pollMs: 10, maxBytes: 64 * 1024, ...overrides };
}

function setup(sim: SimOptions = {}, fixture = 'thread-ready.html', prepare?: (win: ChatSim['win']) => void) {
  const win = loadFixture(fixture);
  prepare?.(win);
  const s = simulateChat(win, sim);
  sims.push(s);
  const messages: ChatResultMessage[] = [];
  let resolveMessage: (m: ChatResultMessage) => void = () => undefined;
  const nextMessage = new Promise<ChatResultMessage>((resolve) => (resolveMessage = resolve));
  const controller = createChatController(win as unknown as ChatWindow, (m) => {
    messages.push(m);
    resolveMessage(m);
  });
  return { win, sim: s, controller, messages, nextMessage };
}

function composerHtml(win: ChatSim['win']): string {
  return win.document.querySelector('div.ProseMirror, div.new-editor')?.innerHTML ?? '';
}

describe('précontrôles (T067–T069, AC-05)', () => {
  it('brouillon présent → DRAFT_PRESENT, champ strictement inchangé, aucun clic', async () => {
    const { win, sim, controller } = setup({}, 'draft.html');
    const before = composerHtml(win);
    const result = await controller.start(options());
    expect(result).toMatchObject({ status: 'failed', code: 'DRAFT_PRESENT', promptMayBeSent: false });
    expect(composerHtml(win)).toBe(before);
    expect(sim.clicks).toBe(0);
  });

  it('génération en cours → GENERATION_ACTIVE, aucun envoi', async () => {
    const { sim, controller } = setup({}, 'generating.html');
    expect(await controller.start(options())).toMatchObject({ status: 'failed', code: 'GENERATION_ACTIVE', promptMayBeSent: false });
    expect(sim.clicks).toBe(0);
  });

  it('DOM changé (champ non reconnu) → ADAPTER_BROKEN, aucun envoi (AC-18)', async () => {
    const { win, controller } = setup({}, 'dom-changed.html');
    const before = composerHtml(win);
    expect(await controller.start(options())).toMatchObject({ status: 'failed', code: 'ADAPTER_BROKEN' });
    expect(composerHtml(win)).toBe(before);
  });

  it('déconnecté / page de connexion → arrêt sûr sans envoi', async () => {
    const login = loadFixture('logged-out.html', 'https://claude.ai/login');
    const expired = loadFixture('logged-out.html', THREAD_URL);
    for (const win of [login, expired]) sims.push({ win, clicks: 0, userMessagesAdded: 0, close: () => win.happyDOM.close(), setUrl: () => undefined });
    expect(await createChatController(login as unknown as ChatWindow, () => undefined).start(options())).toMatchObject({ status: 'failed', code: 'THREAD_UNIDENTIFIED', promptMayBeSent: false });
    // Session expirée sur l'URL d'un fil : structure absente → adaptateur désactivé, aucun envoi.
    expect(await createChatController(expired as unknown as ChatWindow, () => undefined).start(options())).toMatchObject({ status: 'failed', code: 'ADAPTER_BROKEN', promptMayBeSent: false });
  });

  it('nouvelle conversation sans identifiant de fil → THREAD_UNIDENTIFIED', async () => {
    const { sim, controller } = setup();
    sim.setUrl('https://claude.ai/new');
    expect(await controller.start(options())).toMatchObject({ status: 'failed', code: 'THREAD_UNIDENTIFIED' });
    expect(sim.clicks).toBe(0);
  });

  it('adaptateur marqué non validé', () => {
    expect(claudeAiAdapter.validated).toBe(false);
    expect(claudeAiAdapter.id).toBe('claude-ai-v1');
  });
});

describe('envoi et réponse (T072–T079)', () => {
  it('fil court : un seul clic, nouvelle réponse attendue jusqu’à la fin, Markdown extrait et validé', async () => {
    const { sim, controller, nextMessage, win } = setup();
    const started = await controller.start(options());
    expect(started).toMatchObject({ status: 'waiting', threadId: '0f8fad5b-d9cb-469f-a165-70867728950e' });
    expect(win.document.documentElement.getAttribute(ACTIVE_MARKER_ATTRIBUTE)).toBe('tok-1');
    const message = await nextMessage;
    expect(message).toMatchObject({ type: 'work-trace/chat-result', v: 1, token: 'tok-1' });
    expect(message.reply.ok).toBe(true);
    if (!message.reply.ok) return;
    const md = message.reply.summaryMarkdown;
    expect(md.split('\n')[0]).toBe('CAPTURE_ARCHIVE_V1');
    expect(md).toContain('# Script de test fictif');
    expect(md).toContain('```sh\nnpm ci\nnpm test\n```');
    expect(md).toContain('[la doc CI](https://docs.example.org/ci)');
    // Seule la réponse : rien des anciens messages.
    expect(md).not.toContain('Peux-tu m’aider');
    expect(md).not.toContain('Copier');
    expect(message.reply.url).toBe(THREAD_URL);
    expect(sim.clicks).toBe(1);
    expect(sim.userMessagesAdded).toBe(1);
    expect(win.document.documentElement.hasAttribute(ACTIVE_MARKER_ATTRIBUTE)).toBe(false);
    expect(activeWaits()).toBe(0);
  });

  it('fil long (60 échanges) et réponse lente : la réponse capturée est la nouvelle', async () => {
    const { controller, nextMessage } = setup({ chunks: 8, chunkDelayMs: 40 }, 'thread-ready.html', (win) => addMessages(win, 60));
    expect(await controller.start(options())).toMatchObject({ status: 'waiting' });
    const message = await nextMessage;
    expect(message.reply.ok).toBe(true);
    if (message.reply.ok) expect(message.reply.summaryMarkdown).not.toContain('Réponse fictive');
  });

  it('pas de capture avant la fin de génération (AC-03) : message envoyé seulement après stabilité', async () => {
    const { controller, messages, nextMessage } = setup({ chunks: 5, chunkDelayMs: 50 });
    await controller.start(options());
    await new Promise((r) => setTimeout(r, 120));
    expect(messages).toHaveLength(0);
    await nextMessage;
    expect(messages).toHaveLength(1);
  });

  it('ancien résumé ressemblant dans le fil : jamais capturé (OLD_REPLY évité)', async () => {
    const { controller, nextMessage } = setup({}, 'thread-ready.html', (win) => addOldClosingExchange(win, PROMPT));
    await controller.start(options());
    const message = await nextMessage;
    expect(message.reply.ok).toBe(true);
    if (message.reply.ok) {
      expect(message.reply.summaryMarkdown).toContain('Script de test fictif');
      expect(message.reply.summaryMarkdown).not.toContain('ANCIEN résumé');
    }
  });

  it('bouton stop pressé tôt → réponse incomplète → INVALID_REPLY, rien de faux', async () => {
    const { controller, nextMessage } = setup({ chunks: 6, stopAfterChunks: 2 });
    await controller.start(options());
    const message = await nextMessage;
    expect(message.reply).toMatchObject({ ok: false, code: 'INVALID_REPLY' });
  });

  it('génération sans fin → REPLY_TIMEOUT, ressources nettoyées', async () => {
    const { controller, nextMessage, sim } = setup({ neverFinish: true, chunks: 2 });
    await controller.start(options({ timeoutMs: 300 }));
    const message = await nextMessage;
    expect(message.reply).toMatchObject({ ok: false, code: 'REPLY_TIMEOUT' });
    expect(sim.clicks).toBe(1);
    expect(activeWaits()).toBe(0);
  });

  it('refus du modèle → INVALID_REPLY', async () => {
    const { controller, nextMessage } = setup({ replyHtml: '<p>Je ne peux pas t’aider avec cette demande.</p>' });
    await controller.start(options());
    expect((await nextMessage).reply).toMatchObject({ ok: false, code: 'INVALID_REPLY' });
  });

  it('réponse sans marqueur → INVALID_REPLY', async () => {
    const { controller, nextMessage } = setup({ replyHtml: '<h1>Résumé</h1><h2>Objectif</h2><p>' + 'Texte. '.repeat(40) + '</p>' });
    await controller.start(options());
    expect((await nextMessage).reply).toMatchObject({ ok: false, code: 'INVALID_REPLY' });
  });

  it('navigation vers un autre fil pendant l’attente → THREAD_CHANGED', async () => {
    const { controller, nextMessage, sim } = setup({ chunks: 6, chunkDelayMs: 60 });
    await controller.start(options());
    sim.setUrl('https://claude.ai/chat/11111111-2222-4333-8444-555555555555');
    expect((await nextMessage).reply).toMatchObject({ ok: false, code: 'THREAD_CHANGED' });
    expect(activeWaits()).toBe(0);
  });

  it('annulation par l’utilisateur → CANCELLED (le prompt reste dans le fil)', async () => {
    const { controller, nextMessage } = setup({ neverFinish: true });
    await controller.start(options());
    controller.cancel();
    expect((await nextMessage).reply).toMatchObject({ ok: false, code: 'CANCELLED' });
    expect(activeWaits()).toBe(0);
  });
});

describe('soumission incertaine (T074) et double appui (T073, AC-10)', () => {
  it('clic ignoré par le site : texte encore dans le champ → NOT_SUBMITTED, notre texte retiré, un seul clic', async () => {
    const { controller, sim, win } = setup({ ignoreClick: true });
    const result = await controller.start(options());
    expect(result).toMatchObject({ status: 'failed', code: 'NOT_SUBMITTED', promptMayBeSent: false });
    expect(sim.clicks).toBe(1);
    expect((win.document.querySelector('div.ProseMirror')?.textContent ?? '').trim()).toBe('');
  });

  it('champ vidé mais aucun message visible → SUBMISSION_UNCERTAIN, aucun renvoi', async () => {
    const { controller, sim } = setup({ swallowMessage: true });
    const result = await controller.start(options());
    expect(result).toMatchObject({ status: 'failed', code: 'SUBMISSION_UNCERTAIN', promptMayBeSent: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(sim.clicks).toBe(1);
  });

  it('message affiché différent du prompt → SUBMISSION_UNCERTAIN (jamais supposé passé)', async () => {
    const { controller } = setup({ echoOverride: 'autre texte' });
    expect(await controller.start(options())).toMatchObject({ status: 'failed', code: 'SUBMISSION_UNCERTAIN' });
  });

  it('double appui pendant l’attente → busy, un seul clic, un seul message', async () => {
    const { controller, sim, nextMessage } = setup({ chunks: 4, chunkDelayMs: 30 });
    const first = controller.start(options());
    const second = await controller.start(options({ token: 'tok-2' }));
    expect(second).toEqual({ v: 1, status: 'busy' });
    expect(await first).toMatchObject({ status: 'waiting' });
    expect(await controller.start(options({ token: 'tok-3' }))).toEqual({ v: 1, status: 'busy' });
    await nextMessage;
    expect(sim.clicks).toBe(1);
    expect(sim.userMessagesAdded).toBe(1);
  });

  it('réinjection (nouveau contrôleur, marqueur présent sur <html>) → busy, aucun envoi', async () => {
    const { win, sim } = setup({ neverFinish: true });
    const a = createChatController(win as unknown as ChatWindow, () => undefined);
    await a.start(options());
    const b = createChatController(win as unknown as ChatWindow, () => undefined);
    expect(await b.start(options({ token: 'tok-9' }))).toEqual({ v: 1, status: 'busy' });
    expect(sim.clicks).toBe(1);
    a.cancel();
  });
});

describe('reprise (T084, AC-06) : aucun envoi', () => {
  it('prompt déjà présent + réponse terminée → reply immédiat, zéro clic', async () => {
    const { controller, sim } = setup({}, 'thread-ready.html', (win) => {
      addOldClosingExchange(win, PROMPT);
    });
    const result = await controller.start(options({ mode: 'recover' }));
    expect(result.status).toBe('reply');
    if (result.status === 'reply') expect(result.reply.ok).toBe(true);
    expect(sim.clicks).toBe(0);
  });

  it('prompt absent du fil → NOT_SUBMITTED, zéro clic', async () => {
    const { controller, sim } = setup();
    expect(await controller.start(options({ mode: 'recover' }))).toMatchObject({ status: 'failed', code: 'NOT_SUBMITTED', promptMayBeSent: false });
    expect(sim.clicks).toBe(0);
  });

  it('prompt présent, génération encore en cours → attente sans envoi', async () => {
    const env = setup({ chunks: 6, chunkDelayMs: 40 });
    await env.controller.start(options());
    // L'opération d'origine est perdue (ex. background redémarré) : nouveau contrôleur en reprise.
    env.controller.cancel();
    await env.nextMessage;
    const again: ChatResultMessage[] = [];
    const recover = createChatController(env.win as unknown as ChatWindow, (m) => again.push(m));
    const result = await recover.start(options({ mode: 'recover', token: 'tok-r' }));
    expect(['waiting', 'reply']).toContain(result.status);
    for (let i = 0; i < 100 && result.status === 'waiting' && again.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    const reply = result.status === 'reply' ? result.reply : again[0]?.reply;
    expect(reply?.ok).toBe(true);
    expect(env.sim.clicks).toBe(1);
  });
});
