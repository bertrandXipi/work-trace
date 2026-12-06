/**
 * Câblage des deux entrées (raccourcis `commands` et bouton `action`) vers
 * `captureAndClose({ tabId, windowId, mode })`.
 */

import type { ExtensionApi, MessageSender, Tab } from './browser-api.js';
import { createCaptureService, type CaptureResult, type CaptureService, type CaptureServiceOptions } from './capture-and-close.js';
import { MAIN_COMMAND, SELECTION_COMMAND } from './router.js';
import type { CaptureMode } from './state.js';

export const COMMAND_MODES: Readonly<Record<string, CaptureMode>> = Object.freeze({
  [MAIN_COMMAND]: 'main',
  [SELECTION_COMMAND]: 'selection',
});

export interface Handlers {
  readonly service: CaptureService;
  onCommand(command: string, tab: Tab | undefined): Promise<CaptureResult | null>;
  onActionClicked(tab: Tab): Promise<CaptureResult | null>;
  /** Messages du contrôleur de chat injecté (seul émetteur attendu). */
  onRuntimeMessage(message: unknown, sender: MessageSender): Promise<CaptureResult | null>;
}

async function queryActiveTab(api: ExtensionApi): Promise<Tab | undefined> {
  // Anciennes versions de Firefox : `onCommand` ne fournit pas l'onglet.
  // L'onglet actif est lu UNE fois, au déclenchement, puis figé.
  try {
    const [active] = await api.tabs.query({ active: true, currentWindow: true });
    return active;
  } catch {
    return undefined;
  }
}

async function trigger(service: CaptureService, tab: Tab | undefined, mode: CaptureMode): Promise<CaptureResult | null> {
  if (tab === undefined || typeof tab.id !== 'number' || typeof tab.windowId !== 'number') return null;
  return service.captureAndClose({ tabId: tab.id, windowId: tab.windowId, mode });
}

export function createHandlers(api: ExtensionApi, options: CaptureServiceOptions = {}): Handlers {
  const service = createCaptureService(api, options);
  return {
    service,
    async onCommand(command, tab) {
      const mode = Object.prototype.hasOwnProperty.call(COMMAND_MODES, command) ? COMMAND_MODES[command] : undefined;
      if (mode === undefined) return null;
      // Onglet fourni par l'événement : appel sans await préalable, pour que le
      // verrou soit pris dans l'ordre des appuis.
      const target = tab !== undefined && typeof tab.id === 'number' ? tab : await queryActiveTab(api);
      return trigger(service, target, mode);
    },
    async onActionClicked(tab) {
      return trigger(service, tab, 'main');
    },
    async onRuntimeMessage(message, sender) {
      // Seuls les scripts de CETTE extension peuvent appeler runtime.sendMessage ;
      // on vérifie en plus l'ID d'extension, l'onglet et le jeton d'opération.
      if (sender.id !== undefined && sender.id !== api.runtime.id) return null;
      return service.handleRuntimeMessage(message, sender);
    },
  };
}

/** Enregistre les listeners (appel synchrone au niveau supérieur de `entry.ts`). */
export function registerListeners(api: ExtensionApi, options: CaptureServiceOptions = {}): Handlers {
  const handlers = createHandlers(api, options);
  api.commands.onCommand.addListener((command, tab) => {
    void handlers.onCommand(command, tab).catch(() => undefined);
  });
  api.action.onClicked.addListener((tab) => {
    void handlers.onActionClicked(tab).catch(() => undefined);
  });
  api.runtime.onMessage.addListener((message, sender) => {
    void handlers.onRuntimeMessage(message, sender).catch(() => undefined);
  });
  return handlers;
}
