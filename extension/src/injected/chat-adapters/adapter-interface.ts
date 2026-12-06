/**
 * Interface d'un adaptateur de service de chat IA (T064).
 *
 * Un adaptateur ne fait QUE lire/agir sur le DOM de l'onglet où il est
 * injecté, sur demande explicite. Il ne décide pas de la sauvegarde ni de la
 * fermeture. Toutes les méthodes renvoient des résultats discriminés : aucune
 * exception n'est utilisée pour le flux normal.
 *
 * Règles de sûreté communes :
 *  - `preflight` ne modifie jamais le DOM (un brouillon n'est jamais touché) ;
 *  - `submitPrompt` est le SEUL point qui insère du texte et déclenche un
 *    envoi, et il ne le fait qu'une fois par appel ;
 *  - la réponse capturée est la NOUVELLE réponse assistant qui suit le
 *    message utilisateur du prompt, jamais « la dernière de la page ».
 */

import type { ErrorCode } from '@work-trace/shared';

export type AdapterResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: ErrorCode; readonly detail?: string };

/** Identité locale du fil (ex. UUID de conversation extrait de l'URL). */
export interface ThreadRef {
  readonly threadId: string;
  readonly url: string;
}

/** État observé avant envoi, pour reconnaître ensuite les NOUVEAUX messages. */
export interface ThreadSnapshot {
  readonly thread: ThreadRef;
  readonly userCount: number;
  readonly assistantCount: number;
  /** Nœuds de messages existants (identité DOM) : rien de ceci ne peut être « la nouvelle réponse ». */
  readonly knownMessages: ReadonlySet<Element>;
}

export interface Submission {
  readonly snapshot: ThreadSnapshot;
  /** Message utilisateur correspondant au prompt envoyé. */
  readonly userMessage: Element;
  readonly submittedAt: number;
}

export interface WaitOptions {
  readonly timeoutMs: number;
  readonly stabilityMs: number;
  /** Intervalle de contrôle en plus du MutationObserver (stabilité, navigation). */
  readonly pollMs: number;
}

export interface ReplyRef {
  readonly element: Element;
}

export interface ChatAdapter {
  /** Format `<site>-v<n>` (= `siteAdapter` du protocole). */
  readonly id: string;
  readonly siteId: string;
  readonly version: number;
  /** Vrai seulement après validation end-to-end sur l'interface réelle. */
  readonly validated: boolean;
  canHandle(url: string): boolean;
  /** Identité du fil déduite de l'URL, ou null (nouvelle conversation, page de connexion…). */
  threadOf(url: string): ThreadRef | null;
  /** Sonde de structure : les éléments attendus existent-ils ? (DOM changé → ADAPTER_BROKEN). */
  probe(doc: Document): AdapterResult<true>;
  /** Contrôles sans effet de bord : fil identifiable, champ vide, pas de génération. */
  preflight(doc: Document, url: string): AdapterResult<ThreadSnapshot>;
  /** Insère le texte (vérifié tel quel) puis déclenche UN envoi. */
  submitPrompt(doc: Document, text: string): Promise<AdapterResult<true>>;
  /** Attend l'apparition du nouveau message utilisateur égal au prompt. */
  identifySubmission(doc: Document, snapshot: ThreadSnapshot, text: string, timeoutMs: number, signal: AbortSignal): Promise<AdapterResult<Submission>>;
  /** Attend la fin de la NOUVELLE réponse assistant après ce message. */
  waitForReply(doc: Document, submission: Submission, options: WaitOptions, signal: AbortSignal, currentUrl: () => string): Promise<AdapterResult<ReplyRef>>;
  /** Markdown de la seule réponse (titres, listes, code, liens, ordre des blocs). */
  extractReply(reply: ReplyRef, maxBytes: number): AdapterResult<string>;
  /** Le fil courant est-il toujours celui de départ ? */
  verifyThread(url: string, thread: ThreadRef): boolean;
  /** Reprise : retrouve le DERNIER message utilisateur égal au prompt et sa réponse terminée éventuelle. */
  findExistingPromptReply(doc: Document, text: string): AdapterResult<{ readonly userMessage: Element; readonly reply: ReplyRef | null; readonly generating: boolean }>;
}

const BLOCK_TAGS = new Set(['p', 'div', 'li', 'ul', 'ol', 'pre', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'tr', 'table']);

/**
 * Texte d'un élément avec une séparation entre blocs (`textContent` colle
 * `<p>a</p><p>b</p>` en « ab »). Utilisé pour comparer champ, message et prompt.
 */
export function blockText(el: Element): string {
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      out += node.nodeValue ?? '';
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).localName.toLowerCase();
    if (tag === 'br') {
      out += '\n';
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    if (block) out += '\n';
    for (let c = node.firstChild; c !== null; c = c.nextSibling) walk(c);
    if (block) out += '\n';
  };
  walk(el);
  return out;
}

/** Normalise un texte de message pour comparer prompt envoyé et message affiché. */
export function normalizeMessageText(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}
