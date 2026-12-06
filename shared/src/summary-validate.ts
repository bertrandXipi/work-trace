/**
 * Validation LOCALE d'une réponse de clôture (design §5.3, requirements §4).
 *
 * Aucun LLM : règles déterministes sur marqueur, structure, taille, refus et
 * troncature. Le marqueur est une aide, pas une preuve de véracité.
 *
 * Tolérances documentées (docs/decisions.md, D-S1-07) :
 *  - le marqueur doit être la PREMIÈRE ligne non vide ; il peut être décoré
 *    (`**CAPTURE_ARCHIVE_V1**`, `` `CAPTURE_ARCHIVE_V1` ``, `# CAPTURE_ARCHIVE_V1`) → avertissement ;
 *  - une réponse entièrement enveloppée dans un bloc ``` / ~~~ est déballée → avertissement ;
 *  - les titres de section sont reconnus par mots-clés (accents/casse ignorés) ;
 *    il faut un titre H1 et au moins `minSections` des 6 sections.
 * Tout le reste (marqueur absent ou tardif, refus, bloc de code non fermé,
 * écho du prompt, vide) est bloquant : onglet conservé, reprise manuelle.
 */

import { CLOSING_PROMPT_MARKER, CLOSING_PROMPT_TARGET_WORDS, CLOSING_PROMPT_TEXT, EXPECTED_SECTIONS, type ExpectedSection } from './closing-prompt.js';
import { LIMITS, utf8ByteLength } from './limits.js';

export type SummaryIssue =
  | 'EMPTY'
  | 'CONTROL_CHARS'
  | 'TOO_SHORT'
  | 'TOO_LARGE'
  | 'MARKER_MISSING'
  | 'MARKER_NOT_FIRST'
  | 'PROMPT_ECHO'
  | 'NO_TITLE'
  | 'MISSING_SECTIONS'
  | 'REFUSAL'
  | 'TRUNCATED';

export type SummaryWarning = 'MARKER_DECORATED' | 'FENCE_UNWRAPPED' | 'SECTIONS_INCOMPLETE' | 'POSSIBLY_TRUNCATED' | 'OVER_TARGET_LENGTH';

export type MarkerMode = 'exact' | 'decorated' | 'not_first' | 'missing';

export interface SummaryValidation {
  readonly valid: boolean;
  readonly reasons: readonly SummaryIssue[];
  readonly warnings: readonly SummaryWarning[];
  readonly markerMode: MarkerMode;
  readonly sectionsFound: readonly ExpectedSection['id'][];
  readonly missingSections: readonly ExpectedSection['id'][];
  readonly wordCount: number;
  /**
   * Réponse normalisée (fin de ligne LF, bloc englobant retiré, marqueur seul
   * en 1re ligne) ; présente uniquement si `valid`.
   */
  readonly normalizedMarkdown: string | null;
}

export interface SummaryValidationOptions {
  readonly marker?: string;
  readonly minChars?: number;
  readonly maxBytes?: number;
  /** Nombre minimal de sections reconnues parmi les 6 (défaut 4). */
  readonly minSections?: number;
}

