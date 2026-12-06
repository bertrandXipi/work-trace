import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalizeHeading, validateClosingSummary } from '../src/summary-validate.js';

const dir = new URL('../../tests/fixtures/replies/', import.meta.url);
interface Expectation {
  valid: boolean;
  markerMode?: string;
  reasons?: string[];
  warnings?: string[];
}
const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8')) as Record<string, Expectation | string>;
const files = readdirSync(dir).filter((f) => f.endsWith('.md'));

describe('corpus de réponses de clôture (tests/fixtures/replies)', () => {
  it('chaque fixture a une entrée dans manifest.json et inversement', () => {
    const entries = Object.keys(manifest).filter((k) => !k.startsWith('$'));
    expect(files.sort()).toEqual(entries.sort());
  });

  it.each(files)('%s', (file) => {
    const expected = manifest[file] as Expectation;
    const r = validateClosingSummary(readFileSync(new URL(file, dir), 'utf8'));
    expect(r.valid).toBe(expected.valid);
    expect(file.startsWith('valid-')).toBe(expected.valid);
    if (expected.markerMode !== undefined) expect(r.markerMode).toBe(expected.markerMode);
    for (const reason of expected.reasons ?? []) expect(r.reasons).toContain(reason);
    for (const warning of expected.warnings ?? []) expect(r.warnings).toContain(warning);
    if (r.valid) {
      expect(r.reasons).toEqual([]);
      expect(r.normalizedMarkdown?.startsWith('CAPTURE_ARCHIVE_V1\n# ')).toBe(true);
      expect(r.normalizedMarkdown).not.toContain('\r');
    } else {
      expect(r.normalizedMarkdown).toBeNull();
    }
  });
});

describe('validateClosingSummary — règles ciblées', () => {
  const good = readFileSync(new URL('valid-basic.md', dir), 'utf8');

  it('reconnaît les 6 sections sans confondre « non faits » et « fait »', () => {
    const r = validateClosingSummary(good);
    expect(r.sectionsFound).toEqual(['objective', 'done', 'results', 'decisions', 'uncertainties', 'next']);
    expect(r.missingSections).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('ignore les titres dans un bloc de code', () => {
    const text = 'CAPTURE_ARCHIVE_V1\n# T\n\nIntro assez longue pour dépasser le minimum de caractères requis par la validation locale, sans rien inventer du tout.\n```md\n## Objectif\n## Décisions\n## Prochaine action\n## Résultats\n```\n';
    const r = validateClosingSummary(text);
    expect(r.valid).toBe(false);
    expect(r.reasons).toContain('MISSING_SECTIONS');
  });

  it('refuse une réponse trop volumineuse', () => {
    const r = validateClosingSummary(good + 'x'.repeat(70 * 1024));
    expect(r.reasons).toContain('TOO_LARGE');
  });

  it('refuse les caractères de contrôle', () => {
    expect(validateClosingSummary(good.replace('# ', '#\u0007 ')).reasons).toContain('CONTROL_CHARS');
  });

  it('ne déballe pas un vrai bloc de code qui ne commence pas par le marqueur', () => {
    const r = validateClosingSummary('```\nprint(1)\n```\n');
    expect(r.valid).toBe(false);
    expect(r.reasons).toContain('MARKER_MISSING');
  });

  it('signale une note très longue sans la refuser', () => {
    const long = good.replace('## Prochaine action', `${'mot '.repeat(1200)}\n\n## Prochaine action`);
    const r = validateClosingSummary(long);
    expect(r.valid).toBe(true);
    expect(r.warnings).toContain('OVER_TARGET_LENGTH');
  });

  it('options : marqueur et seuils configurables', () => {
    expect(validateClosingSummary(good, { marker: 'CAPTURE_ARCHIVE_V2' }).reasons).toContain('MARKER_MISSING');
    expect(validateClosingSummary(good, { minSections: 7 }).reasons).toContain('MISSING_SECTIONS');
  });

  it('normalise les titres (accents, casse, ponctuation)', () => {
    expect(normalizeHeading('Décisions prises & raisons !')).toBe('decisions prises raisons');
  });
});
