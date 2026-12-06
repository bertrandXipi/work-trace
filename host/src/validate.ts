/**
 * Validation des requêtes côté hôte (T035) : on réutilise les validateurs
 * stricts de `@work-trace/shared` puis on ajoute des défenses propres à l'hôte :
 *  - refus de toute clé, à n'importe quelle profondeur, qui ressemble à un
 *    chemin/fichier de sortie (même si le schéma partagé évoluait) ;
 *  - cohérence entre l'horodatage de l'ID (qui fixe le dossier YYYY/MM) et
 *    `capturedAt` ; date ni absurde ni trop dans le futur ;
 *  - re-nettoyage de l'URL par l'hôte (l'extension n'est pas crue sur parole).
 */
import {
  PROTOCOL_VERSION,
  isCaptureId,
  isRequestId,
  parseCaptureId,
  sanitizeUrl,
  validateHostRequest,
  type HostRequest,
  type SaveCaptureRequest,
} from '@work-trace/shared';

const PATH_LIKE_KEY = /path|file|dir|folder|dest|target|output|location|cwd|repo|vault|branch|ref$|command|exec|script/i;
const MAX_ID_SKEW_MS = 48 * 3600 * 1000;
const MAX_FUTURE_MS = 24 * 3600 * 1000;

export type RequestCheck =
  | { readonly ok: true; readonly request: HostRequest; readonly sanitizedUrl: string | null }
  | {
      readonly ok: false;
      readonly code: 'INVALID_REQUEST' | 'PROTOCOL_MISMATCH';
      readonly errors: readonly string[];
      readonly requestId: string | null;
      readonly captureId: string | null;
    };

/** Liste les clés « chemin de sortie » présentes n'importe où dans la valeur. */
export function findPathLikeKeys(value: unknown, where = 'requête', depth = 0): string[] {
  if (depth > 8 || typeof value !== 'object' || value === null) return [];
  if (Array.isArray(value)) return value.flatMap((item, i) => findPathLikeKeys(item, `${where}[${i}]`, depth + 1));
  return Object.entries(value).flatMap(([key, child]) => [
    ...(PATH_LIKE_KEY.test(key) ? [`${where}.${key.slice(0, 40)}`] : []),
    ...findPathLikeKeys(child, `${where}.${key.slice(0, 40)}`, depth + 1),
  ]);
}

function identifiers(input: unknown): { requestId: string | null; captureId: string | null } {
  if (typeof input !== 'object' || input === null) return { requestId: null, captureId: null };
  const rec = input as Record<string, unknown>;
  const requestId = isRequestId(rec['requestId']) ? rec['requestId'] : null;
  const capture = rec['capture'];
  const rawId = typeof capture === 'object' && capture !== null ? (capture as Record<string, unknown>)['id'] : undefined;
  return { requestId, captureId: isCaptureId(rawId) ? rawId : null };
}

function checkDates(request: SaveCaptureRequest, now: Date): string[] {
  const errors: string[] = [];
  const parts = parseCaptureId(request.capture.id);
  const captured = Date.parse(request.capture.capturedAt);
  if (parts === null || Number.isNaN(captured)) return ['capture : dates illisibles'];
  if (Math.abs(parts.timestamp.getTime() - captured) > MAX_ID_SKEW_MS) errors.push('capture.capturedAt : incohérent avec l’horodatage de l’identifiant');
  if (captured - now.getTime() > MAX_FUTURE_MS) errors.push('capture.capturedAt : date dans le futur');
  return errors;
}

/** Contrôle complet d'un message JSON déjà décodé. */
export function checkRequest(input: unknown, now: Date = new Date()): RequestCheck {
  const ids = identifiers(input);
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    const version = (input as Record<string, unknown>)['protocolVersion'];
    if (typeof version === 'number' && version !== PROTOCOL_VERSION) {
      return { ok: false, code: 'PROTOCOL_MISMATCH', errors: [`protocolVersion ${PROTOCOL_VERSION} attendu`], ...ids };
    }
  }
  const pathKeys = findPathLikeKeys(input);
  if (pathKeys.length > 0) return { ok: false, code: 'INVALID_REQUEST', errors: pathKeys.map((k) => `${k} : champ de type chemin refusé`), ...ids };

  const result = validateHostRequest(input);
  if (!result.ok) return { ok: false, code: 'INVALID_REQUEST', errors: result.errors, ...ids };
  const request = result.value;
  if (request.operation === 'ping' || request.operation === 'diagnose') return { ok: true, request, sanitizedUrl: null };

  const dateErrors = checkDates(request, now);
  if (dateErrors.length > 0) return { ok: false, code: 'INVALID_REQUEST', errors: dateErrors, ...ids };
  const sanitized = sanitizeUrl(request.capture.sourceUrl);
  if (sanitized === null) return { ok: false, code: 'INVALID_REQUEST', errors: ['capture.sourceUrl : URL refusée'], ...ids };
  return { ok: true, request, sanitizedUrl: sanitized.url };
}

/** Parse le JSON d'un message puis le contrôle. */
export function checkRequestJson(json: string, now: Date = new Date()): RequestCheck {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, code: 'INVALID_REQUEST', errors: ['requête : JSON invalide'], requestId: null, captureId: null };
  }
  return checkRequest(data, now);
}
