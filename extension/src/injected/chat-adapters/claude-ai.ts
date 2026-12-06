/**
 * Adaptateur claude.ai — `claude-ai-v1` (T066–T079).
 *
 * ⚠️ NON VALIDÉ SUR L'INTERFACE RÉELLE (`validated: false`). Les sélecteurs
 * ci-dessous sont des HYPOTHÈSES de structure DOM, développées et testées sur
 * des fixtures (tests/fixtures/claude-ai/). Tant que la checklist de
 * docs/adapter-claude-ai.md n'a pas été déroulée par l'utilisateur sur le vrai
 * site (T017/T018/T083), l'adaptateur n'est activé que par réglage explicite
 * (`adapterOverrides['claude-ai-v1'] = 'enabled'`). Toute structure absente
 * désactive l'automatisation (ADAPTER_BROKEN) : pas d'envoi à l'aveugle.
 *
 * Aucune API privée du service n'est utilisée ; aucune protection du site
 * n'est contournée : saisie par `execCommand('insertText')` (voie standard
 * d'édition) avec repli sur une mutation DOM + événement `input`, puis UN
 * clic sur le bouton d'envoi du site.
 */

import { renderToMarkdown, normalize, TooLarge, newState } from '../dom-markdown.js';
import { blockText, normalizeMessageText, type AdapterResult, type ChatAdapter, type ReplyRef, type Submission, type ThreadRef, type ThreadSnapshot, type WaitOptions } from './adapter-interface.js';
import { sleep, waitFor, type Check } from './dom-wait.js';

/** Sélecteurs supposés (à confirmer : docs/adapter-claude-ai.md). */
export const CLAUDE_SELECTORS = Object.freeze({
  composer: 'div.ProseMirror[contenteditable="true"]',
  sendButton: 'button[aria-label="Send message"], button[aria-label="Envoyer le message"]',
  stopButton: 'button[aria-label="Stop response"], button[aria-label="Arrêter la réponse"]',
  userMessage: '[data-testid="user-message"]',
  /** Conteneur d'une réponse assistant ; `data-is-streaming="true"` pendant la génération. */
  assistantMessage: 'div[data-is-streaming]',
  assistantContent: '.font-claude-message',
  messagesRoot: 'main',
});

const HOSTS = new Set(['claude.ai']);
const THREAD_PATH = /^\/chat\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;
const SEND_ENABLE_WAIT_MS = 1_500;

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function threadFromUrl(url: string): ThreadRef | null {
  const parsed = parseUrl(url);
  if (parsed === null || parsed.protocol !== 'https:' || !HOSTS.has(parsed.hostname)) return null;
  const m = THREAD_PATH.exec(parsed.pathname);
  return m === null ? null : { threadId: (m[1] as string).toLowerCase(), url: `https://claude.ai/chat/${(m[1] as string).toLowerCase()}` };
}

/** Copie par index : l'itérateur de NodeList peut être refusé par Xray dans un script d'extension. */
function all(doc: Document | Element, selector: string): Element[] {
  const list = doc.querySelectorAll(selector);
  const out: Element[] = [];
  for (let i = 0; i < list.length; i++) {
    const el = list.item(i);
    if (el !== null) out.push(el);
  }
  return out;
}

function isDisabled(button: Element): boolean {
  return button.hasAttribute('disabled') || button.getAttribute('aria-disabled') === 'true';
}

function composerText(composer: Element): string {
  return normalizeMessageText(blockText(composer));
}

function follows(reference: Element, candidate: Element): boolean {
  return (reference.compareDocumentPosition(candidate) & 4) !== 0; // DOCUMENT_POSITION_FOLLOWING
}

function isGenerating(doc: Document): boolean {
  return doc.querySelector(CLAUDE_SELECTORS.stopButton) !== null || all(doc, CLAUDE_SELECTORS.assistantMessage).some((el) => el.getAttribute('data-is-streaming') === 'true');
}

/** Correspondance message affiché ↔ prompt envoyé (texte normalisé identique). */
function matchesPrompt(message: Element, prompt: string): boolean {
  return normalizeMessageText(blockText(message)) === normalizeMessageText(prompt);
}

function firstAssistantAfter(doc: Document, user: Element, exclude: ReadonlySet<Element>): Element | null {
  return all(doc, CLAUDE_SELECTORS.assistantMessage).find((el) => !exclude.has(el) && follows(user, el)) ?? null;
}

function clearComposer(composer: Element): void {
  const doc = composer.ownerDocument;
  composer.replaceChildren(doc.createElement('p'));
  composer.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('input', { bubbles: true }));
}

