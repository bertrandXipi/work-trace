/**
 * Précontrôles avant toute injection (T015, T027).
 *
 * 1. Page injectable ? Seules les URL http(s) hors domaines protégés de
 *    Firefox sont candidates. about:, moz-extension:, view-source:, file:,
 *    data:, about:reader… sont refusées SANS appeler `executeScript` et sans
 *    demander de permission supplémentaire. Les cas indétectables par l'URL
 *    (visionneuse PDF pdf.js, page d'erreur réseau, CSP de l'hôte) échouent à
 *    l'injection et sont convertis en NOT_INJECTABLE par l'appelant.
 * 2. Exclusions : `isExcluded(url, policy)` (fail-closed) sur l'URL BRUTE,
 *    politique lue dans `storage.local` (clé `exclusionPolicy`), sinon
 *    politique par défaut embarquée. Politique stockée invalide ⇒ capture
 *    refusée (CONFIG_INVALID), jamais d'ignorance silencieuse.
 */

import { isExcluded, parseExclusionPolicy, parseExclusionPolicyJson, type ExclusionDecision, type ExclusionPolicy } from '@work-trace/shared';
import type { StorageArea } from './browser-api.js';

export const EXCLUSION_POLICY_STORAGE_KEY = 'exclusionPolicy';

/**
 * Domaines où Firefox interdit toute injection d'extension
 * (préférence `extensions.webextensions.restrictedDomains`, valeur par défaut).
 */
export const FIREFOX_RESTRICTED_DOMAINS: readonly string[] = Object.freeze([
  'accounts-static.cdn.mozilla.net',
  'accounts.firefox.com',
  'addons.cdn.mozilla.net',
  'addons.mozilla.org',
  'api.accounts.firefox.com',
  'content.cdn.mozilla.net',
  'discovery.addons.mozilla.org',
  'install.mozilla.org',
  'oauth.accounts.firefox.com',
  'profile.accounts.firefox.com',
  'support.mozilla.org',
  'sync.services.mozilla.com',
]);

/**
 * Politique par défaut embarquée (sûre) : gestionnaires de mots de passe,
 * messageries, comptes, banque/santé/impôts courants en France. Remplacée
 * entièrement par la politique utilisateur si `exclusionPolicy` est défini.
 */
export const DEFAULT_EXCLUSION_POLICY_SOURCE = Object.freeze({
  version: 1,
  domains: [
    '1password.com',
    'bitwarden.com',
    'lastpass.com',
    'dashlane.com',
    'keepersecurity.com',
    'accounts.google.com',
    'myaccount.google.com',
    'mail.google.com',
    'outlook.live.com',
    'outlook.office.com',
    'login.microsoftonline.com',
    'appleid.apple.com',
    'impots.gouv.fr',
    'ameli.fr',
    'doctolib.fr',
    'franceconnect.gouv.fr',
  ],
  // Pas de motif de chemin par défaut : un glob comme `*/login*` exclurait aussi
  // des articles publics. L'utilisateur ajoute ses motifs dans sa politique.
  urlPatterns: [] as string[],
});

export function defaultExclusionPolicy(): ExclusionPolicy {
  const parsed = parseExclusionPolicy(DEFAULT_EXCLUSION_POLICY_SOURCE);
  if (!parsed.ok) throw new Error('politique d’exclusion par défaut invalide');
  return parsed.value;
}

export type InjectabilityDecision = { readonly injectable: true } | { readonly injectable: false; readonly reason: 'scheme' | 'restricted_domain' | 'invalid_url' };

export function checkInjectable(rawUrl: string): InjectabilityDecision {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { injectable: false, reason: 'invalid_url' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { injectable: false, reason: 'scheme' };
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '') return { injectable: false, reason: 'invalid_url' };
  if (FIREFOX_RESTRICTED_DOMAINS.includes(host)) return { injectable: false, reason: 'restricted_domain' };
  return { injectable: true };
}

export type PolicyLoadResult = { readonly ok: true; readonly policy: ExclusionPolicy; readonly source: 'default' | 'storage' } | { readonly ok: false };

/** Lit la politique d'exclusion ; invalide ⇒ `{ ok: false }` (l'appelant refuse la capture). */
export async function loadExclusionPolicy(local: StorageArea): Promise<PolicyLoadResult> {
  let stored: unknown;
  try {
    stored = (await local.get(EXCLUSION_POLICY_STORAGE_KEY))[EXCLUSION_POLICY_STORAGE_KEY];
  } catch {
    return { ok: false };
  }
  if (stored === undefined || stored === null) return { ok: true, policy: defaultExclusionPolicy(), source: 'default' };
  const parsed = typeof stored === 'string' ? parseExclusionPolicyJson(stored) : parseExclusionPolicy(stored);
  return parsed.ok ? { ok: true, policy: parsed.value, source: 'storage' } : { ok: false };
}

export function evaluateExclusion(rawUrl: string, policy: ExclusionPolicy): ExclusionDecision {
  return isExcluded(rawUrl, policy);
}
