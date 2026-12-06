/**
 * Choix de stratégie (T087) et extraction ponctuelle.
 *
 *  - commande sélection → extracteur de sélection ;
 *  - commande principale :
 *      · service de chat connu avec adaptateur PRÊT → mode chat (sprint s4) ;
 *      · service de chat connu sans adaptateur prêt → arrêt sûr
 *        (UNSUPPORTED_SITE), onglet ouvert, mode sélection proposé : on ne
 *        traite JAMAIS un fil de chat comme une page ordinaire ;
 *      · sinon → page web ordinaire.
 *
 * Tout résultat des scripts injectés est une donnée non fiable, validée ici.
 */

import type { ErrorCode, KnownChatSite } from '@work-trace/shared';
import { knownChatSite, sanitizeUrl } from '@work-trace/shared';
import type { ExtensionApi, InjectionResult } from './browser-api.js';
import type { FrozenTarget } from './target.js';
import { SELECTION_RESULT_VERSION } from '../injected/selection-protocol.js';
import { PAGE_RESULT_VERSION } from '../injected/page-protocol.js';

/** Chemins des scripts injectés dans `dist/` (relatifs à la racine de l'extension). */
export const SELECTION_EXTRACTOR_FILE = '/injected/selection-extractor.js';
export const PAGE_EXTRACTOR_FILE = '/injected/page-extractor.js';

export const SELECTION_COMMAND = 'capture-selection-close';
export const MAIN_COMMAND = 'capture-close-current-tab';

export type RouteDecision =
  | { readonly kind: 'selection' }
  | { readonly kind: 'page' }
  | { readonly kind: 'chat'; readonly site: KnownChatSite; readonly adapterId: string }
  | { readonly kind: 'chat_unsupported'; readonly site: KnownChatSite; readonly suggestedCommand: typeof SELECTION_COMMAND };

/** Renvoie l'ID d'un adaptateur PRÊT (validé ou activé explicitement) pour ce site, sinon null. */
export type ChatAdapterLookup = (site: KnownChatSite, target: FrozenTarget) => string | null;

export const NO_CHAT_ADAPTER: ChatAdapterLookup = () => null;

export function route(target: FrozenTarget, chatAdapterFor: ChatAdapterLookup = NO_CHAT_ADAPTER): RouteDecision {
  if (target.mode === 'selection') return { kind: 'selection' };
  const site = knownChatSite(target.rawUrl);
  if (site === null) return { kind: 'page' };
  const adapterId = chatAdapterFor(site, target);
  return adapterId === null ? { kind: 'chat_unsupported', site, suggestedCommand: SELECTION_COMMAND } : { kind: 'chat', site, adapterId };
}

type SelectionCode = Extract<ErrorCode, 'EMPTY_SELECTION' | 'PAYLOAD_TOO_LARGE' | 'NOT_INJECTABLE' | 'THREAD_CHANGED'>;

export type ExtractionOutcome = { readonly ok: true; readonly markdown: string } | { readonly ok: false; readonly code: SelectionCode };

export interface PageContent {
  readonly markdown: string;
  readonly title: string;
  readonly lang: string | null;
  readonly truncated: boolean;
}

export type PageExtractionOutcome = { readonly ok: true; readonly page: PageContent } | { readonly ok: false; readonly code: Extract<ErrorCode, 'EMPTY_CONTENT' | 'NOT_INJECTABLE' | 'THREAD_CHANGED'> };

function topFrameResult(results: readonly InjectionResult[]): InjectionResult | undefined {
  return results.find((r) => r.frameId === 0) ?? (results.length === 1 ? results[0] : undefined);
}

function sameDocument(url: unknown, target: FrozenTarget): boolean {
  if (typeof url !== 'string') return false;
  const seen = sanitizeUrl(url);
  return seen !== null && seen.url === target.sanitizedUrl;
}

/** Valide strictement la valeur renvoyée par le script injecté (donnée non fiable). */
export function interpretSelectionResult(value: unknown, target: FrozenTarget): ExtractionOutcome {
  if (typeof value !== 'object' || value === null) return { ok: false, code: 'NOT_INJECTABLE' };
  const r = value as Record<string, unknown>;
  if (r['v'] !== SELECTION_RESULT_VERSION || typeof r['url'] !== 'string') return { ok: false, code: 'NOT_INJECTABLE' };
  // Le document lu doit être celui de la cible figée (pas de navigation entre-temps).
  if (!sameDocument(r['url'], target)) return { ok: false, code: 'THREAD_CHANGED' };
  switch (r['status']) {
    case 'empty':
      return { ok: false, code: 'EMPTY_SELECTION' };
    case 'too_large':
      return { ok: false, code: 'PAYLOAD_TOO_LARGE' };
    case 'ok': {
      const markdown = r['markdown'];
      if (typeof markdown !== 'string') return { ok: false, code: 'NOT_INJECTABLE' };
      if (markdown.trim() === '') return { ok: false, code: 'EMPTY_SELECTION' };
      return { ok: true, markdown };
    }
    default:
      return { ok: false, code: 'NOT_INJECTABLE' };
  }
}

