/**
 * Configuration locale (hôte + réglages partagés), sans accès disque ici :
 * l'hôte lit le fichier, ce module valide et applique les défauts.
 *
 * - Vault par défaut `~/work-memory`, jamais créé implicitement.
 * - Aucun remote ni push : il n'existe volontairement pas d'option de push en V1.
 * - Toute appel LLM additionnel du produit est désactivé par défaut (`aiMode: off`).
 */

import { DEFAULT_PARTIAL_PAGE_POLICY, PARTIAL_PAGE_POLICIES, TIMEOUTS, clampChatReplyTimeout, type PartialPagePolicy } from './limits.js';
import type { ParseResult } from './exclusions.js';

export const CONFIG_VERSION = 1;
export const DEFAULT_VAULT_PATH = '~/work-memory';
export const GECKO_EXTENSION_ID = 'garder-et-fermer@work-trace.local';

export type AiMode = 'off' | 'local' | 'remote';
export const AI_MODES: readonly AiMode[] = ['off', 'local', 'remote'];

export interface WorkTraceConfig {
  readonly version: typeof CONFIG_VERSION;
  /** Chemin du dépôt Git (vault Obsidian) : absolu ou commençant par `~/`. */
  readonly vaultPath: string;
  /** Fichier JSON de politique d'exclusion, ou null pour une politique vide. */
  readonly exclusionsPath: string | null;
  readonly chatReplyTimeoutMs: number;
  readonly replyStabilityMs: number;
  readonly partialPagePolicy: PartialPagePolicy;
  readonly aiMode: AiMode;
}

export const DEFAULT_CONFIG: WorkTraceConfig = Object.freeze({
  version: CONFIG_VERSION,
  vaultPath: DEFAULT_VAULT_PATH,
  exclusionsPath: null,
  chatReplyTimeoutMs: TIMEOUTS.chatReplyDefaultMs,
  replyStabilityMs: TIMEOUTS.replyStabilityMs,
  partialPagePolicy: DEFAULT_PARTIAL_PAGE_POLICY,
  aiMode: 'off',
});

function isUsablePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024) return false;
  // eslint-disable-next-line no-control-regex -- détection volontaire de caractères de contrôle
  if (/[\u0000-\u001f]/.test(value)) return false;
  if (!(value.startsWith('/') || value.startsWith('~/'))) return false;
  return !value.split('/').includes('..');
}

/** Valide un objet de configuration partiel et complète avec les défauts. */
export function parseConfig(input: unknown): ParseResult<WorkTraceConfig> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ok: false, errors: ['configuration : objet attendu'] };
  const rec = input as Record<string, unknown>;
  const errors: string[] = [];
  const allowed = new Set(['version', 'vaultPath', 'exclusionsPath', 'chatReplyTimeoutMs', 'replyStabilityMs', 'partialPagePolicy', 'aiMode', '$comment']);
  for (const key of Object.keys(rec)) if (!allowed.has(key)) errors.push(`clé inconnue : ${key}`);
  if (rec['version'] !== CONFIG_VERSION) errors.push(`version doit valoir ${CONFIG_VERSION}`);

  const vaultPath = rec['vaultPath'] ?? DEFAULT_CONFIG.vaultPath;
  if (!isUsablePath(vaultPath)) errors.push('vaultPath : chemin absolu ou ~/… sans ".." attendu');

  const exclusionsPath = rec['exclusionsPath'] ?? null;
  if (exclusionsPath !== null && !isUsablePath(exclusionsPath)) errors.push('exclusionsPath : chemin absolu ou ~/… attendu');

  const timeout = rec['chatReplyTimeoutMs'] ?? DEFAULT_CONFIG.chatReplyTimeoutMs;
  if (typeof timeout !== 'number' || !Number.isInteger(timeout) || clampChatReplyTimeout(timeout) !== timeout) {
    errors.push(`chatReplyTimeoutMs : entier entre ${TIMEOUTS.chatReplyMinMs} et ${TIMEOUTS.chatReplyMaxMs}`);
  }
  const stability = rec['replyStabilityMs'] ?? DEFAULT_CONFIG.replyStabilityMs;
  if (typeof stability !== 'number' || !Number.isInteger(stability) || stability < TIMEOUTS.replyStabilityMinMs || stability > TIMEOUTS.replyStabilityMaxMs) {
    errors.push(`replyStabilityMs : entier entre ${TIMEOUTS.replyStabilityMinMs} et ${TIMEOUTS.replyStabilityMaxMs}`);
  }
  const partial = rec['partialPagePolicy'] ?? DEFAULT_CONFIG.partialPagePolicy;
  if (!(PARTIAL_PAGE_POLICIES as readonly unknown[]).includes(partial)) errors.push('partialPagePolicy : "confirm" ou "refuse"');
  const aiMode = rec['aiMode'] ?? DEFAULT_CONFIG.aiMode;
  if (!(AI_MODES as readonly unknown[]).includes(aiMode)) errors.push('aiMode : "off", "local" ou "remote"');

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: Object.freeze({
      version: CONFIG_VERSION,
      vaultPath: vaultPath as string,
      exclusionsPath: exclusionsPath as string | null,
      chatReplyTimeoutMs: timeout as number,
      replyStabilityMs: stability as number,
      partialPagePolicy: partial as PartialPagePolicy,
      aiMode: aiMode as AiMode,
    }),
  };
}

/** Développe `~/` avec le répertoire personnel fourni (aucun accès à l'environnement ici). */
export function expandHome(path: string, homeDir: string): string {
  if (path === '~') return homeDir;
  if (path.startsWith('~/')) return `${homeDir.replace(/\/+$/, '')}/${path.slice(2)}`;
  return path;
}
