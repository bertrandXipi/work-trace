/**
 * Empreintes (T039).
 *  - `content_sha256` : SHA-256 du contenu capturé NORMALISÉ (fins de ligne LF,
 *    espaces finaux retirés). C'est lui qui est comparé lors d'un retry.
 *  - `gitBlobHash` : identifiant d'objet Git d'octets donnés (SHA-1 ou SHA-256
 *    selon le format du dépôt), pour vérifier le blob committé sans relancer Git.
 */
import { createHash } from 'node:crypto';

export type ObjectFormat = 'sha1' | 'sha256';

export function normalizeContent(text: string): string {
  return text.replace(/\r\n?/g, '\n').trimEnd();
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function contentSha256(text: string): string {
  return sha256Hex(normalizeContent(text));
}

export function gitBlobHash(bytes: Uint8Array, format: ObjectFormat): string {
  return createHash(format).update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}
