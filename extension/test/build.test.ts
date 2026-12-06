/**
 * Tests statiques sur l'extension CONSTRUITE (T010, T012, T117 partiel) :
 * manifest minimal, aucun accès permanent, aucun réseau dans les bundles,
 * script injecté exécutable dont la dernière expression est le résultat.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GECKO_EXTENSION_ID } from '@work-trace/shared';

const extensionDir = join(import.meta.dirname, '..');
let outdir = '';

type Manifest = Record<string, unknown> & {
  permissions: string[];
  background: Record<string, unknown>;
  commands: Record<string, { suggested_key: Record<string, string>; description: string }>;
  browser_specific_settings: { gecko: { id: string; strict_min_version: string; data_collection_permissions: unknown } };
};

let manifest: Manifest;
let manifestText = '';
let background = '';
let injected = '';
let pageInjected = '';
let chatInjected = '';

beforeAll(() => {
  outdir = mkdtempSync(join(tmpdir(), 'wt-ext-build-'));
  execFileSync(process.execPath, [join(extensionDir, 'build.mjs'), '--outdir', outdir], { stdio: 'pipe' });
  manifestText = readFileSync(join(outdir, 'manifest.json'), 'utf8');
  manifest = JSON.parse(manifestText) as Manifest;
  background = readFileSync(join(outdir, 'background.js'), 'utf8');
  injected = readFileSync(join(outdir, 'injected/selection-extractor.js'), 'utf8');
  pageInjected = readFileSync(join(outdir, 'injected/page-extractor.js'), 'utf8');
  chatInjected = readFileSync(join(outdir, 'injected/chat-controller.js'), 'utf8');
}, 60_000);

afterAll(() => {
  if (outdir !== '') rmSync(outdir, { recursive: true, force: true });
});

describe('extension construite : fichiers (T012)', () => {
  it('dist contient manifest, background, script injecté et icône', () => {
    for (const file of ['manifest.json', 'background.js', 'injected/selection-extractor.js', 'injected/page-extractor.js', 'injected/chat-controller.js', 'icons/icon.svg']) expect(existsSync(join(outdir, file))).toBe(true);
  });
});

describe('manifest MV3 (T010)', () => {
  it('MV3, background.scripts (pas de service_worker), ID Gecko et version minimale', () => {
    expect(manifest['manifest_version']).toBe(3);
    expect(manifest.background).toEqual({ scripts: ['background.js'] });
    expect(manifest.browser_specific_settings.gecko.id).toBe(GECKO_EXTENSION_ID);
    expect(manifest.browser_specific_settings.gecko.strict_min_version).toBe('142.0');
    // Rien ne quitte le poste : l'hôte natif est local.
    expect(manifest.browser_specific_settings.gecko.data_collection_permissions).toEqual({ required: ['none'] });
    expect(manifest['action']).toMatchObject({ default_title: expect.any(String) as string });
  });

  it('permissions EXACTEMENT activeTab, scripting, nativeMessaging, notifications, storage', () => {
    expect([...manifest.permissions].sort()).toEqual(['activeTab', 'nativeMessaging', 'notifications', 'scripting', 'storage']);
  });

  it('aucun accès permanent : ni <all_urls>, ni host_permissions, ni content_scripts, ni permissions optionnelles d’hôte', () => {
    expect(manifestText).not.toContain('<all_urls>');
    expect(manifestText).not.toMatch(/\*:\/\/\*|https?:\/\//);
    for (const key of ['host_permissions', 'content_scripts', 'optional_permissions', 'optional_host_permissions', 'web_accessible_resources', 'content_security_policy', 'externally_connectable'])
      expect(manifest).not.toHaveProperty(key);
    for (const forbidden of ['tabs', 'webNavigation', 'history', 'cookies', 'webRequest', 'clipboardRead', 'downloads']) expect(manifest.permissions).not.toContain(forbidden);
  });

  it('deux commandes, raccourcis Alt+Shift par défaut et MacCtrl+Shift sur macOS, jamais Ctrl/Cmd+W', () => {
    expect(Object.keys(manifest.commands).sort()).toEqual(['capture-close-current-tab', 'capture-selection-close']);
    expect(manifest.commands['capture-close-current-tab']?.suggested_key).toEqual({ default: 'Alt+Shift+K', mac: 'MacCtrl+Shift+K' });
    expect(manifest.commands['capture-selection-close']?.suggested_key).toEqual({ default: 'Alt+Shift+S', mac: 'MacCtrl+Shift+Q' });
    for (const command of Object.values(manifest.commands)) {
      for (const key of Object.values(command.suggested_key)) expect(key).not.toMatch(/^(Ctrl|Command|MacCtrl)\+W$/i);
      expect(command.description.length).toBeGreaterThan(0);
    }
  });
});

describe('bundles : aucun réseau, aucune surveillance d’onglets (T117 partiel, T061)', () => {
  it.each([
    ['background.js', () => background],
    ['injected/selection-extractor.js', () => injected],
    ['injected/page-extractor.js', () => pageInjected],
    ['injected/chat-controller.js', () => chatInjected],
  ])('%s : ni fetch, ni XMLHttpRequest, ni WebSocket, ni eval, ni sendBeacon', (_name, code) => {
    expect(code()).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\beval\s*\(|new Function\s*\(|importScripts/);
  });

  it('background : aucun listener tabs.onRemoved/onUpdated/onActivated, webNavigation ni webRequest', () => {
    expect(background).not.toMatch(/onRemoved|onUpdated|onActivated|webNavigation|webRequest|content_scripts|registerContentScripts/);
    expect(background).toContain('onCommand.addListener');
    expect(background).toContain('onClicked.addListener');
    expect(background).toContain('connectNative');
  });

  it('scripts injectés : aucun accès aux cookies, au stockage de la page ni aux valeurs de champs', () => {
    for (const code of [injected, pageInjected]) expect(code).not.toMatch(/document\.cookie|localStorage|sessionStorage|indexedDB|\.value\b|runtime\.sendMessage|connectNative/);
  });
});

describe('script injecté exécuté tel que construit', () => {
  it('la dernière expression évaluée est le résultat de l’extraction (valeur clonable)', async () => {
    const win = new Window({ url: 'https://example.org/p?utm_source=a' });
    win.document.body.innerHTML = '<p id="s">Bonjour <code>npm test</code></p><input type="password" value="motdepasse">';
    const range = win.document.createRange();
    range.selectNodeContents(win.document.body);
    win.getSelection()?.addRange(range);
    const result: unknown = runInNewContext(injected, { window: win, URL });
    expect(structuredClone(result)).toEqual({ v: 1, status: 'ok', markdown: 'Bonjour `npm test`', url: 'https://example.org/p?utm_source=a' });
    const empty = new Window({ url: 'https://example.org/' });
    expect(runInNewContext(injected, { window: empty, URL })).toMatchObject({ v: 1, status: 'empty' });
    await win.happyDOM.close();
    await empty.happyDOM.close();
  });
});

describe('extracteur de page exécuté tel que construit (T088)', () => {
  it('renvoie une extraction clonable de la seule page, sans valeur de champ', async () => {
    const win = new Window({ url: 'https://docs.example.org/guide' });
    win.document.documentElement.setAttribute('lang', 'fr');
    win.document.title = 'Guide';
    win.document.body.innerHTML = `<nav>Menu</nav><main><h1>Guide</h1><p>${'Contenu utile. '.repeat(30)}</p><form><input type="password" value="motdepasse"></form></main>`;
    const result = structuredClone(runInNewContext(pageInjected, { window: win, URL })) as Record<string, unknown>;
    expect(result).toMatchObject({ v: 1, status: 'ok', url: 'https://docs.example.org/guide', title: 'Guide', lang: 'fr', truncated: false });
    expect(result['markdown']).toContain('# Guide');
    expect(result['markdown']).not.toContain('Menu');
    expect(result['markdown']).not.toContain('motdepasse');
    await win.happyDOM.close();
  });
});


describe('contrôleur de chat tel que construit (T064)', () => {
  it('aucun accès cookies/stockage/hôte natif ; seul canal sortant : runtime.sendMessage vers l’extension', () => {
    expect(chatInjected).not.toMatch(/document\.cookie|localStorage|sessionStorage|indexedDB|connectNative|sendNativeMessage/);
    expect(chatInjected).toContain('browser.runtime.sendMessage');
  });

  it('s’installe une seule fois par document (window.__workTraceChat)', async () => {
    const win = new Window({ url: 'https://claude.ai/chat/0f8fad5b-d9cb-469f-a165-70867728950e' });
    const sent: unknown[] = [];
    const browser = { runtime: { sendMessage: (m: unknown) => sent.push(m) } };
    expect(runInNewContext(chatInjected, { window: win, browser, URL, AbortController, setTimeout, clearTimeout, setInterval, clearInterval })).toBe(true);
    const first = (win as unknown as Record<string, unknown>)['__workTraceChat'];
    expect(first).toBeDefined();
    runInNewContext(chatInjected, { window: win, browser, URL, AbortController, setTimeout, clearTimeout, setInterval, clearInterval });
    expect((win as unknown as Record<string, unknown>)['__workTraceChat']).toBe(first);
    await win.happyDOM.close();
  });
});
