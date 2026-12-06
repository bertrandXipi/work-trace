/**
 * Nettoyage des URL de provenance (T028) avant tout stockage.
 *
 * Retire : identifiants dans l'URL (user:pass@), paramètres de jeton/signature
 * (AWS, GCS, Azure SAS, CloudFront, OAuth, JWT…), traceurs (utm_*, fbclid…),
 * fragments porteurs de données (`#access_token=…`, `#:~:text=…`).
 * Conserve : schéma, hôte, port, chemin, paramètres anodins dans leur ordre,
 * ancre simple (`#section-2`).
 *
 * Limite connue : un jeton placé dans le CHEMIN (`/reset/<jeton>`) n'est pas
 * détectable génériquement ; l'hôte applique en plus son scanner de secrets.
 */

export interface SanitizedUrl {
  readonly url: string;
  /** Noms (jamais les valeurs) des éléments retirés, pour diagnostic. */
  readonly removed: readonly string[];
}

/** Noms de paramètres retirés quelle que soit leur valeur (comparaison insensible à la casse). */
const SENSITIVE_PARAM_NAMES = new Set([
  'token',
  'access_token',
  'id_token',
  'refresh_token',
  'auth',
  'authorization',
  'auth_token',
  'authtoken',
  'key',
  'api_key',
  'apikey',
  'api-key',
  'sig',
  'signature',
  'secret',
  'client_secret',
  'password',
  'passwd',
  'pwd',
  'pass',
  'session',
  'sessionid',
  'session_id',
  'sid',
  'jsessionid',
  'phpsessid',
  'code',
  'state',
  'nonce',
  'otp',
  'jwt',
  'ticket',
  'hash',
  'credential',
  'credentials',
  // CloudFront signé
  'policy',
  'key-pair-id',
  // Traceurs courants
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'mc_eid',
  'mc_cid',
  '_hsenc',
  '_hsmi',
  'igshid',
  'yclid',
]);

/** Préfixes de noms de paramètres retirés. */
const SENSITIVE_PARAM_PREFIXES = ['x-amz-', 'x-goog-', 'utm_', 'oauth_'];

/** Paramètres d'une signature Azure SAS, retirés seulement si `sig` est présent. */
const AZURE_SAS_PARAMS = new Set(['sv', 'ss', 'srt', 'sp', 'se', 'st', 'spr', 'sip', 'si', 'sr', 'sdd', 'skoid', 'sktid', 'skt', 'ske', 'sks', 'skv', 'rscc', 'rscd', 'rsce', 'rscl', 'rsct']);

/** Paramètres d'expiration accompagnant une URL signée (CloudFront, GCS v2). */
const SIGNED_URL_COMPANIONS = new Set(['expires', 'googleaccessid']);

const JWT_VALUE = /^eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*$/;
const SAFE_FRAGMENT = /^[A-Za-z0-9._~-]{1,128}$/;

function isSensitiveName(lower: string): boolean {
  if (SENSITIVE_PARAM_NAMES.has(lower)) return true;
  return SENSITIVE_PARAM_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function looksLikeSecretValue(value: string): boolean {
  return JWT_VALUE.test(value);
}

function decodeQueryPart(part: string): string {
  try {
    return decodeURIComponent(part.replace(/\+/g, ' '));
  } catch {
    return part;
  }
}

function encodeQueryPart(part: string): string {
  return encodeURIComponent(part).replace(/%20/g, '+');
}

/** Paires nom/valeur d'une chaîne `?a=1&b=2`, sans URLSearchParams (compatible Xray). */
export function parseQuery(search: string): [string, string][] {
  const query = search.startsWith('?') ? search.slice(1) : search;
  const out: [string, string][] = [];
  if (query === '') return out;
  const parts = query.split('&');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] as string;
    if (part === '') continue;
    const eq = part.indexOf('=');
    out.push(eq === -1 ? [decodeQueryPart(part), ''] : [decodeQueryPart(part.slice(0, eq)), decodeQueryPart(part.slice(eq + 1))]);
  }
  return out;
}

/**
 * Nettoie une URL http(s). Retourne `null` si l'URL est invalide ou d'un
 * schéma non pris en charge (about:, file:, data:, moz-extension:…).
 */
export function sanitizeUrl(input: string): SanitizedUrl | null {
  if (typeof input !== 'string' || input.trim() === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.hostname === '') return null;

  const removed: string[] = [];
  if (parsed.username !== '' || parsed.password !== '') {
    removed.push('userinfo');
    parsed.username = '';
    parsed.password = '';
  }

  // Parsing manuel de la query : dans un script d'extension Firefox (Xray),
  // l'itérateur de `URLSearchParams` n'est pas accessible (TypeError).
  const entries = parseQuery(parsed.search);
  const lowerNames = new Set(entries.map(([name]) => name.toLowerCase()));
  const isSignedUrl = lowerNames.has('signature') || lowerNames.has('x-amz-signature') || lowerNames.has('x-goog-signature');
  const isAzureSas = lowerNames.has('sig');

  const kept: [string, string][] = [];
  for (const [name, value] of entries) {
    const lower = name.toLowerCase();
    const drop =
      isSensitiveName(lower) ||
      (isAzureSas && AZURE_SAS_PARAMS.has(lower)) ||
      (isSignedUrl && SIGNED_URL_COMPANIONS.has(lower)) ||
      looksLikeSecretValue(value);
    if (drop) {
      if (!removed.includes(`param:${lower}`)) removed.push(`param:${lower}`);
    } else {
      kept.push([name, value]);
    }
  }
  if (kept.length !== entries.length) parsed.search = kept.map(([name, value]) => `${encodeQueryPart(name)}=${encodeQueryPart(value)}`).join('&');

  if (parsed.hash !== '') {
    const fragment = parsed.hash.slice(1);
    let decoded: string;
    try {
      decoded = decodeURIComponent(fragment);
    } catch {
      decoded = fragment;
    }
    if (!SAFE_FRAGMENT.test(decoded)) {
      removed.push('fragment');
      parsed.hash = '';
    }
  }

  return { url: parsed.toString(), removed };
}

/** Vrai si l'URL est valide et déjà nettoyée (le nettoyage ne la modifierait pas). */
export function isSanitizedUrl(input: string): boolean {
  const result = sanitizeUrl(input);
  return result !== null && result.removed.length === 0 && result.url === input;
}
