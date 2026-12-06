#!/usr/bin/env node
// Génère shared/src/generated/closing-prompt.generated.ts depuis
// rules/chat-closing-prompt.md (source unique du prompt de clôture).
// --check : échoue si le fichier généré n'est pas à jour (utilisé par lint).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const source = join(root, 'rules', 'chat-closing-prompt.md');
const target = join(root, 'shared', 'src', 'generated', 'closing-prompt.generated.ts');

export function parsePromptFile(raw) {
  const text = raw.replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (m === null) throw new Error('chat-closing-prompt.md : front matter manquant');
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([a-z_]+):\s*(.+)$/.exec(line.trim());
    if (kv === null) throw new Error(`chat-closing-prompt.md : ligne de front matter invalide : ${line}`);
    meta[kv[1]] = kv[2].trim();
  }
  const version = meta.prompt_version;
  const marker = meta.marker;
  const words = /^(\d+)-(\d+)$/.exec(meta.target_words ?? '');
  if (!/^chat-closing-v\d+$/.test(version ?? '')) throw new Error('prompt_version invalide');
  if (!/^[A-Z][A-Z0-9_]+$/.test(marker ?? '')) throw new Error('marker invalide');
  if (words === null) throw new Error('target_words invalide (format min-max)');
  const prompt = m[2].replace(/^\n+/, '').replace(/\s+$/, '');
  if (!prompt.includes(`: ${marker}`)) throw new Error('le texte du prompt doit exiger le marqueur');
  return { version, marker, targetWordsMin: Number(words[1]), targetWordsMax: Number(words[2]), prompt };
}

export function renderGenerated(parsed) {
  return [
    '// Fichier GÉNÉRÉ par shared/scripts/gen-closing-prompt.mjs depuis rules/chat-closing-prompt.md.',
    '// Ne pas modifier à la main : éditer le fichier .md puis lancer `npm run gen -w @work-trace/shared`.',
    '',
    `export const GENERATED_PROMPT_VERSION = ${JSON.stringify(parsed.version)};`,
    `export const GENERATED_MARKER = ${JSON.stringify(parsed.marker)};`,
    `export const GENERATED_TARGET_WORDS = { min: ${parsed.targetWordsMin}, max: ${parsed.targetWordsMax} } as const;`,
    `export const GENERATED_PROMPT_TEXT = ${JSON.stringify(parsed.prompt)};`,
    '',
  ].join('\n');
}

const isMain = process.argv[1] !== undefined && import.meta.filename === process.argv[1];
if (isMain) {
  const expected = renderGenerated(parsePromptFile(readFileSync(source, 'utf8')));
  if (process.argv.includes('--check')) {
    let current;
    try {
      current = readFileSync(target, 'utf8');
    } catch {
      current = '';
    }
    if (current !== expected) {
      console.error('closing-prompt.generated.ts obsolète : lancer `npm run gen -w @work-trace/shared`');
      process.exit(1);
    }
    console.error('gen-closing-prompt: à jour');
  } else {
    writeFileSync(target, expected);
    console.error('gen-closing-prompt: généré');
  }
}
