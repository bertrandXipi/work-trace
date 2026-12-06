/**
 * Erreur typée de l'hôte : code stable partagé (`ErrorCode`) + raison fine
 * (diagnostic local, jamais de contenu ni de chemin privé dans `reason`).
 */
import { WorkTraceError, type ErrorCode } from '@work-trace/shared';

export class HostError extends WorkTraceError {
  readonly reason: string;

  constructor(code: ErrorCode, reason: string, options?: { cause?: unknown }) {
    super(code, reason);
    this.name = 'HostError';
    this.reason = reason;
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

export function isHostError(value: unknown): value is HostError {
  return value instanceof HostError;
}

/** Code errno Node (`ENOENT`, `ENOSPC`…) d'une erreur inconnue, sinon undefined. */
export function errnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}
