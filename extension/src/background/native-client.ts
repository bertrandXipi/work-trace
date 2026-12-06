/**
 * Client Native Messaging (T056, T058).
 *
 * Transport : `runtime.connectNative('work_trace_host')`, UN port par
 * tentative, fermé après la première réponse. Un port ouvert garde l'event
 * page vivante pendant l'attente, et une déconnexion (hôte absent, crash) est
 * connue immédiatement sans attendre le délai.
 *
 * Validation stricte de chaque réponse via `@work-trace/shared` :
 * `protocolVersion` 2, schéma exact, `requestId`/`captureId` concordants et,
 * pour `saved`/`already_saved`, chemin attendu + SHA de commit complet
 * (`isCommitConfirmedFor`). Seul ce cas autorise la fermeture.
 *
 * Retry idempotent : sur délai dépassé, déconnexion sans réponse, réponse
 * illisible/non rattachée ou `error` marquée `retryable`, la MÊME requête
 * (même objet : mêmes requestId, captureId, contenu) est renvoyée, au plus
 * `maxAttempts` fois au total. `not_committed` et `blocked` sont des réponses
 * définitives pour cette commande : pas de renvoi automatique.
 */

import {
  LIMITS,
  NATIVE_HOST_NAME,
  PROTOCOL_VERSION,
  TIMEOUTS,
  isCommitConfirmedFor,
  responseMatchesRequest,
  validateHostResponse,
  type BlockedResponse,
  type ErrorCode,
  type ErrorResponse,
  type NotCommittedResponse,
  type SaveCaptureRequest,
  type SavedResponse,
} from '@work-trace/shared';
import type { ExtensionApi, NativePort } from './browser-api.js';

export interface NativeClientOptions {
  /** Nombre total de tentatives (1 = pas de retry). */
  readonly maxAttempts: number;
  /** Délai d'attente d'une réponse par tentative. */
  readonly timeoutMs: number;
  /** Pause entre deux tentatives. */
  readonly retryDelayMs: number;
}

export const DEFAULT_NATIVE_CLIENT_OPTIONS: NativeClientOptions = Object.freeze({
  maxAttempts: TIMEOUTS.hostMaxAttempts,
  timeoutMs: TIMEOUTS.hostResponseMs,
  retryDelayMs: 500,
});

export const NATIVE_LIMITS = Object.freeze({ minAttempts: 1, maxAttempts: 5, minTimeoutMs: 1_000, maxTimeoutMs: 120_000 });

/** Issue d'UNE tentative de transport. */
export type AttemptOutcome =
  | { readonly kind: 'response'; readonly message: unknown }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'host_missing' }
  | { readonly kind: 'disconnected' };

export type SaveOutcome =
  | { readonly kind: 'confirmed'; readonly response: SavedResponse; readonly attempts: number }
  | { readonly kind: 'not_committed'; readonly response: NotCommittedResponse; readonly attempts: number }
  | { readonly kind: 'blocked'; readonly response: BlockedResponse; readonly attempts: number }
  | { readonly kind: 'host_error'; readonly response: ErrorResponse; readonly attempts: number }
  | { readonly kind: 'failed'; readonly code: Extract<ErrorCode, 'HOST_UNAVAILABLE' | 'HOST_TIMEOUT' | 'INVALID_RESPONSE' | 'PROTOCOL_MISMATCH'>; readonly attempts: number };

/** Messages Firefox signalant un hôte non installé ou non autorisé pour cet ID. */
const HOST_MISSING = /no such native application|not found|forbidden|not allowed|manifest/i;

/** Une tentative : ouvre un port, envoie, attend la première réponse, ferme. */
export function sendOnce(api: ExtensionApi, request: unknown, timeoutMs: number): Promise<AttemptOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    let port: NativePort | undefined;
    const timer = setTimeout(() => finish({ kind: 'timeout' }), timeoutMs);
    const finish = (outcome: AttemptOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        port?.disconnect();
      } catch {
        // Port déjà fermé : rien à faire.
      }
      resolve(outcome);
    };
    try {
      port = api.runtime.connectNative(NATIVE_HOST_NAME);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      finish(HOST_MISSING.test(message) ? { kind: 'host_missing' } : { kind: 'disconnected' });
      return;
    }
    const opened = port;
    opened.onMessage.addListener((message) => finish({ kind: 'response', message }));
    opened.onDisconnect.addListener((p) => {
      const message = p.error?.message ?? opened.error?.message ?? '';
      finish(HOST_MISSING.test(message) ? { kind: 'host_missing' } : { kind: 'disconnected' });
    });
    try {
      opened.postMessage(request);
    } catch {
      finish({ kind: 'disconnected' });
    }
  });
}

type Classified =
  | { readonly final: SaveOutcome }
  | { readonly retry: Extract<ErrorCode, 'HOST_UNAVAILABLE' | 'HOST_TIMEOUT' | 'INVALID_RESPONSE' | 'GIT_FAILED'>; readonly hostError?: ErrorResponse };

