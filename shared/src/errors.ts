/**
 * Codes d'erreur stables (T024), partagés par l'extension, l'hôte et le worker.
 *
 * Règle commune : toute erreur laisse l'onglet ouvert. Un code n'est jamais
 * renommé ni réaffecté ; on en ajoute de nouveaux si besoin.
 */

/** Étape où l'erreur survient ; sert à l'UI et au diagnostic. */
export type ErrorStage = 'precheck' | 'submission' | 'reply' | 'capture' | 'transport' | 'host' | 'git' | 'close';

export interface ErrorInfo {
  readonly stage: ErrorStage;
  /** Un retry avec les mêmes requestId/captureId est pertinent. */
  readonly retryable: boolean;
  /** Le prompt de clôture a pu être envoyé : ne jamais le renvoyer automatiquement. */
  readonly promptMayBeSent: boolean;
  /** Message court, sans contenu ni URL, affichable dans une notification. */
  readonly message: string;
}

export const ERROR_CATALOG = {
  // Précontrôles (aucun envoi)
  UNSUPPORTED_SITE: { stage: 'precheck', retryable: false, promptMayBeSent: false, message: 'Site non pris en charge : utilise « Capturer la sélection ».' },
  ADAPTER_BROKEN: { stage: 'precheck', retryable: false, promptMayBeSent: false, message: 'Interface du chat non reconnue : adaptateur désactivé, utilise la sélection.' },
  EXCLUDED: { stage: 'precheck', retryable: false, promptMayBeSent: false, message: 'Site ou page exclu par ta politique : rien n’est capturé.' },
  DRAFT_PRESENT: { stage: 'precheck', retryable: false, promptMayBeSent: false, message: 'Brouillon non envoyé dans le champ : rien n’a été modifié.' },
  GENERATION_ACTIVE: { stage: 'precheck', retryable: true, promptMayBeSent: false, message: 'Une réponse est en cours de génération : réessaie une fois terminée.' },
  THREAD_UNIDENTIFIED: { stage: 'precheck', retryable: false, promptMayBeSent: false, message: 'Impossible d’identifier le fil de manière fiable.' },
  NOT_INJECTABLE: { stage: 'precheck', retryable: false, promptMayBeSent: false, message: 'Page non capturable (about:, page d’extension, PDF, site Mozilla) : onglet conservé.' },
  OPERATION_IN_PROGRESS: { stage: 'precheck', retryable: false, promptMayBeSent: false, message: 'Une capture est déjà en cours sur cet onglet.' },

  // Soumission du prompt
  NOT_SUBMITTED: { stage: 'submission', retryable: true, promptMayBeSent: false, message: 'Le prompt n’a pas pu être envoyé.' },
  SUBMISSION_UNCERTAIN: { stage: 'submission', retryable: false, promptMayBeSent: true, message: 'Envoi incertain : vérifie si le prompt est apparu dans le fil (pas de renvoi).' },

  // Attente / validation de la réponse
  REPLY_TIMEOUT: { stage: 'reply', retryable: false, promptMayBeSent: true, message: 'Délai dépassé : la réponse existante peut être sauvegardée manuellement.' },
  THREAD_CHANGED: { stage: 'reply', retryable: false, promptMayBeSent: true, message: 'Le fil ou la page a changé pendant l’attente.' },
  INVALID_REPLY: { stage: 'reply', retryable: false, promptMayBeSent: true, message: 'Réponse de clôture invalide ou hors format.' },
  OLD_REPLY: { stage: 'reply', retryable: false, promptMayBeSent: true, message: 'Seule une ancienne réponse a été trouvée : rien n’est sauvegardé.' },
  CANCELLED: { stage: 'reply', retryable: false, promptMayBeSent: true, message: 'Attente annulée : le prompt déjà envoyé reste dans le fil.' },

  // Capture page / sélection
  EMPTY_SELECTION: { stage: 'capture', retryable: false, promptMayBeSent: false, message: 'Sélection vide : sélectionne le texte à garder.' },
  EMPTY_CONTENT: { stage: 'capture', retryable: false, promptMayBeSent: false, message: 'Aucun contenu lisible extrait de la page.' },
  PARTIAL_NOT_CONFIRMED: { stage: 'capture', retryable: false, promptMayBeSent: false, message: 'Capture partielle non confirmée : onglet conservé.' },
  PAYLOAD_TOO_LARGE: { stage: 'capture', retryable: false, promptMayBeSent: false, message: 'Contenu trop volumineux pour être sauvegardé.' },

  // Transport Native Messaging
  HOST_UNAVAILABLE: { stage: 'transport', retryable: true, promptMayBeSent: false, message: 'Hôte local injoignable : onglet conservé.' },
  HOST_TIMEOUT: { stage: 'transport', retryable: true, promptMayBeSent: false, message: 'Pas de réponse de l’hôte : nouvel essai avec les mêmes identifiants.' },
  PROTOCOL_MISMATCH: { stage: 'transport', retryable: false, promptMayBeSent: false, message: 'Version de protocole incompatible entre extension et hôte.' },
  INVALID_RESPONSE: { stage: 'transport', retryable: true, promptMayBeSent: false, message: 'Réponse de l’hôte illisible : onglet conservé.' },

  // Hôte : validation et politiques
  INVALID_REQUEST: { stage: 'host', retryable: false, promptMayBeSent: false, message: 'Requête refusée par l’hôte (format invalide).' },
  SECRET_DETECTED: { stage: 'host', retryable: false, promptMayBeSent: false, message: 'Secret probable détecté : capture bloquée pour revue locale.' },
  ID_CONFLICT: { stage: 'host', retryable: false, promptMayBeSent: false, message: 'Identifiant de capture déjà utilisé pour un autre contenu.' },
  CONFIG_INVALID: { stage: 'host', retryable: false, promptMayBeSent: false, message: 'Configuration locale invalide : capture refusée par sécurité.' },

  // Git
  REPO_INVALID: { stage: 'git', retryable: false, promptMayBeSent: false, message: 'Dépôt Git absent ou dans un état non géré (rebase, HEAD détaché…).' },
  REPO_BUSY: { stage: 'git', retryable: true, promptMayBeSent: false, message: 'Dépôt verrouillé par une autre opération : réessaie.' },
  HEAD_CHANGED: { stage: 'git', retryable: true, promptMayBeSent: false, message: 'La branche a bougé pendant le commit : réessaie.' },
  GIT_FAILED: { stage: 'git', retryable: true, promptMayBeSent: false, message: 'Échec Git : onglet conservé.' },
  NOT_COMMITTED: { stage: 'git', retryable: true, promptMayBeSent: false, message: 'Fichier écrit mais non committé : récupérable, onglet conservé.' },
  WRITE_FAILED: { stage: 'git', retryable: true, promptMayBeSent: false, message: 'Écriture du fichier impossible (disque, droits).' },

  // Fermeture
  CLOSE_FAILED: { stage: 'close', retryable: false, promptMayBeSent: false, message: 'Sauvegardé, mais l’onglet est encore ouvert.' },
  TARGET_CHANGED: { stage: 'close', retryable: false, promptMayBeSent: false, message: 'Sauvegardé ; l’onglet a changé, il n’est pas fermé.' },

  INTERNAL: { stage: 'host', retryable: false, promptMayBeSent: false, message: 'Erreur interne : onglet conservé.' },
} as const satisfies Record<string, ErrorInfo>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export const ERROR_CODES: readonly ErrorCode[] = Object.freeze(Object.keys(ERROR_CATALOG) as ErrorCode[]);

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CATALOG, value);
}

