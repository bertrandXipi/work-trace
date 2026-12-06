import { describe, expect, it } from 'vitest';
import { isCaptureId, isRequestId, validateHostRequest, type SaveCaptureRequest } from '@work-trace/shared';
import { registerListeners, type Handlers } from '../src/background/listeners.js';
import { EXCLUSION_POLICY_STORAGE_KEY } from '../src/background/policy.js';
import { PENDING_STORAGE_KEY } from '../src/background/pending.js';
import { PAGE_EXTRACTOR_FILE, SELECTION_EXTRACTOR_FILE } from '../src/background/router.js';
import { PARTIAL_POLICY_STORAGE_KEY } from '../src/background/capture-and-close.js';
import { COMMIT, FakeBrowser, savedFor, type FakeTab } from './fake-browser.js';

const SELECTION = 'Commande utile :\n\n```sh\nnpm run build\n```';
const FAST = { maxAttempts: 3, timeoutMs: 1_000, retryDelayMs: 0 };

function setup(native: Partial<typeof FAST> = FAST): { fake: FakeBrowser; handlers: Handlers; tab: FakeTab } {
  const fake = new FakeBrowser();
  const handlers = registerListeners(fake.api, { native });
  const tab = fake.addTab({ id: 7, url: 'https://docs.example.org/guide?utm_source=news&token=abc123&page=2#section-2', title: 'Guide', active: true, selection: SELECTION });
  return { fake, handlers, tab };
}

function sentRequests(fake: FakeBrowser): SaveCaptureRequest[] {
  return fake.nativeMessages as SaveCaptureRequest[];
}

function selectionCommand(handlers: Handlers, tab: FakeTab) {
  return handlers.onCommand('capture-selection-close', { id: tab.id, windowId: tab.windowId, url: tab.url, title: tab.title, active: true });
}

describe('enregistrement des déclencheurs (T011)', () => {
  it('un seul listener commands.onCommand, action.onClicked et runtime.onMessage (résultat du chat), aucun listener d’onglet ou de navigation', () => {
    const { fake } = setup();
    expect(fake.listenerCounts).toEqual({ onCommand: 1, onClicked: 1, onRemoved: 0, onUpdated: 0, onActivated: 0, onBeforeNavigate: 0, onRuntimeMessage: 1 });
  });

  it('commande inconnue ignorée : aucune lecture ni envoi', async () => {
    const { fake, handlers, tab } = setup();
    expect(await handlers.onCommand('_execute_sidebar_action', fake.view(tab))).toBeNull();
    expect(fake.executeScriptCalls).toHaveLength(0);
    expect(fake.nativeConnections).toHaveLength(0);
  });

  it('les listeners enregistrés déclenchent bien captureAndClose (raccourci)', async () => {
    const { fake, tab } = setup();
    fake.onCommand.emit('capture-selection-close', fake.view(tab));
    await waitFor(() => fake.removedByExtension.length === 1);
    expect(fake.removedByExtension).toEqual([7]);
  });
});

describe('T061 — fermetures normales', () => {
  it('10 fermetures par croix/Ctrl+W : zéro injection, zéro message natif, zéro notification, zéro écriture', async () => {
    const fake = new FakeBrowser();
    registerListeners(fake.api, { native: FAST });
    for (let i = 1; i <= 10; i++) fake.addTab({ id: 100 + i, url: `https://site${i}.example/page`, selection: 'texte sélectionné' });
    for (let i = 1; i <= 10; i++) fake.userClose(100 + i);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.tabsById.size).toBe(0);
    expect(fake.executeScriptCalls).toHaveLength(0);
    expect(fake.nativeConnections).toHaveLength(0);
    expect(fake.nativeMessages).toHaveLength(0);
    expect(fake.notifications).toHaveLength(0);
    expect(fake.badges).toHaveLength(0);
    expect(fake.local.writes + fake.session.writes).toBe(0);
    expect(fake.removedByExtension).toHaveLength(0);
  });
});

