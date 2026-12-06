/**
 * Contrat background ↔ contrôleur de chat injecté (sans code exécutable).
 *
 * Phase courte (awaitée par `executeScript`) : précontrôles + envoi unique +
 * identification du message utilisateur → `ChatStartResult`.
 * Phase longue (dans l'onglet, le background peut dormir) : attente de la
 * nouvelle réponse → message `runtime.sendMessage(ChatResultMessage)` qui
 * réveille l'event page.
 */

import type { ErrorCode } from '@work-trace/shared';

export const CHAT_PROTOCOL_VERSION = 1;
export const CHAT_RESULT_MESSAGE_TYPE = 'work-trace/chat-result';
export const CHAT_CONTROLLER_GLOBAL = '__workTraceChat';

export interface ChatStartOptions {
  readonly v: typeof CHAT_PROTOCOL_VERSION;
  /** Jeton aléatoire liant le résultat à CETTE opération. */
  readonly token: string;
  readonly adapterId: string;
  readonly prompt: string;
  /** `send` : envoyer le prompt ; `recover` : ne JAMAIS envoyer, retrouver la réponse au prompt déjà présent. */
  readonly mode: 'send' | 'recover';
  readonly timeoutMs: number;
  readonly stabilityMs: number;
  readonly submissionConfirmMs: number;
  readonly pollMs: number;
  readonly maxBytes: number;
}

export interface ChatMetrics {
  readonly precheckMs: number;
  readonly submitMs: number;
  readonly waitMs: number;
  readonly replyChars: number;
}

export type ChatReply =
  | { readonly ok: true; readonly summaryMarkdown: string; readonly url: string; readonly title: string; readonly threadId: string; readonly metrics: ChatMetrics }
  | { readonly ok: false; readonly code: ErrorCode; readonly reasons?: readonly string[]; readonly metrics?: Partial<ChatMetrics> };

export type ChatStartResult =
  | { readonly v: typeof CHAT_PROTOCOL_VERSION; readonly status: 'waiting'; readonly threadId: string; readonly url: string }
  | { readonly v: typeof CHAT_PROTOCOL_VERSION; readonly status: 'reply'; readonly reply: ChatReply }
  | { readonly v: typeof CHAT_PROTOCOL_VERSION; readonly status: 'failed'; readonly code: ErrorCode; readonly promptMayBeSent: boolean; readonly detail?: string }
  | { readonly v: typeof CHAT_PROTOCOL_VERSION; readonly status: 'busy' };

export interface ChatResultMessage {
  readonly type: typeof CHAT_RESULT_MESSAGE_TYPE;
  readonly v: typeof CHAT_PROTOCOL_VERSION;
  readonly token: string;
  readonly reply: ChatReply;
}
