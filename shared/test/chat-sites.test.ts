import { describe, expect, it } from 'vitest';
import { KNOWN_CHAT_SITES, knownChatSite } from '../src/chat-sites.js';

describe('services de chat connus (T087)', () => {
  it.each([
    ['https://claude.ai/chat/123', 'claude-ai'],
    ['https://chatgpt.com/c/1', 'chatgpt'],
    ['https://chat.openai.com/c/1', 'chatgpt'],
    ['https://gemini.google.com/app', 'gemini'],
    ['https://chat.mistral.ai/chat/1', 'mistral'],
    ['https://www.perplexity.ai/search/x', 'perplexity'],
    ['https://copilot.microsoft.com/', 'copilot'],
    ['https://CLAUDE.AI./chat/1', 'claude-ai'],
  ])('%s → %s', (url, id) => {
    expect(knownChatSite(url)?.id).toBe(id);
  });

  it.each(['https://example.org/', 'https://notclaude.ai/', 'https://claude.ai.evil.example/', 'https://google.com/', 'about:blank', 'pas une url', 'file:///claude.ai'])('%s → aucun', (url) => {
    expect(knownChatSite(url)).toBeNull();
  });

  it('liste figée, identifiants uniques', () => {
    expect(Object.isFrozen(KNOWN_CHAT_SITES)).toBe(true);
    expect(new Set(KNOWN_CHAT_SITES.map((s) => s.id)).size).toBe(KNOWN_CHAT_SITES.length);
  });
});
