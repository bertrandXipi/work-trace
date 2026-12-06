/**
 * Contrôleur de chat injecté à la demande (design §5), T067–T079.
 *
 *   PRECHECK → SUBMITTING_PROMPT → (identification) → WAITING_FOR_NEW_REPLY
 *   → VALIDATING_SUMMARY → résultat au background.
 *
 * Il vit dans le monde isolé de l'extension, dans l'onglet ciblé, et disparaît
 * avec lui. Invariants :
 *  - au plus UNE soumission par opération ; un marqueur sur `<html>` et l'état
 *    du contrôleur empêchent toute resoumission, même si le script est
 *    réinjecté (double appui, background réveillé) ;
 *  - mode `recover` : n'envoie JAMAIS rien, retrouve la réponse au prompt déjà
 *    présent dans le fil ;
 *  - aucun chemin d'erreur ne renvoie le prompt ;
 *  - observer et timers nettoyés dans tous les cas (dom-wait).
 */

import { validateClosingSummary, type ErrorCode } from '@work-trace/shared';
import { adapterById } from './chat-adapters/registry.js';
import type { ChatAdapter, ReplyRef, Submission } from './chat-adapters/adapter-interface.js';
import { CHAT_PROTOCOL_VERSION, CHAT_RESULT_MESSAGE_TYPE, type ChatMetrics, type ChatReply, type ChatResultMessage, type ChatStartOptions, type ChatStartResult } from './chat-protocol.js';

export const ACTIVE_MARKER_ATTRIBUTE = 'data-work-trace-chat';

export interface ChatWindow {
  readonly document: Document;
  readonly location: { readonly href: string };
}

export type SendToBackground = (message: ChatResultMessage) => unknown;

export interface ChatController {
  start(options: ChatStartOptions): Promise<ChatStartResult>;
  /** Annule l'attente en cours (le prompt éventuellement envoyé reste dans le fil). */
  cancel(): void;
  readonly busy: boolean;
}

function failed(code: ErrorCode, promptMayBeSent: boolean, detail?: string): ChatStartResult {
  return detail === undefined ? { v: CHAT_PROTOCOL_VERSION, status: 'failed', code, promptMayBeSent } : { v: CHAT_PROTOCOL_VERSION, status: 'failed', code, promptMayBeSent, detail };
}