describe('mode sélection — chemin nominal (T054–T057)', () => {
  it('injecte dans le seul onglet figé, envoie une requête valide, ferme après saved', async () => {
    const { fake, handlers, tab } = setup();
    fake.addTab({ id: 8, url: 'https://autre.example/', selection: 'autre' });
    const result = await selectionCommand(handlers, tab);
    expect(result).toMatchObject({ outcome: 'closed', status: 'saved', commit: COMMIT });
    expect(fake.executeScriptCalls).toEqual([{ tabId: 7, allFrames: false, files: [SELECTION_EXTRACTOR_FILE] }]);
    const [request] = sentRequests(fake);
    expect(fake.nativeConnections).toEqual(['work_trace_host']);
    expect(validateHostRequest(request).ok).toBe(true);
    expect(request?.capture).toMatchObject({ kind: 'selection', quality: 'selection_only', contentMarkdown: SELECTION, sourceTitle: 'Guide', userNote: null });
    // URL épurée : jeton et traceur retirés, ancre simple conservée.
    expect(request?.capture.sourceUrl).toBe('https://docs.example.org/guide?page=2#section-2');
    expect(isRequestId(request?.requestId)).toBe(true);
    expect(isCaptureId(request?.capture.id)).toBe(true);
    expect(JSON.stringify(request)).not.toMatch(/tabId|windowId|abc123|utm_/);
    expect(fake.removedByExtension).toEqual([7]);
    expect(fake.tabsById.has(8)).toBe(true);
    expect(fake.session.data.get(PENDING_STORAGE_KEY)).toEqual([]);
  });

  it('already_saved est aussi une confirmation de commit', async () => {
    const { fake, handlers, tab } = setup();
    fake.defaultNative = { type: 'respond', build: (r) => savedFor(r, 'already_saved') };
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'closed', status: 'already_saved' });
    expect(fake.removedByExtension).toEqual([7]);
  });

  it('commande sans onglet fourni : l’onglet actif est lu une fois puis figé', async () => {
    const { fake, handlers } = setup();
    expect(await handlers.onCommand('capture-selection-close', undefined)).toMatchObject({ outcome: 'closed' });
    expect(fake.removedByExtension).toEqual([7]);
  });

  it('notifications et badge : aucun contenu, titre ni URL', async () => {
    const { fake, handlers, tab } = setup();
    await selectionCommand(handlers, tab);
    expect(fake.notifications.length).toBeGreaterThan(0);
    for (const { options } of fake.notifications) {
      expect(options.message).not.toMatch(/npm run build|Commande utile|Guide|docs\.example|https?:/);
      expect(options.message.length).toBeLessThan(200);
    }
    expect(fake.badges.every((b) => b.tabId === 7 && b.text.length <= 4)).toBe(true);
  });
});

describe('T062 — cible figée et double appui (T052, T053)', () => {
  it('changement d’onglet actif pendant la sauvegarde : seul le tabId figé est fermé', async () => {
    const { fake, handlers, tab } = setup();
    const other = fake.addTab({ id: 9, url: 'https://autre.example/b', selection: 'autre sélection' });
    fake.defaultNative = { type: 'respond', build: (r) => savedFor(r), delayMs: 30 };
    fake.onNativeMessage = () => fake.activate(other.id);
    const result = await selectionCommand(handlers, tab);
    expect(result).toMatchObject({ outcome: 'closed' });
    expect(fake.tabsById.get(9)?.active).toBe(true);
    expect(fake.removedByExtension).toEqual([7]);
    expect(fake.tabsById.has(9)).toBe(true);
    expect(fake.executeScriptCalls.map((c) => c.tabId)).toEqual([7]);
  });

  it('double appui : un seul envoi natif, le second reçoit « déjà en cours »', async () => {
    const { fake, handlers, tab } = setup();
    fake.defaultNative = { type: 'respond', build: (r) => savedFor(r), delayMs: 30 };
    const first = selectionCommand(handlers, tab);
    const second = selectionCommand(handlers, tab);
    const third = handlers.onActionClicked(fake.view(tab));
    expect(await second).toMatchObject({ outcome: 'already_running' });
    expect(await third).toMatchObject({ outcome: 'already_running' });
    expect(await first).toMatchObject({ outcome: 'closed' });
    expect(fake.nativeMessages).toHaveLength(1);
    expect(fake.executeScriptCalls).toHaveLength(1);
    expect(fake.removedByExtension).toEqual([7]);
    expect(fake.notifications.some((n) => n.options.message.includes('déjà en cours'))).toBe(true);
  });

  it('le verrou est relâché après l’opération (un nouvel appui est traité)', async () => {
    const { fake, handlers, tab } = setup();
    fake.defaultNative = { type: 'respond', build: () => ({ protocolVersion: 2, requestId: null, status: 'blocked', captureId: null, code: 'SECRET_DETECTED', message: 'Secret probable' }) };
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'failed' });
    expect(handlers.service.registry.size).toBe(0);
  });
});