function classify(outcome: AttemptOutcome, request: SaveCaptureRequest, attempts: number): Classified {
  switch (outcome.kind) {
    case 'host_missing':
      // Hôte non installé : réessayer ne changera rien.
      return { final: { kind: 'failed', code: 'HOST_UNAVAILABLE', attempts } };
    case 'disconnected':
      // L'hôte a pu committer avant de mourir : retry idempotent.
      return { retry: 'HOST_UNAVAILABLE' };
    case 'timeout':
      return { retry: 'HOST_TIMEOUT' };
    case 'response':
      break;
  }
  const message = outcome.message;
  let size: number;
  try {
    size = JSON.stringify(message).length;
  } catch {
    return { retry: 'INVALID_RESPONSE' };
  }
  if (size > LIMITS.maxResponseBytes) return { retry: 'INVALID_RESPONSE' };
  if (typeof message === 'object' && message !== null && (message as Record<string, unknown>)['protocolVersion'] !== PROTOCOL_VERSION) {
    return { final: { kind: 'failed', code: 'PROTOCOL_MISMATCH', attempts } };
  }
  const parsed = validateHostResponse(message);
  if (!parsed.ok) return { retry: 'INVALID_RESPONSE' };
  const response = parsed.value;
  // Réponse d'une autre requête (ou d'une autre capture) : jamais acceptée.
  if (!responseMatchesRequest(response, request)) return { retry: 'INVALID_RESPONSE' };
  switch (response.status) {
    case 'saved':
    case 'already_saved':
      return isCommitConfirmedFor(response, request) ? { final: { kind: 'confirmed', response, attempts } } : { retry: 'INVALID_RESPONSE' };
    case 'not_committed':
      return { final: { kind: 'not_committed', response, attempts } };
    case 'blocked':
      if (response.code === 'PROTOCOL_MISMATCH') return { final: { kind: 'failed', code: 'PROTOCOL_MISMATCH', attempts } };
      return { final: { kind: 'blocked', response, attempts } };
    case 'error':
      if (response.code === 'PROTOCOL_MISMATCH') return { final: { kind: 'failed', code: 'PROTOCOL_MISMATCH', attempts } };
      return response.retryable ? { retry: 'GIT_FAILED', hostError: response } : { final: { kind: 'host_error', response, attempts } };
    case 'pong':
    case 'diagnosis':
      return { retry: 'INVALID_RESPONSE' };
  }
}

export interface SaveHooks {
  /** Appelé avant chaque nouvel essai (numéro de la tentative à venir, ≥ 2). */
  onRetry?(attempt: number, reason: ErrorCode): void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Borne les options lues d'une configuration utilisateur. */
export function clampNativeOptions(input: Partial<NativeClientOptions>): NativeClientOptions {
  const pick = (value: number | undefined, fallback: number, min: number, max: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
  return {
    maxAttempts: pick(input.maxAttempts, DEFAULT_NATIVE_CLIENT_OPTIONS.maxAttempts, NATIVE_LIMITS.minAttempts, NATIVE_LIMITS.maxAttempts),
    timeoutMs: pick(input.timeoutMs, DEFAULT_NATIVE_CLIENT_OPTIONS.timeoutMs, NATIVE_LIMITS.minTimeoutMs, NATIVE_LIMITS.maxTimeoutMs),
    retryDelayMs: pick(input.retryDelayMs, DEFAULT_NATIVE_CLIENT_OPTIONS.retryDelayMs, 0, 10_000),
  };
}

/**
 * Envoie une requête `saveCapture` avec retry idempotent. La requête n'est
 * jamais reconstruite : le même objet est renvoyé à chaque tentative.
 */
export async function saveCapture(api: ExtensionApi, request: SaveCaptureRequest, options: NativeClientOptions, hooks: SaveHooks = {}): Promise<SaveOutcome> {
  const frozen = Object.freeze(request);
  let lastReason: ErrorCode = 'HOST_UNAVAILABLE';
  let lastHostError: ErrorResponse | undefined;
  for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
    if (attempt > 1) {
      hooks.onRetry?.(attempt, lastReason);
      if (options.retryDelayMs > 0) await sleep(options.retryDelayMs);
    }
    const classified = classify(await sendOnce(api, frozen, options.timeoutMs), frozen, attempt);
    if ('final' in classified) return classified.final;
    lastReason = classified.retry;
    lastHostError = classified.hostError;
  }
  if (lastHostError !== undefined) return { kind: 'host_error', response: lastHostError, attempts: options.maxAttempts };
  const code = lastReason === 'HOST_TIMEOUT' || lastReason === 'INVALID_RESPONSE' ? lastReason : 'HOST_UNAVAILABLE';
  return { kind: 'failed', code, attempts: options.maxAttempts };
}

/** `ping` (diagnostic, docs/extension.md) : vrai si l'hôte répond `pong` rattaché. */
export async function pingHost(api: ExtensionApi, requestId: string, timeoutMs: number): Promise<{ readonly ok: boolean; readonly hostVersion?: string }> {
  const request = { protocolVersion: PROTOCOL_VERSION, requestId, operation: 'ping' } as const;
  const outcome = await sendOnce(api, request, timeoutMs);
  if (outcome.kind !== 'response') return { ok: false };
  const parsed = validateHostResponse(outcome.message);
  if (!parsed.ok || !responseMatchesRequest(parsed.value, request) || parsed.value.status !== 'pong') return { ok: false };
  return { ok: true, hostVersion: parsed.value.hostVersion };
}
