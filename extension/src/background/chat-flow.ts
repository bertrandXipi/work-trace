/**
 * Mode chat, côté background (T067–T084, design §5).
 *
 * Phase courte : injection du contrôleur dans l'onglet figé → précontrôles +
 * envoi UNIQUE + identification du message utilisateur. Phase longue : le
 * contrôleur attend la réponse DANS l'onglet et renvoie le résultat par
 * `runtime.sendMessage`, ce qui réveille l'event page ; l'état minimal
 * nécessaire à la suite (cible figée, IDs, jeton, requête prête) vit dans
 * `storage.session`, pas en mémoire.
 *
 * Règle d'or : aucun chemin ne renvoie le prompt s'il a pu partir.
 *  - opération en cours sur l'onglet (`submitting`/`waiting`/`saving`) → rien ;
 *  - envoi incertain, timeout, réponse invalide, Git en échec → l'entrée est
 *    conservée : un nouvel appui passe en mode REPRISE (lecture seule de la
 *    réponse au prompt déjà présent) ou renvoie à l'hôte la MÊME requête ;
 *  - seul un précontrôle échoué ou un « non envoyé » certain efface l'entrée.
 */

import {
  CLOSING_PROMPT_VERSION,
  ERROR_CATALOG,
  LIMITS,
  PROTOCOL_VERSION,
  TIMEOUTS,
  clampChatReplyTimeout,
  closingPrompt,
  sanitizeUrl,
  validateClosingSummary,
  validateHostRequest,
  type ErrorCode,
  type SaveCaptureRequest,
} from '@work-trace/shared';
import type { ExtensionApi, InjectionResult, MessageSender, StorageArea } from './browser-api.js';
import type { CaptureResult } from './capture-and-close.js';
import type { OperationPhase, OperationRegistry } from './state.js';
import type { FrozenTarget } from './target.js';
import { STATUS_MESSAGES, type StatusReporter } from '../ui/status.js';
import {
  CHAT_CONTROLLER_GLOBAL,
  CHAT_PROTOCOL_VERSION,
  CHAT_RESULT_MESSAGE_TYPE,
  type ChatReply,
  type ChatStartOptions,
  type ChatStartResult,
} from '../injected/chat-protocol.js';

export const CHAT_CONTROLLER_FILE = '/injected/chat-controller.js';
export const CHAT_OPERATIONS_STORAGE_KEY = 'chatOperations';
export const CHAT_SETTINGS_STORAGE_KEY = 'chatSettings';
export const CHAT_METRICS_STORAGE_KEY = 'chatMetrics';
const MAX_METRICS = 50;
const SUBMITTING_GRACE_MS = 60_000;
const WAITING_MARGIN_MS = 30_000;
const OPERATION_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export interface ChatSettings {
  readonly timeoutMs: number;
  readonly stabilityMs: number;
  readonly submissionConfirmMs: number;
  readonly pollMs: number;
  /** Marge après le timeout avant de considérer une attente comme perdue (reprise possible). */
  readonly waitingMarginMs: number;
}

export type ChatOperationState = 'submitting' | 'waiting' | 'uncertain' | 'failed_after_submit' | 'reply_ready' | 'saving';

export interface ChatOperation {
  readonly tabId: number;
  readonly token: string;
  readonly adapterId: string;
  readonly target: FrozenTarget;
  readonly state: ChatOperationState;
  readonly updatedAt: number;
  readonly lastCode?: ErrorCode;
  readonly request?: SaveCaptureRequest;
}

export interface ChatFlowDeps {
  readonly api: ExtensionApi;
  readonly status: StatusReporter;
  readonly fail: (tabId: number, code: ErrorCode, hostStatus?: 'not_committed' | 'blocked' | 'error') => Promise<CaptureResult>;
  readonly now: () => Date;
  readonly commitAndClose: (tabId: number, target: FrozenTarget, request: SaveCaptureRequest, setPhase: (phase: OperationPhase) => void) => Promise<CaptureResult>;
  readonly registry: OperationRegistry;
  readonly settings?: Partial<ChatSettings> | undefined;
}

export interface ChatFlow {
  start(target: FrozenTarget, adapterId: string, setPhase: (phase: OperationPhase) => void): Promise<CaptureResult>;
  onMessage(message: unknown, sender: MessageSender): Promise<CaptureResult | null>;
}

function clampStability(ms: unknown): number {
  const n = typeof ms === 'number' && Number.isFinite(ms) ? ms : TIMEOUTS.replyStabilityMs;
  return Math.min(TIMEOUTS.replyStabilityMaxMs, Math.max(TIMEOUTS.replyStabilityMinMs, Math.round(n)));
}

