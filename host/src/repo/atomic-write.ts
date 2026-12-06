/**
 * Écriture atomique (T040) :
 *  1. fichier temporaire caché dans le MÊME dossier (`.<nom>.<pid>.<aléa>.tmp`,
 *     ignoré par le .gitignore du vault), créé en exclusif (`wx`) ;
 *  2. écriture complète + fsync + fermeture ;
 *  3. rename vers la cible (atomique sur un même système de fichiers) ;
 *  4. fsync du dossier (rend le rename durable) ;
 *  5. relecture de la cible et comparaison du SHA-256 avec l'attendu.
 * Toute erreur supprime le temporaire ; la cible n'est jamais laissée partielle.
 * Erreurs disque (ENOSPC, EDQUOT, EACCES…) → HostError WRITE_FAILED.
 */
import { randomBytes } from 'node:crypto';
import { open, readFile, rename, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { sha256Hex } from '../hash.js';
import { HostError, errnoCode } from '../host-error.js';

/** Points d'injection pour les tests (disque plein, crash avant rename). */
export interface AtomicWriteIo {
  write(handle: FileHandle, data: Uint8Array): Promise<void>;
  beforeRename?(tmpPath: string): Promise<void>;
}

export const defaultAtomicWriteIo: AtomicWriteIo = {
  async write(handle, data) {
    let offset = 0;
    while (offset < data.length) {
      const { bytesWritten } = await handle.write(data, offset, data.length - offset);
      if (bytesWritten <= 0) throw Object.assign(new Error('écriture nulle'), { code: 'EIO' });
      offset += bytesWritten;
    }
  },
};

export function tempNameFor(target: string): string {
  return join(dirname(target), `.${basename(target)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
}

async function fsyncDirectory(dir: string): Promise<void> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(dir, 'r');
    await handle.sync();
  } catch (error) {
    // Certains systèmes refusent fsync sur un dossier : le rename reste atomique.
    if (!['EISDIR', 'EINVAL', 'ENOTSUP', 'EPERM', 'EBADF'].includes(errnoCode(error) ?? '')) throw error;
  } finally {
    await handle?.close();
  }
}

function writeFailed(step: string, error: unknown): HostError {
  return new HostError('WRITE_FAILED', `${step} (${errnoCode(error) ?? 'erreur'})`, { cause: error });
}

export async function writeFileAtomic(target: string, data: Uint8Array, io: AtomicWriteIo = defaultAtomicWriteIo): Promise<void> {
  const expected = sha256Hex(data);
  const tmp = tempNameFor(target);
  let handle: FileHandle | undefined;
  let renamed = false;
  try {
    try {
      handle = await open(tmp, 'wx', 0o644);
      await io.write(handle, data);
      await handle.sync();
      await handle.close();
      handle = undefined;
    } catch (error) {
      throw writeFailed('écriture du temporaire', error);
    }
    await io.beforeRename?.(tmp);
    try {
      await rename(tmp, target);
      renamed = true;
      await fsyncDirectory(dirname(target));
    } catch (error) {
      throw writeFailed('rename', error);
    }
    let reread: Buffer;
    try {
      reread = await readFile(target);
    } catch (error) {
      throw writeFailed('relecture', error);
    }
    if (sha256Hex(reread) !== expected) throw new HostError('WRITE_FAILED', 'relecture : empreinte différente');
  } finally {
    await handle?.close().catch(() => undefined);
    if (!renamed) await unlink(tmp).catch(() => undefined);
  }
}
