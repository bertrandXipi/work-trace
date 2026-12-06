import { describe, expect, it } from 'vitest';
import { isIsoDateTimeWithOffset, parseCaptureId } from '@work-trace/shared';
import { checkInjectable, defaultExclusionPolicy, loadExclusionPolicy } from '../src/background/policy.js';
import { OperationRegistry } from '../src/background/state.js';
import { cleanTitle, freezeTarget, isoWithOffset } from '../src/background/target.js';
import { clampNativeOptions, DEFAULT_NATIVE_CLIENT_OPTIONS } from '../src/background/native-client.js';
import { PENDING_MAX_ENTRIES, PENDING_STORAGE_KEY, findReusableRequest, rememberPending } from '../src/background/pending.js';
import { FakeBrowser } from './fake-browser.js';

describe('cible figée (T052)', () => {
  it('fige tabId, windowId, URL épurée, IDs et horodatage, puis gèle l’objet', () => {
    const now = new Date(Date.UTC(2026, 8, 26, 8, 8, 0));
    const target = freezeTarget({ tab: { id: 4, windowId: 2, url: 'https://ex.example/a?fbclid=1&q=ok', title: 'T\u0007itre\n  long' }, mode: 'selection', now });
    expect(target).not.toBeNull();
    expect(target).toMatchObject({ tabId: 4, windowId: 2, mode: 'selection', sanitizedUrl: 'https://ex.example/a?q=ok', title: 'T itre long' });
    expect(Object.isFrozen(target)).toBe(true);
    expect(parseCaptureId(target?.captureId)?.timestamp.toISOString()).toBe('2026-09-26T08:08:00.000Z');
    expect(isIsoDateTimeWithOffset(target?.capturedAt)).toBe(true);
    expect(new Date(target?.capturedAt ?? '').getTime()).toBe(now.getTime());
  });

  it('refuse un onglet sans id, fenêtre ou URL lisible', () => {
    expect(freezeTarget({ tab: { windowId: 1, url: 'https://a.example/' }, mode: 'main' })).toBeNull();
    expect(freezeTarget({ tab: { id: 1, url: 'https://a.example/' }, mode: 'main' })).toBeNull();
    expect(freezeTarget({ tab: { id: 1, windowId: 1 }, mode: 'main' })).toBeNull();
  });

  it('URL non http(s) : cible figée sans URL épurée', () => {
    expect(freezeTarget({ tab: { id: 1, windowId: 1, url: 'about:config' }, mode: 'main' })?.sanitizedUrl).toBeNull();
  });

  it('isoWithOffset produit une date ISO valide avec fuseau', () => {
    expect(isIsoDateTimeWithOffset(isoWithOffset(new Date()))).toBe(true);
  });

  it('titre borné à 500 caractères', () => {
    expect(cleanTitle('x'.repeat(900))).toHaveLength(500);
    expect(cleanTitle(undefined)).toBe('');
  });
});

describe('verrou par onglet (T053)', () => {
  it('un seul bail par tabId ; libération idempotente ; onglets indépendants', () => {
    const registry = new OperationRegistry();
    const a = registry.tryAcquire(1, 'selection');
    expect(a).not.toBeNull();
    expect(registry.tryAcquire(1, 'main')).toBeNull();
    expect(registry.tryAcquire(2, 'main')).not.toBeNull();
    a?.setPhase('saving');
    expect(registry.current(1)?.phase).toBe('saving');
    a?.release();
    a?.release();
    expect(registry.current(1)).toBeUndefined();
    expect(registry.tryAcquire(1, 'selection')).not.toBeNull();
  });
});

describe('précontrôles (T015, T027)', () => {
  it('seules les pages http(s) hors domaines protégés sont injectables', () => {
    expect(checkInjectable('https://example.com/')).toEqual({ injectable: true });
    expect(checkInjectable('about:blank')).toMatchObject({ injectable: false, reason: 'scheme' });
    expect(checkInjectable('https://ADDONS.mozilla.org./x')).toMatchObject({ injectable: false, reason: 'restricted_domain' });
    expect(checkInjectable('pas une url')).toMatchObject({ injectable: false, reason: 'invalid_url' });
  });

  it('politique par défaut valide et non vide ; stockage illisible → échec fermé', async () => {
    expect(defaultExclusionPolicy().domains.length).toBeGreaterThan(5);
    const broken = { get: async () => Promise.reject(new Error('x')), set: async () => undefined, remove: async () => undefined };
    expect(await loadExclusionPolicy(broken)).toEqual({ ok: false });
  });
});

describe('réglages du client natif', () => {
  it('défauts = limites partagées ; valeurs hors bornes ramenées', () => {
    expect(clampNativeOptions({})).toEqual(DEFAULT_NATIVE_CLIENT_OPTIONS);
    expect(clampNativeOptions({ maxAttempts: 0, timeoutMs: 10 })).toMatchObject({ maxAttempts: 1, timeoutMs: 1_000 });
    expect(clampNativeOptions({ maxAttempts: Number.NaN })).toMatchObject({ maxAttempts: DEFAULT_NATIVE_CLIENT_OPTIONS.maxAttempts });
  });
});

describe('état de reprise (storage.session)', () => {
  it('borné en nombre d’entrées et expirant', async () => {
    const fake = new FakeBrowser();
    const base = Date.UTC(2026, 8, 26);
    for (let i = 0; i < PENDING_MAX_ENTRIES + 5; i++) {
      const target = freezeTarget({ tab: { id: i, windowId: 1, url: 'https://a.example/' }, mode: 'selection', now: new Date(base) });
      if (target === null) throw new Error('cible');
      const request = {
        protocolVersion: 2 as const,
        requestId: target.requestId,
        operation: 'saveCapture' as const,
        capture: { id: target.captureId, kind: 'selection' as const, capturedAt: target.capturedAt, sourceTitle: '', sourceUrl: 'https://a.example/', userNote: null, quality: 'selection_only' as const, contentMarkdown: `c${i}` },
      };
      await rememberPending(fake.session, target, request, base + i);
    }
    expect((fake.session.data.get(PENDING_STORAGE_KEY) as unknown[]).length).toBe(PENDING_MAX_ENTRIES);
    const last = freezeTarget({ tab: { id: PENDING_MAX_ENTRIES + 4, windowId: 1, url: 'https://a.example/' }, mode: 'selection' });
    if (last === null) throw new Error('cible');
    expect(await findReusableRequest(fake.session, last, `c${PENDING_MAX_ENTRIES + 4}`, base + 100)).toBeDefined();
    expect(await findReusableRequest(fake.session, last, `c${PENDING_MAX_ENTRIES + 4}`, base + 25 * 3600 * 1000)).toBeUndefined();
    expect(await findReusableRequest(fake.session, { ...last, mode: 'main' }, `c${PENDING_MAX_ENTRIES + 4}`, base + 100)).toBeUndefined();
  });
});