export function clampChatSettings(input: Partial<ChatSettings>, forTests = false): ChatSettings {
  if (forTests) {
    return {
      timeoutMs: input.timeoutMs ?? TIMEOUTS.chatReplyDefaultMs,
      stabilityMs: input.stabilityMs ?? TIMEOUTS.replyStabilityMs,
      submissionConfirmMs: input.submissionConfirmMs ?? TIMEOUTS.submissionConfirmMs,
      pollMs: input.pollMs ?? 250,
      waitingMarginMs: input.waitingMarginMs ?? WAITING_MARGIN_MS,
    };
  }
  return {
    timeoutMs: clampChatReplyTimeout(input.timeoutMs ?? TIMEOUTS.chatReplyDefaultMs),
    stabilityMs: clampStability(input.stabilityMs),
    submissionConfirmMs: TIMEOUTS.submissionConfirmMs,
    pollMs: 250,
    waitingMarginMs: WAITING_MARGIN_MS,
  };
}

async function readOperations(session: StorageArea): Promise<ChatOperation[]> {
  try {
    const raw = (await session.get(CHAT_OPERATIONS_STORAGE_KEY))[CHAT_OPERATIONS_STORAGE_KEY];
    if (!Array.isArray(raw)) return [];
    return raw.filter((e): e is ChatOperation => typeof e === 'object' && e !== null && typeof (e as ChatOperation).tabId === 'number' && typeof (e as ChatOperation).token === 'string' && typeof (e as ChatOperation).target === 'object');
  } catch {
    return [];
  }
}

async function writeOperations(session: StorageArea, ops: readonly ChatOperation[], now: number): Promise<void> {
  await session.set({ [CHAT_OPERATIONS_STORAGE_KEY]: ops.filter((o) => now - o.updatedAt <= OPERATION_MAX_AGE_MS) });
}

function randomToken(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function topResult(results: unknown): InjectionResult | undefined {
  if (!Array.isArray(results)) return undefined;
  const list = results as InjectionResult[];
  return list.find((r) => r.frameId === 0) ?? (list.length === 1 ? list[0] : undefined);
}

function isStartResult(value: unknown): value is ChatStartResult {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return r['v'] === CHAT_PROTOCOL_VERSION && (r['status'] === 'waiting' || r['status'] === 'reply' || r['status'] === 'failed' || r['status'] === 'busy');
}

function isErrorCode(code: unknown): code is ErrorCode {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CATALOG, code);
}

