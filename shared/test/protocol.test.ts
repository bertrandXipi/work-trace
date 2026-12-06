import { describe, expect, it } from 'vitest';
import { LIMITS } from '../src/limits.js';
import {
  NATIVE_HOST_NAME,
  PROTOCOL_VERSION,
  captureRelativePath,
  isCaptureRelativePath,
  isCommitConfirmedFor,
  isIsoDateTimeWithOffset,
  parseHostRequest,
  parseHostResponse,
  responseMatchesRequest,
  validateHostRequest,
  validateHostResponse,
  type HostResponse,
  type SaveCaptureRequest,
} from '../src/protocol.js';

const REQ_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const CAP_ID = 'cap_20260926T060800Z_1a2b3c';
const SHA1 = 'a'.repeat(40);
const SHA256 = 'b'.repeat(64);

function chatRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: 2,
    requestId: REQ_ID,
    operation: 'saveCapture',
    capture: {
      id: CAP_ID,
      kind: 'chat_closing_summary',
      capturedAt: '2026-09-26T08:08:00+02:00',
      sourceTitle: 'Architecture de l’extension',
      sourceUrl: 'https://chat.example/conversation/123',
      siteAdapter: 'claude-ai-v1',
      promptVersion: 'chat-closing-v1',
      summaryMarkdown: 'CAPTURE_ARCHIVE_V1\n# Titre\n## Objectif\n…',
      quality: 'summary_only',
      userNote: null,
      ...overrides,
    },
  };
}

function pageRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: 2,
    requestId: REQ_ID,
    operation: 'saveCapture',
    capture: {
      id: CAP_ID,
      kind: 'web_page',
      capturedAt: '2026-09-26T06:08:00Z',
      sourceTitle: 'Guide cache HTTP',
      sourceUrl: 'https://docs.example.org/http/caching',
      contentMarkdown: '# Guide\n\nTexte.',
      quality: 'complete',
      truncated: false,
      partialConfirmed: false,
      lang: 'fr',
      userNote: null,
      ...overrides,
    },
  };
}

function selectionRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: 2,
    requestId: REQ_ID,
    operation: 'saveCapture',
    capture: {
      id: CAP_ID,
      kind: 'selection',
      capturedAt: '2026-09-26T06:08:00.123Z',
      sourceTitle: '',
      sourceUrl: 'https://unknown-chat.example/c/9',
      contentMarkdown: 'Réponse sélectionnée',
      quality: 'selection_only',
      userNote: 'à relire',
      ...overrides,
    },
  };
}

function errorsOf(input: unknown): string {
  const r = validateHostRequest(input);
  return r.ok ? '' : r.errors.join(' | ');
}

describe('constantes', () => {
  it('protocole v2 et nom d’hôte figés', () => {
    expect(PROTOCOL_VERSION).toBe(2);
    expect(NATIVE_HOST_NAME).toBe('work_trace_host');
  });
});

describe('validateHostRequest — cas valides', () => {
  it.each([
    ['chat', chatRequest()],
    ['page', pageRequest()],
    ['page partielle confirmée', pageRequest({ quality: 'partial', truncated: true, partialConfirmed: true, lang: null })],
    ['sélection', selectionRequest()],
    ['ping', { protocolVersion: 2, requestId: REQ_ID, operation: 'ping' }],
  ])('%s', (_name, input) => {
    expect(errorsOf(input)).toBe('');
  });
});

