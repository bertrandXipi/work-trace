/**
 * Note dérivée d'une page (T103) : à partir d'un extrait LOCAL borné (T098),
 * un modèle explicitement activé produit une synthèse séparant constats et
 * inférences. La note est liée à la source, porte modèle/prompt/version et
 * limites, et part dans un commit séparé.
 */
import { yamlQuote } from '@work-trace/host/lib';
import type { SelectionResult } from './extract.js';
import { UNTRUSTED_RULE, wrapUntrusted, type CompletionRequest } from './providers.js';

export const DERIVE_PROMPT_VERSION = 'derive-page-v1';

export function derivePrompt(sourceTitle: string, selection: SelectionResult, maxOutputTokens: number): CompletionRequest {
  const system = [
    'Tu aides à tenir un journal de travail privé. Tu produis une note courte en Markdown, en français.',
    UNTRUSTED_RULE,
    'Structure obligatoire, exactement ces trois titres :',
    '## Constats',
    '(ce que la source affirme ou montre, sans rien ajouter)',
    '## Inférences',
    '(tes déductions, clairement présentées comme telles)',
    '## Limites',
    '(ce que l’extrait ne permet pas de dire)',
    'N’invente ni chiffre, ni résultat, ni nom. Aucun autre contenu que ces trois sections.',
  ].join('\n');
  const note = selection.bounded ? `Extrait borné : ${selection.passages.length} passages sur ${selection.totalPassages}.` : 'Extrait : source complète.';
  const user = `Titre de la page : ${sourceTitle.replace(/\s+/g, ' ').slice(0, 300)}\n${note}\n\n${wrapUntrusted('page', selection.text)}`;
  return { system, user, maxOutputTokens };
}

const REQUIRED = ['## Constats', '## Inférences', '## Limites'];

/** Contrôle local de la sortie ; texte non fiable réduit à des sections Markdown. */
export function checkDerivedOutput(text: string): { ok: true; markdown: string } | { ok: false; reason: string } {
  const clean = text.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').trim();
  const missing = REQUIRED.filter((h) => !new RegExp(`^${h}\\s*$`, 'm').test(clean));
  if (missing.length > 0) return { ok: false, reason: `sections manquantes : ${missing.join(', ')}` };
  // Aucune ligne `---` seule en tête : le corps ne peut pas ressembler à un front matter.
  return { ok: true, markdown: clean.replace(/^---$/gm, '* * *') };
}

export interface DerivedNoteInput {
  readonly captureId: string;
  readonly sourcePath: string;
  readonly sourceTitle: string;
  readonly provider: string;
  readonly model: string;
  readonly selection: SelectionResult;
  readonly markdown: string;
  readonly createdAt: Date;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly estimated: boolean };
}

export function renderDerivedNote(input: DerivedNoteInput): string {
  const link = input.sourcePath.replace(/\.md$/, '');
  return [
    '---',
    'schema_version: 2',
    `id: ${input.captureId}`,
    'kind: derived_note',
    `source_capture: ${input.captureId}`,
    `source_path: ${yamlQuote(input.sourcePath)}`,
    `source_title: ${yamlQuote(input.sourceTitle)}`,
    `created_at: ${yamlQuote(input.createdAt.toISOString())}`,
    'ai_status: generated_by_worker',
    `ai_provider: ${input.provider}`,
    `ai_model: ${yamlQuote(input.model)}`,
    `prompt_version: ${DERIVE_PROMPT_VERSION}`,
    `extract_passages: ${input.selection.passages.length}`,
    `extract_total_passages: ${input.selection.totalPassages}`,
    `extract_bounded: ${input.selection.bounded}`,
    `usage_input_tokens: ${input.usage.inputTokens}`,
    `usage_output_tokens: ${input.usage.outputTokens}`,
    `usage_estimated: ${input.usage.estimated}`,
    'visibility: private',
    '---',
    '',
    `> Note dérivée générée par un modèle (${input.provider}) à partir d’un extrait local borné de [[${link}]]. « Constats » reprend la source, « Inférences » est une interprétation : à vérifier avant tout usage.`,
    '',
    `Source : [[${link}]]`,
    '',
    input.markdown,
    '',
  ].join('\n');
}
