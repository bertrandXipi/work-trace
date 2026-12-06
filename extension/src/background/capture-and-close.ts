/**
 * `captureAndClose` : LA fonction métier, appelée par le raccourci comme par
 * le bouton (T011). Déroulé :
 *
 *   verrou onglet (synchrone) → cible figée → page injectable ? → exclusions
 *   → stratégie → extraction ponctuelle → requête (IDs figés, reprise
 *   éventuelle) → hôte natif avec retry idempotent → commit confirmé ?
 *   → garde de fermeture → `tabs.remove(tabId figé)`.
 *
 * Invariant : aucun chemin ne ferme un onglet sans réponse `saved` /
 * `already_saved` validée par `isCommitConfirmedFor`. Toute autre issue
 * laisse l'onglet ouvert. La fonction ne lève jamais : elle retourne un
 * résultat typé.
 */

import {
  DEFAULT_PARTIAL_PAGE_POLICY,
  ERROR_CATALOG,
  PARTIAL_PAGE_POLICIES,
  PROTOCOL_VERSION,
  type PartialPagePolicy,
  validateHostRequest,
  type ErrorCode,
  type SaveCaptureRequest,
} from '@work-trace/shared';
import type { ExtensionApi, MessageSender } from './browser-api.js';
import { adapterLookup, loadAdapterOverrides } from './chat-catalog.js';
import { createChatFlow, type ChatFlow, type ChatSettings } from './chat-flow.js';
import { closeIfStillSameTarget } from './close-guard.js';
import { clampNativeOptions, saveCapture, type NativeClientOptions } from './native-client.js';
import { findReusableRequest, forgetPending, rememberPending } from './pending.js';
import { checkInjectable, evaluateExclusion, loadExclusionPolicy } from './policy.js';
import { confirmPartialInTab, extractPageFromTab, extractSelectionFromTab, NO_CHAT_ADAPTER, route, type ChatAdapterLookup, type PageContent, type SELECTION_COMMAND } from './router.js';
import { OperationRegistry, type CaptureMode, type OperationPhase } from './state.js';
import { freezeTarget, type FrozenTarget } from './target.js';
import { STATUS_MESSAGES, StatusReporter, retryMessage } from '../ui/status.js';

const SELECTION_COMMAND_ID: typeof SELECTION_COMMAND = 'capture-selection-close';

export interface CaptureRequestInput {
  readonly tabId: number;
  readonly windowId: number;
  readonly mode: CaptureMode;
}

export type CaptureResult =
  | { readonly outcome: 'closed'; readonly status: 'saved' | 'already_saved'; readonly captureId: string; readonly commit: string; readonly relativePath: string }
  | { readonly outcome: 'saved_not_closed'; readonly reason: 'TAB_GONE' | 'TARGET_CHANGED' | 'CLOSE_FAILED'; readonly captureId: string; readonly commit: string; readonly relativePath: string }
  | { readonly outcome: 'unsupported_site'; readonly code: 'UNSUPPORTED_SITE'; readonly site: string; readonly suggestedCommand: typeof SELECTION_COMMAND }
  | { readonly outcome: 'already_running'; readonly phase: OperationPhase }
  | { readonly outcome: 'chat_waiting'; readonly captureId: string }
  | { readonly outcome: 'failed'; readonly code: ErrorCode; readonly hostStatus?: 'not_committed' | 'blocked' | 'error' };

/** Réglages utilisateur facultatifs dans `storage.local` (clé `nativeMessaging`). */
export const NATIVE_SETTINGS_STORAGE_KEY = 'nativeMessaging';

export interface CaptureServiceOptions {
  /** Impose les réglages du client natif (tests) ; sinon lus depuis storage.local. */
  readonly native?: Partial<NativeClientOptions>;
  readonly now?: () => Date;
  /** Impose la résolution des adaptateurs prêts (tests) ; sinon catalogue + `adapterOverrides`. */
  readonly chatAdapterFor?: ChatAdapterLookup;
  /** Réglages d'attente du chat (tests) ; sinon `storage.local.chatSettings` bornés. */
  readonly chat?: Partial<ChatSettings>;
}

/** Politique de capture partielle dans `storage.local` (`confirm` par défaut, jamais silencieuse). */
export const PARTIAL_POLICY_STORAGE_KEY = 'partialPagePolicy';

