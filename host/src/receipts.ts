/**
 * Journal durable des reçus (T047) : `<gitDir>/work-trace/receipts.jsonl`,
 * hors de l'arbre suivi et hors de l'index Git. Une ligne JSON par commit
 * vérifié ; écrit en ajout puis fsync. Une ligne corrompue (crash pendant
 * l'écriture) est ignorée à la lecture.
 *
 * Le journal est une ACCÉLÉRATION : si un reçu manque (crash entre le commit
 * et l'écriture du reçu), l'hôte retrouve la capture dans HEAD (voir save.ts).
 */
import { mkdir, open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { errnoCode } from './host-error.js';
import { WORK_DIR_NAME } from './repo/commit.js';

export const RECEIPTS_FILE = 'receipts.jsonl';
const HEX = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SHA256 = /^[0-9a-f]{64}$/;

export interface Receipt {
  readonly v: 1;
  readonly requestId: string;
  readonly captureId: string;
  readonly relativePath: string;
  readonly contentSha256: string;
  readonly blob: string;
  readonly commit: string;
  readonly savedAt: string;
}

export function receiptsPath(gitDir: string): string {
  return join(gitDir, WORK_DIR_NAME, RECEIPTS_FILE);
}

function parseReceipt(line: string): Receipt | null {
  try {
    const r = JSON.parse(line) as Record<string, unknown>;
    if (
      r['v'] === 1 &&
      typeof r['requestId'] === 'string' &&
      typeof r['captureId'] === 'string' &&
      typeof r['relativePath'] === 'string' &&
      typeof r['contentSha256'] === 'string' &&
      SHA256.test(r['contentSha256']) &&
      typeof r['blob'] === 'string' &&
      HEX.test(r['blob']) &&
      typeof r['commit'] === 'string' &&
      HEX.test(r['commit']) &&
      typeof r['savedAt'] === 'string'
    ) {
      return r as unknown as Receipt;
    }
  } catch {
    return null;
  }
  return null;
}

/** Dernier reçu pour ce captureId, ou null. */
export async function findReceipt(gitDir: string, captureId: string): Promise<Receipt | null> {
  let text: string;
  try {
    text = await readFile(receiptsPath(gitDir), 'utf8');
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return null;
    throw error;
  }
  let found: Receipt | null = null;
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const receipt = parseReceipt(line);
    if (receipt !== null && receipt.captureId === captureId) found = receipt;
  }
  return found;
}

export async function appendReceipt(gitDir: string, receipt: Receipt): Promise<void> {
  const dir = join(gitDir, WORK_DIR_NAME);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const handle = await open(receiptsPath(gitDir), 'a+', 0o600);
  try {
    // Ligne partielle laissée par un crash : on la termine pour ne pas corrompre ce reçu.
    const { size } = await handle.stat();
    let prefix = '';
    if (size > 0) {
      const last = Buffer.alloc(1);
      await handle.read(last, 0, 1, size - 1);
      if (last[0] !== 0x0a) prefix = '\n';
    }
    await handle.appendFile(`${prefix}${JSON.stringify(receipt)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