// eslint-disable-next-line no-control-regex -- détection volontaire de caractères de contrôle
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const FENCE_LINE = /^\s{0,3}(```|~~~)/;
const REFUSAL_PATTERNS: readonly RegExp[] = [
  /\bje ne (?:peux|pourrai) pas\b/i,
  /\bje ne suis pas en mesure\b/i,
  /\bje (?:suis )?d[ée]sol[ée]/i,
  /\bil m[’']est impossible\b/i,
  /\bI (?:can(?:no|['’])t|am unable to|'m unable to|won['’]t)\b/i,
  /\bI['’]m sorry\b/i,
  /\bI am sorry\b/i,
  /\bas an AI\b/i,
];

/** Lignes du prompt dont la présence dans la réponse trahit un écho/ancien message utilisateur. */
const PROMPT_ECHO_LINES: readonly string[] = CLOSING_PROMPT_TEXT.split('\n')
  .map((line) => line.trim())
  .filter((line) => line.length > 40 && !line.startsWith('#'));

// Ordre de priorité : les titres les plus spécifiques d'abord ("non faits" ≠ "fait").
const SECTION_MATCH_ORDER: readonly ExpectedSection['id'][] = ['uncertainties', 'decisions', 'results', 'next', 'objective', 'done'];

export function normalizeHeading(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function matchSection(heading: string, remaining: Set<ExpectedSection['id']>): ExpectedSection['id'] | null {
  const words = ` ${normalizeHeading(heading)} `;
  for (const id of SECTION_MATCH_ORDER) {
    if (!remaining.has(id)) continue;
    const section = EXPECTED_SECTIONS.find((s) => s.id === id);
    if (section !== undefined && section.keywords.some((kw) => words.includes(` ${kw}`))) return id;
  }
  return null;
}

function stripDecoration(line: string): string {
  return line
    .trim()
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[*_`\s]+/, '')
    .replace(/[*_`\s]+$/, '');
}

function unwrapFence(lines: string[]): { lines: string[]; unwrapped: boolean } {
  const first = lines.findIndex((l) => l.trim() !== '');
  let last = lines.length - 1;
  while (last >= 0 && (lines[last] ?? '').trim() === '') last--;
  if (first === -1 || last <= first) return { lines, unwrapped: false };
  const open = /^\s*(```|~~~)[A-Za-z0-9_-]*\s*$/.exec(lines[first] ?? '');
  const close = /^\s*(```|~~~)\s*$/.exec(lines[last] ?? '');
  if (open === null || close === null || open[1] !== close[1]) return { lines, unwrapped: false };
  const inner = lines.slice(first + 1, last);
  return { lines: inner, unwrapped: true };
}

export function validateClosingSummary(raw: string, options: SummaryValidationOptions = {}): SummaryValidation {
  const marker = options.marker ?? CLOSING_PROMPT_MARKER;
  const minChars = options.minChars ?? LIMITS.minSummaryChars;
  const maxBytes = options.maxBytes ?? LIMITS.maxSummaryBytes;
  const minSections = options.minSections ?? 4;
  const reasons: SummaryIssue[] = [];
  const warnings: SummaryWarning[] = [];
  const allIds = EXPECTED_SECTIONS.map((s) => s.id);

  const result = (markerMode: MarkerMode, found: ExpectedSection['id'][], wordCount: number, normalized: string | null): SummaryValidation => ({
    valid: reasons.length === 0,
    reasons,
    warnings,
    markerMode,
    sectionsFound: found,
    missingSections: allIds.filter((id) => !found.includes(id)),
    wordCount,
    normalizedMarkdown: reasons.length === 0 ? normalized : null,
  });

  if (typeof raw !== 'string' || raw.trim() === '') {
    reasons.push('EMPTY');
    return result('missing', [], 0, null);
  }
  const text = raw.replace(/\r\n?/g, '\n');
  if (CONTROL.test(text)) reasons.push('CONTROL_CHARS');
  if (utf8ByteLength(text) > maxBytes) reasons.push('TOO_LARGE');

  let lines = text.split('\n');
  const fence = unwrapFence(lines);
  // On ne déballe que si le bloc commence par le marqueur (sinon c'est un vrai bloc de code).
  if (fence.unwrapped) {
    const firstInner = fence.lines.find((l) => l.trim() !== '');
    if (firstInner !== undefined && stripDecoration(firstInner) === marker) {
      lines = fence.lines;
      warnings.push('FENCE_UNWRAPPED');
    }
  }

  // Marqueur
  const firstIndex = lines.findIndex((l) => l.trim() !== '');
  const firstLine = firstIndex === -1 ? '' : (lines[firstIndex] ?? '');
  let markerMode: MarkerMode;
  if (firstLine.trim() === marker) markerMode = 'exact';
  else if (stripDecoration(firstLine) === marker) {
    markerMode = 'decorated';
    warnings.push('MARKER_DECORATED');
  } else if (lines.some((l) => l.includes(marker))) {
    markerMode = 'not_first';
    reasons.push('MARKER_NOT_FIRST');
  } else {
    markerMode = 'missing';
    reasons.push('MARKER_MISSING');
  }
  const bodyLines = markerMode === 'exact' || markerMode === 'decorated' ? lines.slice(firstIndex + 1) : lines;
  const body = bodyLines.join('\n').replace(/^\n+/, '').replace(/\s+$/, '');
  const wordCount = body.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

  if (body.length < minChars) reasons.push('TOO_SHORT');

  // Écho du prompt : on a probablement capturé le message utilisateur, pas la réponse.
  if (PROMPT_ECHO_LINES.some((line) => text.includes(line))) reasons.push('PROMPT_ECHO');

  // Refus manifeste au début de la réponse.
  const head = body.slice(0, 300);
  if (REFUSAL_PATTERNS.some((re) => re.test(head))) reasons.push('REFUSAL');

  // Structure, en ignorant le contenu des blocs de code.
  let inFence = false;
  let fenceCount = 0;
  let hasTitle = false;
  const remaining = new Set(allIds);
  const found: ExpectedSection['id'][] = [];
  for (const line of bodyLines) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
      fenceCount++;
      continue;
    }
    if (inFence) continue;
    if (/^#\s+\S/.test(line) && found.length === 0) hasTitle = true;
    const h2 = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (h2 !== null && h2[1] !== undefined) {
      const id = matchSection(h2[1], remaining);
      if (id !== null) {
        remaining.delete(id);
        found.push(id);
      }
    }
  }
  if (fenceCount % 2 === 1) reasons.push('TRUNCATED');
  if (!hasTitle) reasons.push('NO_TITLE');
  if (found.length < minSections) reasons.push('MISSING_SECTIONS');
  else if (found.length < allIds.length) warnings.push('SECTIONS_INCOMPLETE');
  if (!found.includes('next') && !reasons.includes('TRUNCATED')) warnings.push('POSSIBLY_TRUNCATED');
  if (wordCount > CLOSING_PROMPT_TARGET_WORDS.max * 2) warnings.push('OVER_TARGET_LENGTH');

  const normalized = `${marker}\n${body}\n`;
  return result(markerMode, found, wordCount, normalized);
}