export function createChatFlow(deps: ChatFlowDeps): ChatFlow {
  const { api, status, fail, now, commitAndClose, registry } = deps;
  const session = api.storage.session;

  async function loadSettings(): Promise<ChatSettings> {
    if (deps.settings !== undefined) return clampChatSettings(deps.settings, true);
    try {
      const stored = (await api.storage.local.get(CHAT_SETTINGS_STORAGE_KEY))[CHAT_SETTINGS_STORAGE_KEY];
      if (typeof stored === 'object' && stored !== null) return clampChatSettings(stored as Partial<ChatSettings>);
    } catch {
      // valeurs par défaut
    }
    return clampChatSettings({});
  }

  async function getOp(tabId: number): Promise<ChatOperation | undefined> {
    return (await readOperations(session)).find((o) => o.tabId === tabId);
  }

  async function putOp(op: ChatOperation): Promise<void> {
    const ops = (await readOperations(session)).filter((o) => o.tabId !== op.tabId);
    await writeOperations(session, [...ops, op], op.updatedAt);
  }

  async function dropOp(tabId: number): Promise<void> {
    const ops = await readOperations(session);
    if (ops.some((o) => o.tabId === tabId)) await writeOperations(session, ops.filter((o) => o.tabId !== tabId), now().getTime());
  }

  async function update(op: ChatOperation, patch: Partial<ChatOperation>): Promise<ChatOperation> {
    const next = { ...op, ...patch, updatedAt: now().getTime() };
    await putOp(next);
    return next;
  }

  async function recordMetrics(adapterId: string, reply: ChatReply): Promise<void> {
    try {
      const stored = (await api.storage.local.get(CHAT_METRICS_STORAGE_KEY))[CHAT_METRICS_STORAGE_KEY];
      const list = Array.isArray(stored) ? stored.slice(-(MAX_METRICS - 1)) : [];
      // T086 : mesures sans aucun contenu (ni texte, ni URL, ni titre).
      list.push({ at: now().toISOString(), adapterId, ok: reply.ok, code: reply.ok ? null : reply.code, ...(reply.ok ? reply.metrics : (reply.metrics ?? {})) });
      await api.storage.local.set({ [CHAT_METRICS_STORAGE_KEY]: list });
    } catch {
      // mesures facultatives
    }
  }

  function buildRequest(op: ChatOperation, summaryMarkdown: string): SaveCaptureRequest | null {
    const { target } = op;
    if (target.sanitizedUrl === null) return null;
    const request: SaveCaptureRequest = {
      protocolVersion: PROTOCOL_VERSION,
      requestId: target.requestId,
      operation: 'saveCapture',
      capture: {
        id: target.captureId,
        kind: 'chat_closing_summary',
        capturedAt: target.capturedAt,
        sourceTitle: target.title,
        sourceUrl: target.sanitizedUrl,
        siteAdapter: op.adapterId,
        promptVersion: CLOSING_PROMPT_VERSION,
        // T081 : seule la réponse de clôture part vers l'hôte (ni fil, ni DOM).
        summaryMarkdown,
        quality: 'summary_only',
        userNote: null,
      },
    };
    return validateHostRequest(request).ok ? request : null;
  }

  async function failAfterSubmit(op: ChatOperation, code: ErrorCode, state: 'failed_after_submit' | 'uncertain' = 'failed_after_submit'): Promise<CaptureResult> {
    await update(op, { state, lastCode: code });
    await status.error(op.tabId, code);
    await status.notify(op.tabId, STATUS_MESSAGES.chatRecoverHint);
    return { outcome: 'failed', code };
  }

  async function saveReady(op: ChatOperation, setPhase: (phase: OperationPhase) => void): Promise<CaptureResult> {
    if (op.request === undefined) return fail(op.tabId, 'INVALID_REQUEST');
    const saving = await update(op, { state: 'saving' });
    const result = await commitAndClose(op.tabId, op.target, op.request, setPhase);
    if (result.outcome === 'closed' || result.outcome === 'saved_not_closed') await dropOp(op.tabId);
    else await update(saving, { state: 'reply_ready', ...(result.outcome === 'failed' ? { lastCode: result.code } : {}) });
    return result;
  }

  /** Réponse du contrôleur (phase courte en reprise, ou message de la phase longue). */
  async function handleReply(op: ChatOperation, reply: ChatReply, setPhase: (phase: OperationPhase) => void): Promise<CaptureResult> {
    await recordMetrics(op.adapterId, reply);
    if (!reply.ok) return failAfterSubmit(op, isErrorCode(reply.code) ? reply.code : 'INVALID_REPLY');
    // Toujours le même fil que la cible figée (T082).
    const seen = sanitizeUrl(reply.url);
    if (seen === null || seen.url !== op.target.sanitizedUrl) return failAfterSubmit(op, 'THREAD_CHANGED');
    // Contrôle local indépendant du contrôleur (donnée non fiable).
    const check = validateClosingSummary(reply.summaryMarkdown, { maxBytes: LIMITS.maxSummaryBytes });
    if (!check.valid || check.normalizedMarkdown === null) return failAfterSubmit(op, 'INVALID_REPLY');
    const request = buildRequest(op, check.normalizedMarkdown);
    if (request === null) return failAfterSubmit(op, 'INVALID_REPLY');
    const ready = await update(op, { state: 'reply_ready', request });
    return saveReady(ready, setPhase);
  }

  async function inject(op: ChatOperation, mode: 'send' | 'recover'): Promise<ChatStartResult | 'inject_failed' | 'call_failed'> {
    const settings = await loadSettings();
    try {
      const loaded = await api.scripting.executeScript({ target: { tabId: op.tabId, allFrames: false }, files: [CHAT_CONTROLLER_FILE] });
      const top = topResult(loaded);
      if (top === undefined || top.error !== undefined) return 'inject_failed';
    } catch {
      return 'inject_failed';
    }
    const options: ChatStartOptions = {
      v: CHAT_PROTOCOL_VERSION,
      token: op.token,
      adapterId: op.adapterId,
      prompt: closingPrompt().text,
      mode,
      timeoutMs: settings.timeoutMs,
      stabilityMs: settings.stabilityMs,
      submissionConfirmMs: settings.submissionConfirmMs,
      pollMs: settings.pollMs,
      maxBytes: LIMITS.maxSummaryBytes,
    };
    try {
      const results = await api.scripting.executeScript({
        target: { tabId: op.tabId, allFrames: false },
        func: (opts: ChatStartOptions, globalName: string) => {
          // Exécuté DANS l'onglet (monde isolé de l'extension) : `window` y est celui de la page.
          const controller = (window as unknown as Record<string, { start(o: ChatStartOptions): Promise<unknown> } | undefined>)[globalName];
          return controller === undefined ? null : controller.start(opts);
        },
        args: [options, CHAT_CONTROLLER_GLOBAL],
      });
      const top = topResult(results);
      return top !== undefined && top.error === undefined && isStartResult(top.result) ? top.result : 'call_failed';
    } catch {
      return 'call_failed';
    }
  }

  async function run(op: ChatOperation, mode: 'send' | 'recover', setPhase: (phase: OperationPhase) => void): Promise<CaptureResult> {
    setPhase('capturing');
    await status.notify(op.tabId, mode === 'send' ? STATUS_MESSAGES.chatSubmitting : STATUS_MESSAGES.chatRecovering);
    const result = await inject(op, mode);
    if (result === 'inject_failed') {
      // Le contrôleur n'a pas pu être chargé : rien n'a été envoyé par cette tentative.
      if (mode === 'send') await dropOp(op.tabId);
      else await update(op, { state: op.state === 'submitting' ? 'uncertain' : op.state });
      return fail(op.tabId, 'NOT_INJECTABLE');
    }
    if (result === 'call_failed') {
      // Réponse perdue pendant la phase courte : le prompt a PU partir.
      if (mode === 'send') return failAfterSubmit(op, 'SUBMISSION_UNCERTAIN', 'uncertain');
      return failAfterSubmit(op, 'SUBMISSION_UNCERTAIN');
    }
    switch (result.status) {
      case 'busy':
        await update(op, { state: 'waiting' });
        await status.notify(op.tabId, ERROR_CATALOG.OPERATION_IN_PROGRESS.message);
        return { outcome: 'already_running', phase: 'capturing' };
      case 'waiting':
        await update(op, { state: 'waiting' });
        await status.badge(op.tabId, 'capturing');
        await status.notify(op.tabId, STATUS_MESSAGES.chatWaiting);
        return { outcome: 'chat_waiting', captureId: op.target.captureId };
      case 'reply':
        return handleReply(op, result.reply, setPhase);
      case 'failed':
        if (!result.promptMayBeSent) {
          // Précontrôle refusé ou « non envoyé » certain : aucune trace à reprendre.
          if (mode === 'send') await dropOp(op.tabId);
          else if (result.code === 'NOT_SUBMITTED') await dropOp(op.tabId);
          return fail(op.tabId, result.code);
        }
        return failAfterSubmit(op, result.code, mode === 'send' ? 'uncertain' : 'failed_after_submit');
    }
  }

  return {
    async start(target, adapterId, setPhase) {
      const at = now().getTime();
      const settings = await loadSettings();
      const existing = await getOp(target.tabId);
      if (existing !== undefined && existing.target.sanitizedUrl === target.sanitizedUrl && existing.adapterId === adapterId) {
        const age = at - existing.updatedAt;
        if (existing.state === 'saving' || (existing.state === 'submitting' && age < SUBMITTING_GRACE_MS) || (existing.state === 'waiting' && age < settings.timeoutMs + settings.waitingMarginMs)) {
          await status.notify(target.tabId, ERROR_CATALOG.OPERATION_IN_PROGRESS.message);
          return { outcome: 'already_running', phase: 'capturing' };
        }
        // Réponse déjà prête (Git en échec avant) : même requête, aucun prompt (T084).
        if (existing.state === 'reply_ready' && existing.request !== undefined) {
          await status.notify(target.tabId, STATUS_MESSAGES.resumed);
          return saveReady(existing, setPhase);
        }
        // Prompt possiblement envoyé : REPRISE en lecture seule, mêmes IDs, nouveau jeton.
        return run(await update(existing, { token: randomToken() }), 'recover', setPhase);
      }
      if (existing !== undefined) await dropOp(target.tabId);
      const op: ChatOperation = { tabId: target.tabId, token: randomToken(), adapterId, target, state: 'submitting', updatedAt: at };
      await putOp(op);
      return run(op, 'send', setPhase);
    },

    async onMessage(message, sender) {
      if (typeof message !== 'object' || message === null) return null;
      const m = message as Record<string, unknown>;
      if (m['type'] !== CHAT_RESULT_MESSAGE_TYPE || m['v'] !== CHAT_PROTOCOL_VERSION || typeof m['token'] !== 'string') return null;
      const tabId = sender.tab?.id;
      if (typeof tabId !== 'number') return null;
      const op = await getOp(tabId);
      // Jeton inconnu (ancienne opération, autre onglet) : ignoré.
      if (op === undefined || op.token !== m['token'] || op.state !== 'waiting') return null;
      const reply = m['reply'];
      if (typeof reply !== 'object' || reply === null) return failAfterSubmit(op, 'INVALID_REPLY');
      const lease = registry.tryAcquire(tabId, 'main');
      try {
        return await handleReply(op, reply as ChatReply, (phase) => lease?.setPhase(phase));
      } finally {
        lease?.release();
      }
    },
  };
}