describe('validateHostRequest — cas invalides', () => {
  it.each([
    ['protocole v1', { ...chatRequest(), protocolVersion: 1 }, 'protocolVersion'],
    ['requestId non UUID', { ...chatRequest(), requestId: '1' }, 'requestId'],
    ['opération inconnue', { ...chatRequest(), operation: 'deleteAll' }, 'operation'],
    ['champ racine inconnu', { ...chatRequest(), tabId: 12 }, 'tabId'],
    ['chemin imposé par la page', chatRequest({ relativePath: '../../.ssh/authorized_keys' }), 'relativePath'],
    ['commande injectée', chatRequest({ command: 'rm -rf ~' }), 'command'],
    ['kind inconnu', chatRequest({ kind: 'transcript' }), 'capture.kind'],
    ['id invalide', chatRequest({ id: 'cap_x' }), 'capture.id'],
    ['date sans fuseau', chatRequest({ capturedAt: '2026-09-26T08:08:00' }), 'capturedAt'],
    ['date impossible', chatRequest({ capturedAt: '2026-02-30T08:08:00Z' }), 'capturedAt'],
    ['URL file:', chatRequest({ sourceUrl: 'file:///etc/passwd' }), 'sourceUrl'],
    ['URL avec identifiants', chatRequest({ sourceUrl: 'https://u:p@chat.example/c/1' }), 'sourceUrl'],
    ['titre multiligne', chatRequest({ sourceTitle: 'a\nb' }), 'sourceTitle'],
    ['titre trop long', chatRequest({ sourceTitle: 'x'.repeat(LIMITS.maxTitleChars + 1) }), 'sourceTitle'],
    ['adaptateur mal formé', chatRequest({ siteAdapter: 'Claude AI' }), 'siteAdapter'],
    ['version de prompt mal formée', chatRequest({ promptVersion: 'v1' }), 'promptVersion'],
    ['résumé vide', chatRequest({ summaryMarkdown: '   ' }), 'summaryMarkdown'],
    ['résumé trop gros', chatRequest({ summaryMarkdown: 'x'.repeat(LIMITS.maxSummaryBytes + 1) }), 'summaryMarkdown'],
    ['caractère NUL', chatRequest({ summaryMarkdown: 'CAPTURE_ARCHIVE_V1\u0000' }), 'contrôle'],
    ['chat avec contentMarkdown', chatRequest({ contentMarkdown: 'x' }), 'contentMarkdown'],
    ['chat qualité page', chatRequest({ quality: 'complete' }), 'quality'],
    ['champ requis manquant', chatRequest({ userNote: undefined }), 'userNote'],
    ['page avec summaryMarkdown', pageRequest({ summaryMarkdown: 'x' }), 'summaryMarkdown'],
    ['page tronquée mais complete', pageRequest({ truncated: true }), 'tronquée'],
    ['page tronquée non confirmée', pageRequest({ quality: 'partial', truncated: true, partialConfirmed: false }), 'confirmation explicite'],
    ['confirmation sur page complète', pageRequest({ partialConfirmed: true }), 'partialConfirmed'],
    ['langue invalide', pageRequest({ lang: 'fr_FR;drop' }), 'lang'],
    ['page trop grosse', pageRequest({ contentMarkdown: 'x'.repeat(LIMITS.maxPageContentBytes + 1) }), 'contentMarkdown'],
    ['sélection qualité incorrecte', selectionRequest({ quality: 'complete' }), 'quality'],
    ['sélection vide', selectionRequest({ contentMarkdown: '' }), 'contentMarkdown'],
    ['note non chaîne', selectionRequest({ userNote: 3 }), 'userNote'],
    ['ping avec capture', { protocolVersion: 2, requestId: REQ_ID, operation: 'ping', capture: {} }, 'capture'],
  ])('%s', (_name, input, fragment) => {
    const errors = errorsOf(input);
    expect(errors).not.toBe('');
    expect(errors).toContain(fragment);
  });

  it.each([null, 'x', 42, [], undefined])('refuse une requête non objet %j', (input) => {
    expect(validateHostRequest(input).ok).toBe(false);
  });
});

describe('parseHostRequest', () => {
  it('parse une requête JSON valide', () => {
    expect(parseHostRequest(JSON.stringify(chatRequest())).ok).toBe(true);
  });
  it('refuse le JSON invalide et la requête trop volumineuse', () => {
    expect(parseHostRequest('{').ok).toBe(false);
    expect(parseHostRequest(' '.repeat(LIMITS.maxRequestBytes + 1)).ok).toBe(false);
  });
});