async function loadPartialPolicy(api: ExtensionApi): Promise<PartialPagePolicy> {
  try {
    const stored = (await api.storage.local.get(PARTIAL_POLICY_STORAGE_KEY))[PARTIAL_POLICY_STORAGE_KEY];
    if ((PARTIAL_PAGE_POLICIES as readonly unknown[]).includes(stored)) return stored as PartialPagePolicy;
  } catch {
    // Stockage illisible : politique par défaut (confirmation explicite).
  }
  return DEFAULT_PARTIAL_PAGE_POLICY;
}

export interface CaptureService {
  captureAndClose(input: CaptureRequestInput): Promise<CaptureResult>;
  /** Résultat du contrôleur de chat injecté (réveille l'event page). */
  handleRuntimeMessage(message: unknown, sender: MessageSender): Promise<CaptureResult | null>;
  readonly registry: OperationRegistry;
}

async function loadNativeOptions(api: ExtensionApi, forced: Partial<NativeClientOptions> | undefined): Promise<NativeClientOptions> {
  if (forced !== undefined) return clampNativeOptions(forced);
  try {
    const stored = (await api.storage.local.get(NATIVE_SETTINGS_STORAGE_KEY))[NATIVE_SETTINGS_STORAGE_KEY];
    if (typeof stored === 'object' && stored !== null) return clampNativeOptions(stored as Partial<NativeClientOptions>);
  } catch {
    // Stockage illisible : valeurs par défaut.
  }
  return clampNativeOptions({});
}

function buildSelectionRequest(target: FrozenTarget, markdown: string): SaveCaptureRequest | null {
  if (target.sanitizedUrl === null) return null;
  const request: SaveCaptureRequest = {
    protocolVersion: PROTOCOL_VERSION,
    requestId: target.requestId,
    operation: 'saveCapture',
    capture: {
      id: target.captureId,
      kind: 'selection',
      capturedAt: target.capturedAt,
      sourceTitle: target.title,
      sourceUrl: target.sanitizedUrl,
      userNote: null,
      quality: 'selection_only',
      contentMarkdown: markdown,
    },
  };
  // Défense en profondeur : l'extension n'envoie que des requêtes que l'hôte doit accepter.
  return validateHostRequest(request).ok ? request : null;
}

/** Capture de page web (T092) : aucun LLM, qualité `partial` seulement avec accord explicite. */
function buildPageRequest(target: FrozenTarget, page: PageContent, partialConfirmed: boolean): SaveCaptureRequest | null {
  if (target.sanitizedUrl === null) return null;
  const request: SaveCaptureRequest = {
    protocolVersion: PROTOCOL_VERSION,
    requestId: target.requestId,
    operation: 'saveCapture',
    capture: {
      id: target.captureId,
      kind: 'web_page',
      capturedAt: target.capturedAt,
      sourceTitle: target.title !== '' ? target.title : page.title.slice(0, 500),
      sourceUrl: target.sanitizedUrl,
      userNote: null,
      quality: page.truncated ? 'partial' : 'complete',
      truncated: page.truncated,
      partialConfirmed: page.truncated && partialConfirmed,
      lang: page.lang,
      contentMarkdown: page.markdown,
    },
  };
  return validateHostRequest(request).ok ? request : null;
}

/** Journal local des dernières opérations (diagnostic, options) : ni contenu, ni URL, seulement le domaine. */
export const LAST_OUTCOMES_STORAGE_KEY = 'lastOutcomes';
const MAX_OUTCOMES = 20;

export interface OutcomeRecord {
  readonly at: string;
  readonly mode: string;
  readonly site: string | null;
  readonly outcome: string;
  readonly code: string | null;
}

