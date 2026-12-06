/**
 * Garde de fermeture (T057, T059).
 *
 * Appelée UNIQUEMENT après une réponse hôte `saved`/`already_saved` validée
 * par `isCommitConfirmedFor`. Avant `tabs.remove(tabId)` on revérifie que :
 *  - l'onglet figé existe encore ;
 *  - il est toujours dans la même fenêtre ;
 *  - son URL épurée est identique à celle du déclenchement (après une
 *    navigation, Firefox retire le droit `activeTab` et masque l'URL : l'onglet
 *    n'est alors pas fermé, ce qui est le comportement sûr voulu).
 * Sinon : pas de fermeture, issue `saved_not_closed` (le commit reste acquis).
 * Si `tabs.remove` échoue : `saved_not_closed`, jamais d'annulation du commit.
 *
 * Fenêtre de course (documentée, non éliminable) : entre le `tabs.get` de
 * contrôle et l'exécution de `tabs.remove`, l'onglet peut naviguer. Les deux
 * appels se suivent sans autre `await` ; l'intervalle est de l'ordre d'un
 * aller-retour IPC (quelques millisecondes). Seul l'onglet `tabId` figé peut
 * être fermé : aucun autre onglet n'est jamais ciblé.
 */

import { sanitizeUrl } from '@work-trace/shared';
import type { ExtensionApi } from './browser-api.js';
import type { FrozenTarget } from './target.js';

export type CloseOutcome =
  | { readonly closed: true }
  | { readonly closed: false; readonly reason: 'TAB_GONE' | 'TARGET_CHANGED' | 'CLOSE_FAILED' };

export async function closeIfStillSameTarget(api: ExtensionApi, target: FrozenTarget): Promise<CloseOutcome> {
  let tab;
  try {
    tab = await api.tabs.get(target.tabId);
  } catch {
    return { closed: false, reason: 'TAB_GONE' };
  }
  if (tab.id !== target.tabId || tab.windowId !== target.windowId) return { closed: false, reason: 'TARGET_CHANGED' };
  if (typeof tab.url !== 'string' || target.sanitizedUrl === null) return { closed: false, reason: 'TARGET_CHANGED' };
  const current = sanitizeUrl(tab.url);
  if (current === null || current.url !== target.sanitizedUrl) return { closed: false, reason: 'TARGET_CHANGED' };
  try {
    await api.tabs.remove(target.tabId);
  } catch {
    return { closed: false, reason: 'CLOSE_FAILED' };
  }
  return { closed: true };
}