export function interpretPageResult(value: unknown, target: FrozenTarget): PageExtractionOutcome {
  if (typeof value !== 'object' || value === null) return { ok: false, code: 'NOT_INJECTABLE' };
  const r = value as Record<string, unknown>;
  if (r['v'] !== PAGE_RESULT_VERSION || typeof r['url'] !== 'string') return { ok: false, code: 'NOT_INJECTABLE' };
  if (!sameDocument(r['url'], target)) return { ok: false, code: 'THREAD_CHANGED' };
  if (r['status'] === 'empty') return { ok: false, code: 'EMPTY_CONTENT' };
  if (r['status'] !== 'ok') return { ok: false, code: 'NOT_INJECTABLE' };
  const { markdown, title, lang, truncated } = r;
  if (typeof markdown !== 'string' || typeof title !== 'string' || typeof truncated !== 'boolean' || (lang !== null && typeof lang !== 'string')) return { ok: false, code: 'NOT_INJECTABLE' };
  if (markdown.trim() === '') return { ok: false, code: 'EMPTY_CONTENT' };
  return { ok: true, page: { markdown, title, lang: lang as string | null, truncated } };
}

async function injectFile(api: ExtensionApi, target: FrozenTarget, file: string): Promise<InjectionResult | null> {
  let results: InjectionResult[];
  try {
    results = await api.scripting.executeScript({ target: { tabId: target.tabId, allFrames: false }, files: [file] });
  } catch (error) {
    console.warn('[work-trace] executeScript a échoué', file, error instanceof Error ? error.message : String(error));
    return null;
  }
  if (!Array.isArray(results)) return null;
  const top = topFrameResult(results);
  if (top === undefined || top.error !== undefined) {
    console.warn('[work-trace] résultat d’injection invalide', file, top === undefined ? 'aucun cadre' : String(top.error));
    return null;
  }
  return top;
}

/**
 * Injecte l'extracteur dans l'onglet figé (cadre principal seulement).
 * Tout échec d'injection (page protégée, visionneuse PDF, page d'erreur,
 * onglet fermé) devient NOT_INJECTABLE : l'onglet reste ouvert et aucune
 * permission supplémentaire n'est demandée.
 */
export async function extractSelectionFromTab(api: ExtensionApi, target: FrozenTarget): Promise<ExtractionOutcome> {
  const top = await injectFile(api, target, SELECTION_EXTRACTOR_FILE);
  return top === null ? { ok: false, code: 'NOT_INJECTABLE' } : interpretSelectionResult(top.result, target);
}

export async function extractPageFromTab(api: ExtensionApi, target: FrozenTarget): Promise<PageExtractionOutcome> {
  const top = await injectFile(api, target, PAGE_EXTRACTOR_FILE);
  return top === null ? { ok: false, code: 'NOT_INJECTABLE' } : interpretPageResult(top.result, target);
}

export const PARTIAL_CONFIRM_MESSAGE =
  'Garder et fermer : la page est trop longue, seule une partie peut être enregistrée (marquée « partielle »).\n\nOK = enregistrer la partie capturée puis fermer l’onglet.\nAnnuler = ne rien enregistrer, l’onglet reste ouvert.';

/**
 * Décision EXPLICITE de l'utilisateur pour une capture partielle (T091) :
 * boîte `confirm()` native affichée dans l'onglet concerné (monde isolé du
 * script d'extension : la page ne peut pas la remplacer). Toute erreur ou
 * absence de réponse vaut refus.
 */
export async function confirmPartialInTab(api: ExtensionApi, target: FrozenTarget): Promise<boolean> {
  try {
    const results = await api.scripting.executeScript({
      target: { tabId: target.tabId, allFrames: false },
      func: (message: string) => window.confirm(message),
      args: [PARTIAL_CONFIRM_MESSAGE],
    });
    const top = Array.isArray(results) ? topFrameResult(results) : undefined;
    return top !== undefined && top.error === undefined && top.result === true;
  } catch {
    return false;
  }
}
