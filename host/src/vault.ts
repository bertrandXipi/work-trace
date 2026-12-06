/**
 * Commande explicite `init-vault <chemin>` (T032, T111). Le vault n'est JAMAIS
 * créé implicitement par `saveCapture` ni par `ping`.
 *
 * Crée si absents (n'écrase jamais un fichier existant) :
 *   chats/ pages/ selections/ notes/ content/{ideas,drafts,approved,published}/ rules/
 *   rules/chat-closing-prompt.md (copie du prompt versionné embarqué)
 *   rules/editorial-policy.md (politique des idées privées du worker facultatif)
 *   .gitignore (bloc work-trace : temporaires, verrous, caches, files, logs, clés)
 * puis `git init` si le dossier n'est pas déjà la racine d'un dépôt, SANS remote.
 * Les fichiers créés sont committés par la même mécanique isolée que les captures.
 */
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { EDITORIAL_POLICY_TEXT } from './editorial-policy.js';
import { CLOSING_PROMPT_MARKER, CLOSING_PROMPT_TARGET_WORDS, CLOSING_PROMPT_TEXT, CLOSING_PROMPT_VERSION } from '@work-trace/shared';
import type { GitRunner } from './git.js';
import { trimOut } from './git.js';
import { HostError, errnoCode } from './host-error.js';
import { commitFiles, type CommitEntry } from './repo/commit.js';
import { acquireLock } from './repo/lock.js';
import { preflight } from './repo/preflight.js';

export const VAULT_DIRECTORIES = ['chats', 'pages', 'selections', 'notes', 'content/ideas', 'content/drafts', 'content/approved', 'content/published', 'rules'] as const;

export const GITIGNORE_MARKER = '# --- work-trace (ne pas retirer) ---';
export const VAULT_GITIGNORE = [
  GITIGNORE_MARKER,
  '# Temporaires d’écriture atomique, verrous, caches, files d’attente, journaux :',
  '# jamais versionnés. L’état de l’hôte vit dans .git/work-trace/ (hors arbre).',
  '*.tmp',
  '.*.tmp',
  '*.lock',
  '*.log',
  '.work-trace/',
  '.cache/',
  'queue/',
  '*.queue.json',
  '# Secrets et clés : ne doivent jamais entrer dans le vault.',
  '.env',
  '.env.*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  'id_rsa*',
  'id_ed25519*',
  '.credentials*',
  '# Obsidian : état local de l’interface et caches.',
  '.obsidian/workspace*.json',
  '.obsidian/cache/',
  '.trash/',
  '# Systèmes',
  '.DS_Store',
  'Thumbs.db',
  '',
].join('\n');

export function closingPromptFile(): string {
  return [
    '---',
    `prompt_version: ${CLOSING_PROMPT_VERSION}`,
    `marker: ${CLOSING_PROMPT_MARKER}`,
    `target_words: ${CLOSING_PROMPT_TARGET_WORDS.min}-${CLOSING_PROMPT_TARGET_WORDS.max}`,
    '---',
    CLOSING_PROMPT_TEXT,
    '',
  ].join('\n');
}

export interface InitVaultResult {
  readonly root: string;
  readonly gitInitialized: boolean;
  readonly created: readonly string[];
  readonly commit: string | null;
}

async function kind(path: string): Promise<'absent' | 'file' | 'dir' | 'other'> {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) return 'other';
    return info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'other';
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return 'absent';
    throw error;
  }
}

async function createFileIfAbsent(root: string, rel: string, content: string, created: string[]): Promise<void> {
  const path = join(root, rel);
  const state = await kind(path);
  if (state === 'absent') {
    await writeFile(path, content, { flag: 'wx', mode: 0o644 });
    created.push(rel);
  } else if (state !== 'file') {
    throw new HostError('REPO_INVALID', `unsafe_path:${rel}`);
  }
}

export async function initVault(git: GitRunner, vaultPath: string): Promise<InitVaultResult> {
  if (!isAbsolute(vaultPath)) throw new HostError('CONFIG_INVALID', 'chemin absolu attendu');
  await mkdir(vaultPath, { recursive: true, mode: 0o755 });
  const root = await realpath(vaultPath);

  let gitInitialized = false;
  const top = await git.run(['rev-parse', '--show-toplevel'], { cwd: root, allowFailure: true });
  const isOwnRepo = top.exitCode === 0 && (await realpath(trimOut(top))) === root;
  if (!isOwnRepo) {
    await git.run(['init', '-q'], { cwd: root });
    gitInitialized = true;
  }

  const created: string[] = [];
  for (const dir of VAULT_DIRECTORIES) {
    const path = join(root, dir);
    const state = await kind(path);
    if (state === 'absent') await mkdir(path, { recursive: true, mode: 0o755 });
    else if (state !== 'dir') throw new HostError('REPO_INVALID', `unsafe_path:${dir}`);
    if (dir !== 'rules') await createFileIfAbsent(root, `${dir}/.gitkeep`, '', created);
  }
  await createFileIfAbsent(root, 'rules/chat-closing-prompt.md', closingPromptFile(), created);
  await createFileIfAbsent(root, 'rules/editorial-policy.md', EDITORIAL_POLICY_TEXT, created);

  const gitignorePath = join(root, '.gitignore');
  const gitignoreState = await kind(gitignorePath);
  if (gitignoreState === 'absent') {
    await writeFile(gitignorePath, VAULT_GITIGNORE, { flag: 'wx', mode: 0o644 });
    created.push('.gitignore');
  } else if (gitignoreState === 'file') {
    const current = await readFile(gitignorePath, 'utf8');
    if (!current.includes(GITIGNORE_MARKER)) {
      await writeFile(gitignorePath, `${current}${current.endsWith('\n') || current === '' ? '' : '\n'}\n${VAULT_GITIGNORE}`, { mode: 0o644 });
      created.push('.gitignore');
    }
  } else {
    throw new HostError('REPO_INVALID', 'unsafe_path:.gitignore');
  }

  // Commit des seuls fichiers créés/complétés par cette commande (jamais d'autres fichiers de l'utilisateur).
  const repo = await preflight(git, root);
  const lock = await acquireLock(repo.gitDir);
  try {
    const entries: CommitEntry[] = [];
    for (const rel of created) {
      const bytes = await readFile(join(root, rel));
      const inHead = repo.head === null ? null : await git.run(['rev-parse', '-q', '--verify', `${repo.head}:${rel}`], { cwd: root, allowFailure: true });
      if (inHead !== null && inHead.exitCode === 0 && (await git.run(['cat-file', 'blob', trimOut(inHead)], { cwd: root })).stdout === bytes.toString('utf8')) continue;
      entries.push({ relativePath: rel, absolutePath: join(root, rel), bytes });
    }
    const commit = entries.length === 0 ? null : (await commitFiles(git, repo, entries, 'work-trace: initialisation du vault\n\nStructure créée par `work-trace-host init-vault` (aucun remote).\n')).commit;
    return { root, gitInitialized, created, commit };
  } finally {
    await lock.release();
  }
}
