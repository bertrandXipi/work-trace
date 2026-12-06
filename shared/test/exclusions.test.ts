import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EMPTY_EXCLUSION_POLICY, globMatch, isExcluded, normalizeDomain, parseExclusionPolicy, parseExclusionPolicyJson, type ExclusionPolicy } from '../src/exclusions.js';

function policy(input: unknown): ExclusionPolicy {
  const r = parseExclusionPolicy(input);
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.value;
}

describe('parseExclusionPolicy', () => {
  it('charge l’exemple versionné config/exclusions.example.json', () => {
    const text = readFileSync(new URL('../../config/exclusions.example.json', import.meta.url), 'utf8');
    const r = parseExclusionPolicyJson(text);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.domains.length).toBeGreaterThan(0);
  });

  it('normalise casse, "*." et point final, dédoublonne', () => {
    const p = policy({ version: 1, domains: ['Bank.Example', '*.bank.example', 'mail.example.', 'bücher.example'], urlPatterns: [] });
    expect(p.domains).toEqual(['bank.example', 'mail.example', 'xn--bcher-kva.example']);
  });

  it.each([
    [null, 'objet'],
    [[], 'objet'],
    [{ version: 2, domains: [] }, 'version'],
    [{ version: 1, domains: 'bank.example' }, 'tableau'],
    [{ version: 1, domains: ['https://bank.example/'] }, 'domains[0]'],
    [{ version: 1, domains: ['bank.*'] }, 'domains[0]'],
    [{ version: 1, domains: [42] }, 'domains[0]'],
    [{ version: 1, urlPatterns: ['*'] }, 'trop large'],
    [{ version: 1, urlPatterns: [''] }, 'urlPatterns[0]'],
    [{ version: 1, domains: [], outputPath: '/tmp/x' }, 'clé inconnue'],
  ])('refuse %j', (input, fragment) => {
    const r = parseExclusionPolicy(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toContain(fragment);
  });

  it('refuse un JSON invalide', () => {
    expect(parseExclusionPolicyJson('{version: 1').ok).toBe(false);
  });

  it('rejette les domaines vides ou avec port', () => {
    expect(normalizeDomain('')).toBeNull();
    expect(normalizeDomain('bank.example:443')).toBeNull();
    expect(normalizeDomain('user@bank.example')).toBeNull();
  });
});

describe('globMatch', () => {
  it.each([
    ['https://chat.example/c/*', 'https://chat.example/c/123', true],
    ['*://*/admin/*', 'https://intranet.example/admin/users', true],
    ['*://*/admin/*', 'https://intranet.example/public/admin', false],
    ['https://EXAMPLE.org/*', 'https://example.org/a', true],
    ['https://example.org/a', 'https://example.org/ab', false],
    ['*a*b*c*', 'xxaxxbxxcxx', true],
    ['*a*b*c*d', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', false],
  ])('%s ~ %s → %s', (pattern, text, expected) => {
    expect(globMatch(pattern, text)).toBe(expected);
  });
});

describe('isExcluded (fonction commune extension + hôte)', () => {
  const p = policy({
    version: 1,
    domains: ['bank.example', 'passwords.example'],
    urlPatterns: ['https://chat.example/c/private-*', '*://*/admin/*'],
  });

  it('exclut le domaine et ses sous-domaines, pas les homonymes', () => {
    expect(isExcluded('https://bank.example/login', p)).toEqual({ excluded: true, reason: 'domain', rule: 'bank.example' });
    expect(isExcluded('https://online.BANK.example./accounts', p).excluded).toBe(true);
    expect(isExcluded('https://notbank.example/', p).excluded).toBe(false);
    expect(isExcluded('https://bank.example.evil.test/', p).excluded).toBe(false);
  });

  it('exclut par motif d’URL, y compris sur l’URL nettoyée reçue par l’hôte', () => {
    expect(isExcluded('https://chat.example/c/private-42?token=abc', p)).toMatchObject({ excluded: true, reason: 'url_pattern' });
    expect(isExcluded('https://chat.example/c/private-42', p).excluded).toBe(true);
    expect(isExcluded('https://chat.example/c/public-1', p).excluded).toBe(false);
    expect(isExcluded('https://intranet.example/admin/users', p).excluded).toBe(true);
  });

  it('est fail-closed sur les URL invalides ou non http(s)', () => {
    for (const url of ['not a url', 'about:blank', 'file:///etc/hosts', 'moz-extension://x/y', '']) {
      expect(isExcluded(url, p)).toEqual({ excluded: true, reason: 'unsupported_url' });
    }
  });

  it('politique vide : n’exclut que les URL non prises en charge', () => {
    expect(isExcluded('https://example.org/', EMPTY_EXCLUSION_POLICY).excluded).toBe(false);
    expect(isExcluded('about:config', EMPTY_EXCLUSION_POLICY).excluded).toBe(true);
  });
});
