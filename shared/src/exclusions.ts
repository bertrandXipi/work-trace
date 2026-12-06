/**
 * Politique d'exclusion de domaines et d'URL (T026/T027).
 *
 * Chargée depuis un JSON local (voir `config/exclusions.example.json`),
 * modifiable sans toucher au code. La même fonction `isExcluded` est appelée :
 *  - par l'extension AVANT toute injection ou soumission de prompt ;
 *  - par l'hôte AVANT tout commit (sur l'URL nettoyée reçue).
 *
 * Sémantique :
 *  - `domains` : "example.com" exclut example.com ET tous ses sous-domaines ;
 *    un préfixe "*." est accepté et a le même sens. Comparaison insensible à la
 *    casse, IDN normalisés en punycode.
 *  - `urlPatterns` : motif glob sur l'URL complète normalisée, `*` = toute
 *    suite de caractères, comparaison insensible à la casse, sans regex (pas de
 *    ReDoS). Les motifs doivent viser schéma/hôte/chemin : l'hôte ne voit que
 *    l'URL nettoyée (sans jetons ni fragment).
 *  - Fail-closed : URL invalide ou non http(s) ⇒ exclue ; politique invalide ⇒
 *    l'appelant doit refuser la capture (code CONFIG_INVALID).
 */

import { sanitizeUrl } from './url-sanitize.js';

export const EXCLUSION_POLICY_VERSION = 1;
const MAX_ENTRIES = 1000;
const MAX_PATTERN_CHARS = 2048;
const DOMAIN_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export interface ExclusionPolicy {
  readonly version: typeof EXCLUSION_POLICY_VERSION;
  /** Domaines normalisés (minuscules, punycode, sans "*." ni point final). */
  readonly domains: readonly string[];
  /** Motifs glob, conservés tels quels (comparaison insensible à la casse). */
  readonly urlPatterns: readonly string[];
}

export type ExclusionDecision =
  | { readonly excluded: false }
  | { readonly excluded: true; readonly reason: 'unsupported_url' }
  | { readonly excluded: true; readonly reason: 'domain'; readonly rule: string }
  | { readonly excluded: true; readonly reason: 'url_pattern'; readonly rule: string };

export type ParseResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: readonly string[] };

export const EMPTY_EXCLUSION_POLICY: ExclusionPolicy = Object.freeze({
  version: EXCLUSION_POLICY_VERSION,
  domains: Object.freeze([]) as readonly string[],
  urlPatterns: Object.freeze([]) as readonly string[],
});

/** Normalise une entrée de domaine ; `null` si invalide. */
export function normalizeDomain(entry: string): string | null {
  let value = entry.trim().toLowerCase();
  if (value.startsWith('*.')) value = value.slice(2);
  if (value.endsWith('.')) value = value.slice(0, -1);
  if (value === '' || value.includes('/') || value.includes(':') || value.includes('@') || value.includes('*')) return null;
  let host: string;
  try {
    host = new URL(`http://${value}/`).hostname;
  } catch {
    return null;
  }
  const labels = host.split('.');
  if (labels.length < 1 || !labels.every((label) => DOMAIN_LABEL.test(label))) return null;
  return host;
}

/** Valide un objet de politique (typiquement issu de JSON.parse). */
export function parseExclusionPolicy(input: unknown): ParseResult<ExclusionPolicy> {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, errors: ['la politique doit être un objet JSON'] };
  }
  const record = input as Record<string, unknown>;
  const allowed = new Set(['version', 'domains', 'urlPatterns', '$comment']);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) errors.push(`clé inconnue : ${key}`);
  }
  if (record['version'] !== EXCLUSION_POLICY_VERSION) errors.push(`version doit valoir ${EXCLUSION_POLICY_VERSION}`);
  if (record['$comment'] !== undefined && typeof record['$comment'] !== 'string') errors.push('$comment doit être une chaîne');

  const domains: string[] = [];
  const rawDomains = record['domains'] ?? [];
  if (!Array.isArray(rawDomains)) errors.push('domains doit être un tableau');
  else if (rawDomains.length > MAX_ENTRIES) errors.push(`domains : ${MAX_ENTRIES} entrées maximum`);
  else {
    rawDomains.forEach((entry, index) => {
      const normalized = typeof entry === 'string' ? normalizeDomain(entry) : null;
      if (normalized === null) errors.push(`domains[${index}] invalide`);
      else if (!domains.includes(normalized)) domains.push(normalized);
    });
  }

  const urlPatterns: string[] = [];
  const rawPatterns = record['urlPatterns'] ?? [];
  if (!Array.isArray(rawPatterns)) errors.push('urlPatterns doit être un tableau');
  else if (rawPatterns.length > MAX_ENTRIES) errors.push(`urlPatterns : ${MAX_ENTRIES} entrées maximum`);
  else {
    rawPatterns.forEach((entry, index) => {
      if (typeof entry !== 'string' || entry.trim() === '' || entry.length > MAX_PATTERN_CHARS) {
        errors.push(`urlPatterns[${index}] invalide`);
      } else if (/^\*+$/.test(entry.trim())) {
        errors.push(`urlPatterns[${index}] trop large (exclurait tout)`);
      } else {
        urlPatterns.push(entry.trim());
      }
    });
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: Object.freeze({ version: EXCLUSION_POLICY_VERSION, domains: Object.freeze(domains), urlPatterns: Object.freeze(urlPatterns) }) };
}

/** Parse le texte JSON d'une politique. */
export function parseExclusionPolicyJson(text: string): ParseResult<ExclusionPolicy> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['JSON invalide'] };
  }
  return parseExclusionPolicy(data);
}

/**
 * Glob `*` linéaire (algorithme glouton avec retour arrière unique), insensible à la casse.
 */
export function globMatch(pattern: string, text: string): boolean {
  const p = pattern.toLowerCase();
  const t = text.toLowerCase();
  let pi = 0;
  let ti = 0;
  let star = -1;
  let mark = 0;
  while (ti < t.length) {
    if (pi < p.length && p[pi] !== '*' && p[pi] === t[ti]) {
      pi++;
      ti++;
    } else if (pi < p.length && p[pi] === '*') {
      star = pi++;
      mark = ti;
    } else if (star !== -1) {
      pi = star + 1;
      ti = ++mark;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === '*') pi++;
  return pi === p.length;
}

function hostMatchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Décide si une URL est exclue par la politique (fail-closed). */
export function isExcluded(url: string, policy: ExclusionPolicy): ExclusionDecision {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { excluded: true, reason: 'unsupported_url' };
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname === '') {
    return { excluded: true, reason: 'unsupported_url' };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  for (const domain of policy.domains) {
    if (hostMatchesDomain(host, domain)) return { excluded: true, reason: 'domain', rule: domain };
  }
  const candidates = new Set<string>([parsed.toString()]);
  const sanitized = sanitizeUrl(url);
  if (sanitized !== null) candidates.add(sanitized.url);
  for (const pattern of policy.urlPatterns) {
    for (const candidate of candidates) {
      if (globMatch(pattern, candidate)) return { excluded: true, reason: 'url_pattern', rule: pattern };
    }
  }
  return { excluded: false };
}