describe('chemins de capture', () => {
  it('calcule le chemin depuis le kind et l’horodatage UTC', () => {
    expect(captureRelativePath('chat_closing_summary', CAP_ID)).toBe('chats/2026/09/cap_20260926T060800Z_1a2b3c.md');
    expect(captureRelativePath('web_page', CAP_ID)).toBe('pages/2026/09/cap_20260926T060800Z_1a2b3c.md');
    expect(captureRelativePath('selection', CAP_ID)).toBe('selections/2026/09/cap_20260926T060800Z_1a2b3c.md');
    expect(() => captureRelativePath('web_page', 'bad')).toThrow();
  });

  it('refuse chemins incohérents ou dangereux', () => {
    expect(isCaptureRelativePath('chats/2026/09/cap_20260926T060800Z_1a2b3c.md', CAP_ID)).toBe(true);
    expect(isCaptureRelativePath('chats/2026/10/cap_20260926T060800Z_1a2b3c.md')).toBe(false);
    expect(isCaptureRelativePath('../chats/2026/09/cap_20260926T060800Z_1a2b3c.md')).toBe(false);
    expect(isCaptureRelativePath('/chats/2026/09/cap_20260926T060800Z_1a2b3c.md')).toBe(false);
    expect(isCaptureRelativePath('notes/2026/09/cap_20260926T060800Z_1a2b3c.md')).toBe(false);
    expect(isCaptureRelativePath('chats/2026/09/cap_20260926T060800Z_1a2b3c.md', 'cap_20260926T060800Z_000000')).toBe(false);
  });
});

describe('isIsoDateTimeWithOffset', () => {
  it.each([
    ['2026-09-26T08:08:00+02:00', true],
    ['2026-09-26T08:08:00Z', true],
    ['2026-09-26T08:08:00.5Z', true],
    ['2028-02-29T00:00:00Z', true],
    ['2026-02-29T00:00:00Z', false],
    ['2026-09-26 08:08:00Z', false],
    ['2026-09-26T08:08:00+15:00', false],
    ['2026-09-26T24:00:00Z', false],
  ])('%s → %s', (value, expected) => {
    expect(isIsoDateTimeWithOffset(value)).toBe(expected);
  });
});

const saved = {
  protocolVersion: 2,
  requestId: REQ_ID,
  status: 'saved',
  captureId: CAP_ID,
  relativePath: 'chats/2026/09/cap_20260926T060800Z_1a2b3c.md',
  commit: SHA1,
  contentSha256: SHA256,
};

