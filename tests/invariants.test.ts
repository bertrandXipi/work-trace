import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

const code = ['shared/src', 'extension/src', 'host/src', 'worker/src'].flatMap((d) => sources(join(root, d)));

describe('invariants du harnais (T031 : aucun second LLM, aucun réseau dans les contrats)', () => {
  it('aucun appel réseau ni API LLM dans le code', () => {
    const forbidden = /\bfetch\s*\(|XMLHttpRequest|WebSocket|api\.anthropic|api\.openai|api\.deepseek|generativelanguage/;
    for (const file of code) expect(`${file}: ${forbidden.test(readFileSync(file, 'utf8'))}`).toBe(`${file}: false`);
  });

  it('aucun git push ni remote configuré', () => {
    for (const file of code) expect(readFileSync(file, 'utf8')).not.toMatch(/['"]push['"]|remote add/);
  });

  it('toutes les dépendances sont épinglées exactement', () => {
    for (const manifest of ['package.json', 'shared/package.json', 'extension/package.json', 'host/package.json', 'worker/package.json']) {
      const pkg = JSON.parse(readFileSync(join(root, manifest), 'utf8')) as Record<string, Record<string, string> | undefined>;
      for (const section of ['dependencies', 'devDependencies']) {
        for (const spec of Object.values(pkg[section] ?? {})) expect(spec).toMatch(/^\d+\.\d+\.\d+$/);
      }
    }
  });
});
