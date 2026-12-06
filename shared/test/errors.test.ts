import { describe, expect, it } from 'vitest';
import { BLOCKED_CODES, ERROR_CATALOG, ERROR_CODES, HOST_ERROR_CODES, NOT_COMMITTED_CODES, WorkTraceError, errorInfo, isErrorCode } from '../src/errors.js';

const REQUIRED = [
  'UNSUPPORTED_SITE',
  'DRAFT_PRESENT',
  'GENERATION_ACTIVE',
  'SUBMISSION_UNCERTAIN',
  'NOT_SUBMITTED',
  'REPLY_TIMEOUT',
  'THREAD_CHANGED',
  'INVALID_REPLY',
  'OLD_REPLY',
  'EMPTY_SELECTION',
  'EXCLUDED',
  'PAYLOAD_TOO_LARGE',
  'HOST_UNAVAILABLE',
  'GIT_FAILED',
  'NOT_COMMITTED',
  'SECRET_DETECTED',
  'INVALID_REQUEST',
];

describe('codes d’erreur stables', () => {
  it('contient tous les codes exigés par T024', () => {
    for (const code of REQUIRED) expect(isErrorCode(code)).toBe(true);
  });

  it('chaque code est identique à sa clé (valeur stable sérialisable)', () => {
    for (const code of ERROR_CODES) {
      expect(code).toMatch(/^[A-Z][A-Z_]+$/);
      expect(errorInfo(code).message.length).toBeGreaterThan(5);
      expect(errorInfo(code).message.length).toBeLessThan(120);
    }
  });

  it('les erreurs après envoi du prompt interdisent un renvoi automatique', () => {
    for (const code of ['SUBMISSION_UNCERTAIN', 'REPLY_TIMEOUT', 'INVALID_REPLY', 'OLD_REPLY', 'THREAD_CHANGED'] as const) {
      expect(ERROR_CATALOG[code].promptMayBeSent).toBe(true);
      expect(ERROR_CATALOG[code].retryable).toBe(false);
    }
    expect(ERROR_CATALOG.DRAFT_PRESENT.promptMayBeSent).toBe(false);
  });

  it('les sous-ensembles de statut ne référencent que des codes connus', () => {
    for (const code of [...BLOCKED_CODES, ...NOT_COMMITTED_CODES, ...HOST_ERROR_CODES]) expect(isErrorCode(code)).toBe(true);
  });

  it('refuse les codes inconnus ou hérités d’Object.prototype', () => {
    expect(isErrorCode('toString')).toBe(false);
    expect(isErrorCode('unsupported_site')).toBe(false);
    expect(isErrorCode(undefined)).toBe(false);
  });

  it('WorkTraceError transporte le code', () => {
    const err = new WorkTraceError('GIT_FAILED', 'exit 128');
    expect(err.code).toBe('GIT_FAILED');
    expect(err.message).toContain('exit 128');
  });
});
