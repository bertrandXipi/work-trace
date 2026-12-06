/**
 * Sous-ensemble typé de l'API WebExtensions (espace `browser` de Firefox)
 * réellement utilisé par l'extension. Déclarer ce sous-ensemble plutôt que
 * d'importer les types complets documente la surface d'API touchée et permet
 * aux tests de fournir un faux `browser` exact.
 *
 * Volontairement absents : `tabs.onRemoved`, `tabs.onUpdated`,
 * `webNavigation`, `cookies`, `history` — l'extension n'observe jamais les
 * onglets en arrière-plan (invariant T061).
 */

export interface Tab {
  readonly id?: number;
  readonly windowId?: number;
  /** Visible seulement si l'extension a la permission sur l'onglet (activeTab). */
  readonly url?: string;
  readonly title?: string;
  readonly active?: boolean;
}

export interface Listener<A extends unknown[]> {
  addListener(callback: (...args: A) => void): void;
}

export interface InjectionResult {
  readonly frameId?: number;
  readonly result?: unknown;
  readonly error?: unknown;
}

export interface NativePort {
  readonly name?: string;
  /** Firefox : erreur de déconnexion (hôte absent, crash…), sinon null. */
  readonly error?: { readonly message?: string } | null;
  postMessage(message: unknown): void;
  disconnect(): void;
  readonly onMessage: Listener<[unknown]>;
  readonly onDisconnect: Listener<[NativePort]>;
}

export interface StorageArea {
  get(keys: string | readonly string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | readonly string[]): Promise<void>;
}

export interface MessageSender {
  readonly id?: string;
  readonly tab?: Tab;
  readonly frameId?: number;
}

export interface NotificationOptions {
  readonly type: 'basic';
  readonly title: string;
  readonly message: string;
}

export interface ExtensionApi {
  readonly commands: {
    readonly onCommand: Listener<[string, Tab | undefined]>;
  };
  readonly action: {
    readonly onClicked: Listener<[Tab]>;
    setBadgeText(details: { text: string; tabId?: number }): Promise<void>;
    setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void>;
  };
  readonly tabs: {
    get(tabId: number): Promise<Tab>;
    query(query: { active: boolean; currentWindow: boolean }): Promise<Tab[]>;
    remove(tabId: number): Promise<void>;
  };
  readonly scripting: {
    executeScript(
      injection:
        | { target: { tabId: number; allFrames?: boolean }; files: string[] }
        | { target: { tabId: number; allFrames?: boolean }; func: (...args: never[]) => unknown; args?: unknown[] },
    ): Promise<InjectionResult[]>;
  };
  readonly runtime: {
    readonly id?: string;
    connectNative(application: string): NativePort;
    readonly onMessage: Listener<[unknown, MessageSender]>;
  };
  readonly notifications: {
    create(notificationId: string, options: NotificationOptions): Promise<string>;
  };
  readonly storage: {
    readonly local: StorageArea;
    readonly session: StorageArea;
  };
}

/** Récupère l'espace `browser` global de Firefox (absent hors extension). */
export function getBrowserApi(): ExtensionApi {
  const candidate = (globalThis as { browser?: ExtensionApi }).browser;
  if (candidate === undefined) throw new Error('API WebExtensions indisponible');
  return candidate;
}
