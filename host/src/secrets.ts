/**
 * Scanner de secrets exécuté par l'hôte AVANT toute écriture dans le vault
 * (T044, T110). Nécessaire car `git commit-tree` ne déclenche aucun hook.
 *
 * NON EXHAUSTIF : motifs de formats connus + affectations `password=…`.
 * Un secret de format inconnu passera ; un faux positif bloque la capture
 * (issue sûre : rien n'est écrit, l'onglet reste ouvert). Un secret déjà
 * committé reste dans l'historique Git même après suppression du fichier.
 *
 * Les résultats ne contiennent JAMAIS la valeur détectée : seulement la règle,
 * le champ et le numéro de ligne.
 */

export interface SecretRule {
  readonly id: string;
  readonly pattern: RegExp;
  /** Filtre facultatif sur la valeur capturée (groupe 1) pour écarter les exemples. */
  readonly accept?: (value: string) => boolean;
}

export interface SecretFinding {
  readonly rule: string;
  readonly field: string;
  readonly line: number;
}

const PLACEHOLDER = /^(?:\*+|x+|\.{2,}|<[^>]*>|\{\{[^}]*\}\}|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|%[A-Za-z_]+%|(?:your|my)[_-][A-Za-z_-]*|changeme|change_me|example|placeholder|redacted|secret|password|null|none|true|false|undefined|process\.env.*|os\.environ.*|os\.getenv.*|getenv\(.*|env\(.*|ENV\[.*)$/i;

function looksReal(value: string): boolean {
  const trimmed = value.replace(/^["'`]|["'`]$/g, '');
  if (trimmed.length < 6) return false;
  if (PLACEHOLDER.test(trimmed)) return false;
  return !/^(.)\1+$/.test(trimmed);
}

export const SECRET_RULES: readonly SecretRule[] = Object.freeze([
  { id: 'aws_access_key_id', pattern: /\b((?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[0-9A-Z]{16})\b/g },
  { id: 'private_key_pem', pattern: /(-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----)/g },
  { id: 'github_token', pattern: /\b(gh[pousr]_[A-Za-z0-9]{36,255})\b/g },
  { id: 'github_fine_grained_pat', pattern: /\b(github_pat_[A-Za-z0-9_]{22,255})\b/g },
  { id: 'slack_token', pattern: /\b(xox[abposre]-[A-Za-z0-9-]{10,})\b/g },
  { id: 'slack_webhook', pattern: /(https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{20,})/g },
  { id: 'anthropic_api_key', pattern: /\b(sk-ant-[A-Za-z0-9_-]{20,})/g },
  { id: 'openai_api_key', pattern: /\b(sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,})/g, accept: (v) => !v.startsWith('sk-ant-') },
  { id: 'stripe_secret_key', pattern: /\b((?:sk|rk)_live_[A-Za-z0-9]{16,})\b/g },
  { id: 'google_api_key', pattern: /\b(AIza[0-9A-Za-z_-]{35})\b/g },
  { id: 'jwt', pattern: /\b(eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g },
  {
    id: 'credential_assignment',
    // Pas de \b : `_` est un caractère de mot, `DB_PASSWORD` doit être détecté.
    pattern: /(?<![A-Za-z0-9])(?:password|passwd|pwd|pass|api[_-]?key|apikey|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|private[_-]?key)["']?\s*[:=]\s*(["'`]?[^\s"'`,;)\]}]+["'`]?)/gi,
    accept: looksReal,
  },
]);

/** Analyse un texte ; renvoie une liste de détections sans valeur. */
export function scanText(text: string, field: string, rules: readonly SecretRule[] = SECRET_RULES): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const rule of rules) {
    rule.pattern.lastIndex = 0;
    for (const match of text.matchAll(rule.pattern)) {
      const value = match[1] ?? match[0];
      if (rule.accept !== undefined && !rule.accept(value)) continue;
      const line = text.slice(0, match.index).split('\n').length;
      findings.push({ rule: rule.id, field, line });
      break;
    }
  }
  return findings;
}

/** Analyse plusieurs champs nommés. */
export function scanFields(fields: Readonly<Record<string, string | null>>): SecretFinding[] {
  return Object.entries(fields).flatMap(([field, value]) => (value === null ? [] : scanText(value, field)));
}

/** Résumé court et sûr (règles uniquement) pour un message de réponse. */
export function describeFindings(findings: readonly SecretFinding[]): string {
  const rules = [...new Set(findings.map((f) => `${f.rule}@${f.field}:${f.line}`))].slice(0, 5);
  return rules.join(', ');
}
