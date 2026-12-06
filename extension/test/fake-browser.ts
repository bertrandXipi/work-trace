/**
 * Faux `browser` (API WebExtensions) pour les tests : onglets, fenêtres,
 * injection, Native Messaging, notifications, badge, stockage. Chaque appel
 * est enregistré pour vérifier les invariants (aucune lecture, aucun envoi,
 * aucune fermeture non voulue). Aucune dépendance externe.
 */

import type { ExtensionApi, InjectionResult, MessageSender, NativePort, NotificationOptions, StorageArea, Tab } from '../src/background/browser-api.js';
import { installChatController, type ChatController, type ChatWindow } from '../src/injected/chat-controller.js';
import type { ChatStartOptions } from '../src/injected/chat-protocol.js';
import { captureRelativePath, type SaveCaptureRequest } from '@work-trace/shared';

type Callback<A extends unknown[]> = (...args: A) => void;

export class FakeEvent<A extends unknown[]> {
  readonly listeners: Callback<A>[] = [];
  addListener(callback: Callback<A>): void {
    this.listeners.push(callback);
  }
  emit(...args: A): void {
    for (const listener of this.listeners) listener(...args);
  }
}

export interface FakeTab {
  id: number;
  windowId: number;
  url: string;
  title: string;
  active: boolean;
  /** Texte « sélectionné » renvoyé par l'injection simulée ('' = sélection vide). */
  selection: string;
  /** Faux : l'URL devient invisible (droit activeTab retiré après navigation). */
  urlHidden: boolean;
  /** Markdown renvoyé par l'extracteur de page simulé (absent/vide = page vide). */
  pageMarkdown?: string;
  /** Contenu de page tronqué par la limite de taille. */
  truncated?: boolean;
}

export type NativeBehavior =
  | { readonly type: 'respond'; readonly build: (request: SaveCaptureRequest) => unknown; readonly delayMs?: number }
  | { readonly type: 'hang' }
  /** Appelle un vrai traitement (ex. l'hôte réel) ; `drop` : l'hôte meurt après traitement, sans répondre. */
  | { readonly type: 'respondAsync'; readonly build: (request: SaveCaptureRequest) => Promise<unknown>; readonly drop?: boolean }
  | { readonly type: 'disconnect'; readonly error: string | null; readonly delayMs?: number }
  | { readonly type: 'throw'; readonly message: string };

export const COMMIT = 'a'.repeat(40);
export const CONTENT_SHA = 'b'.repeat(64);

export function savedFor(request: SaveCaptureRequest, status: 'saved' | 'already_saved' = 'saved'): Record<string, unknown> {
  return {
    protocolVersion: 2,
    requestId: request.requestId,
    status,
    captureId: request.capture.id,
    relativePath: captureRelativePath(request.capture.kind, request.capture.id),
    commit: COMMIT,
    contentSha256: CONTENT_SHA,
  };
}

class FakeStorage implements StorageArea {
  readonly data = new Map<string, unknown>();
  writes = 0;
  async get(keys: string | readonly string[]): Promise<Record<string, unknown>> {
    const list = typeof keys === 'string' ? [keys] : keys;
    const out: Record<string, unknown> = {};
    for (const key of list) if (this.data.has(key)) out[key] = structuredClone(this.data.get(key));
    return out;
  }
  async set(items: Record<string, unknown>): Promise<void> {
    this.writes++;
    for (const [key, value] of Object.entries(items)) this.data.set(key, structuredClone(value));
  }
  async remove(keys: string | readonly string[]): Promise<void> {
    this.writes++;
    for (const key of typeof keys === 'string' ? [keys] : keys) this.data.delete(key);
  }
}

export class FakeBrowser {
  readonly tabsById = new Map<number, FakeTab>();
  currentWindowId = 1;

  // Événements déclarés par le produit…
  readonly onCommand = new FakeEvent<[string, Tab | undefined]>();
  readonly onClicked = new FakeEvent<[Tab]>();
  // …et événements que le produit ne doit JAMAIS écouter (T061).
  readonly onRemoved = new FakeEvent<[number, { windowId: number; isWindowClosing: boolean }]>();
  readonly onUpdated = new FakeEvent<[number, unknown, Tab]>();
  readonly onActivated = new FakeEvent<[unknown]>();
  readonly onBeforeNavigate = new FakeEvent<[unknown]>();
  readonly onRuntimeMessage = new FakeEvent<[unknown, MessageSender]>();
  static readonly EXTENSION_ID = 'garder-et-fermer@work-trace.local';
  /** Fenêtres DOM réelles (happy-dom) attachées aux onglets de chat : le vrai contrôleur y est injecté. */
  readonly chatWindows = new Map<number, ChatWindow & Record<string, unknown>>();
  readonly chatStarts: { tabId: number; options: ChatStartOptions }[] = [];
  /** Promesses des messages runtime traités par le background (tests : attendre la suite). */
  readonly runtimeMessages: unknown[] = [];

