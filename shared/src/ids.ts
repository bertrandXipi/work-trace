/**
 * Identifiants : `captureId` opaque et daté, `requestId` UUID v4.
 * Utilise Web Crypto (`globalThis.crypto`), présent dans Firefox et Node ≥ 20.
 */

interface CryptoLike {
  getRandomValues<T extends Uint8Array>(array: T): T;
  randomUUID(): string;
}

function webCrypto(): CryptoLike {
  const candidate = (globalThis as { crypto?: CryptoLike }).crypto;
  if (candidate === undefined || typeof candidate.getRandomValues !== 'function' || typeof candidate.randomUUID !== 'function') {
    throw new Error('Web Crypto indisponible : impossible de générer un identifiant sûr');
  }
  return candidate;
}

/** `cap_YYYYMMDDTHHMMSSZ_<6 hex>` (horodatage UTC). */
export const CAPTURE_ID_PATTERN = /^cap_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z_([0-9a-f]{6})$/;
export const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

export function newCaptureId(now: Date = new Date(), randomBytes?: Uint8Array): string {
  if (Number.isNaN(now.getTime())) throw new Error('Date invalide pour captureId');
  const year = now.getUTCFullYear();
  if (year < 2000 || year > 9999) throw new Error('Année hors plage pour captureId');
  const bytes = randomBytes ?? webCrypto().getRandomValues(new Uint8Array(3));
  if (bytes.length < 3) throw new Error('Au moins 3 octets aléatoires requis');
  const suffix = Array.from(bytes.subarray(0, 3), (b) => b.toString(16).padStart(2, '0')).join('');
  const stamp =
    pad(year, 4) +
    pad(now.getUTCMonth() + 1, 2) +
    pad(now.getUTCDate(), 2) +
    'T' +
    pad(now.getUTCHours(), 2) +
    pad(now.getUTCMinutes(), 2) +
    pad(now.getUTCSeconds(), 2) +
    'Z';
  return `cap_${stamp}_${suffix}`;
}

export function newRequestId(): string {
  return webCrypto().randomUUID().toLowerCase();
}

export interface CaptureIdParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly timestamp: Date;
  readonly suffix: string;
}

/** Décompose un captureId ; `null` si format ou date calendaire invalide. */
export function parseCaptureId(value: unknown): CaptureIdParts | null {
  if (typeof value !== 'string') return null;
  const m = CAPTURE_ID_PATTERN.exec(value);
  if (m === null) return null;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  const suffix = m[7] as string;
  if (year < 2000) return null;
  const timestamp = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    timestamp.getUTCFullYear() !== year ||
    timestamp.getUTCMonth() !== month - 1 ||
    timestamp.getUTCDate() !== day ||
    timestamp.getUTCHours() !== hour ||
    timestamp.getUTCMinutes() !== minute ||
    timestamp.getUTCSeconds() !== second
  ) {
    return null;
  }
  return { year, month, day, timestamp, suffix };
}

export function isCaptureId(value: unknown): value is string {
  return parseCaptureId(value) !== null;
}

export function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
}
