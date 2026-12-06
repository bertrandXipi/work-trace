/**
 * Logique de la page d'options (T108/T109), sans DOM : lecture/validation/
 * écriture des réglages dans `storage.local`, requête `diagnose` à l'hôte,
 * résumé des mesures de chat. L'extension ne choisit JAMAIS de chemin
 * d'écriture : le vault se configure côté hôte (docs/host.md).
 */
import {
  DEFAULT_PARTIAL_PAGE_POLICY,
  PARTIAL_PAGE_POLICIES,
  PROTOCOL_VERSION,
  TIMEOUTS,
  newRequestId,
  parseExclusionPolicyJson,
  responseMatchesRequest,
  validateHostResponse,
  type DiagnosisResponse,
  type PartialPagePolicy,
} from '@work-trace/shared';
import type { ExtensionApi, StorageArea } from '../background/browser-api.js';
import { ADAPTER_OVERRIDES_STORAGE_KEY, CHAT_ADAPTERS, loadAdapterOverrides, type AdapterOverride } from '../background/chat-catalog.js';
import { CHAT_METRICS_STORAGE_KEY, CHAT_SETTINGS_STORAGE_KEY, clampChatSettings } from '../background/chat-flow.js';
import { PARTIAL_POLICY_STORAGE_KEY, NATIVE_SETTINGS_STORAGE_KEY } from '../background/capture-and-close.js';
import { clampNativeOptions, sendOnce } from '../background/native-client.js';
import { DEFAULT_EXCLUSION_POLICY_SOURCE, EXCLUSION_POLICY_STORAGE_KEY } from '../background/policy.js';

export interface OptionsState {
  readonly exclusionsJson: string;
  readonly adapters: readonly { readonly id: string; readonly validated: boolean; readonly override: AdapterOverride | 'auto' }[];
  readonly chatTimeoutSec: number;
  readonly chatStabilityMs: number;
  readonly partialPolicy: PartialPagePolicy;
  readonly nativeAttempts: number;
  readonly nativeTimeoutSec: number;
}

async function get(local: StorageArea, key: string): Promise<unknown> {
  try {
    return (await local.get(key))[key];
  } catch {
    return undefined;
  }
}

export async function loadOptions(local: StorageArea): Promise<OptionsState> {
  const exclusions = await get(local, EXCLUSION_POLICY_STORAGE_KEY);
  const overrides = await loadAdapterOverrides(local);
  const chat = clampChatSettings(((await get(local, CHAT_SETTINGS_STORAGE_KEY)) ?? {}) as object);
  const partial = await get(local, PARTIAL_POLICY_STORAGE_KEY);
  const native = clampNativeOptions(((await get(local, NATIVE_SETTINGS_STORAGE_KEY)) ?? {}) as object);
  return {
    exclusionsJson: JSON.stringify(typeof exclusions === 'string' ? JSON.parse(exclusions) : (exclusions ?? DEFAULT_EXCLUSION_POLICY_SOURCE), null, 2),
    adapters: CHAT_ADAPTERS.map((a) => ({ id: a.id, validated: a.validated, override: overrides[a.id] ?? 'auto' })),
    chatTimeoutSec: Math.round(chat.timeoutMs / 1000),
    chatStabilityMs: chat.stabilityMs,
    partialPolicy: (PARTIAL_PAGE_POLICIES as readonly unknown[]).includes(partial) ? (partial as PartialPagePolicy) : DEFAULT_PARTIAL_PAGE_POLICY,
    nativeAttempts: native.maxAttempts,
    nativeTimeoutSec: Math.round(native.timeoutMs / 1000),
  };
}

export interface OptionsForm {
  readonly exclusionsJson: string;
  readonly adapterOverrides: Readonly<Record<string, AdapterOverride | 'auto'>>;
  readonly chatTimeoutSec: number;
  readonly chatStabilityMs: number;
  readonly partialPolicy: string;
  readonly nativeAttempts: number;
  readonly nativeTimeoutSec: number;
}

