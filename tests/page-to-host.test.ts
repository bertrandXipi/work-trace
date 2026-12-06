/**
 * Intégration mode page (T092/T093) : extracteur de page réel sur une fixture
 * → requête `web_page` telle que construite par l'extension → hôte réel
 * (validation, rendu, commit isolé) sur un dépôt temporaire.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { afterAll, describe, expect, it } from 'vitest';
import { newCaptureId, newRequestId, PROTOCOL_VERSION, sanitizeUrl, validateHostRequest, type SaveCaptureRequest } from '@work-trace/shared';
import { handleMessage } from '../host/src/handler.js';
import { cleanupTemps, configFor, git, makeRepo, testGit } from '../host/test/helpers.js';
import { extractPage, type PageWindow } from '../extension/src/injected/page-extractor.js';

afterAll(() => cleanupTemps());

function extract(file: string, url: string, maxBytes?: number) {
  const win = new Window({ url });
  win.document.write(readFileSync(join(__dirname, 'fixtures', 'pages', file), 'utf8'));
  const result = extractPage(win as unknown as PageWindow, maxBytes);
  void win.happyDOM.close();
  if (result.status !== 'ok') throw new Error(result.status);
  return result;
}

function request(page: ReturnType<typeof extract>, partialConfirmed: boolean): SaveCaptureRequest {
  const sanitized = sanitizeUrl(page.url);
  if (sanitized === null) throw new Error('url');
  return {
    protocolVersion: PROTOCOL_VERSION,
    requestId: newRequestId(),
    operation: 'saveCapture',
    capture: {
      id: newCaptureId(new Date('2026-09-26T10:00:00Z')),
      kind: 'web_page',
      capturedAt: '2026-09-26T12:00:00+02:00',
      sourceTitle: page.title,
      sourceUrl: sanitized.url,
      userNote: null,
      quality: page.truncated ? 'partial' : 'complete',
      truncated: page.truncated,
      partialConfirmed: page.truncated && partialConfirmed,
      lang: page.lang,
      contentMarkdown: page.markdown,
    },
  };
}

async function save(req: SaveCaptureRequest, vault: string) {
  return handleMessage(JSON.stringify(req), { loadConfig: async () => configFor(vault), gitFor: () => testGit() });
}

describe('page → hôte (T092)', () => {
  it('page complète : fichier pages/YYYY/MM/<id>.md committé, front matter web_page complete', async () => {
    const vault = makeRepo();
    const req = request(extract('code-page.html', 'https://blog.example/tuto?utm_source=x'), false);
    expect(validateHostRequest(req).ok).toBe(true);
    const response = await save(req, vault);
    expect(response.status).toBe('saved');
    if (response.status !== 'saved') return;
    expect(response.relativePath).toBe(`pages/2026/09/${req.capture.id}.md`);
    const text = readFileSync(join(vault, response.relativePath), 'utf8');
    expect(text).toMatch(/^---\n/);
    expect(text).toContain('kind: web_page');
    expect(text).toMatch(/quality: "?complete"?/);
    expect(text).toContain('# Scripts npm');
    expect(text).toContain('source_url: "https://blog.example/tuto"');
    expect(git(vault, ['diff-tree', '--no-commit-id', '--name-only', '-r', response.commit])).toBe(response.relativePath);
  });

  it('page tronquée confirmée : quality partial, mention de troncature dans le fichier', async () => {
    const vault = makeRepo();
    const block = '<p>Paragraphe de documentation fictive répété pour dépasser la limite.</p>'.repeat(1500);
    const win = new Window({ url: 'https://docs.example.org/manual' });
    win.document.write(readFileSync(join(__dirname, 'fixtures', 'pages', 'long-documentation.html'), 'utf8').replace('<p>REPEAT_BLOCK</p>', block));
    const page = extractPage(win as unknown as PageWindow, 30_000);
    await win.happyDOM.close();
    if (page.status !== 'ok') throw new Error('page');
    expect(page.truncated).toBe(true);
    const response = await save(request(page, true), vault);
    expect(response.status).toBe('saved');
    if (response.status !== 'saved') return;
    const text = readFileSync(join(vault, response.relativePath), 'utf8');
    expect(text).toMatch(/quality: "?partial"?/);
    expect(text).toContain('Capture tronquée');
  });

  it('page tronquée NON confirmée : requête invalide, refusée par l’hôte, aucun commit (T091)', async () => {
    const vault = makeRepo();
    const head = git(vault, ['rev-parse', 'HEAD']);
    const win = new Window({ url: 'https://docs.example.org/manual' });
    win.document.write(`<main><h1>Manuel</h1>${'<p>Texte répété.</p>'.repeat(3000)}</main>`);
    const page = extractPage(win as unknown as PageWindow, 10_000);
    await win.happyDOM.close();
    if (page.status !== 'ok') throw new Error('page');
    const req = request(page, false);
    expect(validateHostRequest(req).ok).toBe(false);
    const response = await save(req, vault);
    expect(response).toMatchObject({ status: 'error', code: 'INVALID_REQUEST' });
    expect(git(vault, ['rev-parse', 'HEAD'])).toBe(head);
  });
});
