import { describe, expect, it } from 'vitest';
import { DEFAULT_PARTIAL_PAGE_POLICY, LIMITS, PARTIAL_PAGE_POLICIES, TIMEOUTS, clampChatReplyTimeout, truncateUtf8, utf8ByteLength } from '../src/limits.js';

describe('limites', () => {
  it('reste sous la limite Firefox de 1 Mo pour les réponses hôte', () => {
    expect(LIMITS.maxResponseBytes).toBeLessThan(1024 * 1024);
    expect(LIMITS.maxRequestBytes).toBeGreaterThan(LIMITS.maxPageContentBytes);
  });

  it('n’offre pas de politique partielle silencieuse', () => {
    expect(PARTIAL_PAGE_POLICIES).toEqual(['confirm', 'refuse']);
    expect(DEFAULT_PARTIAL_PAGE_POLICY).toBe('confirm');
  });

  it('borne le délai chat', () => {
    expect(clampChatReplyTimeout(1)).toBe(TIMEOUTS.chatReplyMinMs);
    expect(clampChatReplyTimeout(10 ** 9)).toBe(TIMEOUTS.chatReplyMaxMs);
    expect(clampChatReplyTimeout(Number.NaN)).toBe(TIMEOUTS.chatReplyDefaultMs);
    expect(clampChatReplyTimeout(60_000)).toBe(60_000);
  });
});

describe('utf8ByteLength', () => {
  it.each([
    ['', 0],
    ['abc', 3],
    ['é', 2],
    ['’', 3],
    ['😀', 4],
    ['a\uD800b', 5], // surrogate isolé → U+FFFD (3 octets)
  ])('%j → %i octets', (text, bytes) => {
    expect(utf8ByteLength(text)).toBe(bytes);
    if (!/[\uD800-\uDFFF]/.test(text)) expect(utf8ByteLength(text)).toBe(Buffer.byteLength(text, 'utf8'));
  });
});

describe('truncateUtf8', () => {
  it('ne coupe jamais un caractère multioctet et signale la troncature', () => {
    const r = truncateUtf8('aé😀b', 4);
    expect(r).toEqual({ text: 'aé', truncated: true });
    expect(truncateUtf8('abc', 3)).toEqual({ text: 'abc', truncated: false });
  });
});