async function recordOutcome(api: ExtensionApi, input: CaptureRequestInput, result: CaptureResult, at: Date): Promise<void> {
  try {
    let site: string | null = null;
    try {
      const tab = await api.tabs.get(input.tabId);
      site = typeof tab.url === 'string' ? new URL(tab.url).hostname || null : null;
    } catch {
      site = null;
    }
    const code = result.outcome === 'failed' || result.outcome === 'unsupported_site' ? result.code : result.outcome === 'saved_not_closed' ? result.reason : null;
    const stored = (await api.storage.local.get(LAST_OUTCOMES_STORAGE_KEY))[LAST_OUTCOMES_STORAGE_KEY];
    const list = Array.isArray(stored) ? stored.slice(-(MAX_OUTCOMES - 1)) : [];
    list.push({ at: at.toISOString(), mode: input.mode, site, outcome: result.outcome, code } satisfies OutcomeRecord);
    await api.storage.local.set({ [LAST_OUTCOMES_STORAGE_KEY]: list });
  } catch {
    // diagnostic facultatif
  }
}

export function createCaptureService(api: ExtensionApi, options: CaptureServiceOptions = {}): CaptureService {
  const registry = new OperationRegistry();
  const status = new StatusReporter(api);
  const now = options.now ?? (() => new Date());

  async function fail(tabId: number, code: ErrorCode, hostStatus?: 'not_committed' | 'blocked' | 'error'): Promise<CaptureResult> {
    await status.error(tabId, code);
    return hostStatus === undefined ? { outcome: 'failed', code } : { outcome: 'failed', code, hostStatus };
  }

  async function run(input: CaptureRequestInput, setPhase: (phase: OperationPhase) => void): Promise<CaptureResult> {
    const { tabId } = input;
    await status.badge(tabId, 'checking');

    // 1. Cible figée : on relit l'onglet désigné par l'événement, jamais « l'onglet actif ».
    let tab;
    try {
      tab = await api.tabs.get(tabId);
    } catch {
      return fail(tabId, 'NOT_INJECTABLE');
    }
    if (tab.windowId !== input.windowId) return fail(tabId, 'THREAD_CHANGED');
    const target = freezeTarget({ tab, mode: input.mode, now: now() });
    if (target === null) return fail(tabId, 'NOT_INJECTABLE');

    // 2. Page injectable (sans appel à executeScript pour les pages internes/protégées).
    if (!checkInjectable(target.rawUrl).injectable || target.sanitizedUrl === null) return fail(tabId, 'NOT_INJECTABLE');

    // 3. Exclusions AVANT toute injection (T027).
    const policy = await loadExclusionPolicy(api.storage.local);
    if (!policy.ok) return fail(tabId, 'CONFIG_INVALID');
    if (evaluateExclusion(target.rawUrl, policy.policy).excluded) return fail(tabId, 'EXCLUDED');

    // 4. Stratégie (T087).
    const decision = route(target, options.chatAdapterFor ?? (target.mode === 'main' ? adapterLookup(await loadAdapterOverrides(api.storage.local)) : NO_CHAT_ADAPTER));
    if (decision.kind === 'chat') return chat.start(target, decision.adapterId, setPhase);
    if (decision.kind === 'chat_unsupported') {
      // Chat connu : jamais traité comme une page. Sans adaptateur prêt → arrêt sûr.
      await status.badge(tabId, 'info');
      await status.notify(tabId, STATUS_MESSAGES.chatUnsupported);
      return { outcome: 'unsupported_site', code: 'UNSUPPORTED_SITE', site: decision.site.id, suggestedCommand: SELECTION_COMMAND_ID };
    }

    // 5. Extraction ponctuelle dans l'onglet figé uniquement.
    setPhase('capturing');
    await status.phase(tabId, 'capturing');
    let content: string;
    let request: SaveCaptureRequest | null;
    let reused: SaveCaptureRequest | undefined;
    if (decision.kind === 'selection') {
      const extraction = await extractSelectionFromTab(api, target);
      if (!extraction.ok) return fail(tabId, extraction.code);
      content = extraction.markdown;
      reused = await findReusableRequest(api.storage.session, target, content, now().getTime());
      request = reused ?? buildSelectionRequest(target, content);
    } else {
      const extraction = await extractPageFromTab(api, target);
      if (!extraction.ok) return fail(tabId, extraction.code);
      content = extraction.page.markdown;
      reused = await findReusableRequest(api.storage.session, target, content, now().getTime());
      let partialConfirmed = false;
      if (extraction.page.truncated && reused === undefined) {
        // T091 : jamais de perte silencieuse ; décision explicite ou annulation.
        if ((await loadPartialPolicy(api)) === 'refuse') return fail(tabId, 'PARTIAL_NOT_CONFIRMED');
        partialConfirmed = await confirmPartialInTab(api, target);
        if (!partialConfirmed) return fail(tabId, 'PARTIAL_NOT_CONFIRMED');
      }
      request = reused ?? buildPageRequest(target, extraction.page, partialConfirmed);
    }

    // 6. Requête : reprise à l'identique si une tentative précédente n'a pas été confirmée.
    if (request === null) return fail(tabId, 'INVALID_REQUEST');
    if (reused !== undefined) await status.notify(tabId, STATUS_MESSAGES.resumed);
    try {
      await rememberPending(api.storage.session, target, request, now().getTime());
    } catch {
      // Sans état de reprise, le retry automatique reste idempotent ; on continue.
    }

    return commitAndClose(tabId, target, request, setPhase);
  }

  /**
   * Étapes communes à tous les modes : hôte natif avec retry idempotent,
   * confirmation du commit, puis garde de fermeture du seul tabId figé.
   */
  async function commitAndClose(tabId: number, target: FrozenTarget, request: SaveCaptureRequest, setPhase: (phase: OperationPhase) => void): Promise<CaptureResult> {
    // Hôte natif, retry idempotent (mêmes IDs, même contenu).
    setPhase('saving');
    await status.phase(tabId, 'saving');
    const native = await loadNativeOptions(api, options.native);
    const saved = await saveCapture(api, request, native, {
      onRetry: (attempt) => {
        setPhase('retrying');
        void status.badge(tabId, 'retrying');
        void status.notify(tabId, retryMessage(attempt, native.maxAttempts));
      },
    });

    switch (saved.kind) {
      case 'confirmed':
        break;
      case 'not_committed':
        return fail(tabId, saved.response.code, 'not_committed');
      case 'blocked':
        await forgetPending(api.storage.session, tabId).catch(() => undefined);
        return fail(tabId, saved.response.code, 'blocked');
      case 'host_error':
        return fail(tabId, saved.response.code, 'error');
      case 'failed':
        return fail(tabId, saved.code);
    }

    // 8. Commit confirmé : l'état de reprise n'a plus lieu d'être.
    await forgetPending(api.storage.session, tabId).catch(() => undefined);
    const { response } = saved;
    const done = { captureId: response.captureId, commit: response.commit, relativePath: response.relativePath };

    // 9. Fermeture gardée du seul tabId figé.
    setPhase('closing');
    await status.badge(tabId, 'closing');
    const closed = await closeIfStillSameTarget(api, target);
    if (closed.closed) {
      await status.notify(tabId, response.status === 'already_saved' ? STATUS_MESSAGES.closedAlreadySaved : STATUS_MESSAGES.closed);
      return { outcome: 'closed', status: response.status, ...done };
    }
    if (closed.reason === 'TAB_GONE') {
      await status.notify(tabId, STATUS_MESSAGES.tabGone);
    } else {
      await status.badge(tabId, 'saved_not_closed');
      await status.notify(tabId, ERROR_CATALOG[closed.reason].message);
    }
    return { outcome: 'saved_not_closed', reason: closed.reason, ...done };
  }

  async function captureAndClose(input: CaptureRequestInput): Promise<CaptureResult> {
    if (!Number.isInteger(input.tabId) || input.tabId < 0 || !Number.isInteger(input.windowId)) return { outcome: 'failed', code: 'NOT_INJECTABLE' };
    // Verrou pris AVANT tout await : un double appui ne peut pas passer.
    const lease = registry.tryAcquire(input.tabId, input.mode);
    if (lease === null) {
      const phase = registry.current(input.tabId)?.phase ?? 'checking';
      await status.notify(input.tabId, ERROR_CATALOG.OPERATION_IN_PROGRESS.message);
      return { outcome: 'already_running', phase };
    }
    let result: CaptureResult;
    try {
      result = await run(input, (phase) => lease.setPhase(phase));
    } catch {
      result = await fail(input.tabId, 'INTERNAL');
    } finally {
      lease.release();
    }
    await recordOutcome(api, input, result, now());
    return result;
  }

  const chat: ChatFlow = createChatFlow({ api, status, fail, now, commitAndClose, registry, settings: options.chat });

  return { captureAndClose, registry, handleRuntimeMessage: (message, sender) => chat.onMessage(message, sender) };
}