describe('hôte natif : erreurs, délais, retry idempotent (T056, T058)', () => {
  it('hôte absent → HOST_UNAVAILABLE sans retry inutile, onglet ouvert', async () => {
    const { fake, handlers, tab } = setup();
    fake.defaultNative = { type: 'disconnect', error: 'No such native application work_trace_host' };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'HOST_UNAVAILABLE' });
    expect(fake.nativeConnections).toHaveLength(1);
    expect(fake.removedByExtension).toHaveLength(0);
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('connectNative qui lève (hôte non autorisé) → HOST_UNAVAILABLE', async () => {
    const { fake, handlers, tab } = setup();
    fake.defaultNative = { type: 'throw', message: 'No such native application work_trace_host' };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'HOST_UNAVAILABLE' });
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('timeout puis succès au retry : mêmes requestId/captureId/contenu, onglet fermé', async () => {
    const { fake, handlers, tab } = setup({ ...FAST, timeoutMs: 1_000 });
    fake.nativeBehaviors = [{ type: 'hang' }];
    const result = await selectionCommand(handlers, tab);
    expect(result).toMatchObject({ outcome: 'closed' });
    const [a, b] = sentRequests(fake);
    expect(fake.nativeMessages).toHaveLength(2);
    expect(b).toEqual(a);
    expect(fake.notifications.some((n) => n.options.message.includes('mêmes identifiants'))).toBe(true);
    expect(fake.removedByExtension).toEqual([7]);
  });

  it('crash de l’hôte sans réponse puis succès : retry identique', async () => {
    const { fake, handlers, tab } = setup();
    fake.nativeBehaviors = [{ type: 'disconnect', error: 'An unexpected error occurred' }];
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'closed' });
    const [a, b] = sentRequests(fake);
    expect(b).toEqual(a);
  });

  it('timeouts épuisés → HOST_TIMEOUT, N tentatives au plus, onglet ouvert', async () => {
    const { fake, handlers, tab } = setup({ maxAttempts: 2, timeoutMs: 1_000, retryDelayMs: 0 });
    fake.defaultNative = { type: 'hang' };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'HOST_TIMEOUT' });
    expect(fake.nativeMessages).toHaveLength(2);
    expect(fake.removedByExtension).toHaveLength(0);
  });

  it('réponse saved avec un autre requestId → rejetée, jamais de fermeture', async () => {
    const { fake, handlers, tab } = setup({ maxAttempts: 1, timeoutMs: 1_000, retryDelayMs: 0 });
    fake.defaultNative = { type: 'respond', build: (r) => ({ ...savedFor(r), requestId: '11111111-1111-4111-8111-111111111111' }) };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'INVALID_RESPONSE' });
    expect(fake.removedByExtension).toHaveLength(0);
  });

  it('réponse non rattachée puis bonne réponse au retry → fermeture', async () => {
    const { fake, handlers, tab } = setup();
    fake.nativeBehaviors = [{ type: 'respond', build: (r) => ({ ...savedFor(r), requestId: '11111111-1111-4111-8111-111111111111' }) }];
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'closed' });
    expect(fake.nativeMessages).toHaveLength(2);
  });

  it.each([
    ['autre captureId', (r: SaveCaptureRequest) => ({ ...savedFor(r), captureId: 'cap_20260101T000000Z_abcdef', relativePath: 'selections/2026/01/cap_20260101T000000Z_abcdef.md' })],
    ['SHA abrégé', (r: SaveCaptureRequest) => ({ ...savedFor(r), commit: 'abc1234' })],
    ['chemin d’un autre type', (r: SaveCaptureRequest) => ({ ...savedFor(r), relativePath: (savedFor(r)['relativePath'] as string).replace('selections/', 'chats/') })],
    ['champ inconnu', (r: SaveCaptureRequest) => ({ ...savedFor(r), closeTab: true })],
    ['pas un objet', () => 'saved'],
  ])('réponse invalide (%s) → aucune fermeture', async (_label, build) => {
    const { fake, handlers, tab } = setup({ maxAttempts: 1, timeoutMs: 1_000, retryDelayMs: 0 });
    fake.defaultNative = { type: 'respond', build };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'INVALID_RESPONSE' });
    expect(fake.removedByExtension).toHaveLength(0);
  });

  it('protocolVersion différente → PROTOCOL_MISMATCH sans retry', async () => {
    const { fake, handlers, tab } = setup();
    fake.defaultNative = { type: 'respond', build: (r) => ({ ...savedFor(r), protocolVersion: 3 }) };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'PROTOCOL_MISMATCH' });
    expect(fake.nativeMessages).toHaveLength(1);
    expect(fake.removedByExtension).toHaveLength(0);
  });

  it('not_committed → onglet ouvert, pas de renvoi automatique', async () => {
    const { fake, handlers, tab } = setup();
    fake.defaultNative = {
      type: 'respond',
      build: (r) => ({ protocolVersion: 2, requestId: r.requestId, status: 'not_committed', captureId: r.capture.id, relativePath: null, code: 'GIT_FAILED', message: 'Échec Git' }),
    };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'GIT_FAILED', hostStatus: 'not_committed' });
    expect(fake.nativeMessages).toHaveLength(1);
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('blocked → onglet ouvert, état de reprise effacé', async () => {
    const { fake, handlers, tab } = setup();
    fake.defaultNative = {
      type: 'respond',
      build: (r) => ({ protocolVersion: 2, requestId: r.requestId, status: 'blocked', captureId: r.capture.id, code: 'SECRET_DETECTED', message: 'Clé AWS trouvée ligne 3' }),
    };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'SECRET_DETECTED', hostStatus: 'blocked' });
    expect(fake.tabsById.has(7)).toBe(true);
    expect(fake.session.data.get(PENDING_STORAGE_KEY)).toEqual([]);
    for (const { options } of fake.notifications) expect(options.message).not.toContain('AWS');
  });

  it('error non retryable → onglet ouvert, une seule tentative', async () => {
    const { fake, handlers, tab } = setup();
    fake.defaultNative = {
      type: 'respond',
      build: (r) => ({ protocolVersion: 2, requestId: r.requestId, status: 'error', captureId: r.capture.id, code: 'REPO_INVALID', message: 'Dépôt absent', retryable: false }),
    };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'REPO_INVALID', hostStatus: 'error' });
    expect(fake.nativeMessages).toHaveLength(1);
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('error retryable (REPO_BUSY) puis saved → fermeture avec la même requête', async () => {
    const { fake, handlers, tab } = setup();
    fake.nativeBehaviors = [
      { type: 'respond', build: (r) => ({ protocolVersion: 2, requestId: r.requestId, status: 'error', captureId: r.capture.id, code: 'REPO_BUSY', message: 'Verrou', retryable: true }) },
    ];
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'closed' });
    const [a, b] = sentRequests(fake);
    expect(b).toEqual(a);
  });

  it('error retryable persistante → code hôte rendu après N tentatives', async () => {
    const { fake, handlers, tab } = setup({ maxAttempts: 2, timeoutMs: 1_000, retryDelayMs: 0 });
    fake.defaultNative = { type: 'respond', build: (r) => ({ protocolVersion: 2, requestId: r.requestId, status: 'error', captureId: r.capture.id, code: 'REPO_BUSY', message: 'Verrou', retryable: true }) };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'REPO_BUSY', hostStatus: 'error' });
    expect(fake.nativeMessages).toHaveLength(2);
  });

  it('réglages natifs lus depuis storage.local et bornés', async () => {
    const fake = new FakeBrowser();
    const handlers = registerListeners(fake.api);
    await fake.local.set({ nativeMessaging: { maxAttempts: 99, timeoutMs: 1_000, retryDelayMs: 0 } });
    const tab = fake.addTab({ id: 3, url: 'https://ex.example/', selection: 'x' });
    fake.defaultNative = { type: 'hang' };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'HOST_TIMEOUT' });
    expect(fake.nativeMessages).toHaveLength(5);
  }, 15_000);
});

