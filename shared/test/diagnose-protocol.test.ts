import { describe, expect, it } from 'vitest';
import { responseMatchesRequest, validateHostRequest, validateHostResponse, type HostResponse } from '../src/protocol.js';

const REQ = '0f8fad5b-d9cb-469f-a165-70867728950e';
const OK = {
  protocolVersion: 2,
  requestId: REQ,
  status: 'diagnosis',
  hostVersion: '0.2.0',
  supportedProtocolVersions: [2],
  repoStatus: 'ready',
  vaultPath: '/Users/x/work-memory',
  branch: 'main',
  lastCaptureCommit: { sha: 'a'.repeat(40), date: '2026-09-26T10:00:00+02:00' },
  captureCounts: { chats: 0, pages: 1, selections: 0, notes: 0, ideas: 0 },
  lockPresent: false,
  worker: { aiMode: 'off', pending: 0, monthTokens: 0 },
};

describe('protocole diagnose (T109)', () => {
  it('requête diagnose acceptée, champs en trop refusés', () => {
    expect(validateHostRequest({ protocolVersion: 2, requestId: REQ, operation: 'diagnose' }).ok).toBe(true);
    expect(validateHostRequest({ protocolVersion: 2, requestId: REQ, operation: 'diagnose', path: '/x' }).ok).toBe(false);
  });

  it('réponse diagnosis valide ; variantes invalides refusées', () => {
    expect(validateHostResponse(OK).ok).toBe(true);
    for (const bad of [
      { ...OK, captureCounts: { chats: 1 } },
      { ...OK, lastCaptureCommit: { sha: 'court', date: 'x' } },
      { ...OK, vaultPath: 'a\nb' },
      { ...OK, repoStatus: 'inconnu' },
      { ...OK, lockPresent: 'non' },
      { ...OK, contenu: 'texte privé' },
    ]) expect(validateHostResponse(bad).ok).toBe(false);
  });

  it('rattachement : diagnosis seulement pour diagnose', () => {
    const d = OK as unknown as HostResponse;
    expect(responseMatchesRequest(d, { protocolVersion: 2, requestId: REQ, operation: 'diagnose' })).toBe(true);
    expect(responseMatchesRequest(d, { protocolVersion: 2, requestId: REQ, operation: 'ping' })).toBe(false);
  });
});
