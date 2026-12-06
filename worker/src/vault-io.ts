/**
 * Lecture des notes committées et écriture de nouvelles notes du worker
 * (notes dérivées, idées) avec les MÊMES garanties que l'hôte : chemins
 * calculés depuis un captureId validé, pas de lien symbolique, écriture
 * atomique, scanner de secrets, verrou, commit isolé (index temporaire, rien
 * de l'index de l'utilisateur) et vérifié. Jamais de push.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isCaptureId } from '@work-trace/shared';
import { acquireLock, commitFiles, describeFindings, preflight, prepareCapturePath, scanText, writeFileAtomic, type CapturePath, type GitRunner, type HostConfig } from '@work-trace/host/lib';

export type FrontMatterValue = string | number | boolean | null;

/** Front matter plat produit par l'hôte (valeurs nues, null, booléens, nombres, chaînes JSON). */
export function parseFrontMatter(text: string): { data: Record<string, FrontMatterValue>; body: string } | null {
  if (!text.startsWith('---\n')) return null;
  const end = text.indexOf('\n---\n', 4);
  if (end === -1) return null;
  const data: Record<string, FrontMatterValue> = {};
  for (const line of text.slice(4, end).split('\n')) {
    const m = /^([a-z_][a-z0-9_]*): (.*)$/.exec(line);
    if (m === null) continue;
    const raw = (m[2] as string).trim();
    let value: FrontMatterValue;
    if (raw === 'null') value = null;
    else if (raw === 'true' || raw === 'false') value = raw === 'true';
    else if (/^-?\d+(\.\d+)?$/.test(raw)) value = Number(raw);
    else if (raw.startsWith('"')) {
      try {
        value = JSON.parse(raw) as string;
      } catch {
        continue;
      }
    } else value = raw;
    data[m[1] as string] = value;
  }
  return { data, body: text.slice(end + 5) };
}

export interface NoteRef {
  readonly relativePath: string;
  readonly id: string;
  readonly kind: string;
  readonly visibility: string;
  readonly sourceUrl: string | null;
  readonly sourceTitle: string | null;
}

const MONTH_DIR = /^\d{4}$/;
const MONTH = /^(0[1-9]|1[0-2])$/;

/** Liste `<dir>/YYYY/MM/<id>.md` (sans suivre de liens). */
export async function listNotes(root: string, dir: 'pages' | 'chats' | 'notes'): Promise<NoteRef[]> {
  const out: NoteRef[] = [];
  const base = join(root, dir);
  const years = await readdir(base, { withFileTypes: true }).catch(() => []);
  for (const y of years) {
    if (!y.isDirectory() || !MONTH_DIR.test(y.name)) continue;
    const months = await readdir(join(base, y.name), { withFileTypes: true }).catch(() => []);
    for (const m of months) {
      if (!m.isDirectory() || !MONTH.test(m.name)) continue;
      const files = await readdir(join(base, y.name, m.name), { withFileTypes: true }).catch(() => []);
      for (const f of files) {
        if (!f.isFile() || !f.name.endsWith('.md')) continue;
        const id = f.name.slice(0, -3);
        if (!isCaptureId(id)) continue;
        const relativePath = `${dir}/${y.name}/${m.name}/${f.name}`;
        const parsed = parseFrontMatter(await readFile(join(root, relativePath), 'utf8'));
        if (parsed === null) continue;
        const d = parsed.data;
        out.push({
          relativePath,
          id,
          kind: String(d['kind'] ?? ''),
          visibility: String(d['visibility'] ?? 'private'),
          sourceUrl: typeof d['source_url'] === 'string' ? d['source_url'] : null,
          sourceTitle: typeof d['source_title'] === 'string' ? d['source_title'] : null,
        });
      }
    }
  }
  return out.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

export function monthPath(captureId: string): string {
  // cap_YYYYMMDDT… → YYYY/MM
  return `${captureId.slice(4, 8)}/${captureId.slice(8, 10)}`;
}

export function derivedNotePath(captureId: string): string {
  if (!isCaptureId(captureId)) throw new Error('captureId invalide');
  return `notes/${monthPath(captureId)}/${captureId}.md`;
}

export function ideaPath(captureId: string, index: number): string {
  if (!isCaptureId(captureId) || !Number.isInteger(index) || index < 1 || index > 9) throw new Error('idée : identifiant invalide');
  return `content/ideas/${captureId}-0${index}.md`;
}

const WORKER_PATH = /^(notes\/\d{4}\/\d{2}\/cap_[0-9]{8}T[0-9]{6}Z_[0-9a-f]{6}\.md|content\/ideas\/cap_[0-9]{8}T[0-9]{6}Z_[0-9a-f]{6}-0[1-9]\.md)$/;

export class VaultWriteError extends Error {
  override readonly name = 'VaultWriteError';
  constructor(
    readonly reason: 'secret_detected' | 'conflict' | 'unsafe_path' | 'git',
    message: string,
  ) {
    super(message);
  }
}

export interface NewFile {
  readonly relativePath: string;
  readonly text: string;
}

/** Écrit et commit de nouveaux fichiers du worker dans UN commit séparé ; renvoie le SHA. */
export async function commitNewFiles(git: GitRunner, host: HostConfig, files: readonly NewFile[], message: string): Promise<string> {
  for (const f of files) {
    if (!WORKER_PATH.test(f.relativePath)) throw new VaultWriteError('unsafe_path', f.relativePath);
    const findings = scanText(f.text, 'content');
    if (findings.length > 0) throw new VaultWriteError('secret_detected', describeFindings(findings));
  }
  const repo = await preflight(git, host.vaultPath, { expectedBranch: host.expectedBranch });
  const lock = await acquireLock(repo.gitDir, { staleMs: host.lockStaleMs });
  try {
    const entries = [];
    for (const f of files) {
      const parts = f.relativePath.split('/');
      const target: CapturePath = { relativePath: f.relativePath, absolutePath: join(repo.root, ...parts), directory: join(repo.root, ...parts.slice(0, -1)) };
      const state = await prepareCapturePath(repo.root, target, true);
      const bytes = Buffer.from(f.text, 'utf8');
      if (state === 'file') {
        const existing = await readFile(target.absolutePath);
        if (!existing.equals(bytes)) throw new VaultWriteError('conflict', f.relativePath);
      } else {
        await writeFileAtomic(target.absolutePath, bytes);
      }
      entries.push({ relativePath: f.relativePath, absolutePath: target.absolutePath, bytes });
    }
    const result = await commitFiles(git, repo, entries, message);
    return result.commit;
  } catch (error) {
    if (error instanceof VaultWriteError) throw error;
    throw new VaultWriteError('git', error instanceof Error ? error.message : 'git');
  } finally {
    await lock.release();
  }
}
