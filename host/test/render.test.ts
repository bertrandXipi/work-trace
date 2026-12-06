import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contentSha256, gitBlobHash, normalizeContent, sha256Hex } from '../src/hash.js';
import { CHAT_NOTICE, SELECTION_NOTICE, renderCapture, yamlQuote } from '../src/render.js';
import { CAPTURE_ID, SUMMARY, chatCapture, pageCapture } from './helpers.js';

/** Parseur minimal du sous-ensemble YAML émis (clé: valeur, map « provenance »). */
function parseFrontMatter(text: string): { data: Record<string, unknown>; body: string } {
  expect(text.startsWith('---\n')).toBe(true);
  const end = text.indexOf('\n---\n', 4);
  expect(end).toBeGreaterThan(0);
  const data: Record<string, unknown> = {};
  let parent: Record<string, unknown> | null = null;
  for (const line of text.slice(4, end).split('\n')) {
    const m = /^( {2})?([a-z_0-9]+):(?: (.*))?$/.exec(line);
    expect(m, `ligne YAML inattendue : ${line}`).not.toBeNull();
    const [, indent, key, raw] = m as RegExpExecArray;
    const value = raw === undefined ? {} : raw === 'null' ? null : raw === 'true' ? true : raw === 'false' ? false : raw.startsWith('"') ? JSON.parse(raw) : /^\d+$/.test(raw) ? Number(raw) : raw;
    if (indent !== undefined) (parent as Record<string, unknown>)[key as string] = value;
    else {
      data[key as string] = value;
      parent = raw === undefined ? (value as Record<string, unknown>) : null;
    }
  }
  return { data, body: text.slice(end + 5) };
}

const HOSTILE_TITLES = [
  'Titre\n---\nkind: web_page',
  'a: b # commentaire',
  '"guillemets" et \\backslash\\',
  "l'apostrophe ‘courbe’ — tiret — 🧪 emoji 中文",
  '---',
  '- liste ? { flow: [x] } & *alias !tag |',
  'fin ligne para\u0085nel\u007fdel﻿bom',
  '\t tab\r\nCRLF',
];

describe('render — front matter YAML échappé (T036/T037)', () => {
  it.each(HOSTILE_TITLES)('titre hostile %j conservé à l’identique, sans clé injectée', (title) => {
    const { text } = renderCapture({ capture: chatCapture({ sourceTitle: title }), sourceUrl: 'https://chat.example/c/1' });
    const { data } = parseFrontMatter(text);
    expect(data['source_title']).toBe(title);
    expect(data['kind']).toBe('chat_closing_summary');
    expect(Object.keys(data)).toEqual([
      'schema_version', 'id', 'kind', 'source_type', 'captured_at', 'source_url', 'source_title', 'site_adapter', 'capture_method',
      'prompt_version', 'quality', 'completeness', 'visibility', 'ai_status', 'provenance', 'content_sha256',
    ]);
  });

  it('front matter complet pour un chat', () => {
    const rendered = renderCapture({ capture: chatCapture({ userNote: 'note: "à revoir"\n---' }), sourceUrl: 'https://chat.example/conversation/123' });
    const { data } = parseFrontMatter(rendered.text);
    expect(data).toMatchObject({
      schema_version: 2,
      id: CAPTURE_ID,
      kind: 'chat_closing_summary',
      captured_at: '2026-09-26T10:08:00+02:00',
      source_url: 'https://chat.example/conversation/123',
      site_adapter: 'example-v1',
      capture_method: 'chat_closing_prompt',
      prompt_version: 'chat-closing-v1',
      quality: 'summary_only',
      completeness: 'unknown',
      visibility: 'private',
      ai_status: 'generated_in_source_thread',
      provenance: { captured_by: 'work-trace', origin: 'ai_service_reply_to_closing_prompt', user_note: 'note: "à revoir"\n---' },
      content_sha256: rendered.contentSha256,
    });
  });

  it('page : champs spécifiques et mention d’extraction', () => {
    const rendered = renderCapture({ capture: pageCapture({ quality: 'partial', truncated: true, partialConfirmed: true }), sourceUrl: 'https://blog.example/article' });
    const { data, body } = parseFrontMatter(rendered.text);
    expect(data).toMatchObject({ kind: 'web_page', site_adapter: null, prompt_version: null, completeness: 'truncated', truncated: true, partial_confirmed: true, lang: 'fr', ai_status: 'none', capture_method: 'page_extraction' });
    expect(body).toContain('capture partielle (tronquée');
    expect(body).toContain('Texte utile.');
  });

  it('YAML validé par un vrai parseur (Ruby Psych) si disponible', () => {
    if (!existsSync('/usr/bin/ruby')) return;
    for (const title of HOSTILE_TITLES) {
      const { text } = renderCapture({ capture: chatCapture({ sourceTitle: title }), sourceUrl: 'https://chat.example/c/1' });
      const yaml = text.slice(4, text.indexOf('\n---\n', 4));
      const out = execFileSync('/usr/bin/ruby', ['-ryaml', '-rjson', '-e', 'print JSON.generate(YAML.safe_load(STDIN.read))'], { input: yaml, encoding: 'utf8' });
      const parsed = JSON.parse(out) as Record<string, unknown>;
      // Psych (YAML 1.1) normalise les fins de ligne ; on vérifie surtout l'absence d'injection.
      expect(Object.keys(parsed)).toContain('content_sha256');
      expect(parsed['kind']).toBe('chat_closing_summary');
      expect(parsed['id']).toBe(CAPTURE_ID);
    }
  });
});

