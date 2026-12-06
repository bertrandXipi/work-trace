/**
 * Budget des appels LLM facultatifs (T099) : plafond d'entrée et de sortie
 * par tâche, plafond mensuel en tokens et en dollars, comptage à partir de
 * l'usage RÉEL renvoyé par le fournisseur (ou estimé si le fournisseur local
 * n'en donne pas, marqué comme tel). Au plafond : suspension, les tâches
 * restent en attente.
 */
import type { Budgets, RemoteProviderConfig } from './config.js';
import type { Usage } from './state.js';

export type BudgetDecision = { readonly ok: true } | { readonly ok: false; readonly reason: 'task_input_over_budget' | 'monthly_tokens_reached' | 'monthly_usd_reached' };

export function costOf(inputTokens: number, outputTokens: number, remote: RemoteProviderConfig | null): number {
  if (remote === null) return 0;
  return (inputTokens * remote.inputUsdPerMTok + outputTokens * remote.outputUsdPerMTok) / 1_000_000;
}

/** Décision AVANT l'appel, en supposant le pire cas de sortie. */
export function checkBudget(usage: Usage, estimatedInput: number, budgets: Budgets, remote: RemoteProviderConfig | null): BudgetDecision {
  if (estimatedInput > budgets.maxInputTokensPerTask) return { ok: false, reason: 'task_input_over_budget' };
  const worstTokens = estimatedInput + budgets.maxOutputTokensPerTask;
  if (usage.inputTokens + usage.outputTokens + worstTokens > budgets.monthlyTokenBudget) return { ok: false, reason: 'monthly_tokens_reached' };
  if (remote !== null && usage.costUsd + costOf(estimatedInput, budgets.maxOutputTokensPerTask, remote) > budgets.monthlyUsdBudget) return { ok: false, reason: 'monthly_usd_reached' };
  return { ok: true };
}

export function recordUsage(usage: Usage, inputTokens: number, outputTokens: number, remote: RemoteProviderConfig | null): Usage {
  return {
    ...usage,
    inputTokens: usage.inputTokens + inputTokens,
    outputTokens: usage.outputTokens + outputTokens,
    costUsd: Math.round((usage.costUsd + costOf(inputTokens, outputTokens, remote)) * 1_000_000) / 1_000_000,
    calls: usage.calls + 1,
  };
}