export function createChatController(win: ChatWindow, send: SendToBackground): ChatController {
  let busy = false;
  let abort: AbortController | null = null;
  const doc = win.document;
  const root = doc.documentElement;

  function finalize(adapter: ChatAdapter, reply: ReplyRef, options: ChatStartOptions, threadId: string, metrics: Omit<ChatMetrics, 'replyChars'>): ChatReply {
    const extracted = adapter.extractReply(reply, options.maxBytes);
    if (!extracted.ok) return { ok: false, code: extracted.code, metrics };
    const check = validateClosingSummary(extracted.value, { maxBytes: options.maxBytes });
    if (!check.valid || check.normalizedMarkdown === null) return { ok: false, code: 'INVALID_REPLY', reasons: check.reasons, metrics: { ...metrics, replyChars: extracted.value.length } };
    return { ok: true, summaryMarkdown: check.normalizedMarkdown, url: win.location.href, title: (doc.title ?? '').trim(), threadId, metrics: { ...metrics, replyChars: check.normalizedMarkdown.length } };
  }

  function release(token: string): void {
    busy = false;
    abort = null;
    if (root.getAttribute(ACTIVE_MARKER_ATTRIBUTE) === token) root.removeAttribute(ACTIVE_MARKER_ATTRIBUTE);
  }

  /** Phase longue : attente de la réponse puis message au background. */
  function waitInBackground(adapter: ChatAdapter, submission: Submission, options: ChatStartOptions, t0: { precheckMs: number; submitMs: number }): void {
    const controller = new AbortController();
    abort = controller;
    const started = Date.now();
    void adapter
      .waitForReply(doc, submission, { timeoutMs: options.timeoutMs, stabilityMs: options.stabilityMs, pollMs: options.pollMs }, controller.signal, () => win.location.href)
      .then((waited): ChatReply => {
        const metrics = { ...t0, waitMs: Date.now() - started };
        if (!waited.ok) return { ok: false, code: waited.code, metrics };
        return finalize(adapter, waited.value, options, submission.snapshot.thread.threadId, metrics);
      })
      .catch((): ChatReply => ({ ok: false, code: 'INVALID_REPLY' }))
      .then((reply) => {
        release(options.token);
        try {
          void Promise.resolve(send({ type: CHAT_RESULT_MESSAGE_TYPE, v: CHAT_PROTOCOL_VERSION, token: options.token, reply })).catch(() => undefined);
        } catch {
          // Background injoignable : l'utilisateur relancera en mode reprise.
        }
      });
  }

  async function startSend(adapter: ChatAdapter, options: ChatStartOptions): Promise<ChatStartResult> {
    const t = Date.now();
    const snapshot = adapter.preflight(doc, win.location.href);
    if (!snapshot.ok) return failed(snapshot.code, false, snapshot.detail);
    const precheckMs = Date.now() - t;

    const t1 = Date.now();
    const submitted = await adapter.submitPrompt(doc, options.prompt);
    if (!submitted.ok) return failed(submitted.code, false, submitted.detail);
    // À partir d'ici le prompt a pu partir : plus AUCUNE resoumission possible.
    const identify = new AbortController();
    abort = identify;
    const submission = await adapter.identifySubmission(doc, snapshot.value, options.prompt, options.submissionConfirmMs, identify.signal);
    if (!submission.ok) return failed(submission.code, submission.code !== 'NOT_SUBMITTED', submission.detail);
    const submitMs = Date.now() - t1;
    waitInBackground(adapter, submission.value, options, { precheckMs, submitMs });
    return { v: CHAT_PROTOCOL_VERSION, status: 'waiting', threadId: snapshot.value.thread.threadId, url: win.location.href };
  }

  function startRecover(adapter: ChatAdapter, options: ChatStartOptions): ChatStartResult {
    // Reprise : lecture seule. Un brouillon ou une génération n'empêchent pas de LIRE ; le fil doit être identifiable.
    const thread = adapter.threadOf(win.location.href);
    if (thread === null) return failed('THREAD_UNIDENTIFIED', true);
    const probe = adapter.probe(doc);
    if (!probe.ok) return failed(probe.code, true, probe.detail);
    const found = adapter.findExistingPromptReply(doc, options.prompt);
    if (!found.ok) return failed('NOT_SUBMITTED', false, 'prompt_not_found');
    if (found.value.generating || found.value.reply === null) {
      const submission: Submission = { snapshot: { thread, userCount: 0, assistantCount: 0, knownMessages: new Set<Element>() }, userMessage: found.value.userMessage, submittedAt: Date.now() };
      waitInBackground(adapter, submission, options, { precheckMs: 0, submitMs: 0 });
      return { v: CHAT_PROTOCOL_VERSION, status: 'waiting', threadId: thread.threadId, url: win.location.href };
    }
    const reply = finalize(adapter, found.value.reply, options, thread.threadId, { precheckMs: 0, submitMs: 0, waitMs: 0 });
    return { v: CHAT_PROTOCOL_VERSION, status: 'reply', reply };
  }

  return {
    get busy() {
      return busy;
    },
    cancel() {
      abort?.abort();
    },
    async start(options: ChatStartOptions): Promise<ChatStartResult> {
      if (options.v !== CHAT_PROTOCOL_VERSION) return failed('INVALID_REQUEST', false, 'version');
      // Opération déjà en cours dans cet onglet (double appui, réinjection) : on ne fait RIEN.
      if (busy || root.hasAttribute(ACTIVE_MARKER_ATTRIBUTE)) return { v: CHAT_PROTOCOL_VERSION, status: 'busy' };
      const adapter = adapterById(options.adapterId, win.location.href);
      if (adapter === null) return failed('UNSUPPORTED_SITE', false);
      busy = true;
      root.setAttribute(ACTIVE_MARKER_ATTRIBUTE, options.token);
      let result: ChatStartResult;
      try {
        result = options.mode === 'recover' ? startRecover(adapter, options) : await startSend(adapter, options);
      } catch {
        result = failed('SUBMISSION_UNCERTAIN', options.mode === 'send');
      }
      if (result.status !== 'waiting') release(options.token);
      return result;
    },
  };
}

/** Point d'entrée du bundle injecté : un seul contrôleur par document. */
export function installChatController(win: ChatWindow & Record<string, unknown>, send: SendToBackground): ChatController {
  const existing = win['__workTraceChat'] as ChatController | undefined;
  if (existing !== undefined) return existing;
  const controller = createChatController(win, send);
  win['__workTraceChat'] = controller;
  return controller;
}
