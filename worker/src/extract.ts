/**
 * Sélection extractive LOCALE et déterministe (T098) : avant tout LLM, on
 * découpe la capture en passages, on les note (titres, densité, mots-clés,
 * code), on dédoublonne et on garde les meilleurs dans l'ordre d'origine
 * jusqu'au plafond. La source complète reste dans Git ; seul cet extrait
 * borné peut être envoyé à un modèle.
 */

export interface Passage {
  readonly index: number;
  readonly text: string;
  readonly heading: string | null;
  readonly score: number;
}

const STOPWORDS = new Set(
  'le la les un une des de du et ou en à au aux pour par sur dans avec sans ce ces cet cette est sont être pas plus que qui quoi dont où il elle ils elles on nous vous leur leurs son sa ses se ne the a an of and or to in on for with without is are be not this that these those it its as at by from we you they'.split(' '),
);

/** Estimation grossière et prudente : ~4 caractères par token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function stripFrontMatter(markdown: string): string {
  if (!markdown.startsWith('---\n')) return markdown;
  const end = markdown.indexOf('\n---\n', 4);
  return end === -1 ? markdown : markdown.slice(end + 5);
}

/** Découpe en passages : blocs séparés par des lignes vides, blocs de code intacts, titre courant attaché. */
export function splitPassages(markdown: string): { text: string; heading: string | null }[] {
  const body = stripFrontMatter(markdown.replace(/\r\n?/g, '\n'));
  const out: { text: string; heading: string | null }[] = [];
  let heading: string | null = null;
  let buffer: string[] = [];
  let inFence = false;
  const flush = () => {
    const text = buffer.join('\n').trim();
    if (text !== '') out.push({ text, heading });
    buffer = [];
  };
  for (const line of body.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      buffer.push(line);
      if (!inFence) flush();
      continue;
    }
    if (inFence) {
      buffer.push(line);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h !== null) {
      flush();
      heading = (h[2] as string).trim();
      continue;
    }
    if (line.trim() === '') flush();
    else buffer.push(line);
  }
  flush();
  return out;
}

function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]{2,}/gu) ?? []).filter((w) => !STOPWORDS.has(w));
}

function normalizedKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').replace(/[^\p{L}\p{N} ]/gu, '').trim();
}

export interface SelectionResult {
  readonly text: string;
  readonly passages: readonly Passage[];
  readonly totalPassages: number;
  readonly estimatedTokens: number;
  /** Extrait incomplet par rapport à la source (plafond atteint). */
  readonly bounded: boolean;
}

export function selectPassages(markdown: string, maxTokens: number): SelectionResult {
  const raw = splitPassages(markdown);
  const freq = new Map<string, number>();
  for (const p of raw) for (const w of new Set(words(p.text))) freq.set(w, (freq.get(w) ?? 0) + 1);
  const top = new Set([...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 25).map(([w]) => w));

  const seen = new Set<string>();
  const scored: Passage[] = [];
  raw.forEach((p, index) => {
    const key = normalizedKey(p.text);
    if (key === '' || seen.has(key)) return;
    seen.add(key);
    const ws = words(p.text);
    const linkChars = (p.text.match(/\[[^\]]*\]\([^)]*\)/g) ?? []).join('').length;
    const linkRatio = p.text.length === 0 ? 0 : linkChars / p.text.length;
    let score = Math.min(ws.length, 120) / 10;
    score += ws.filter((w) => top.has(w)).length / 4;
    if (p.heading !== null) score += 1;
    if (/^\s*```/.test(p.text)) score += 1.5;
    if (p.text.length < 40) score -= 2;
    if (linkRatio > 0.5) score -= 3;
    scored.push({ index, text: p.text, heading: p.heading, score: Math.round(score * 100) / 100 });
  });

  const maxChars = maxTokens * 4;
  const chosen: Passage[] = [];
  let used = 0;
  for (const p of [...scored].sort((a, b) => b.score - a.score || a.index - b.index)) {
    const block = (p.heading !== null ? `## ${p.heading}\n` : '') + p.text;
    if (used + block.length + 2 > maxChars) continue;
    chosen.push(p);
    used += block.length + 2;
  }
  chosen.sort((a, b) => a.index - b.index);
  let lastHeading: string | null = null;
  const parts: string[] = [];
  for (const p of chosen) {
    if (p.heading !== null && p.heading !== lastHeading) parts.push(`## ${p.heading}`);
    lastHeading = p.heading;
    parts.push(p.text);
  }
  const text = parts.join('\n\n');
  return { text, passages: chosen, totalPassages: scored.length, estimatedTokens: estimateTokens(text), bounded: chosen.length < scored.length };
}
