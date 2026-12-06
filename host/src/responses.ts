/**
 * Construction des réponses hôte → extension. Messages courts, sur une ligne,
 * sans contenu capturé : message du catalogue + raison technique éventuelle.
 */
import {
  ERROR_CATALOG,
  LIMITS,
  PROTOCOL_VERSION,
  type BlockedCode,
  type BlockedResponse,
  type ErrorResponse,
  type HostErrorCode,
  type NotCommittedCode,
  type NotCommittedResponse,
  type SavedResponse,
} from '@work-trace/shared';

function message(code: keyof typeof ERROR_CATALOG, detail?: string): string {
  const base = ERROR_CATALOG[code].message;
  // eslint-disable-next-line no-control-regex -- les messages restent sur une ligne
  const clean = detail === undefined ? '' : detail.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').trim();
  const text = clean === '' ? base : `${base} [${clean}]`;
  return text.length > LIMITS.maxMessageChars ? `${text.slice(0, LIMITS.maxMessageChars - 1)}…` : text;
}

export function errorResponse(requestId: string | null, captureId: string | null, code: HostErrorCode, detail?: string): ErrorResponse {
  return { protocolVersion: PROTOCOL_VERSION, requestId, status: 'error', captureId, code, message: message(code, detail), retryable: ERROR_CATALOG[code].retryable };
}

export function blockedResponse(requestId: string | null, captureId: string | null, code: BlockedCode, detail?: string): BlockedResponse {
  return { protocolVersion: PROTOCOL_VERSION, requestId, status: 'blocked', captureId, code, message: message(code, detail) };
}

export function notCommittedResponse(requestId: string, captureId: string, relativePath: string | null, code: NotCommittedCode, detail?: string): NotCommittedResponse {
  return { protocolVersion: PROTOCOL_VERSION, requestId, status: 'not_committed', captureId, relativePath, code, message: message(code, detail) };
}

export function savedResponse(status: 'saved' | 'already_saved', requestId: string, captureId: string, relativePath: string, commit: string, contentSha256: string): SavedResponse {
  return { protocolVersion: PROTOCOL_VERSION, requestId, status, captureId, relativePath, commit, contentSha256 };
}
