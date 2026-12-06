/**
 * Protocole Native Messaging v2 (design §8, T022/T023).
 *
 * Validateurs runtime écrits à la main (aucune dépendance) et STRICTS :
 * toute clé inconnue est refusée, ce qui empêche une page de glisser un
 * chemin de sortie, une commande ou une règle dans la requête.
 * `tabId` ne quitte jamais l'extension ; l'hôte choisit seul le chemin.
 */

import { BLOCKED_CODES, HOST_ERROR_CODES, NOT_COMMITTED_CODES, type BlockedCode, type HostErrorCode, type NotCommittedCode } from './errors.js';
import { isCaptureId, isRequestId, parseCaptureId } from './ids.js';
import { LIMITS, utf8ByteLength } from './limits.js';
import { CLOSING_PROMPT_VERSION_PATTERN } from './closing-prompt.js';

export const PROTOCOL_VERSION = 2;
export const NATIVE_HOST_NAME = 'work_trace_host';

export const CAPTURE_KINDS = ['chat_closing_summary', 'web_page', 'selection'] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];

export type PageQuality = 'complete' | 'partial';

interface CaptureBase {
  readonly id: string;
  /** ISO 8601 avec fuseau explicite (Z ou ±HH:MM). */
  readonly capturedAt: string;
  readonly sourceTitle: string;
  /** URL http(s) déjà nettoyée par l'extension ; l'hôte la re-nettoie. */
  readonly sourceUrl: string;
  readonly userNote: string | null;
}

export interface ChatClosingSummaryCapture extends CaptureBase {
  readonly kind: 'chat_closing_summary';
  readonly siteAdapter: string;
  readonly promptVersion: string;
  readonly summaryMarkdown: string;
  readonly quality: 'summary_only';
}

export interface WebPageCapture extends CaptureBase {
  readonly kind: 'web_page';
  readonly contentMarkdown: string;
  readonly quality: PageQuality;
  /** Contenu tronqué par la limite de taille (implique `quality: partial`). */
  readonly truncated: boolean;
  /** L'utilisateur a explicitement accepté une capture partielle. */
  readonly partialConfirmed: boolean;
  /** Langue déclarée par la page (BCP 47) ou null. */
  readonly lang: string | null;
}

export interface SelectionCapture extends CaptureBase {
  readonly kind: 'selection';
  readonly contentMarkdown: string;
  readonly quality: 'selection_only';
}

export type Capture = ChatClosingSummaryCapture | WebPageCapture | SelectionCapture;

export interface SaveCaptureRequest {
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly operation: 'saveCapture';
  readonly capture: Capture;
}

export interface PingRequest {
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly operation: 'ping';
}

/** Diagnostic local (T109) : état du dépôt et du worker, sans aucun contenu capturé. */
export interface DiagnoseRequest {
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  readonly requestId: string;
  readonly operation: 'diagnose';
}

export type HostRequest = SaveCaptureRequest | PingRequest | DiagnoseRequest;

interface ResponseBase {
  readonly protocolVersion: typeof PROTOCOL_VERSION;
  /** `null` uniquement si la requête était illisible au point de ne pas contenir de requestId valide. */
  readonly requestId: string | null;
}

export interface SavedResponse extends ResponseBase {
  readonly requestId: string;
  readonly status: 'saved' | 'already_saved';
  readonly captureId: string;
  readonly relativePath: string;
  /** SHA complet du commit (SHA-1 40 hex ou SHA-256 64 hex). */
  readonly commit: string;
  readonly contentSha256: string;
}

export interface NotCommittedResponse extends ResponseBase {
  readonly requestId: string;
  readonly status: 'not_committed';
  readonly captureId: string;
  /** Fichier écrit et récupérable, ou null s'il n'a pas pu l'être. */
  readonly relativePath: string | null;
  readonly code: NotCommittedCode;
  readonly message: string;
}

export interface BlockedResponse extends ResponseBase {
  readonly status: 'blocked';
  readonly captureId: string | null;
  readonly code: BlockedCode;
  readonly message: string;
}