export function errorInfo(code: ErrorCode): ErrorInfo {
  return ERROR_CATALOG[code];
}

/** Codes qu'une réponse hôte `blocked` peut porter (refus de politique, sans retry). */
export const BLOCKED_CODES = [
  'EXCLUDED',
  'SECRET_DETECTED',
  'PAYLOAD_TOO_LARGE',
  'INVALID_REQUEST',
  'ID_CONFLICT',
  'CONFIG_INVALID',
  'PROTOCOL_MISMATCH',
] as const satisfies readonly ErrorCode[];
export type BlockedCode = (typeof BLOCKED_CODES)[number];

/** Codes qu'une réponse hôte `not_committed` peut porter (fichier écrit, pas de commit vérifié). */
export const NOT_COMMITTED_CODES = ['NOT_COMMITTED', 'GIT_FAILED', 'HEAD_CHANGED', 'REPO_BUSY'] as const satisfies readonly ErrorCode[];
export type NotCommittedCode = (typeof NOT_COMMITTED_CODES)[number];

/** Codes qu'une réponse hôte `error` peut porter. */
export const HOST_ERROR_CODES = [
  'INVALID_REQUEST',
  'PROTOCOL_MISMATCH',
  'REPO_INVALID',
  'REPO_BUSY',
  'HEAD_CHANGED',
  'GIT_FAILED',
  'WRITE_FAILED',
  'CONFIG_INVALID',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL',
  // Ajout s2 : même captureId, contenu différent (collision refusée, sans retry).
  'ID_CONFLICT',
] as const satisfies readonly ErrorCode[];
export type HostErrorCode = (typeof HOST_ERROR_CODES)[number];

/** Erreur typée transportant un code stable. */
export class WorkTraceError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, detail?: string) {
    super(detail === undefined ? ERROR_CATALOG[code].message : `${ERROR_CATALOG[code].message} (${detail})`);
    this.name = 'WorkTraceError';
    this.code = code;
  }
}