function insertText(composer: HTMLElement, text: string): boolean {
  const doc = composer.ownerDocument;
  composer.focus();
  let inserted: boolean;
  try {
    inserted = doc.execCommand('insertText', false, text);
  } catch {
    inserted = false;
  }
  if (inserted && composerText(composer) === normalizeMessageText(text)) return true;
  if (composerText(composer) !== '') return composerText(composer) === normalizeMessageText(text);
  // Repli : paragraphes + événement input (ProseMirror relit le DOM modifié).
  const paragraphs = text.split('\n').map((line) => {
    const p = doc.createElement('p');
    if (line === '') p.appendChild(doc.createElement('br'));
    else p.textContent = line;
    return p;
  });
  composer.replaceChildren(...paragraphs);
  const W = doc.defaultView as unknown as typeof globalThis;
  const event = typeof W.InputEvent === 'function' ? new W.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }) : new W.Event('input', { bubbles: true });
  composer.dispatchEvent(event);
  return composerText(composer) === normalizeMessageText(text);
}

export const claudeAiAdapter: ChatAdapter = Object.freeze({
  id: 'claude-ai-v1',
  siteId: 'claude-ai',
  version: 1,
  validated: false,

  canHandle(url: string): boolean {
    const parsed = parseUrl(url);
    return parsed !== null && parsed.protocol === 'https:' && HOSTS.has(parsed.hostname);
  },

  threadOf(url: string): ThreadRef | null {
    return threadFromUrl(url);
  },

  probe(doc: Document): AdapterResult<true> {
    if (doc.querySelector(CLAUDE_SELECTORS.composer) === null) return { ok: false, code: 'ADAPTER_BROKEN', detail: 'composer' };
    if (doc.querySelector(CLAUDE_SELECTORS.userMessage) === null) return { ok: false, code: 'ADAPTER_BROKEN', detail: 'user_message' };
    if (doc.querySelector(CLAUDE_SELECTORS.assistantMessage) === null) return { ok: false, code: 'ADAPTER_BROKEN', detail: 'assistant_message' };
    return { ok: true, value: true };
  },

  preflight(doc: Document, url: string): AdapterResult<ThreadSnapshot> {
    const thread = threadFromUrl(url);
    if (thread === null) return { ok: false, code: 'THREAD_UNIDENTIFIED' };
    const probe = this.probe(doc);
    if (!probe.ok) return probe;
    const composer = doc.querySelector(CLAUDE_SELECTORS.composer) as Element;
    // Brouillon : on ne touche à rien.
    if (composerText(composer) !== '' || composer.querySelector('img, [data-attachment]') !== null) return { ok: false, code: 'DRAFT_PRESENT' };
    if (isGenerating(doc)) return { ok: false, code: 'GENERATION_ACTIVE' };
    const users = all(doc, CLAUDE_SELECTORS.userMessage);
    const assistants = all(doc, CLAUDE_SELECTORS.assistantMessage);
    return { ok: true, value: { thread, userCount: users.length, assistantCount: assistants.length, knownMessages: new Set([...users, ...assistants]) } };
  },

  async submitPrompt(doc: Document, text: string): Promise<AdapterResult<true>> {
    const composer = doc.querySelector(CLAUDE_SELECTORS.composer) as HTMLElement | null;
    if (composer === null) return { ok: false, code: 'ADAPTER_BROKEN', detail: 'composer' };
    if (composerText(composer) !== '') return { ok: false, code: 'DRAFT_PRESENT' };
    if (!insertText(composer, text)) {
      if (composerText(composer) !== '') clearComposer(composer);
      return { ok: false, code: 'NOT_SUBMITTED', detail: 'insert' };
    }
    // Le bouton d'envoi doit devenir actif (le site a pris en compte la saisie).
    let button: Element | null;
    const deadline = Date.now() + SEND_ENABLE_WAIT_MS;
    for (;;) {
      button = doc.querySelector(CLAUDE_SELECTORS.sendButton);
      if (button !== null && !isDisabled(button)) break;
      if (Date.now() > deadline) {
        clearComposer(composer);
        return { ok: false, code: 'NOT_SUBMITTED', detail: 'send_disabled' };
      }
      await sleep(50);
    }
    // UN seul clic : aucune relance, quel que soit le résultat.
    (button as HTMLElement).click();
    return { ok: true, value: true };
  },

  identifySubmission(doc: Document, snapshot: ThreadSnapshot, text: string, timeoutMs: number, signal: AbortSignal): Promise<AdapterResult<Submission>> {
    const root = doc.querySelector(CLAUDE_SELECTORS.messagesRoot) ?? doc.body;
    return waitFor<AdapterResult<Submission>>({
      root,
      timeoutMs,
      pollMs: 100,
      signal,
      check: () => {
        const fresh = all(doc, CLAUDE_SELECTORS.userMessage).filter((el) => !snapshot.knownMessages.has(el));
        const match = fresh.find((el) => matchesPrompt(el, text));
        return match === undefined ? { done: false } : { done: true, value: { ok: true, value: { snapshot, userMessage: match, submittedAt: Date.now() } } };
      },
      onTimeout: () => {
        const composer = doc.querySelector(CLAUDE_SELECTORS.composer);
        // Texte toujours dans le champ : rien n'est parti (on retire NOTRE texte).
        if (composer !== null && composerText(composer) === normalizeMessageText(text)) {
          clearComposer(composer);
          return { ok: false, code: 'NOT_SUBMITTED', detail: 'still_in_composer' };
        }
        return { ok: false, code: 'SUBMISSION_UNCERTAIN' };
      },
      onAbort: () => ({ ok: false, code: 'SUBMISSION_UNCERTAIN', detail: 'aborted' }),
    });
  },

  waitForReply(doc: Document, submission: Submission, options: WaitOptions, signal: AbortSignal, currentUrl: () => string): Promise<AdapterResult<ReplyRef>> {
    const root = doc.querySelector(CLAUDE_SELECTORS.messagesRoot) ?? doc.body;
    let lastText: string | null = null;
    let stableSince = 0;
    return waitFor<AdapterResult<ReplyRef>>({
      root,
      timeoutMs: options.timeoutMs,
      pollMs: options.pollMs,
      signal,
      check: (): Check<AdapterResult<ReplyRef>> => {
        if (!this.verifyThread(currentUrl(), submission.snapshot.thread)) return { done: true, value: { ok: false, code: 'THREAD_CHANGED' } };
        if (!submission.userMessage.isConnected) return { done: true, value: { ok: false, code: 'THREAD_CHANGED', detail: 'prompt_message_gone' } };
        const reply = firstAssistantAfter(doc, submission.userMessage, submission.snapshot.knownMessages);
        if (reply === null) return { done: false };
        const text = normalizeMessageText(reply.textContent ?? '');
        const now = Date.now();
        if (text !== lastText) {
          lastText = text;
          stableSince = now;
        }
        const finished = reply.getAttribute('data-is-streaming') === 'false' && doc.querySelector(CLAUDE_SELECTORS.stopButton) === null;
        if (!finished || text === '') return { done: false };
        return now - stableSince >= options.stabilityMs ? { done: true, value: { ok: true, value: { element: reply } } } : { done: false };
      },
      onTimeout: () => ({ ok: false, code: 'REPLY_TIMEOUT' }),
      onAbort: () => ({ ok: false, code: 'CANCELLED' }),
    });
  },

  extractReply(reply: ReplyRef, maxBytes: number): AdapterResult<string> {
    const content = reply.element.querySelector(CLAUDE_SELECTORS.assistantContent) ?? reply.element;
    let markdown: string;
    try {
      markdown = normalize(renderToMarkdown(content, { mode: 'selection', maxChars: maxBytes, overflow: 'throw' }, newState()));
    } catch (error) {
      if (error instanceof TooLarge) return { ok: false, code: 'PAYLOAD_TOO_LARGE' };
      throw error;
    }
    return markdown === '' ? { ok: false, code: 'INVALID_REPLY', detail: 'empty' } : { ok: true, value: markdown };
  },

  verifyThread(url: string, thread: ThreadRef): boolean {
    const current = threadFromUrl(url);
    return current !== null && current.threadId === thread.threadId;
  },

  findExistingPromptReply(doc: Document, text: string) {
    const users = all(doc, CLAUDE_SELECTORS.userMessage).filter((el) => matchesPrompt(el, text));
    const userMessage = users.at(-1);
    if (userMessage === undefined) return { ok: false, code: 'NOT_SUBMITTED', detail: 'prompt_not_found' } as const;
    const reply = firstAssistantAfter(doc, userMessage, new Set());
    const generating = isGenerating(doc) || reply?.getAttribute('data-is-streaming') === 'true';
    return { ok: true, value: { userMessage, reply: reply === null ? null : { element: reply }, generating } } as const;
  },
} satisfies ChatAdapter & ThisType<ChatAdapter>);

export { threadFromUrl as claudeThreadFromUrl };
