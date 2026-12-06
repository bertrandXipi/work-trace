/**
 * Framing Native Messaging (T019) : chaque message = longueur uint32 dans
 * l'ordre d'octets NATIF de la machine, suivie d'autant d'octets de JSON UTF-8.
 *
 * `MessageReader` accepte des morceaux arbitraires (messages fragmentés ou
 * plusieurs messages par morceau) et produit des événements :
 *  - `message` : texte JSON complet (le parsing/validation est fait plus haut) ;
 *  - `fatal`   : flux irrécupérable (longueur hors limite, UTF-8 invalide,
 *                message tronqué en fin de flux) ; plus rien n'est lu ensuite.
 * Une longueur énorme n'est jamais allouée : elle est refusée dès l'en-tête.
 */
import { endianness } from 'node:os';
import { LIMITS } from '@work-trace/shared';

const HEADER_BYTES = 4;
const LITTLE_ENDIAN = endianness() === 'LE';

export type FrameEvent =
  | { readonly type: 'message'; readonly json: string }
  | { readonly type: 'fatal'; readonly reason: 'too_large' | 'empty' | 'invalid_utf8' | 'truncated' };

export function readLength(header: Buffer): number {
  return LITTLE_ENDIAN ? header.readUInt32LE(0) : header.readUInt32BE(0);
}

export function writeLength(length: number): Buffer {
  const header = Buffer.alloc(HEADER_BYTES);
  if (LITTLE_ENDIAN) header.writeUInt32LE(length, 0);
  else header.writeUInt32BE(length, 0);
  return header;
}

/** Sérialise un message sortant ; refuse de dépasser la limite de réponse. */
export function encodeMessage(value: unknown, maxBytes: number = LIMITS.maxResponseBytes): Buffer {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  if (body.length > maxBytes) throw new RangeError(`message sortant trop volumineux (${body.length} octets)`);
  return Buffer.concat([writeLength(body.length), body]);
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

export class MessageReader {
  private chunks: Buffer[] = [];
  private buffered = 0;
  private failed = false;

  constructor(private readonly maxBytes: number = LIMITS.maxRequestBytes) {}

  get isFailed(): boolean {
    return this.failed;
  }

  /** Ajoute des octets et renvoie les événements complets disponibles. */
  push(chunk: Buffer): FrameEvent[] {
    if (this.failed) return [];
    this.chunks.push(chunk);
    this.buffered += chunk.length;
    const events: FrameEvent[] = [];
    for (;;) {
      if (this.buffered < HEADER_BYTES) break;
      const length = readLength(this.peek(HEADER_BYTES));
      if (length === 0) return this.fail(events, 'empty');
      if (length > this.maxBytes) return this.fail(events, 'too_large');
      if (this.buffered < HEADER_BYTES + length) break;
      const frame = this.take(HEADER_BYTES + length).subarray(HEADER_BYTES);
      let json: string;
      try {
        json = utf8.decode(frame);
      } catch {
        return this.fail(events, 'invalid_utf8');
      }
      events.push({ type: 'message', json });
    }
    return events;
  }

  /** Fin du flux : des octets restants signifient un message tronqué. */
  end(): FrameEvent[] {
    if (this.failed || this.buffered === 0) return [];
    return this.fail([], 'truncated');
  }

  private fail(events: FrameEvent[], reason: 'too_large' | 'empty' | 'invalid_utf8' | 'truncated'): FrameEvent[] {
    this.failed = true;
    this.chunks = [];
    this.buffered = 0;
    events.push({ type: 'fatal', reason });
    return events;
  }

  private peek(bytes: number): Buffer {
    const head = this.chunks[0];
    if (head !== undefined && head.length >= bytes) return head.subarray(0, bytes);
    const merged = Buffer.concat(this.chunks);
    this.chunks = [merged];
    return merged.subarray(0, bytes);
  }

  private take(bytes: number): Buffer {
    const merged = this.chunks.length === 1 ? (this.chunks[0] as Buffer) : Buffer.concat(this.chunks);
    const out = Buffer.from(merged.subarray(0, bytes));
    const rest = merged.subarray(bytes);
    this.chunks = rest.length > 0 ? [rest] : [];
    this.buffered -= bytes;
    return out;
  }
}
