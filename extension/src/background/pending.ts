/**
 * État minimal persistant pour la reprise (T016, T058).
 *
 * Stocké dans `storage.session` (mémoire du navigateur, effacé à sa fermeture,
 * jamais écrit sur disque) : la DERNIÈRE requête non confirmée par onglet.
 * Il est écrit AVANT le premier envoi à l'hôte et effacé dès qu'un commit est
 * confirmé ou que l'hôte refuse définitivement (`blocked`).
 *
 * Usage : si l'event page a été arrêtée pendant un envoi, ou si tous les
 * essais automatiques ont échoué (délai, hôte absent, `not_committed`…), un
 * nouvel appui sur le même onglet, même URL épurée, même mode ET même contenu
 * renvoie la requête stockée À L'IDENTIQUE (mêmes requestId/captureId) :
 * l'hôte répond `already_saved` si le commit avait eu lieu, sans doublon.
 * Contenu différent ⇒ nouvelle capture, nouveaux IDs.
 *
 * Aucun listener d'onglet n'est utilisé pour le nettoyage : entrées bornées
 * en nombre et en âge, élaguées à chaque écriture.
 */

import { validateHostRequest, type SaveCaptureRequest } from '@work-trace/shared';
import type { StorageArea } from './browser-api.js';
import type { CaptureMode } from './state.js';
import type { FrozenTarget } from './target.js';

export const PENDING_STORAGE_KEY = 'pendingCaptures';
export const PENDING_MAX_ENTRIES = 20;
export const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface PendingEntry {
  readonly tabId: number;
  readonly mode: CaptureMode;
  readonly sanitizedUrl: string;
  readonly request: SaveCaptureRequest;
  readonly updatedAt: number;
}

function isEntry(value: unknown): value is PendingEntry {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['tabId'] === 'number' &&
    (v['mode'] === 'main' || v['mode'] === 'selection') &&
    typeof v['sanitizedUrl'] === 'string' &&
    typeof v['updatedAt'] === 'number' &&
    validateHostRequest(v['request']).ok &&
    (v['request'] as { operation?: unknown }).operation === 'saveCapture'
  );
}

async function readAll(session: StorageArea): Promise<PendingEntry[]> {
  try {
    const raw = (await session.get(PENDING_STORAGE_KEY))[PENDING_STORAGE_KEY];
    return Array.isArray(raw) ? raw.filter(isEntry) : [];
  } catch {
    return [];
  }
}

async function writeAll(session: StorageArea, entries: readonly PendingEntry[], now: number): Promise<void> {
  const kept = entries
    .filter((e) => now - e.updatedAt <= PENDING_MAX_AGE_MS)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, PENDING_MAX_ENTRIES);
  await session.set({ [PENDING_STORAGE_KEY]: kept });
}

function contentOf(request: SaveCaptureRequest): string {
  const capture = request.capture;
  return capture.kind === 'chat_closing_summary' ? capture.summaryMarkdown : capture.contentMarkdown;
}

/** Requête non confirmée réutilisable pour cet onglet/URL/mode/contenu, sinon `undefined`. */
export async function findReusableRequest(session: StorageArea, target: FrozenTarget, content: string, now: number = Date.now()): Promise<SaveCaptureRequest | undefined> {
  if (target.sanitizedUrl === null) return undefined;
  const entry = (await readAll(session)).find((e) => e.tabId === target.tabId);
  if (entry === undefined || now - entry.updatedAt > PENDING_MAX_AGE_MS) return undefined;
  if (entry.mode !== target.mode || entry.sanitizedUrl !== target.sanitizedUrl) return undefined;
  return contentOf(entry.request) === content ? entry.request : undefined;
}

export async function rememberPending(session: StorageArea, target: FrozenTarget, request: SaveCaptureRequest, now: number = Date.now()): Promise<void> {
  if (target.sanitizedUrl === null) return;
  const others = (await readAll(session)).filter((e) => e.tabId !== target.tabId);
  await writeAll(session, [...others, { tabId: target.tabId, mode: target.mode, sanitizedUrl: target.sanitizedUrl, request, updatedAt: now }], now);
}

export async function forgetPending(session: StorageArea, tabId: number, now: number = Date.now()): Promise<void> {
  const entries = await readAll(session);
  if (!entries.some((e) => e.tabId === tabId)) return;
  await writeAll(session, entries.filter((e) => e.tabId !== tabId), now);
}