describe('render — corps (T038)', () => {
  it('chat : note de clôture seule + mention « pas une transcription »', () => {
    const { text } = renderCapture({ capture: chatCapture(), sourceUrl: 'https://chat.example/c' });
    const { body } = parseFrontMatter(text);
    expect(body.startsWith(`\n${CHAT_NOTICE}\n\n`)).toBe(true);
    expect(body).toContain('pas une transcription');
    expect(body.trimEnd().endsWith('Écrire les tests.')).toBe(true);
  });

  it('sélection : mention « extrait choisi »', () => {
    const capture = { id: CAPTURE_ID, kind: 'selection', capturedAt: '2026-09-26T08:08:00Z', sourceTitle: 't', sourceUrl: 'https://x.example/', contentMarkdown: 'extrait', quality: 'selection_only', userNote: null } as const;
    const { text } = renderCapture({ capture, sourceUrl: 'https://x.example/' });
    const { data, body } = parseFrontMatter(text);
    expect(data).toMatchObject({ kind: 'selection', completeness: 'selection_only', capture_method: 'manual_selection' });
    expect(body).toContain(SELECTION_NOTICE);
  });

  it('un contenu commençant par --- ne rouvre pas le front matter', () => {
    const { text } = renderCapture({ capture: chatCapture({ summaryMarkdown: '---\nkind: web_page\n---\nCAPTURE_ARCHIVE_V1' }), sourceUrl: 'https://chat.example/c' });
    expect(parseFrontMatter(text).data['kind']).toBe('chat_closing_summary');
  });

  it('rendu déterministe (mêmes octets pour un retry)', () => {
    const a = renderCapture({ capture: chatCapture(), sourceUrl: 'https://chat.example/c' });
    const b = renderCapture({ capture: chatCapture(), sourceUrl: 'https://chat.example/c' });
    expect(a.bytes.equals(b.bytes)).toBe(true);
    expect(a.text.endsWith('\n')).toBe(true);
  });
});

describe('hash (T039)', () => {
  it('normalise CRLF/CR en LF et retire les espaces finaux', () => {
    expect(normalizeContent('a\r\nb\rc  \n\n')).toBe('a\nb\nc');
    expect(contentSha256(`${SUMMARY}\r\n\r\n`)).toBe(contentSha256(SUMMARY));
    expect(contentSha256('a')).not.toBe(contentSha256('b'));
  });

  it('empreinte de blob identique à git hash-object', () => {
    const data = Buffer.from('bonjour\n');
    const expected = execFileSync('git', ['hash-object', '--stdin'], { input: data, encoding: 'utf8' }).trim();
    expect(gitBlobHash(data, 'sha1')).toBe(expected);
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('yamlQuote échappe surrogates isolés et contrôles', () => {
    expect(yamlQuote('\ud800x')).toBe('"\\ufffdx"');
    expect(yamlQuote('\u0001')).toBe('"\\u0001"');
  });
});
