/**
 * Chemin cible d'une capture (T034), calculé UNIQUEMENT depuis le kind et le
 * captureId validé (`chats|pages|selections/YYYY/MM/<id>.md`, mois UTC de l'ID).
 * Aucun champ de la requête ne peut l'influencer.
 *
 * Défenses : chemin relatif re-validé par motif strict, pas de `..` ni de
 * chemin absolu, aucun composant ne peut être un lien symbolique (même vers
 * l'intérieur du vault : Git refuse de toute façon d'indexer « au-delà d'un
 * lien »), résolution realpath contenue dans la racine. Les dossiers manquants
 * sont créés un par un puis re-vérifiés (réduit la fenêtre TOCTOU sans
 * l'annuler : le vault est supposé sous le contrôle de l'utilisateur).
 */
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { captureRelativePath, isCaptureRelativePath, type CaptureKind } from '@work-trace/shared';
import { HostError, errnoCode } from '../host-error.js';

export interface CapturePath {
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly directory: string;
}

export type TargetState = 'absent' | 'file';

function unsafe(reason: string, cause?: unknown): never {
  throw new HostError('REPO_INVALID', `unsafe_path:${reason}`, cause === undefined ? undefined : { cause });
}

function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Calcule le chemin sans toucher au disque. */
export function computeCapturePath(root: string, kind: CaptureKind, captureId: string): CapturePath {
  const relativePath = captureRelativePath(kind, captureId);
  if (!isCaptureRelativePath(relativePath, captureId)) unsafe('pattern');
  const parts = relativePath.split('/');
  if (isAbsolute(relativePath) || parts.some((p) => p === '..' || p === '.' || p === '')) unsafe('traversal');
  const absolutePath = join(root, ...parts);
  if (!isWithin(root, absolutePath)) unsafe('outside');
  return { relativePath, absolutePath, directory: join(root, ...parts.slice(0, -1)) };
}

async function lstatOrNull(path: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
  try {
    return await lstat(path);
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Vérifie chaque composant existant sous la racine (pas de lien, dossiers
 * pour les intermédiaires, fichier régulier pour la cible) et crée les
 * dossiers manquants si `create` est vrai. Renvoie l'état de la cible.
 */
export async function prepareCapturePath(root: string, target: CapturePath, create: boolean): Promise<TargetState> {
  const realRoot = await realpath(root);
  if (realRoot !== root) unsafe('root_not_canonical');
  const rel = relative(root, target.absolutePath).split(sep);
  let current = root;
  for (let i = 0; i < rel.length; i++) {
    current = join(current, rel[i] as string);
    const isLeaf = i === rel.length - 1;
    let info = await lstatOrNull(current);
    if (info === null && !isLeaf && create) {
      try {
        await mkdir(current, { mode: 0o755 });
      } catch (error) {
        if (errnoCode(error) !== 'EEXIST') throw new HostError('WRITE_FAILED', `mkdir (${errnoCode(error) ?? 'erreur'})`, { cause: error });
      }
      info = await lstatOrNull(current);
    }
    if (info === null) {
      if (isLeaf || !create) return 'absent';
      unsafe('vanished');
    }
    if (info.isSymbolicLink()) unsafe('symlink');
    if (isLeaf) {
      if (!info.isFile()) unsafe('not_regular_file');
    } else if (!info.isDirectory()) {
      unsafe('not_directory');
    }
    const resolved = await realpath(current);
    if (!isWithin(root, resolved)) unsafe('outside');
  }
  return 'file';
}
