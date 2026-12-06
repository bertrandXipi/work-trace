import { describe, expect, it } from 'vitest';
import { isSanitizedUrl, sanitizeUrl } from '../src/url-sanitize.js';

function clean(url: string): string | undefined {
  return sanitizeUrl(url)?.url;
}

describe('sanitizeUrl', () => {
  it('conserve une URL de chat anodine', () => {
    expect(clean('https://claude.ai/chat/0b6f5c1e-1111-4222-8333-444455556666')).toBe('https://claude.ai/chat/0b6f5c1e-1111-4222-8333-444455556666');
  });

  it('retire les identifiants dans l’URL', () => {
    const r = sanitizeUrl('https://alice:hunter2@example.org/docs');
    expect(r?.url).toBe('https://example.org/docs');
    expect(r?.removed).toContain('userinfo');
  });

  it('retire une URL présignée AWS entière (X-Amz-*)', () => {
    expect(
      clean('https://bucket.s3.amazonaws.com/f.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIA%2F20260926&X-Amz-Date=20260926T000000Z&X-Amz-Expires=3600&X-Amz-SignedHeaders=host&X-Amz-Signature=abcdef'),
    ).toBe('https://bucket.s3.amazonaws.com/f.pdf');
  });

  it('retire une signature Azure SAS et ses compagnons', () => {
    expect(clean('https://acc.blob.core.windows.net/c/f.txt?sv=2024-01-01&se=2026-10-01&sr=b&sp=r&sig=abc%3D&v=2')).toBe('https://acc.blob.core.windows.net/c/f.txt?v=2');
  });

  it('ne retire pas `sv`/`sp` hors d’une URL SAS', () => {
    expect(clean('https://example.org/search?sp=1&sv=fr')).toBe('https://example.org/search?sp=1&sv=fr');
  });

  it('retire CloudFront signé (Signature, Policy, Key-Pair-Id, Expires)', () => {
    expect(clean('https://d1.cloudfront.net/v.mp4?Expires=1790000000&Signature=abc~&Key-Pair-Id=K123&quality=hd')).toBe('https://d1.cloudfront.net/v.mp4?quality=hd');
  });

  it('retire jetons, clés et traceurs mais garde les paramètres utiles dans l’ordre', () => {
    const r = sanitizeUrl('https://example.org/p?q=cache&token=t0k&utm_source=nl&UTM_Medium=mail&page=2&api_key=k&fbclid=x&access_token=a');
    expect(r?.url).toBe('https://example.org/p?q=cache&page=2');
    expect(r?.removed).toEqual(expect.arrayContaining(['param:token', 'param:utm_source', 'param:utm_medium', 'param:api_key', 'param:fbclid', 'param:access_token']));
    expect(JSON.stringify(r?.removed)).not.toContain('t0k');
  });

  it('retire un paramètre dont la valeur est un JWT, quel que soit son nom', () => {
    expect(clean('https://example.org/cb?x=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl&lang=fr')).toBe('https://example.org/cb?lang=fr');
  });

  it('retire les fragments porteurs de données, garde une ancre simple', () => {
    expect(clean('https://app.example.org/cb#access_token=abc&state=xyz')).toBe('https://app.example.org/cb');
    expect(clean('https://docs.example.org/page#:~:text=secret%20phrase')).toBe('https://docs.example.org/page');
    expect(clean('https://docs.example.org/page#section-2')).toBe('https://docs.example.org/page#section-2');
  });

  it.each(['', '   ', 'not a url', 'about:blank', 'about:debugging', 'file:///Users/x/secret.txt', 'moz-extension://abc/page.html', 'data:text/html,hi', 'javascript:alert(1)', 'ftp://example.org/f'])(
    'refuse %j',
    (value) => {
      expect(sanitizeUrl(value)).toBeNull();
    },
  );

  it('est idempotent', () => {
    const once = clean('https://u:p@example.org/a?token=1&b=2#k=v');
    expect(once).toBe('https://example.org/a?b=2');
    expect(clean(once as string)).toBe(once);
    expect(isSanitizedUrl(once as string)).toBe(true);
    expect(isSanitizedUrl('https://example.org/a?token=1')).toBe(false);
  });
});