describe('reprise après échec : mêmes IDs (T016, T058)', () => {
  it('nouvel appui après échecs : même requête renvoyée à l’identique, already_saved → fermeture', async () => {
    const { fake, handlers, tab } = setup({ maxAttempts: 1, timeoutMs: 1_000, retryDelayMs: 0 });
    fake.nativeBehaviors = [{ type: 'hang' }];
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'HOST_TIMEOUT' });
    fake.defaultNative = { type: 'respond', build: (r) => savedFor(r, 'already_saved') };
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'closed', status: 'already_saved' });
    const [a, b] = sentRequests(fake);
    expect(b).toEqual(a);
    expect(fake.notifications.some((n) => n.options.message.includes('Reprise de la capture précédente'))).toBe(true);
  });

  it('contenu différent au nouvel appui : nouvelle capture, nouveaux IDs', async () => {
    const { fake, handlers, tab } = setup({ maxAttempts: 1, timeoutMs: 1_000, retryDelayMs: 0 });
    fake.nativeBehaviors = [{ type: 'hang' }];
    await selectionCommand(handlers, tab);
    tab.selection = 'Une autre sélection';
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'closed' });
    const [a, b] = sentRequests(fake);
    expect(b?.requestId).not.toBe(a?.requestId);
    expect(b?.capture.id).not.toBe(a?.capture.id);
  });

  it('état de reprise corrompu dans storage.session : ignoré, pas de crash', async () => {
    const { fake, handlers, tab } = setup();
    await fake.session.set({ [PENDING_STORAGE_KEY]: [{ tabId: 7, mode: 'selection', sanitizedUrl: 'x', request: { evil: true }, updatedAt: Date.now() }] });
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'closed' });
  });
});

