import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EDITORIAL_POLICY_TEXT } from '../src/editorial-policy.js';

describe('politique éditoriale embarquée (T104)', () => {
  it('identique à rules/editorial-policy.md', () => {
    expect(EDITORIAL_POLICY_TEXT).toBe(readFileSync(join(__dirname, '..', '..', 'rules', 'editorial-policy.md'), 'utf8'));
  });
  it('exige validation humaine et interdit la publication automatique', () => {
    expect(EDITORIAL_POLICY_TEXT).toContain('Aucune publication automatique');
    expect(EDITORIAL_POLICY_TEXT).toContain('Validation humaine');
  });
});