describe('validateHostResponse', () => {
  it.each([
    ['saved', saved],
    ['already_saved (SHA-256 git)', { ...saved, status: 'already_saved', commit: 'c'.repeat(64) }],
    ['not_committed', { protocolVersion: 2, requestId: REQ_ID, status: 'not_committed', captureId: CAP_ID, relativePath: saved.relativePath, code: 'GIT_FAILED', message: 'git commit-tree a échoué' }],
    ['not_committed sans fichier', { protocolVersion: 2, requestId: REQ_ID, status: 'not_committed', captureId: CAP_ID, relativePath: null, code: 'NOT_COMMITTED', message: 'échec' }],
    ['blocked', { protocolVersion: 2, requestId: REQ_ID, status: 'blocked', captureId: CAP_ID, code: 'SECRET_DETECTED', message: 'clé probable' }],
    ['error sans requestId lisible', { protocolVersion: 2, requestId: null, status: 'error', captureId: null, code: 'INVALID_REQUEST', message: 'JSON invalide', retryable: false }],
    ['pong', { protocolVersion: 2, requestId: REQ_ID, status: 'pong', hostVersion: '0.1.0', supportedProtocolVersions: [2] }],
  ])('accepte %s', (_name, input) => {
    const r = validateHostResponse(input);
    expect(r.ok ? '' : r.errors.join(' | ')).toBe('');
  });

  it.each([
    ['statut inconnu', { ...saved, status: 'ok' }],
    ['saved sans commit', { ...saved, commit: undefined }],
    ['saved SHA abrégé', { ...saved, commit: 'abc1234' }],
    ['saved SHA majuscules', { ...saved, commit: 'A'.repeat(40) }],
    ['saved chemin d’une autre capture', { ...saved, relativePath: 'chats/2026/09/cap_20260926T060800Z_ffffff.md' }],
    ['saved requestId null', { ...saved, requestId: null }],
    ['saved champ en trop', { ...saved, pushed: true }],
    ['saved hash invalide', { ...saved, contentSha256: 'x' }],
    ['protocole v1', { ...saved, protocolVersion: 1 }],
    ['blocked code non autorisé', { protocolVersion: 2, requestId: REQ_ID, status: 'blocked', captureId: null, code: 'GIT_FAILED', message: 'x' }],
    ['error sans retryable', { protocolVersion: 2, requestId: REQ_ID, status: 'error', captureId: null, code: 'INTERNAL', message: 'x' }],
    ['not_committed code incohérent', { protocolVersion: 2, requestId: REQ_ID, status: 'not_committed', captureId: CAP_ID, relativePath: null, code: 'EXCLUDED', message: 'x' }],
    ['message multiligne', { protocolVersion: 2, requestId: REQ_ID, status: 'blocked', captureId: null, code: 'EXCLUDED', message: 'a\nb' }],
    ['pong sans versions', { protocolVersion: 2, requestId: REQ_ID, status: 'pong', hostVersion: '0.1.0', supportedProtocolVersions: [] }],
  ])('refuse %s', (_name, input) => {
    expect(validateHostResponse(input).ok).toBe(false);
  });

  it('parseHostResponse refuse JSON invalide et réponses trop grosses', () => {
    expect(parseHostResponse('nope').ok).toBe(false);
    expect(parseHostResponse(JSON.stringify({ ...saved, pad: 'x'.repeat(LIMITS.maxResponseBytes) })).ok).toBe(false);
    expect(parseHostResponse(JSON.stringify(saved)).ok).toBe(true);
  });
});

describe('fermeture autorisée uniquement sur commit confirmé pour CETTE capture', () => {
  const request = chatRequest() as unknown as SaveCaptureRequest;

  it('accepte saved / already_saved rattachés', () => {
    expect(isCommitConfirmedFor(saved as HostResponse, request)).toBe(true);
    expect(isCommitConfirmedFor({ ...saved, status: 'already_saved' } as HostResponse, request)).toBe(true);
  });

  it('refuse autre requête, autre capture ou statut non committé', () => {
    expect(isCommitConfirmedFor({ ...saved, requestId: '11111111-1111-4111-8111-111111111111' } as HostResponse, request)).toBe(false);
    expect(isCommitConfirmedFor({ ...saved, captureId: 'cap_20260926T060800Z_ffffff', relativePath: 'chats/2026/09/cap_20260926T060800Z_ffffff.md' } as HostResponse, request)).toBe(false);
    expect(isCommitConfirmedFor({ ...saved, relativePath: 'pages/2026/09/cap_20260926T060800Z_1a2b3c.md' } as HostResponse, request)).toBe(false);
    const nc = { protocolVersion: 2, requestId: REQ_ID, status: 'not_committed', captureId: CAP_ID, relativePath: null, code: 'GIT_FAILED', message: 'x' } as HostResponse;
    expect(isCommitConfirmedFor(nc, request)).toBe(false);
  });

  it('responseMatchesRequest détecte une réponse d’une autre requête', () => {
    expect(responseMatchesRequest(saved as HostResponse, request)).toBe(true);
    expect(responseMatchesRequest({ ...saved, requestId: '11111111-1111-4111-8111-111111111111' } as HostResponse, request)).toBe(false);
    const pong = { protocolVersion: 2, requestId: REQ_ID, status: 'pong', hostVersion: '0.1.0', supportedProtocolVersions: [2] } as HostResponse;
    expect(responseMatchesRequest(pong, request)).toBe(false);
    expect(responseMatchesRequest(pong, { protocolVersion: 2, requestId: REQ_ID, operation: 'ping' })).toBe(true);
  });
});
