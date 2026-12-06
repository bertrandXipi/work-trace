/**
 * Prompt de clôture versionné (T029), embarqué au build depuis
 * `rules/chat-closing-prompt.md` (voir shared/scripts/gen-closing-prompt.mjs).
 * Aucun paramètre n'est interpolé en V1 : ni secret, ni transcription.
 */

import { GENERATED_MARKER, GENERATED_PROMPT_TEXT, GENERATED_PROMPT_VERSION, GENERATED_TARGET_WORDS } from './generated/closing-prompt.generated.js';

export const CLOSING_PROMPT_VERSION: string = GENERATED_PROMPT_VERSION;
export const CLOSING_PROMPT_MARKER: string = GENERATED_MARKER;
export const CLOSING_PROMPT_TEXT: string = GENERATED_PROMPT_TEXT;
export const CLOSING_PROMPT_TARGET_WORDS: { readonly min: number; readonly max: number } = GENERATED_TARGET_WORDS;
export const CLOSING_PROMPT_VERSION_PATTERN = /^chat-closing-v[0-9]{1,3}$/;

/** Sections attendues dans la note de clôture, avec mots-clés de reconnaissance tolérante. */
export interface ExpectedSection {
  readonly id: 'objective' | 'done' | 'results' | 'decisions' | 'uncertainties' | 'next';
  readonly heading: string;
  /** Au moins un mot-clé (normalisé, sans accents) doit apparaître dans le titre H2. */
  readonly keywords: readonly string[];
}

export const EXPECTED_SECTIONS: readonly ExpectedSection[] = Object.freeze([
  { id: 'objective', heading: 'Objectif', keywords: ['objectif', 'but', 'goal', 'objective'] },
  { id: 'done', heading: 'Ce qui a réellement été fait ou testé', keywords: ['fait', 'teste', 'realise', 'done', 'tested'] },
  { id: 'results', heading: 'Résultats et éléments réutilisables', keywords: ['resultat', 'reutilisable', 'result', 'reusable'] },
  { id: 'decisions', heading: 'Décisions prises et raisons', keywords: ['decision'] },
  { id: 'uncertainties', heading: 'Incertitudes et éléments non faits', keywords: ['incertitude', 'non fait', 'uncertain', 'open question'] },
  { id: 'next', heading: 'Prochaine action', keywords: ['prochaine', 'suite', 'next'] },
]);

export interface ClosingPrompt {
  readonly version: string;
  readonly marker: string;
  readonly text: string;
}

export function closingPrompt(): ClosingPrompt {
  return { version: CLOSING_PROMPT_VERSION, marker: CLOSING_PROMPT_MARKER, text: CLOSING_PROMPT_TEXT };
}
