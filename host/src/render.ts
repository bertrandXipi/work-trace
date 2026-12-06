/**
 * Rendu Markdown + front matter YAML (T036–T038).
 *
 * - Toutes les valeurs d'origine non fiable (titre, URL, note) sont émises en
 *   scalaires YAML entre guillemets doubles, avec échappement complet : un
 *   titre contenant `---`, `: `, `"`, `#`, un retour ligne ou de l'unicode ne
 *   peut ni fermer le front matter ni injecter de clé.
 * - Les valeurs contrôlées par l'hôte (id, enums) sont émises nues après
 *   vérification d'un motif sûr.
 * - Le corps n'est jamais interprété : il suit le `---` fermant, ce qui rend
 *   impossible de « rouvrir » le front matter depuis le contenu.
 * - Le rendu est DÉTERMINISTE (aucun horodatage d'écriture) : un retry produit
 *   les mêmes octets, donc le même blob.
 *
 * Corps : chat = note de clôture seule + mention « synthèse, pas une
 * transcription » ; page = contenu extrait ; sélection = extrait choisi.
 */
import type { Capture } from '@work-trace/shared';
import { contentSha256, normalizeContent } from './hash.js';

export const FRONT_MATTER_SCHEMA_VERSION = 2;

export const CHAT_NOTICE = '> Synthèse produite par le service IA dans la conversation, pas une transcription du fil. Elle peut omettre des éléments hors de son contexte.';
export const SELECTION_NOTICE = '> Extrait sélectionné volontairement : il ne représente ni la page ni le fil complet.';

export interface RenderInput {
  readonly capture: Capture;
  /** URL re-nettoyée par l'hôte (remplace `capture.sourceUrl`). */
  readonly sourceUrl: string;
}

export interface RenderedCapture {
  readonly text: string;
  readonly bytes: Buffer;
  readonly contentSha256: string;
}

const SAFE_BARE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

function isPrintableForYaml(code: number): boolean {
  return (
    code === 0x09 ||
    (code >= 0x20 && code <= 0x7e) ||
    (code >= 0xa0 && code <= 0xd7ff && code !== 0x2028 && code !== 0x2029) ||
    (code >= 0xe000 && code <= 0xfffd && code !== 0xfeff) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

/** Scalaire YAML entre guillemets doubles ; les échappements produits sont aussi valides en JSON. */
export function yamlQuote(value: string): string {
  let out = '"';
  for (const char of value) {
    const code = char.codePointAt(0) as number;
    if (char === '"') out += '\\"';
    else if (char === '\\') out += '\\\\';
    else if (char === '\n') out += '\\n';
    else if (char === '\r') out += '\\r';
    else if (char === '\t') out += '\\t';
    else if (code >= 0xd800 && code <= 0xdfff) out += '\\ufffd';
    else if (isPrintableForYaml(code)) out += char;
    else out += `\\u${code.toString(16).padStart(4, '0')}`;
  }
  return `${out}"`;
}

function bare(value: string): string {
  if (!SAFE_BARE.test(value)) throw new Error('valeur de front matter non sûre');
  return value;
}

function nullable(value: string | null, emit: (v: string) => string): string {
  return value === null ? 'null' : emit(value);
}

function methodOf(capture: Capture): string {
  if (capture.kind === 'chat_closing_summary') return 'chat_closing_prompt';
  if (capture.kind === 'web_page') return 'page_extraction';
  return 'manual_selection';
}

function sourceTypeOf(capture: Capture): string {
  if (capture.kind === 'chat_closing_summary') return 'ai_chat';
  if (capture.kind === 'web_page') return 'web_page';
  return 'selection';
}

function completenessOf(capture: Capture): string {
  if (capture.kind === 'chat_closing_summary') return 'unknown';
  if (capture.kind === 'web_page') return capture.truncated ? 'truncated' : capture.quality;
  return 'selection_only';
}

/** Contenu capturé brut (avant normalisation) selon le type. */
export function capturedContent(capture: Capture): string {
  return capture.kind === 'chat_closing_summary' ? capture.summaryMarkdown : capture.contentMarkdown;
}

function pageNotice(capture: Capture & { kind: 'web_page' }): string {
  const scope = capture.truncated ? 'partielle (tronquée à la limite de taille)' : capture.quality === 'partial' ? 'partielle' : 'complète';
  return `> Contenu extrait de la page source, capture ${scope}, sans analyse IA.`;
}

export function renderCapture(input: RenderInput): RenderedCapture {
  const { capture, sourceUrl } = input;
  const content = normalizeContent(capturedContent(capture));
  const hash = contentSha256(content);
  const isChat = capture.kind === 'chat_closing_summary';

  const lines: string[] = [
    '---',
    `schema_version: ${FRONT_MATTER_SCHEMA_VERSION}`,
    `id: ${bare(capture.id)}`,
    `kind: ${bare(capture.kind)}`,
    `source_type: ${sourceTypeOf(capture)}`,
    `captured_at: ${yamlQuote(capture.capturedAt)}`,
    `source_url: ${yamlQuote(sourceUrl)}`,
    `source_title: ${yamlQuote(capture.sourceTitle)}`,
    `site_adapter: ${isChat ? bare(capture.siteAdapter) : 'null'}`,
    `capture_method: ${methodOf(capture)}`,
    `prompt_version: ${isChat ? bare(capture.promptVersion) : 'null'}`,
    `quality: ${bare(capture.quality)}`,
    `completeness: ${completenessOf(capture)}`,
  ];
  if (capture.kind === 'web_page') {
    lines.push(`truncated: ${capture.truncated}`, `partial_confirmed: ${capture.partialConfirmed}`, `lang: ${nullable(capture.lang, yamlQuote)}`);
  }
  lines.push(
    'visibility: private',
    `ai_status: ${isChat ? 'generated_in_source_thread' : 'none'}`,
    'provenance:',
    '  captured_by: work-trace',
    `  origin: ${isChat ? 'ai_service_reply_to_closing_prompt' : capture.kind === 'web_page' ? 'page_content_extraction' : 'user_selected_text'}`,
    `  user_note: ${nullable(capture.userNote, yamlQuote)}`,
    `content_sha256: ${yamlQuote(hash)}`,
    '---',
    '',
  );

  if (isChat) lines.push(CHAT_NOTICE, '');
  else if (capture.kind === 'web_page') lines.push(pageNotice(capture), '');
  else lines.push(SELECTION_NOTICE, '');
  lines.push(content, '');

  const text = lines.join('\n');
  return { text, bytes: Buffer.from(text, 'utf8'), contentSha256: hash };
}
