import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, DEFAULT_VAULT_PATH, GECKO_EXTENSION_ID, expandHome, parseConfig } from '../src/config.js';

describe('configuration', () => {
  it('défauts : vault ~/work-memory, IA off, confirmation des pages partielles', () => {
    expect(DEFAULT_VAULT_PATH).toBe('~/work-memory');
    expect(DEFAULT_CONFIG.aiMode).toBe('off');
    expect(DEFAULT_CONFIG.partialPagePolicy).toBe('confirm');
    expect(GECKO_EXTENSION_ID).toBe('garder-et-fermer@work-trace.local');
  });

  it('complète une configuration minimale avec les défauts', () => {
    const r = parseConfig({ version: 1 });
    expect(r).toEqual({ ok: true, value: DEFAULT_CONFIG });
  });

  it('accepte l’exemple versionné', () => {
    const r = parseConfig(JSON.parse(readFileSync(new URL('../../config/work-trace.example.json', import.meta.url), 'utf8')));
    expect(r.ok).toBe(true);
  });

  it.each([
    [{ version: 1, vaultPath: 'relative/path' }, 'vaultPath'],
    [{ version: 1, vaultPath: '/Users/x/../etc' }, 'vaultPath'],
    [{ version: 1, chatReplyTimeoutMs: 5 }, 'chatReplyTimeoutMs'],
    [{ version: 1, replyStabilityMs: 1.5 }, 'replyStabilityMs'],
    [{ version: 1, partialPagePolicy: 'silent' }, 'partialPagePolicy'],
    [{ version: 1, aiMode: 'cloud' }, 'aiMode'],
    [{ version: 1, push: true }, 'clé inconnue'],
    [{ version: 1, remote: 'origin' }, 'clé inconnue'],
    [{}, 'version'],
  ])('refuse %j', (input, fragment) => {
    const r = parseConfig(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toContain(fragment);
  });

  it('développe ~/', () => {
    expect(expandHome('~/work-memory', '/Users/test/')).toBe('/Users/test/work-memory');
    expect(expandHome('/abs', '/Users/test')).toBe('/abs');
  });
});