  readonly executeScriptCalls: { tabId: number; allFrames: boolean | undefined; files: string[] }[] = [];
  readonly nativeConnections: string[] = [];
  readonly nativeMessages: unknown[] = [];
  readonly notifications: { id: string; options: NotificationOptions }[] = [];
  readonly badges: { text: string; tabId: number | undefined }[] = [];
  readonly removedByExtension: number[] = [];
  readonly local = new FakeStorage();
  readonly session = new FakeStorage();

  nativeBehaviors: NativeBehavior[] = [];
  defaultNative: NativeBehavior = { type: 'respond', build: (request) => savedFor(request) };
  failRemove = false;
  /** Appels `executeScript({ func })` (confirmation de capture partielle). */
  readonly funcCalls: { tabId: number; args: unknown[] }[] = [];
  /** Réponse simulée de `window.confirm()` dans l'onglet. */
  confirmAnswer: boolean | 'throw' = false;
  /** Remplace l'injection simulée (ex. exécuter le vrai extracteur, ou échouer). */
  injectHandler: ((tab: FakeTab, files: readonly string[]) => Promise<InjectionResult[]>) | undefined;
  /** Appelé au moment où un message natif est reçu (pour simuler une action utilisateur pendant l'attente). */
  onNativeMessage: ((request: unknown) => void) | undefined;

  addTab(partial: Partial<FakeTab> & { url: string }): FakeTab {
    const id = partial.id ?? this.tabsById.size + 1;
    const tab: FakeTab = { id, windowId: 1, title: `Titre ${id}`, active: false, selection: '', urlHidden: false, ...partial };
    this.tabsById.set(id, tab);
    return tab;
  }

  activate(tabId: number): void {
    for (const tab of this.tabsById.values()) if (tab.windowId === this.tabsById.get(tabId)?.windowId) tab.active = tab.id === tabId;
    this.onActivated.emit({ tabId });
  }

  /** Fermeture ordinaire (croix, Ctrl+W) : le navigateur émet onRemoved, rien d'autre. */
  userClose(tabId: number): void {
    const tab = this.tabsById.get(tabId);
    if (tab === undefined) return;
    this.tabsById.delete(tabId);
    this.onRemoved.emit(tabId, { windowId: tab.windowId, isWindowClosing: false });
  }

  navigate(tabId: number, url: string, hideUrl = false): void {
    const tab = this.tabsById.get(tabId);
    if (tab === undefined) return;
    tab.url = url;
    tab.urlHidden = hideUrl;
    this.onUpdated.emit(tabId, { url }, this.view(tab));
  }

  view(tab: FakeTab): Tab {
    return tab.urlHidden
      ? { id: tab.id, windowId: tab.windowId, title: tab.title, active: tab.active }
      : { id: tab.id, windowId: tab.windowId, url: tab.url, title: tab.title, active: tab.active };
  }

  get listenerCounts(): Record<string, number> {
    return {
      onCommand: this.onCommand.listeners.length,
      onClicked: this.onClicked.listeners.length,
      onRemoved: this.onRemoved.listeners.length,
      onUpdated: this.onUpdated.listeners.length,
      onActivated: this.onActivated.listeners.length,
      onBeforeNavigate: this.onBeforeNavigate.listeners.length,
      onRuntimeMessage: this.onRuntimeMessage.listeners.length,
    };
  }

  private connect(name: string): NativePort {
    this.nativeConnections.push(name);
    const behavior = this.nativeBehaviors.shift() ?? this.defaultNative;
    if (behavior.type === 'throw') throw new Error(behavior.message);
    const onMessage = new FakeEvent<[unknown]>();
    const onDisconnect = new FakeEvent<[NativePort]>();
    let connected = true;
    const port: NativePort & { error: { message: string } | null } = {
      name,
      error: null,
      onMessage,
      onDisconnect,
      postMessage: (message: unknown) => {
        if (!connected) throw new Error('port déconnecté');
        const copy = structuredClone(message);
        this.nativeMessages.push(copy);
        this.onNativeMessage?.(copy);
        if (behavior.type === 'respond') {
          setTimeout(() => {
            if (connected) onMessage.emit(behavior.build(copy as SaveCaptureRequest));
          }, behavior.delayMs ?? 0);
        } else if (behavior.type === 'respondAsync') {
          void behavior.build(copy as SaveCaptureRequest).then((response) => {
            if (!connected) return;
            if (behavior.drop === true) {
              connected = false;
              port.error = { message: 'Native application terminated' };
              onDisconnect.emit(port);
            } else {
              onMessage.emit(response);
            }
          });
        } else if (behavior.type === 'disconnect') {
          setTimeout(() => {
            if (!connected) return;
            connected = false;
            port.error = behavior.error === null ? null : { message: behavior.error };
            onDisconnect.emit(port);
          }, behavior.delayMs ?? 0);
        }
      },
      disconnect: () => {
        connected = false;
      },
    };
    return port;
  }