/** Valide puis enregistre ; rien n'est écrit si une valeur est invalide. */
export async function saveOptions(local: StorageArea, form: OptionsForm): Promise<{ readonly ok: true } | { readonly ok: false; readonly errors: readonly string[] }> {
  const errors: string[] = [];
  const policy = parseExclusionPolicyJson(form.exclusionsJson);
  if (!policy.ok) errors.push(...policy.errors.slice(0, 5).map((e) => `Exclusions : ${e}`));
  const overrides: Record<string, AdapterOverride> = {};
  for (const [id, value] of Object.entries(form.adapterOverrides)) {
    if (!CHAT_ADAPTERS.some((a) => a.id === id)) errors.push(`Adaptateur inconnu : ${id}`);
    else if (value === 'enabled' || value === 'disabled') overrides[id] = value;
    else if (value !== 'auto') errors.push(`Adaptateur ${id} : valeur invalide`);
  }
  const timeoutMs = Math.round(form.chatTimeoutSec * 1000);
  if (!Number.isFinite(timeoutMs) || timeoutMs < TIMEOUTS.chatReplyMinMs || timeoutMs > TIMEOUTS.chatReplyMaxMs) errors.push(`Délai du chat : entre ${TIMEOUTS.chatReplyMinMs / 1000} et ${TIMEOUTS.chatReplyMaxMs / 1000} s`);
  if (!Number.isFinite(form.chatStabilityMs) || form.chatStabilityMs < TIMEOUTS.replyStabilityMinMs || form.chatStabilityMs > TIMEOUTS.replyStabilityMaxMs) errors.push(`Stabilité : entre ${TIMEOUTS.replyStabilityMinMs} et ${TIMEOUTS.replyStabilityMaxMs} ms`);
  if (!(PARTIAL_PAGE_POLICIES as readonly string[]).includes(form.partialPolicy)) errors.push('Pages partielles : « confirm » ou « refuse »');
  if (!Number.isInteger(form.nativeAttempts) || form.nativeAttempts < 1 || form.nativeAttempts > 5) errors.push('Tentatives hôte : entre 1 et 5');
  if (!Number.isFinite(form.nativeTimeoutSec) || form.nativeTimeoutSec < 1 || form.nativeTimeoutSec > 120) errors.push('Délai hôte : entre 1 et 120 s');
  if (errors.length > 0 || !policy.ok) return { ok: false, errors };
  await local.set({
    [EXCLUSION_POLICY_STORAGE_KEY]: JSON.parse(form.exclusionsJson) as unknown,
    [ADAPTER_OVERRIDES_STORAGE_KEY]: overrides,
    [CHAT_SETTINGS_STORAGE_KEY]: { timeoutMs, stabilityMs: Math.round(form.chatStabilityMs) },
    [PARTIAL_POLICY_STORAGE_KEY]: form.partialPolicy,
    [NATIVE_SETTINGS_STORAGE_KEY]: { maxAttempts: form.nativeAttempts, timeoutMs: Math.round(form.nativeTimeoutSec * 1000) },
  });
  return { ok: true };
}

export type DiagnoseOutcome = { readonly ok: true; readonly diagnosis: DiagnosisResponse } | { readonly ok: false; readonly reason: 'host_unavailable' | 'timeout' | 'invalid_response' | 'host_error' };

export async function diagnoseHost(api: ExtensionApi, timeoutMs = 10_000): Promise<DiagnoseOutcome> {
  const request = { protocolVersion: PROTOCOL_VERSION, requestId: newRequestId(), operation: 'diagnose' } as const;
  const outcome = await sendOnce(api, request, timeoutMs);
  if (outcome.kind === 'timeout') return { ok: false, reason: 'timeout' };
  if (outcome.kind !== 'response') return { ok: false, reason: 'host_unavailable' };
  const parsed = validateHostResponse(outcome.message);
  if (!parsed.ok || !responseMatchesRequest(parsed.value, request)) return { ok: false, reason: 'invalid_response' };
  if (parsed.value.status !== 'diagnosis') return { ok: false, reason: 'host_error' };
  return { ok: true, diagnosis: parsed.value };
}

export interface MetricsSummary {
  readonly count: number;
  readonly okCount: number;
  readonly medianTotalMs: number | null;
  readonly topErrors: readonly { readonly code: string; readonly count: number }[];
}

/** Résumé des mesures sans contenu (T086). */
export async function summarizeMetrics(local: StorageArea): Promise<MetricsSummary> {
  const raw = await get(local, CHAT_METRICS_STORAGE_KEY);
  const list = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
  const ok = list.filter((m) => m['ok'] === true);
  const totals = ok.map((m) => Number(m['precheckMs'] ?? 0) + Number(m['submitMs'] ?? 0) + Number(m['waitMs'] ?? 0)).filter(Number.isFinite).sort((a, b) => a - b);
  const errors = new Map<string, number>();
  for (const m of list) if (m['ok'] !== true && typeof m['code'] === 'string') errors.set(m['code'], (errors.get(m['code']) ?? 0) + 1);
  return {
    count: list.length,
    okCount: ok.length,
    medianTotalMs: totals.length === 0 ? null : (totals[Math.floor(totals.length / 2)] as number),
    topErrors: [...errors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([code, count]) => ({ code, count })),
  };
}