describe('pages non injectables et exclusions (T015, T027)', () => {
  it.each([
    'about:config',
    'about:reader?url=https://example.com/',
    'moz-extension://abcd/options.html',
    'view-source:https://example.com/',
    'file:///Users/x/doc.pdf',
    'data:text/html,<p>x</p>',
    'https://addons.mozilla.org/fr/firefox/',
    'https://support.mozilla.org/kb/',
  ])('%s → NOT_INJECTABLE sans executeScript, onglet ouvert', async (url) => {
    const { fake, handlers } = setup();
    const tab = fake.addTab({ id: 20, url, selection: 'texte' });
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'NOT_INJECTABLE' });
    expect(fake.executeScriptCalls).toHaveLength(0);
    expect(fake.nativeConnections).toHaveLength(0);
    expect(fake.tabsById.has(20)).toBe(true);
  });

  it('visionneuse PDF / page d’erreur : échec d’executeScript → NOT_INJECTABLE, onglet ouvert', async () => {
    const { fake, handlers } = setup();
    const tab = fake.addTab({ id: 21, url: 'https://example.com/rapport.pdf', selection: 'x' });
    fake.injectHandler = async () => {
      throw new Error('Missing host permission for the tab');
    };
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'NOT_INJECTABLE' });
    expect(fake.nativeConnections).toHaveLength(0);
    expect(fake.tabsById.has(21)).toBe(true);
  });

  it('résultat d’injection en erreur ou inattendu → NOT_INJECTABLE', async () => {
    const { fake, handlers, tab } = setup();
    fake.injectHandler = async () => [{ frameId: 0, error: new Error('CSP') }];
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'NOT_INJECTABLE' });
    fake.injectHandler = async () => [{ frameId: 0, result: { v: 1, status: 'ok', markdown: 42, url: tab.url } }];
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'NOT_INJECTABLE' });
    expect(fake.nativeConnections).toHaveLength(0);
  });

  it('URL masquée (pas de droit sur l’onglet) → NOT_INJECTABLE', async () => {
    const { fake, handlers, tab } = setup();
    tab.urlHidden = true;
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'NOT_INJECTABLE' });
    expect(fake.executeScriptCalls).toHaveLength(0);
  });

  it('domaine exclu par la politique par défaut → EXCLUDED, zéro injection', async () => {
    const { fake, handlers } = setup();
    const tab = fake.addTab({ id: 22, url: 'https://vault.bitwarden.com/#/vault', selection: 'secret' });
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'EXCLUDED' });
    expect(fake.executeScriptCalls).toHaveLength(0);
    expect(fake.nativeConnections).toHaveLength(0);
  });

  it('politique utilisateur (storage.local) : domaine et motif exclus avant injection', async () => {
    const { fake, handlers } = setup();
    await fake.local.set({ [EXCLUSION_POLICY_STORAGE_KEY]: { version: 1, domains: ['client-secret.example'], urlPatterns: ['https://claude.ai/project/confidentiel-*'] } });
    const a = fake.addTab({ id: 23, url: 'https://app.client-secret.example/x', selection: 'x' });
    const b = fake.addTab({ id: 24, url: 'https://claude.ai/project/confidentiel-42', selection: 'x' });
    expect(await selectionCommand(handlers, a)).toEqual({ outcome: 'failed', code: 'EXCLUDED' });
    expect(await selectionCommand(handlers, b)).toEqual({ outcome: 'failed', code: 'EXCLUDED' });
    expect(fake.executeScriptCalls).toHaveLength(0);
  });

  it('politique utilisateur sous forme de texte JSON acceptée', async () => {
    const { fake, handlers } = setup();
    await fake.local.set({ [EXCLUSION_POLICY_STORAGE_KEY]: JSON.stringify({ version: 1, domains: ['docs.example.org'] }) });
    expect(await selectionCommand(handlers, fake.tabsById.get(7) as FakeTab)).toEqual({ outcome: 'failed', code: 'EXCLUDED' });
  });

  it('politique stockée invalide → CONFIG_INVALID (fail-closed), zéro injection', async () => {
    const { fake, handlers, tab } = setup();
    await fake.local.set({ [EXCLUSION_POLICY_STORAGE_KEY]: { version: 1, domains: ['http://pas un domaine/'] } });
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'CONFIG_INVALID' });
    expect(fake.executeScriptCalls).toHaveLength(0);
  });

  it('sélection vide → EMPTY_SELECTION, zéro envoi natif, onglet ouvert', async () => {
    const { fake, handlers, tab } = setup();
    tab.selection = '   ';
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'EMPTY_SELECTION' });
    expect(fake.nativeConnections).toHaveLength(0);
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('sélection trop volumineuse → PAYLOAD_TOO_LARGE, zéro envoi', async () => {
    const { fake, handlers, tab } = setup();
    fake.injectHandler = async (t) => [{ frameId: 0, result: { v: 1, status: 'too_large', url: t.url } }];
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'PAYLOAD_TOO_LARGE' });
    expect(fake.nativeConnections).toHaveLength(0);
  });

  it('page ayant navigué avant l’extraction (URL du document différente) → THREAD_CHANGED', async () => {
    const { fake, handlers, tab } = setup();
    fake.injectHandler = async () => [{ frameId: 0, result: { v: 1, status: 'ok', markdown: 'x', url: 'https://docs.example.org/autre' } }];
    expect(await selectionCommand(handlers, tab)).toEqual({ outcome: 'failed', code: 'THREAD_CHANGED' });
    expect(fake.nativeConnections).toHaveLength(0);
  });
});

