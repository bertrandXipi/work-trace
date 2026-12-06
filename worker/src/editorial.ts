/**
 * Idées éditoriales PRIVÉES (T104–T106) : zéro à deux idées par note
 * pertinente, chacune liée à sa source, `visibility: private`,
 * `status: idea`. Filtres locaux : aucun chiffre absent de la source, aucun
 * terme de la liste d'exclusion (clients, domaines). Rien n'est jamais écrit
 * dans drafts/approved/published ; aucune API de publication.
 */
import { yamlQuote } from '@work-trace/host/lib';
import { UNTRUSTED_RULE, wrapUntrusted, type CompletionRequest } from './providers.js';

export const IDEAS_PROMPT_VERSION = 'ideas-v1';
export const MAX_IDEAS = 2;

export interface Idea {
  readonly title: string;
  readonly angle: string;
  readonly lesson: string;
}

export function ideasPrompt(policy: string, noteText: string, maxOutputTokens: number): CompletionRequest {
  const system = [
    'Tu proposes au plus DEUX idées de posts privées, uniquement si la note contient une leçon utile et publiable. Sinon, aucune.',
    UNTRUSTED_RULE,
    'Respecte la politique éditoriale ci-dessous. N’invente aucun fait, aucun chiffre, aucun client.',
    'Réponds UNIQUEMENT en JSON : {"ideas":[{"title":"…","angle":"…","lesson":"…"}]} ; tableau vide si rien ne s’y prête.',
    '',
    'Politique éditoriale :',
    policy.slice(0, 4_000),
  ].join('\n');
  return { system, user: wrapUntrusted('note', noteText), maxOutputTokens };
}

function firstJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function clip(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

export interface IdeaFilterContext {
  readonly sourceText: string;
  readonly denylist: readonly string[];
}

export type RejectReason = 'invented_number' | 'denylisted' | 'empty';

export function filterIdeas(raw: string, ctx: IdeaFilterContext): { ideas: Idea[]; rejected: RejectReason[] } {
  const data = firstJsonObject(raw) as { ideas?: unknown } | null;
  const list = Array.isArray(data?.ideas) ? data.ideas : [];
  const ideas: Idea[] = [];
  const rejected: RejectReason[] = [];
  const sourceNumbers = new Set(ctx.sourceText.match(/\d+(?:[.,]\d+)?/g) ?? []);
  const deny = ctx.denylist.map((d) => d.toLowerCase()).filter((d) => d !== '');
  for (const item of list) {
    if (ideas.length >= MAX_IDEAS) break;
    const r = (item ?? {}) as Record<string, unknown>;
    const idea = { title: clip(r['title'], 160), angle: clip(r['angle'], 600), lesson: clip(r['lesson'], 600) };
    if (idea.title === '' || idea.lesson === '') {
      rejected.push('empty');
      continue;
    }
    const all = `${idea.title} ${idea.angle} ${idea.lesson}`;
    if ((all.match(/\d+(?:[.,]\d+)?/g) ?? []).some((n) => !sourceNumbers.has(n))) {
      rejected.push('invented_number');
      continue;
    }
    if (deny.some((d) => all.toLowerCase().includes(d))) {
      rejected.push('denylisted');
      continue;
    }
    ideas.push(idea);
  }
  return { ideas, rejected };
}

export function renderIdea(input: { captureId: string; index: number; sourcePath: string; idea: Idea; model: string; provider: string; createdAt: Date }): string {
  const link = input.sourcePath.replace(/\.md$/, '');
  const esc = (s: string) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return [
    '---',
    'schema_version: 2',
    `id: ${input.captureId}-0${input.index}`,
    'kind: idea',
    'status: idea',
    'visibility: private',
    `source_capture: ${input.captureId}`,
    `source_path: ${yamlQuote(input.sourcePath)}`,
    `created_at: ${yamlQuote(input.createdAt.toISOString())}`,
    `ai_provider: ${input.provider}`,
    `ai_model: ${yamlQuote(input.model)}`,
    `prompt_version: ${IDEAS_PROMPT_VERSION}`,
    '---',
    '',
    '> Idée privée générée automatiquement. Jamais publiée : à relire, puis à déplacer à la main dans content/drafts si elle vaut la peine.',
    '',
    `# ${esc(input.idea.title)}`,
    '',
    `**Angle** : ${esc(input.idea.angle)}`,
    '',
    `**Leçon** : ${esc(input.idea.lesson)}`,
    '',
    `Source : [[${link}]]`,
    '',
  ].join('\n');
}
