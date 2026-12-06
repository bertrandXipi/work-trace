/**
 * États visibles courts (T060) : badge du bouton d'action + une notification
 * par onglet, remplacée à chaque étape (identifiant stable) pour ne pas
 * empiler les alertes.
 *
 * Règle de confidentialité : les messages sont des textes FIXES. Ils ne
 * contiennent jamais le contenu capturé, le titre ni l'URL de la page, ni les
 * messages libres renvoyés par l'hôte (seulement leur code stable, traduit par
 * le catalogue partagé).
 *
 * Toute erreur d'affichage est avalée : l'UI ne doit jamais changer l'issue
 * d'une capture (ni empêcher une fermeture, ni en provoquer une).
 */

import { ERROR_CATALOG, type ErrorCode } from '@work-trace/shared';
import type { ExtensionApi } from '../background/browser-api.js';
import type { OperationPhase } from '../background/state.js';

export const NOTIFICATION_TITLE = 'Garder et fermer';

export const STATUS_MESSAGES = Object.freeze({
  checking: 'Vérification…',
  capturing: 'Capture de l’onglet…',
  saving: 'Sauvegarde Git…',
  closing: 'Commit vérifié, fermeture de l’onglet…',
  resumed: 'Reprise de la capture précédente (mêmes identifiants).',
  closed: 'Sauvegardé dans Git, onglet fermé.',
  closedAlreadySaved: 'Déjà sauvegardé dans Git, onglet fermé.',
  tabGone: 'Sauvegardé dans Git (l’onglet était déjà fermé).',
  chatSubmitting: 'Demande de synthèse dans le fil…',
  chatRecovering: 'Reprise : recherche de la réponse au prompt déjà envoyé (aucun nouvel envoi)…',
  chatWaiting: 'Prompt de clôture envoyé : génération de la synthèse… (ne ferme pas et ne change pas de conversation)',
  chatRecoverHint: 'Le prompt de clôture est peut-être déjà dans le fil. Réappuie sur le raccourci pour sauvegarder la réponse existante (aucun nouvel envoi), ou sélectionne-la et « Capturer la sélection et fermer ».',
  chatUnsupported: 'Chat IA non pris en charge : rien n’a été envoyé, onglet conservé. Copie le prompt de clôture (options) dans le fil, puis sélectionne la réponse et « Capturer la sélection et fermer ».',
});

export function retryMessage(attempt: number, maxAttempts: number): string {
  return `Reprise : nouvel essai ${attempt}/${maxAttempts} avec les mêmes identifiants…`;
}

const BADGE: Readonly<Record<OperationPhase | 'error' | 'saved_not_closed' | 'info', { text: string; color: string }>> = Object.freeze({
  checking: { text: '…', color: '#5b6573' },
  capturing: { text: '…', color: '#5b6573' },
  saving: { text: 'Git', color: '#1f6feb' },
  retrying: { text: '↻', color: '#b7791f' },
  closing: { text: '✓', color: '#2f855a' },
  saved_not_closed: { text: '✓', color: '#2f855a' },
  error: { text: '!', color: '#c53030' },
  info: { text: 'i', color: '#5b6573' },
});

export type BadgeState = keyof typeof BADGE;

export class StatusReporter {
  readonly #api: ExtensionApi;

  constructor(api: ExtensionApi) {
    this.#api = api;
  }

  static notificationId(tabId: number): string {
    return `work-trace-tab-${tabId}`;
  }

  async badge(tabId: number, state: BadgeState): Promise<void> {
    const { text, color } = BADGE[state];
    try {
      await this.#api.action.setBadgeBackgroundColor({ color, tabId });
      await this.#api.action.setBadgeText({ text, tabId });
    } catch {
      // Onglet fermé entre-temps ou API indisponible : sans conséquence.
    }
  }

  async notify(tabId: number, message: string): Promise<void> {
    try {
      await this.#api.notifications.create(StatusReporter.notificationId(tabId), { type: 'basic', title: NOTIFICATION_TITLE, message });
    } catch {
      // Notifications désactivées par l'utilisateur/OS : le badge reste.
    }
  }

  async phase(tabId: number, phase: OperationPhase, message?: string): Promise<void> {
    await this.badge(tabId, phase);
    await this.notify(tabId, message ?? phaseMessage(phase));
  }

  async error(tabId: number, code: ErrorCode): Promise<void> {
    await this.badge(tabId, 'error');
    await this.notify(tabId, ERROR_CATALOG[code].message);
  }
}

function phaseMessage(phase: OperationPhase): string {
  switch (phase) {
    case 'checking':
      return STATUS_MESSAGES.checking;
    case 'capturing':
      return STATUS_MESSAGES.capturing;
    case 'saving':
    case 'retrying':
      return STATUS_MESSAGES.saving;
    case 'closing':
      return STATUS_MESSAGES.closing;
  }
}