describe('garde de fermeture (T057, T059)', () => {
  it('URL changée avant fermeture → saved_not_closed, commit conservé', async () => {
    const { fake, handlers, tab } = setup();
    fake.onNativeMessage = () => fake.navigate(tab.id, 'https://docs.example.org/autre-page');
    const result = await selectionCommand(handlers, tab);
    expect(result).toMatchObject({ outcome: 'saved_not_closed', reason: 'TARGET_CHANGED', commit: COMMIT });
    expect(fake.removedByExtension).toHaveLength(0);
    expect(fake.tabsById.has(7)).toBe(true);
    expect(fake.notifications.at(-1)?.options.message).toMatch(/Sauvegardé/);
  });

  it('navigation ayant retiré le droit activeTab (URL masquée) → saved_not_closed', async () => {
    const { fake, handlers, tab } = setup();
    fake.onNativeMessage = () => fake.navigate(tab.id, 'https://ailleurs.example/', true);
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'saved_not_closed', reason: 'TARGET_CHANGED' });
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('onglet déplacé dans une autre fenêtre → saved_not_closed', async () => {
    const { fake, handlers, tab } = setup();
    fake.onNativeMessage = () => {
      tab.windowId = 2;
    };
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'saved_not_closed', reason: 'TARGET_CHANGED' });
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('onglet fermé par l’utilisateur pendant la sauvegarde → saved_not_closed TAB_GONE, aucun autre onglet fermé', async () => {
    const { fake, handlers, tab } = setup();
    const other = fake.addTab({ id: 30, url: 'https://docs.example.org/guide?page=2#section-2', selection: 'x' });
    fake.onNativeMessage = () => fake.userClose(tab.id);
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'saved_not_closed', reason: 'TAB_GONE' });
    expect(fake.removedByExtension).toHaveLength(0);
    expect(fake.tabsById.has(other.id)).toBe(true);
  });

  it('tabs.remove qui échoue → saved_not_closed CLOSE_FAILED, commit non annulé', async () => {
    const { fake, handlers, tab } = setup();
    fake.failRemove = true;
    const result = await selectionCommand(handlers, tab);
    expect(result).toMatchObject({ outcome: 'saved_not_closed', reason: 'CLOSE_FAILED', commit: COMMIT });
    expect(fake.nativeMessages).toHaveLength(1);
    expect(fake.tabsById.has(7)).toBe(true);
    expect(fake.notifications.at(-1)?.options.message).toBe('Sauvegardé, mais l’onglet est encore ouvert.');
  });
});