export interface ErrorResponse extends ResponseBase {
  readonly status: 'error';
  readonly captureId: string | null;
  readonly code: HostErrorCode;
  readonly message: string;
  readonly retryable: boolean;
}

/**
 * État du dépôt rapporté par `ping` (ajout s2, champ facultatif) : un simple
 * code, jamais de chemin, de nom de branche ni de contenu privé.
 */
export const REPO_STATUSES = ['ready', 'empty', 'vault_missing', 'not_a_repo', 'unsupported_state', 'not_writable', 'git_missing', 'config_invalid'] as const;
export type RepoStatus = (typeof REPO_STATUSES)[number];

export interface PongResponse extends ResponseBase {
  readonly requestId: string;
  readonly status: 'pong';
  readonly hostVersion: string;
  /** Versions de protocole acceptées par l'hôte. */
  readonly supportedProtocolVersions: readonly number[];
  /** État du dépôt (facultatif pour compatibilité). */
  readonly repoStatus?: RepoStatus;
}

export const CAPTURE_COUNT_KEYS = ['chats', 'pages', 'selections', 'notes', 'ideas'] as const;

export interface DiagnosisResponse extends ResponseBase {
  readonly requestId: string;
  readonly status: 'diagnosis';
  readonly hostVersion: string;
  readonly supportedProtocolVersions: readonly number[];
  readonly repoStatus: RepoStatus;
  /** Chemin local du vault (affiché dans les options seulement). */
  readonly vaultPath: string | null;
  readonly branch: string | null;
  /** Dernier commit créé par work-trace (SHA, date ISO), jamais son contenu. */
  readonly lastCaptureCommit: { readonly sha: string; readonly date: string } | null;
  readonly captureCounts: Readonly<Record<(typeof CAPTURE_COUNT_KEYS)[number], number>>;
  readonly lockPresent: boolean;
  readonly worker: { readonly aiMode: string; readonly pending: number; readonly monthTokens: number } | null;
}

export type HostResponse = SavedResponse | NotCommittedResponse | BlockedResponse | ErrorResponse | PongResponse | DiagnosisResponse;
export type HostResponseStatus = HostResponse['status'];

export type ValidationResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: readonly string[] };

// ---------------------------------------------------------------------------
// Outils de validation
// ---------------------------------------------------------------------------

const ISO_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-](\d{2}):(\d{2}))$/;
const SITE_ADAPTER = /^[a-z0-9][a-z0-9-]{0,40}-v[0-9]{1,3}$/;
const LANG_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/;
const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const HOST_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
// Caractères de contrôle interdits dans les champs d'une ligne (tab, LF, CR y compris).
// eslint-disable-next-line no-control-regex -- détection volontaire de caractères de contrôle
const SINGLE_LINE_CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;
// Contrôles interdits dans le Markdown (tab, LF, CR autorisés).
// eslint-disable-next-line no-control-regex -- détection volontaire de caractères de contrôle
const MULTILINE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

type Rec = Record<string, unknown>;

function isRecord(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkKeys(obj: Rec, required: readonly string[], optional: readonly string[], where: string, errors: string[]): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) errors.push(`${where}.${key} : champ non autorisé`);
  }
  for (const key of required) {
    if (!(key in obj)) errors.push(`${where}.${key} : champ requis`);
  }
}

/** Date ISO 8601 avec fuseau explicite et composantes calendaires réelles. */
export function isIsoDateTimeWithOffset(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = ISO_DATETIME.exec(value);
  if (m === null) return false;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) return false;
  if (m[9] !== undefined && (Number(m[9]) > 14 || Number(m[10]) > 59)) return false;
  return !Number.isNaN(Date.parse(value));
}

