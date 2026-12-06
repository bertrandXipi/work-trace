/**
 * Cible figée au déclenchement (T052).
 *
 * `tabId`, `windowId`, URL (brute et épurée), titre, `requestId`, `captureId`
 * et horodatage sont fixés UNE fois, au moment de la commande, puis l'objet
 * est gelé : aucune étape ultérieure ne relit « l'onglet actif » ni ne change
 * de cible, même si l'utilisateur change d'onglet pendant la sauvegarde.
 */

import { LIMITS, newCaptureId, newRequestId, sanitizeUrl } from '@work-trace/shared';
import type { Tab } from './browser-api.js';
import type { CaptureMode } from './state.js';

export interface FrozenTarget {
  readonly tabId: number;
  readonly windowId: number;
  readonly mode: CaptureMode;
  /** URL brute vue au déclenchement : sert aux exclusions (motifs) et n'est jamais envoyée. */
  readonly rawUrl: string;
  /** URL épurée (jetons, traceurs, fragments retirés) ; `null` si non http(s). */
  readonly sanitizedUrl: string | null;
  readonly title: string;
  readonly requestId: string;
  readonly captureId: string;
  /** ISO 8601 avec le décalage local (ex. 2026-09-26T08:08:00+02:00). */
  readonly capturedAt: string;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Date locale ISO 8601 à la seconde, avec décalage explicite (`+02:00`, `Z` si UTC). */
export function isoWithOffset(date: Date): string {
  const offsetMinutes = -date.getTimezoneOffset();
  const local = `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  if (offsetMinutes === 0) return `${local}Z`;
  const sign = offsetMinutes > 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return `${local}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

// eslint-disable-next-line no-control-regex -- nettoyage volontaire des caractères de contrôle
const TITLE_CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]+/g;

/** Titre sur une ligne, sans caractères de contrôle, borné. */
export function cleanTitle(title: string | undefined): string {
  if (title === undefined) return '';
  const flat = title.replace(TITLE_CONTROL, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, LIMITS.maxTitleChars).join('');
}

export interface FreezeInput {
  readonly tab: Tab;
  readonly mode: CaptureMode;
  readonly now?: Date;
}

/**
 * Fige la cible. Retourne `null` si l'onglet n'a pas d'identifiant, de fenêtre
 * ou d'URL lisible (sans permission sur l'onglet, Firefox masque l'URL).
 */
export function freezeTarget({ tab, mode, now = new Date() }: FreezeInput): FrozenTarget | null {
  if (typeof tab.id !== 'number' || tab.id < 0 || typeof tab.windowId !== 'number' || typeof tab.url !== 'string' || tab.url === '') return null;
  const sanitized = sanitizeUrl(tab.url);
  return Object.freeze({
    tabId: tab.id,
    windowId: tab.windowId,
    mode,
    rawUrl: tab.url,
    sanitizedUrl: sanitized === null ? null : sanitized.url,
    title: cleanTitle(tab.title),
    requestId: newRequestId(),
    captureId: newCaptureId(now),
    capturedAt: isoWithOffset(now),
  });
}