const PAGE_MD = '# Guide\n\nContenu utile de la page.\n\n```sh\nnpm run build\n```';

function mainCommand(handlers: Handlers, fake: FakeBrowser, tab: FakeTab) {
  return handlers.onCommand('capture-close-current-tab', fake.view(tab));
}

describe('mode page (T087, T092)', () => {
  it('page ordinaire : extraction ponctuelle, capture web_page sans LLM, commit puis fermeture du bon onglet', async () => {
    const { fake, handlers, tab } = setup();
    tab.pageMarkdown = PAGE_MD;
    const other = fake.addTab({ id: 8, url: 'https://autre.example/', selection: 'x', pageMarkdown: 'autre' });
    const result = await mainCommand(handlers, fake, tab);
    expect(result).toMatchObject({ outcome: 'closed', status: 'saved', commit: COMMIT });
    expect(fake.executeScriptCalls).toEqual([{ tabId: 7, allFrames: false, files: [PAGE_EXTRACTOR_FILE] }]);
    expect(fake.funcCalls).toHaveLength(0);
    const [request] = sentRequests(fake);
    expect(validateHostRequest(request).ok).toBe(true);
    expect(request?.capture).toMatchObject({ kind: 'web_page', quality: 'complete', truncated: false, partialConfirmed: false, lang: 'fr', contentMarkdown: PAGE_MD, sourceUrl: 'https://docs.example.org/guide?page=2#section-2' });
    expect(JSON.stringify(request)).not.toContain('summaryMarkdown');
    expect(fake.removedByExtension).toEqual([7]);
    expect(fake.tabsById.has(other.id)).toBe(true);
  });

  it('bouton d’action → même fonction métier, mode principal', async () => {
    const { fake, handlers, tab } = setup();
    tab.pageMarkdown = PAGE_MD;
    expect(await handlers.onActionClicked(fake.view(tab))).toMatchObject({ outcome: 'closed' });
  });

  it('page vide → EMPTY_CONTENT, zéro envoi, onglet ouvert', async () => {
    const { fake, handlers, tab } = setup();
    tab.pageMarkdown = '';
    expect(await mainCommand(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'EMPTY_CONTENT' });
    expect(fake.nativeConnections).toHaveLength(0);
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('page tronquée + accord explicite → quality partial, partialConfirmed, fermeture', async () => {
    const { fake, handlers, tab } = setup();
    tab.pageMarkdown = PAGE_MD;
    tab.truncated = true;
    fake.confirmAnswer = true;
    const result = await mainCommand(handlers, fake, tab);
    expect(result).toMatchObject({ outcome: 'closed' });
    expect(fake.funcCalls).toHaveLength(1);
    expect(fake.funcCalls[0]?.tabId).toBe(7);
    expect(sentRequests(fake)[0]?.capture).toMatchObject({ kind: 'web_page', quality: 'partial', truncated: true, partialConfirmed: true });
  });

  it('page tronquée + refus (Annuler) → PARTIAL_NOT_CONFIRMED, rien envoyé, onglet ouvert', async () => {
    const { fake, handlers, tab } = setup();
    tab.pageMarkdown = PAGE_MD;
    tab.truncated = true;
    fake.confirmAnswer = false;
    expect(await mainCommand(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'PARTIAL_NOT_CONFIRMED' });
    expect(fake.nativeConnections).toHaveLength(0);
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('page tronquée + confirmation impossible (erreur) → vaut refus', async () => {
    const { fake, handlers, tab } = setup();
    tab.pageMarkdown = PAGE_MD;
    tab.truncated = true;
    fake.confirmAnswer = 'throw';
    expect(await mainCommand(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'PARTIAL_NOT_CONFIRMED' });
    expect(fake.nativeConnections).toHaveLength(0);
  });

  it('politique « refuse » : pas même de question, onglet ouvert', async () => {
    const { fake, handlers, tab } = setup();
    tab.pageMarkdown = PAGE_MD;
    tab.truncated = true;
    fake.confirmAnswer = true;
    await fake.local.set({ [PARTIAL_POLICY_STORAGE_KEY]: 'refuse' });
    expect(await mainCommand(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'PARTIAL_NOT_CONFIRMED' });
    expect(fake.funcCalls).toHaveLength(0);
    expect(fake.nativeConnections).toHaveLength(0);
  });

  it('page non injectable (visionneuse PDF) → NOT_INJECTABLE, onglet ouvert', async () => {
    const { fake, handlers, tab } = setup();
    fake.injectHandler = async () => {
      throw new Error('Missing host permission for the tab');
    };
    expect(await mainCommand(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'NOT_INJECTABLE' });
    expect(fake.tabsById.has(7)).toBe(true);
  });

  it('page interne (about:) → NOT_INJECTABLE sans injection', async () => {
    const { fake, handlers } = setup();
    const tab = fake.addTab({ id: 30, url: 'about:preferences', selection: '', pageMarkdown: 'x' });
    expect(await mainCommand(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'NOT_INJECTABLE' });
    expect(fake.executeScriptCalls).toHaveLength(0);
  });

  it('changement de page avant fermeture → saved_not_closed, commit conservé', async () => {
    const { fake, handlers, tab } = setup();
    tab.pageMarkdown = PAGE_MD;
    fake.onNativeMessage = () => fake.navigate(7, 'https://docs.example.org/autre-page');
    expect(await mainCommand(handlers, fake, tab)).toMatchObject({ outcome: 'saved_not_closed', reason: 'TARGET_CHANGED', commit: COMMIT });
    expect(fake.removedByExtension).toHaveLength(0);
  });

  it('extraction d’un autre document que la cible → THREAD_CHANGED', async () => {
    const { fake, handlers, tab } = setup();
    fake.injectHandler = async () => [{ frameId: 0, result: { v: 1, status: 'ok', url: 'https://ailleurs.example/', title: 't', lang: null, markdown: 'x', truncated: false, hadSelection: false } }];
    expect(await mainCommand(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'THREAD_CHANGED' });
  });

  it('résultat injecté malformé → NOT_INJECTABLE', async () => {
    const { fake, handlers, tab } = setup();
    fake.injectHandler = async (t) => [{ frameId: 0, result: { v: 1, status: 'ok', url: t.url, markdown: 42 } }];
    expect(await mainCommand(handlers, fake, tab)).toEqual({ outcome: 'failed', code: 'NOT_INJECTABLE' });
  });

  it('mode principal sur domaine exclu → EXCLUDED avant tout', async () => {
    const { fake, handlers } = setup();
    const tab = fake.addTab({ id: 40, url: 'https://mail.google.com/mail/u/0/', selection: '', pageMarkdown: 'x' });
    expect(await handlers.onActionClicked(fake.view(tab))).toEqual({ outcome: 'failed', code: 'EXCLUDED' });
    expect(fake.executeScriptCalls).toHaveLength(0);
  });
});

describe('routage des chats IA connus (T087)', () => {
  it.each(['https://claude.ai/chat/0f8fad5b-d9cb-469f-a165-70867728950e', 'https://chatgpt.com/c/abc', 'https://gemini.google.com/app/1', 'https://www.perplexity.ai/search/x'])(
    '%s sans adaptateur prêt → UNSUPPORTED_SITE, aucune extraction page, aucun envoi, sélection proposée',
    async (url) => {
      const { fake, handlers } = setup();
      const tab = fake.addTab({ id: 50, url, selection: '', pageMarkdown: 'contenu du fil' });
      const result = await mainCommand(handlers, fake, tab);
      expect(result).toMatchObject({ outcome: 'unsupported_site', code: 'UNSUPPORTED_SITE', suggestedCommand: 'capture-selection-close' });
      expect(fake.executeScriptCalls).toHaveLength(0);
      expect(fake.nativeConnections).toHaveLength(0);
      expect(fake.tabsById.has(50)).toBe(true);
      const message = fake.notifications.at(-1)?.options.message ?? '';
      expect(message).toContain('Capturer la sélection');
      expect(message).toContain('prompt de clôture');
      expect(message).not.toContain(url);
    },
  );

  it('le mode sélection reste disponible sur un chat connu', async () => {
    const { fake, handlers } = setup();
    const tab = fake.addTab({ id: 51, url: 'https://claude.ai/chat/abc', selection: 'Réponse choisie' });
    expect(await selectionCommand(handlers, tab)).toMatchObject({ outcome: 'closed' });
    expect(sentRequests(fake)[0]?.capture).toMatchObject({ kind: 'selection', quality: 'selection_only' });
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition non atteinte');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