/** URL http(s) absolue, sans identifiants, bornée en longueur. */
export function isAcceptableSourceUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > LIMITS.maxUrlChars) return false;
  if (SINGLE_LINE_CONTROL.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

function checkSingleLine(value: unknown, where: string, maxChars: number, errors: string[], allowEmpty: boolean): void {
  if (typeof value !== 'string') {
    errors.push(`${where} : chaîne attendue`);
    return;
  }
  if (!allowEmpty && value.trim() === '') errors.push(`${where} : vide`);
  if (value.length > maxChars) errors.push(`${where} : trop long (max ${maxChars} caractères)`);
  if (SINGLE_LINE_CONTROL.test(value)) errors.push(`${where} : caractères de contrôle interdits`);
}

function checkMarkdown(value: unknown, where: string, maxBytes: number, errors: string[]): void {
  if (typeof value !== 'string') {
    errors.push(`${where} : chaîne attendue`);
    return;
  }
  if (value.trim() === '') errors.push(`${where} : vide`);
  if (utf8ByteLength(value) > maxBytes) errors.push(`${where} : trop volumineux (max ${maxBytes} octets)`);
  if (MULTILINE_CONTROL.test(value)) errors.push(`${where} : caractères de contrôle interdits`);
}

function checkUserNote(value: unknown, errors: string[]): void {
  if (value === null) return;
  if (typeof value !== 'string') {
    errors.push('capture.userNote : chaîne ou null attendu');
    return;
  }
  if (utf8ByteLength(value) > LIMITS.maxUserNoteBytes) errors.push('capture.userNote : trop volumineux');
  if (MULTILINE_CONTROL.test(value)) errors.push('capture.userNote : caractères de contrôle interdits');
}

const BASE_KEYS = ['id', 'kind', 'capturedAt', 'sourceTitle', 'sourceUrl', 'userNote', 'quality'] as const;

function validateCapture(input: unknown, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push('capture : objet attendu');
    return;
  }
  const kind = input['kind'];
  if (typeof kind !== 'string' || !(CAPTURE_KINDS as readonly string[]).includes(kind)) {
    errors.push('capture.kind : valeur inconnue');
    return;
  }
  if (kind === 'chat_closing_summary') {
    checkKeys(input, [...BASE_KEYS, 'siteAdapter', 'promptVersion', 'summaryMarkdown'], [], 'capture', errors);
    if (typeof input['siteAdapter'] !== 'string' || !SITE_ADAPTER.test(input['siteAdapter'])) errors.push('capture.siteAdapter : format invalide');
    if (typeof input['promptVersion'] !== 'string' || !CLOSING_PROMPT_VERSION_PATTERN.test(input['promptVersion'])) errors.push('capture.promptVersion : format invalide');
    checkMarkdown(input['summaryMarkdown'], 'capture.summaryMarkdown', LIMITS.maxSummaryBytes, errors);
    if (input['quality'] !== 'summary_only') errors.push('capture.quality : "summary_only" attendu');
  } else if (kind === 'web_page') {
    checkKeys(input, [...BASE_KEYS, 'contentMarkdown', 'truncated', 'partialConfirmed', 'lang'], [], 'capture', errors);
    checkMarkdown(input['contentMarkdown'], 'capture.contentMarkdown', LIMITS.maxPageContentBytes, errors);
    const quality = input['quality'];
    if (quality !== 'complete' && quality !== 'partial') errors.push('capture.quality : "complete" ou "partial" attendu');
    if (typeof input['truncated'] !== 'boolean') errors.push('capture.truncated : booléen attendu');
    if (typeof input['partialConfirmed'] !== 'boolean') errors.push('capture.partialConfirmed : booléen attendu');
    if (input['truncated'] === true && quality !== 'partial') errors.push('capture.quality : une capture tronquée doit être "partial"');
    if (input['partialConfirmed'] === true && quality !== 'partial') errors.push('capture.partialConfirmed : réservé à une capture "partial"');
    // T091 : une page tronquée n'est enregistrée qu'avec l'accord explicite de l'utilisateur.
    if (input['truncated'] === true && input['partialConfirmed'] !== true) errors.push('capture.partialConfirmed : une capture tronquée exige la confirmation explicite');
    const lang = input['lang'];
    if (lang !== null && (typeof lang !== 'string' || !LANG_TAG.test(lang))) errors.push('capture.lang : balise de langue invalide');
  } else {
    checkKeys(input, [...BASE_KEYS, 'contentMarkdown'], [], 'capture', errors);
    checkMarkdown(input['contentMarkdown'], 'capture.contentMarkdown', LIMITS.maxSelectionBytes, errors);
    if (input['quality'] !== 'selection_only') errors.push('capture.quality : "selection_only" attendu');
  }
  if (!isCaptureId(input['id'])) errors.push('capture.id : format cap_YYYYMMDDTHHMMSSZ_xxxxxx attendu');
  if (!isIsoDateTimeWithOffset(input['capturedAt'])) errors.push('capture.capturedAt : date ISO 8601 avec fuseau attendue');
  checkSingleLine(input['sourceTitle'], 'capture.sourceTitle', LIMITS.maxTitleChars, errors, true);
  if (!isAcceptableSourceUrl(input['sourceUrl'])) errors.push('capture.sourceUrl : URL http(s) sans identifiants attendue');
  checkUserNote(input['userNote'], errors);
}

