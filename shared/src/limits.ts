/**
 * Limites de taille, délais et politique partielle (T025).
 *
 * Tailles en octets UTF-8. Firefox limite les messages hôte → extension à 1 Mo :
 * les réponses de l'hôte doivent rester très petites (MAX_RESPONSE_BYTES).
 */

const KiB = 1024;
const MiB = 1024 * KiB;

export const LIMITS = Object.freeze({
  /** Réponse de clôture d'un chat (cible 300–500 mots ≈ 4 Kio ; marge large). */
  maxSummaryBytes: 64 * KiB,
  /** Réponse de clôture en dessous de laquelle elle est jugée vide/tronquée. */
  minSummaryChars: 120,
  /** Contenu Markdown d'une page ; au-delà, troncature → qualité `partial`. */
  maxPageContentBytes: 1 * MiB,
  /** Sélection volontaire. */
  maxSelectionBytes: 256 * KiB,
  /** Note libre de l'utilisateur. */
  maxUserNoteBytes: 4 * KiB,
  /** Titre de source (caractères). */
  maxTitleChars: 500,
  /** URL de source (caractères, après nettoyage). */
  maxUrlChars: 4096,
  /** Requête Native Messaging sérialisée complète (enveloppe + contenu). */
  maxRequestBytes: 1 * MiB + 64 * KiB,
  /** Réponse de l'hôte sérialisée (limite Firefox : 1 Mo). */
  maxResponseBytes: 16 * KiB,
  /** Message d'erreur/détail renvoyé par l'hôte (caractères). */
  maxMessageChars: 500,
});

export const TIMEOUTS = Object.freeze({
  /** Attente globale de la réponse du chat après envoi (défaut, configurable). */
  chatReplyDefaultMs: 180_000,
  chatReplyMinMs: 30_000,
  chatReplyMaxMs: 900_000,
  /** Délai pour voir apparaître le message utilisateur après envoi ; au-delà : SUBMISSION_UNCERTAIN. */
  submissionConfirmMs: 10_000,
  /** Stabilité du DOM exigée EN PLUS du signal de fin de génération du site. */
  replyStabilityMs: 1_500,
  replyStabilityMinMs: 500,
  replyStabilityMaxMs: 10_000,
  /** Attente d'une réponse de l'hôte natif par tentative. */
  hostResponseMs: 30_000,
  /** Tentatives d'envoi à l'hôte (mêmes requestId/captureId). */
  hostMaxAttempts: 3,
  /** Verrou applicatif Git : au-delà, considéré orphelin (crash) après vérification du PID. */
  gitLockStaleMs: 120_000,
});

/**
 * Politique pour une capture de page partielle (tronquée ou incomplète).
 * - `confirm` : sauvegarde marquée `partial` puis fermeture seulement après accord explicite ;
 * - `refuse`  : rien n'est sauvegardé, onglet conservé.
 * Il n'existe volontairement pas de mode « sauvegarder et fermer en silence ».
 */
export type PartialPagePolicy = 'confirm' | 'refuse';
export const PARTIAL_PAGE_POLICIES: readonly PartialPagePolicy[] = ['confirm', 'refuse'];
export const DEFAULT_PARTIAL_PAGE_POLICY: PartialPagePolicy = 'confirm';

/** Longueur UTF-8 en octets, sans dépendre de TextEncoder (partagé navigateur/Node). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Tronque un texte à `maxBytes` octets UTF-8 sans couper de caractère.
 * Retourne le texte et un indicateur de troncature (jamais de perte silencieuse).
 */
export function truncateUtf8(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (utf8ByteLength(text) <= maxBytes) return { text, truncated: false };
  let bytes = 0;
  let end = 0;
  for (const char of text) {
    const size = utf8ByteLength(char);
    if (bytes + size > maxBytes) break;
    bytes += size;
    end += char.length;
  }
  return { text: text.slice(0, end), truncated: true };
}

export function clampChatReplyTimeout(ms: number): number {
  if (!Number.isFinite(ms)) return TIMEOUTS.chatReplyDefaultMs;
  return Math.min(TIMEOUTS.chatReplyMaxMs, Math.max(TIMEOUTS.chatReplyMinMs, Math.round(ms)));
}
