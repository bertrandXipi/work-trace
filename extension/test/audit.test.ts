/** Audit du paquet (T117) : le script passe sur le build réel et détecte les régressions. */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..', '..');
let out = '';

function audit(dir: string) {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'audit-extension.mjs'), '--dir', dir], { encoding: 'utf8' });
  return { code: r.status, report: JSON.parse(r.stdout) as { ok: boolean; failures: string[] } };
}

beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), 'wt-audit-'));
  execFileSync(process.execPath, [join(ROOT, 'extension', 'build.mjs'), '--outdir', out], { stdio: 'pipe' });
}, 60_000);
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('audit:extension (T117)', () => {
  it('build réel : conforme', () => {
    const { code, report } = audit(out);
    expect(report.failures).toEqual([]);
    expect(code).toBe(0);
  });

  it('régressions détectées : <all_urls>, content_scripts, fetch, URL externe, clé', () => {
    const manifestPath = join(out, 'manifest.json');
    const original = readFileSync(manifestPath, 'utf8');
    const bg = join(out, 'background.js');
    const bgOriginal = readFileSync(bg, 'utf8');
    try {
      const m = JSON.parse(original) as Record<string, unknown>;
      m['host_permissions'] = ['<all_urls>'];
      m['content_scripts'] = [{ matches: ['<all_urls>'], js: ['x.js'] }];
      writeFileSync(manifestPath, JSON.stringify(m));
      writeFileSync(bg, `${bgOriginal}\nfetch("https://telemetry.example.com/x");\nconst k = "AKIAABCDEFGHIJKLMNOP";`);
      const { code, report } = audit(out);
      expect(code).toBe(1);
      const text = report.failures.join('\n');
      for (const needle of ['host_permissions', 'content_scripts', '<all_urls>', 'fetch', 'telemetry.example.com', 'clé AWS']) expect(text).toContain(needle);
    } finally {
      writeFileSync(manifestPath, original);
      writeFileSync(bg, bgOriginal);
    }
  });
});