function checkEnvelope(input: Rec, errors: string[]): void {
  if (input['protocolVersion'] !== PROTOCOL_VERSION) errors.push(`protocolVersion : ${PROTOCOL_VERSION} attendu`);
  if (!isRequestId(input['requestId'])) errors.push('requestId : UUID v4 minuscule attendu');
}

/** Valide une requête extension → hôte. */
export function validateHostRequest(input: unknown): ValidationResult<HostRequest> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['requête : objet attendu'] };
  const operation = input['operation'];
  if (operation === 'ping' || operation === 'diagnose') {
    checkKeys(input, ['protocolVersion', 'requestId', 'operation'], [], 'requête', errors);
  } else if (operation === 'saveCapture') {
    checkKeys(input, ['protocolVersion', 'requestId', 'operation', 'capture'], [], 'requête', errors);
    validateCapture(input['capture'], errors);
  } else {
    errors.push('operation : "saveCapture", "ping" ou "diagnose" attendu');
  }
  checkEnvelope(input, errors);
  return errors.length === 0 ? { ok: true, value: input as unknown as HostRequest } : { ok: false, errors };
}

/** Parse + valide une requête sérialisée, en vérifiant d'abord sa taille. */
export function parseHostRequest(json: string): ValidationResult<HostRequest> {
  if (utf8ByteLength(json) > LIMITS.maxRequestBytes) return { ok: false, errors: ['requête : trop volumineuse'] };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, errors: ['requête : JSON invalide'] };
  }
  return validateHostRequest(data);
}

/** Chemin relatif attendu pour une capture, déterminé par l'hôte seul. */
export const CAPTURE_DIRECTORIES: Readonly<Record<CaptureKind, string>> = Object.freeze({
  chat_closing_summary: 'chats',
  web_page: 'pages',
  selection: 'selections',
});

/** `chats/2026/09/cap_….md` : calculé depuis le kind et l'horodatage UTC de l'ID. */
export function captureRelativePath(kind: CaptureKind, captureId: string): string {
  const parts = parseCaptureId(captureId);
  if (parts === null) throw new Error('captureId invalide');
  return `${CAPTURE_DIRECTORIES[kind]}/${String(parts.year).padStart(4, '0')}/${String(parts.month).padStart(2, '0')}/${captureId}.md`;
}

const RELATIVE_PATH = /^(chats|pages|selections)\/\d{4}\/\d{2}\/(cap_\d{8}T\d{6}Z_[0-9a-f]{6})\.md$/;

export function isCaptureRelativePath(value: unknown, captureId?: string): value is string {
  if (typeof value !== 'string') return false;
  const m = RELATIVE_PATH.exec(value);
  if (m === null) return false;
  const id = m[2] as string;
  const parts = parseCaptureId(id);
  if (parts === null) return false;
  const expectedPrefix = `${String(parts.year).padStart(4, '0')}/${String(parts.month).padStart(2, '0')}/`;
  if (!value.includes(`/${expectedPrefix}`)) return false;
  return captureId === undefined || id === captureId;
}