  private async inject(tabId: number, files: readonly string[]): Promise<InjectionResult[]> {
    const tab = this.tabsById.get(tabId);
    if (tab === undefined) throw new Error(`Invalid tab ID: ${tabId}`);
    if (this.injectHandler !== undefined) return this.injectHandler(tab, files);
    if (files.some((f) => f.includes('chat-controller'))) {
      const win = this.chatWindows.get(tabId);
      if (win === undefined) throw new Error('Missing host permission for the tab');
      installChatController(win, (message) => {
        const current = this.tabsById.get(tabId);
        this.runtimeMessages.push(message);
        this.onRuntimeMessage.emit(structuredClone(message), { id: FakeBrowser.EXTENSION_ID, tab: current === undefined ? { id: tabId } : this.view(current) });
      });
      return [{ frameId: 0, result: true }];
    }
    if (!/^https?:/.test(tab.url)) throw new Error('Missing host permission for the tab');
    if (files.some((f) => f.includes('page-extractor'))) {
      const markdown = tab.pageMarkdown ?? '';
      const result =
        markdown.trim() === ''
          ? { v: 1, status: 'empty', url: tab.url }
          : { v: 1, status: 'ok', url: tab.url, title: tab.title, lang: 'fr', markdown, truncated: tab.truncated === true, hadSelection: false };
      return [{ frameId: 0, result }];
    }
    const result =
      tab.selection.trim() === '' ? { v: 1, status: 'empty', url: tab.url } : { v: 1, status: 'ok', markdown: tab.selection, url: tab.url };
    return [{ frameId: 0, result }];
  }

  readonly api: ExtensionApi = {
    commands: { onCommand: this.onCommand },
    action: {
      onClicked: this.onClicked,
      setBadgeText: async (details) => {
        this.badges.push({ text: details.text, tabId: details.tabId });
      },
      setBadgeBackgroundColor: async () => undefined,
    },
    tabs: {
      get: async (tabId) => {
        const tab = this.tabsById.get(tabId);
        if (tab === undefined) throw new Error(`Invalid tab ID: ${tabId}`);
        return this.view(tab);
      },
      query: async (query) => {
        return [...this.tabsById.values()].filter((t) => t.active === query.active && (!query.currentWindow || t.windowId === this.currentWindowId)).map((t) => this.view(t));
      },
      remove: async (tabId) => {
        if (this.failRemove) throw new Error('Impossible de fermer l’onglet');
        const tab = this.tabsById.get(tabId);
        if (tab === undefined) throw new Error(`Invalid tab ID: ${tabId}`);
        this.removedByExtension.push(tabId);
        this.tabsById.delete(tabId);
        this.onRemoved.emit(tabId, { windowId: tab.windowId, isWindowClosing: false });
      },
    },
    scripting: {
      executeScript: async (injection) => {
        if ('func' in injection && injection.args?.[1] === '__workTraceChat') {
          const tab = this.tabsById.get(injection.target.tabId);
          if (tab === undefined) throw new Error(`Invalid tab ID: ${injection.target.tabId}`);
          const options = injection.args[0] as ChatStartOptions;
          this.chatStarts.push({ tabId: tab.id, options });
          const win = this.chatWindows.get(tab.id);
          const controller = win?.['__workTraceChat'] as ChatController | undefined;
          if (controller === undefined) return [{ frameId: 0, result: null }];
          return [{ frameId: 0, result: await controller.start(options) }];
        }
        if ('func' in injection) {
          this.funcCalls.push({ tabId: injection.target.tabId, args: [...(injection.args ?? [])] });
          const tab = this.tabsById.get(injection.target.tabId);
          if (tab === undefined) throw new Error(`Invalid tab ID: ${injection.target.tabId}`);
          if (this.confirmAnswer === 'throw') throw new Error('confirm impossible');
          return [{ frameId: 0, result: this.confirmAnswer }];
        }
        this.executeScriptCalls.push({ tabId: injection.target.tabId, allFrames: injection.target.allFrames, files: [...injection.files] });
        return this.inject(injection.target.tabId, injection.files);
      },
    },
    runtime: { id: FakeBrowser.EXTENSION_ID, connectNative: (name) => this.connect(name), onMessage: this.onRuntimeMessage },
    notifications: {
      create: async (id, options) => {
        this.notifications.push({ id, options });
        return id;
      },
    },
    storage: { local: this.local, session: this.session },
  };
}
