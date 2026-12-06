/**
 * Intégration mode chat (T080/T081, AC-04) : vrai contrôleur sur une page
 * simulée claude.ai → note de clôture → hôte réel sur dépôt temporaire.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CLOSING_PROMPT_VERSION, closingPrompt, newCaptureId, newRequestId, PROTOCOL_VERSION, type SaveCaptureRequest } from '@work-trace/shared';
import { handleMessage } from '../host/src/handler.js';
import { CHAT_NOTICE } from '../host/src/render.js';
import { cleanupTemps, configFor, git, makeRepo, testGit } from '../host/test/helpers.js';
import { createChatController, type ChatWindow } from '../extension/src/injected/chat-controller.js';
import type { ChatResultMessage } from '../extension/src/injected/chat-protocol.js';
import { loadFixture, simulateChat, THREAD_URL } from '../extension/test/chat-sim.js';

afterAll(() => cleanupTemps());

describe('chat → hôte', () => {
  it('seule la note de clôture est enregistrée dans chats/, completeness unknown, mention « pas une transcription »', async () => {
    const win = loadFixture('thread-ready.html');
    const sim = simulateChat(win);
    let resolve: (m: ChatResultMessage) => void = () => undefined;
    const done = new Promise<ChatResultMessage>((r) => (resolve = r));
    const controller = createChatController(win as unknown as ChatWindow, resolve);
    const started = await controller.start({ v: 1, token: 't', adapterId: 'claude-ai-v1', prompt: closingPrompt().text, mode: 'send', timeoutMs: 2_000, stabilityMs: 30, submissionConfirmMs: 300, pollMs: 10, maxBytes: 65_536 });
    expect(started.status).toBe('waiting');
    const { reply } = await done;
    await sim.close();
    if (!reply.ok) throw new Error(reply.code);

    const request: SaveCaptureRequest = {
      protocolVersion: PROTOCOL_VERSION,
      requestId: newRequestId(),
      operation: 'saveCapture',
      capture: {
        id: newCaptureId(new Date('2026-09-26T10:00:00Z')),
        kind: 'chat_closing_summary',
        capturedAt: '2026-09-26T12:00:00+02:00',
        sourceTitle: 'Conversation fictive',
        sourceUrl: THREAD_URL,
        siteAdapter: 'claude-ai-v1',
        promptVersion: CLOSING_PROMPT_VERSION,
        summaryMarkdown: reply.summaryMarkdown,
        quality: 'summary_only',
        userNote: null,
      },
    };
    const vault = makeRepo();
    const response = await handleMessage(JSON.stringify(request), { loadConfig: async () => configFor(vault), gitFor: () => testGit() });
    expect(response.status).toBe('saved');
    if (response.status !== 'saved') return;
    expect(response.relativePath).toBe(`chats/2026/09/${request.capture.id}.md`);
    const text = readFileSync(join(vault, response.relativePath), 'utf8');
    expect(text).toContain('kind: chat_closing_summary');
    expect(text).toContain('completeness: unknown');
    expect(text).toContain('site_adapter: claude-ai-v1');
    expect(text).toContain(CHAT_NOTICE);
    expect(text).toContain('CAPTURE_ARCHIVE_V1');
    expect(text).not.toContain('Peux-tu m’aider');
    expect(git(vault, ['diff-tree', '--no-commit-id', '--name-only', '-r', response.commit])).toBe(response.relativePath);
  });
});