function checkMessage(value: unknown, errors: string[]): void {
  checkSingleLine(value, 'message', LIMITS.maxMessageChars, errors, false);
}

function checkNullableCaptureId(value: unknown, errors: string[]): void {
  if (value !== null && !isCaptureId(value)) errors.push('captureId : invalide');
}

/** Valide une réponse hôte → extension. */
export function validateHostResponse(input: unknown): ValidationResult<HostResponse> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['réponse : objet attendu'] };
  if (input['protocolVersion'] !== PROTOCOL_VERSION) errors.push(`protocolVersion : ${PROTOCOL_VERSION} attendu`);
  const status = input['status'];
  const base = ['protocolVersion', 'requestId', 'status'];
  switch (status) {
    case 'saved':
    case 'already_saved': {
      checkKeys(input, [...base, 'captureId', 'relativePath', 'commit', 'contentSha256'], [], 'réponse', errors);
      if (!isRequestId(input['requestId'])) errors.push('requestId : invalide');
      if (!isCaptureId(input['captureId'])) errors.push('captureId : invalide');
      if (!isCaptureRelativePath(input['relativePath'], typeof input['captureId'] === 'string' ? input['captureId'] : undefined)) errors.push('relativePath : invalide');
      if (typeof input['commit'] !== 'string' || !COMMIT_SHA.test(input['commit'])) errors.push('commit : SHA complet attendu');
      if (typeof input['contentSha256'] !== 'string' || !SHA256_HEX.test(input['contentSha256'])) errors.push('contentSha256 : SHA-256 hex attendu');
      break;
    }
    case 'not_committed': {
      checkKeys(input, [...base, 'captureId', 'relativePath', 'code', 'message'], [], 'réponse', errors);
      if (!isRequestId(input['requestId'])) errors.push('requestId : invalide');
      if (!isCaptureId(input['captureId'])) errors.push('captureId : invalide');
      if (input['relativePath'] !== null && !isCaptureRelativePath(input['relativePath'], typeof input['captureId'] === 'string' ? input['captureId'] : undefined)) errors.push('relativePath : invalide');
      if (!(NOT_COMMITTED_CODES as readonly unknown[]).includes(input['code'])) errors.push('code : invalide pour not_committed');
      checkMessage(input['message'], errors);
      break;
    }
    case 'blocked': {
      checkKeys(input, [...base, 'captureId', 'code', 'message'], [], 'réponse', errors);
      if (input['requestId'] !== null && !isRequestId(input['requestId'])) errors.push('requestId : invalide');
      checkNullableCaptureId(input['captureId'], errors);
      if (!(BLOCKED_CODES as readonly unknown[]).includes(input['code'])) errors.push('code : invalide pour blocked');
      checkMessage(input['message'], errors);
      break;
    }
    case 'error': {
      checkKeys(input, [...base, 'captureId', 'code', 'message', 'retryable'], [], 'réponse', errors);
      if (input['requestId'] !== null && !isRequestId(input['requestId'])) errors.push('requestId : invalide');
      checkNullableCaptureId(input['captureId'], errors);
      if (!(HOST_ERROR_CODES as readonly unknown[]).includes(input['code'])) errors.push('code : invalide pour error');
      checkMessage(input['message'], errors);
      if (typeof input['retryable'] !== 'boolean') errors.push('retryable : booléen attendu');
      break;
    }
    case 'pong': {
      checkKeys(input, [...base, 'hostVersion', 'supportedProtocolVersions'], ['repoStatus'], 'réponse', errors);
      if (input['repoStatus'] !== undefined && !(REPO_STATUSES as readonly unknown[]).includes(input['repoStatus'])) errors.push('repoStatus : valeur inconnue');
      if (!isRequestId(input['requestId'])) errors.push('requestId : invalide');
      if (typeof input['hostVersion'] !== 'string' || !HOST_VERSION.test(input['hostVersion'])) errors.push('hostVersion : semver attendu');
      const versions = input['supportedProtocolVersions'];
      if (!Array.isArray(versions) || versions.length === 0 || !versions.every((v) => Number.isInteger(v) && v > 0)) errors.push('supportedProtocolVersions : liste d’entiers attendue');
      break;
    }
    case 'diagnosis': {
      checkKeys(input, [...base, 'hostVersion', 'supportedProtocolVersions', 'repoStatus', 'vaultPath', 'branch', 'lastCaptureCommit', 'captureCounts', 'lockPresent', 'worker'], [], 'réponse', errors);
      if (!isRequestId(input['requestId'])) errors.push('requestId : invalide');
      if (typeof input['hostVersion'] !== 'string' || !HOST_VERSION.test(input['hostVersion'])) errors.push('hostVersion : semver attendu');
      const versions = input['supportedProtocolVersions'];
      if (!Array.isArray(versions) || versions.length === 0 || !versions.every((v) => Number.isInteger(v) && v > 0)) errors.push('supportedProtocolVersions : liste d’entiers attendue');
      if (!(REPO_STATUSES as readonly unknown[]).includes(input['repoStatus'])) errors.push('repoStatus : valeur inconnue');
      for (const key of ['vaultPath', 'branch'] as const) {
        const v = input[key];
        // eslint-disable-next-line no-control-regex -- refus volontaire des caractères de contrôle
        if (v !== null && (typeof v !== 'string' || v.length > 1024 || /[\u0000-\u001f]/.test(v))) errors.push(`${key} : chaîne courte ou null attendue`);
      }
      const last = input['lastCaptureCommit'];
      if (last !== null && (!isRecord(last) || typeof last['sha'] !== 'string' || !COMMIT_SHA.test(last['sha']) || typeof last['date'] !== 'string' || last['date'].length > 40)) errors.push('lastCaptureCommit : invalide');
      const counts = input['captureCounts'];
      if (!isRecord(counts) || Object.keys(counts).length !== CAPTURE_COUNT_KEYS.length || !CAPTURE_COUNT_KEYS.every((k) => Number.isInteger(counts[k]) && (counts[k] as number) >= 0)) errors.push('captureCounts : invalide');
      if (typeof input['lockPresent'] !== 'boolean') errors.push('lockPresent : booléen attendu');
      const w = input['worker'];
      if (w !== null && (!isRecord(w) || typeof w['aiMode'] !== 'string' || !Number.isInteger(w['pending']) || !Number.isInteger(w['monthTokens']))) errors.push('worker : invalide');
      break;
    }
    default:
      errors.push('status : valeur inconnue');
  }
  return errors.length === 0 ? { ok: true, value: input as unknown as HostResponse } : { ok: false, errors };
}

