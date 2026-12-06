/**
 * Catalogue des adaptateurs de chat, côté background (métadonnées seules,
 * sans code DOM). Détection conservatrice (T065) :
 *  - un domaine reconnu n'implique PAS un adaptateur prêt ;
 *  - un adaptateur `validated: false` n'est utilisable que si l'utilisateur
 *    l'a activé explicitement (`storage.local.adapterOverrides[id] = "enabled"`) ;
 *  - `"disabled"` coupe même un adaptateur validé (ex. interface changée).
 */

import type { KnownChatSite } from '@work-trace/shared';
import type { StorageArea } from './browser-api.js';
import type { ChatAdapterLookup } from './router.js';

export interface AdapterMeta {
  readonly id: string;
  readonly siteId: string;
  readonly validated: boolean;
}

export const CHAT_ADAPTERS: readonly AdapterMeta[] = Object.freeze([{ id: 'claude-ai-v1', siteId: 'claude-ai', validated: false }]);

export const ADAPTER_OVERRIDES_STORAGE_KEY = 'adapterOverrides';

export type AdapterOverride = 'enabled' | 'disabled';
export type AdapterOverrides = Readonly<Record<string, AdapterOverride>>;

export async function loadAdapterOverrides(local: StorageArea): Promise<AdapterOverrides> {
  try {
    const raw = (await local.get(ADAPTER_OVERRIDES_STORAGE_KEY))[ADAPTER_OVERRIDES_STORAGE_KEY];
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    const out: Record<string, AdapterOverride> = {};
    for (const [id, value] of Object.entries(raw as Record<string, unknown>)) if (value === 'enabled' || value === 'disabled') out[id] = value;
    return out;
  } catch {
    return {};
  }
}

export function isAdapterReady(meta: AdapterMeta, overrides: AdapterOverrides): boolean {
  const override = overrides[meta.id];
  if (override === 'disabled') return false;
  return meta.validated || override === 'enabled';
}

export function adapterLookup(overrides: AdapterOverrides, adapters: readonly AdapterMeta[] = CHAT_ADAPTERS): ChatAdapterLookup {
  return (site: KnownChatSite) => adapters.find((a) => a.siteId === site.id && isAdapterReady(a, overrides))?.id ?? null;
}
