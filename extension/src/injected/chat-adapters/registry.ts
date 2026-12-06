/**
 * Registre des implémentations d'adaptateurs (côté script injecté).
 * Le choix « prêt ou non » est fait par le background (chat-catalog.ts) ;
 * ici on ne fait que retrouver l'implémentation par ID et vérifier qu'elle
 * gère bien l'URL courante.
 */

import type { ChatAdapter } from './adapter-interface.js';
import { claudeAiAdapter } from './claude-ai.js';

export const ADAPTER_IMPLEMENTATIONS: readonly ChatAdapter[] = Object.freeze([claudeAiAdapter]);

export function adapterById(id: string, url: string): ChatAdapter | null {
  const adapter = ADAPTER_IMPLEMENTATIONS.find((a) => a.id === id);
  return adapter !== undefined && adapter.canHandle(url) ? adapter : null;
}
