import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLOSING_PROMPT_MARKER, CLOSING_PROMPT_TARGET_WORDS, CLOSING_PROMPT_TEXT, CLOSING_PROMPT_VERSION, CLOSING_PROMPT_VERSION_PATTERN, EXPECTED_SECTIONS, closingPrompt } from '../src/closing-prompt.js';
// @ts-expect-error -- script Node en JavaScript pur, sans déclarations de types
import { parsePromptFile, renderGenerated } from '../scripts/gen-closing-prompt.mjs';

const ruleFile = new URL('../../rules/chat-closing-prompt.md', import.meta.url);
const generatedFile = new URL('../src/generated/closing-prompt.generated.ts', import.meta.url);

describe('prompt de clôture embarqué', () => {
  const raw = readFileSync(ruleFile, 'utf8');

  it('version et marqueur figés', () => {
    expect(CLOSING_PROMPT_VERSION).toBe('chat-closing-v1');
    expect(CLOSING_PROMPT_MARKER).toBe('CAPTURE_ARCHIVE_V1');
    expect(CLOSING_PROMPT_VERSION_PATTERN.test(CLOSING_PROMPT_VERSION)).toBe(true);
    expect(CLOSING_PROMPT_TARGET_WORDS).toEqual({ min: 300, max: 500 });
  });

  it('le texte embarqué est identique au corps de rules/chat-closing-prompt.md', () => {
    const parsed = parsePromptFile(raw) as { version: string; marker: string; prompt: string };
    expect(parsed.prompt).toBe(CLOSING_PROMPT_TEXT);
    expect(parsed.version).toBe(CLOSING_PROMPT_VERSION);
    expect(parsed.marker).toBe(CLOSING_PROMPT_MARKER);
    expect(raw.replace(/\r\n/g, '\n')).toContain(CLOSING_PROMPT_TEXT);
  });

  it('le texte embarqué est identique au bloc du design §6', () => {
    const design = readFileSync(new URL('../../design.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const block = /`rules\/chat-closing-prompt\.md` :\n\n```text\n([\s\S]*?)\n```/.exec(design)?.[1];
    expect(block).toBeDefined();
    expect(CLOSING_PROMPT_TEXT.trimEnd()).toBe(block);
  });

  it('le fichier généré est à jour', () => {
    expect(readFileSync(generatedFile, 'utf8')).toBe(renderGenerated(parsePromptFile(raw)));
  });

  it('exige le marqueur en première ligne, les 6 sections et la distinction faits/propositions', () => {
    expect(CLOSING_PROMPT_TEXT).toContain('La première ligne doit être exactement : CAPTURE_ARCHIVE_V1');
    for (const section of EXPECTED_SECTIONS) expect(CLOSING_PROMPT_TEXT).toContain(`## ${section.heading}`);
    expect(CLOSING_PROMPT_TEXT).toContain('Distingue les actions rapportées par moi de tes propositions non exécutées');
    expect(CLOSING_PROMPT_TEXT).toContain('N’invente ni tests, ni résultats, ni chiffres');
    expect(CLOSING_PROMPT_TEXT).toContain('300–500 mots');
    expect(closingPrompt()).toEqual({ version: 'chat-closing-v1', marker: 'CAPTURE_ARCHIVE_V1', text: CLOSING_PROMPT_TEXT });
  });

  it('ne contient aucun paramètre interpolable', () => {
    expect(CLOSING_PROMPT_TEXT).not.toMatch(/\$\{|\{\{|%s/);
  });

  it('le parseur refuse un fichier sans front matter ou sans marqueur exigé', () => {
    expect(() => parsePromptFile('Clôture…')).toThrow();
    expect(() => parsePromptFile('---\nprompt_version: chat-closing-v2\nmarker: CAPTURE_ARCHIVE_V1\ntarget_words: 300-500\n---\nTexte sans marqueur')).toThrow();
    expect(() => parsePromptFile('---\nprompt_version: v2\nmarker: CAPTURE_ARCHIVE_V1\ntarget_words: 300-500\n---\nx : CAPTURE_ARCHIVE_V1')).toThrow();
  });
});
