/**
 * Installation du manifest Native Messaging (T020), macOS utilisateur :
 *   ~/Library/Application Support/Mozilla/NativeMessagingHosts/work_trace_host.json
 *
 * - `path` du manifest = chemin ABSOLU du wrapper `host/bin/work-trace-host` ;
 * - le chemin absolu de node est résolu À L'INSTALLATION (`process.execPath`
 *   par défaut) et écrit dans `host/bin/node-path` (non versionné), car Firefox
 *   ne transmet pas le PATH du shell ;
 * - `allowed_extensions` = l'ID Gecko fixe de l'extension uniquement.
 * Le répertoire cible est un paramètre : les tests écrivent dans un dossier
 * temporaire, jamais dans ~/Library.
 */
import { constants } from 'node:fs';
import { access, mkdir, realpath, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { GECKO_EXTENSION_ID, NATIVE_HOST_NAME } from '@work-trace/shared';
import { HostError } from './host-error.js';

export const MACOS_MANIFEST_DIR_RELATIVE = 'Library/Application Support/Mozilla/NativeMessagingHosts';

export interface NativeManifest {
  readonly name: string;
  readonly description: string;
  readonly path: string;
  readonly type: 'stdio';
  readonly allowed_extensions: readonly string[];
}

export function defaultManifestDir(home: string = homedir()): string {
  return join(home, MACOS_MANIFEST_DIR_RELATIVE);
}

export function buildManifest(wrapperPath: string): NativeManifest {
  if (!isAbsolute(wrapperPath)) throw new HostError('CONFIG_INVALID', 'wrapper : chemin absolu attendu');
  return {
    name: NATIVE_HOST_NAME,
    description: 'Garder et fermer — hôte local work-trace (écriture Markdown + commit Git local, sans push)',
    path: wrapperPath,
    type: 'stdio',
    allowed_extensions: [GECKO_EXTENSION_ID],
  };
}

export interface InstallOptions {
  /** Dossier des manifests natifs (défaut : ~/Library/…/NativeMessagingHosts). */
  readonly manifestDir: string;
  /** Wrapper exécutable (défaut : host/bin/work-trace-host). */
  readonly wrapperPath: string;
  /** Node absolu à utiliser (défaut : process.execPath). */
  readonly nodePath: string;
  /** Fichier où écrire le chemin de node lu par le wrapper. */
  readonly nodePathFile: string;
}

export interface InstallResult {
  readonly manifestPath: string;
  readonly manifest: NativeManifest;
  readonly nodePath: string;
}

async function writeAtomicText(path: string, text: string, mode: number): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, text, { mode });
  await rename(tmp, path);
}

export async function installManifest(options: InstallOptions): Promise<InstallResult> {
  for (const [name, value] of Object.entries(options)) {
    if (!isAbsolute(value)) throw new HostError('CONFIG_INVALID', `${name} : chemin absolu attendu`);
  }
  // Pas de realpath pour node : garder un lien stable (ex. /opt/homebrew/bin/node)
  // plutôt que le chemin versionné (Cellar/node/X.Y.Z) qui casse à la mise à jour.
  const nodePath = options.nodePath;
  const wrapperPath = await realpath(options.wrapperPath);
  try {
    await access(nodePath, constants.X_OK);
    await access(wrapperPath, constants.X_OK);
  } catch (error) {
    throw new HostError('CONFIG_INVALID', 'node ou wrapper non exécutable', { cause: error });
  }
  await mkdir(dirname(options.nodePathFile), { recursive: true });
  await writeAtomicText(options.nodePathFile, `${nodePath}\n`, 0o644);

  const manifest = buildManifest(wrapperPath);
  await mkdir(options.manifestDir, { recursive: true, mode: 0o755 });
  const manifestPath = join(options.manifestDir, `${NATIVE_HOST_NAME}.json`);
  await writeAtomicText(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 0o644);
  return { manifestPath, manifest, nodePath };
}
