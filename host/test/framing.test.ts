import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { LIMITS, validateHostResponse } from '@work-trace/shared';
import { encodeMessage, MessageReader, readLength, writeLength } from '../src/framing.js';
import { runNativeHost } from '../src/main.js';
import { REQUEST_ID, frame, unframeAll } from './helpers.js';

const PING = { protocolVersion: 2, requestId: REQUEST_ID, operation: 'ping' };

describe('MessageReader', () => {
  it('longueur uint32 dans l’ordre natif (LE sur cette machine)', () => {
    expect(readLength(writeLength(0x01020304))).toBe(0x01020304);
    expect(writeLength(5)).toEqual(Buffer.from([5, 0, 0, 0]));
  });

  it('décode un message livré octet par octet', () => {
    const reader = new MessageReader();
    const data = frame(PING);
    const events = [...data].flatMap((byte) => reader.push(Buffer.from([byte])));
    expect(events).toEqual([{ type: 'message', json: JSON.stringify(PING) }]);
  });

  it('décode plusieurs messages dans un même morceau, et un message à cheval', () => {
    const reader = new MessageReader();
    const all = Buffer.concat([frame({ a: 1 }), frame({ b: 'é' }), frame({ c: 3 })]);
    const first = reader.push(all.subarray(0, 20));
    const rest = reader.push(all.subarray(20));
    expect([...first, ...rest].map((e) => (e.type === 'message' ? JSON.parse(e.json) : e))).toEqual([{ a: 1 }, { b: 'é' }, { c: 3 }]);
  });

  it('longueur énorme → fatal too_large sans allocation, puis plus rien n’est lu', () => {
    const reader = new MessageReader();
    const header = Buffer.alloc(4);
    header.writeUInt32LE(0xffffffff, 0);
    expect(reader.push(header)).toEqual([{ type: 'fatal', reason: 'too_large' }]);
    expect(reader.push(frame(PING))).toEqual([]);
    expect(reader.isFailed).toBe(true);
  });

  it('longueur juste au-dessus de la limite partagée → too_large', () => {
    const reader = new MessageReader();
    expect(reader.push(writeLength(LIMITS.maxRequestBytes + 1))).toEqual([{ type: 'fatal', reason: 'too_large' }]);
  });

  it('message tronqué en fin de flux → fatal truncated', () => {
    const reader = new MessageReader();
    const data = frame(PING);
    expect(reader.push(data.subarray(0, data.length - 3))).toEqual([]);
    expect(reader.end()).toEqual([{ type: 'fatal', reason: 'truncated' }]);
  });

  it('en-tête incomplet en fin de flux → truncated ; flux vide → rien', () => {
    const reader = new MessageReader();
    reader.push(Buffer.from([1, 0]));
    expect(reader.end()).toEqual([{ type: 'fatal', reason: 'truncated' }]);
    expect(new MessageReader().end()).toEqual([]);
  });

  it('UTF-8 invalide et longueur nulle → fatal', () => {
    expect(new MessageReader().push(Buffer.concat([writeLength(2), Buffer.from([0xc3, 0x28])]))).toEqual([{ type: 'fatal', reason: 'invalid_utf8' }]);
    expect(new MessageReader().push(writeLength(0))).toEqual([{ type: 'fatal', reason: 'empty' }]);
  });
});

describe('encodeMessage', () => {
  it('produit un en-tête cohérent et refuse une réponse trop grosse', () => {
    const encoded = encodeMessage({ ok: true });
    expect(readLength(encoded)).toBe(encoded.length - 4);
    expect(() => encodeMessage({ big: 'x'.repeat(LIMITS.maxResponseBytes) })).toThrow(RangeError);
  });
});

async function runWith(chunks: Buffer[], end = true): Promise<unknown[]> {
  const input = new PassThrough();
  const output = new PassThrough();
  const collected: Buffer[] = [];
  output.on('data', (c: Buffer) => collected.push(c));
  const done = runNativeHost(input, output, { loadConfig: () => Promise.reject(new Error('pas de config en test')) });
  for (const chunk of chunks) input.write(chunk);
  if (end) input.end();
  await done;
  return unframeAll(Buffer.concat(collected));
}

describe('runNativeHost (flux simulés, sans crash)', () => {
  it('JSON invalide → error INVALID_REQUEST puis traite le message suivant', async () => {
    const responses = await runWith([frame('{pas du json'), frame(PING)]);
    expect(responses).toHaveLength(2);
    expect(responses[0]).toMatchObject({ status: 'error', code: 'INVALID_REQUEST', requestId: null });
    expect(responses[1]).toMatchObject({ status: 'pong', requestId: REQUEST_ID, repoStatus: 'config_invalid' });
    for (const r of responses) expect(validateHostResponse(r).ok).toBe(true);
  });

  it('longueur énorme → une réponse error INVALID_REQUEST et arrêt propre', async () => {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(0x7fffffff, 0);
    const responses = await runWith([header, Buffer.from('xxxx')], false);
    expect(responses).toEqual([expect.objectContaining({ status: 'error', code: 'INVALID_REQUEST' })]);
  });

  it('message tronqué → error INVALID_REQUEST à la fin du flux', async () => {
    const data = frame(PING);
    const responses = await runWith([data.subarray(0, 10)]);
    expect(responses).toEqual([expect.objectContaining({ status: 'error', code: 'INVALID_REQUEST', message: expect.stringContaining('truncated') })]);
  });

  it('messages multiples dans un même morceau → réponses dans l’ordre', async () => {
    const other = { ...PING, requestId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' };
    const responses = (await runWith([Buffer.concat([frame(PING), frame(other)])])) as { requestId: string }[];
    expect(responses.map((r) => r.requestId)).toEqual([REQUEST_ID, other.requestId]);
  });

  it('opération inconnue ou protocole v1 → erreurs typées', async () => {
    const responses = await runWith([frame({ ...PING, operation: 'deleteAll' }), frame({ ...PING, protocolVersion: 1 })]);
    expect(responses[0]).toMatchObject({ status: 'error', code: 'INVALID_REQUEST', requestId: REQUEST_ID });
    expect(responses[1]).toMatchObject({ status: 'error', code: 'PROTOCOL_MISMATCH' });
  });
});