export function parseHostResponse(json: string): ValidationResult<HostResponse> {
  if (utf8ByteLength(json) > LIMITS.maxResponseBytes) return { ok: false, errors: ['réponse : trop volumineuse'] };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, errors: ['réponse : JSON invalide'] };
  }
  return validateHostResponse(data);
}

/**
 * Seule condition autorisant la fermeture de l'onglet : réponse `saved` ou
 * `already_saved` valide, rattachée à CETTE requête et à CETTE capture.
 */
export function isCommitConfirmedFor(response: HostResponse, request: SaveCaptureRequest): response is SavedResponse {
  return (
    (response.status === 'saved' || response.status === 'already_saved') &&
    response.requestId === request.requestId &&
    response.captureId === request.capture.id &&
    response.relativePath === captureRelativePath(request.capture.kind, request.capture.id) &&
    COMMIT_SHA.test(response.commit)
  );
}

/** La réponse concerne bien la requête envoyée (sinon : INVALID_RESPONSE, onglet conservé). */
export function responseMatchesRequest(response: HostResponse, request: HostRequest): boolean {
  if (response.requestId !== request.requestId) return false;
  if (request.operation === 'ping') return response.status === 'pong' || response.status === 'error' || response.status === 'blocked';
  if (request.operation === 'diagnose') return response.status === 'diagnosis' || response.status === 'error' || response.status === 'blocked';
  if (response.status === 'pong' || response.status === 'diagnosis') return false;
  return response.captureId === null || response.captureId === request.capture.id;
}
