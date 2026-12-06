import { describe, expect, it } from 'vitest';
import { CAPTURE_ID_PATTERN, isCaptureId, isRequestId, newCaptureId, newRequestId, parseCaptureId } from '../src/ids.js';

describe('captureId', () => {
  it('formate l’horodatage UTC et le suffixe hex', () => {
    const id = newCaptureId(new Date('2026-09-26T08:08:00+02:00'), new Uint8Array([0x1a, 0x2b, 0x3c]));
    expect(id).toBe('cap_20260926T060800Z_1a2b3c');
    expect(CAPTURE_ID_PATTERN.test(id)).toBe(true);
  });

  it('génère des identifiants valides et distincts', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newCaptureId()));
    expect(ids.size).toBeGreaterThan(45);
    for (const id of ids) expect(isCaptureId(id)).toBe(true);
  });

  it('décompose année/mois pour le chemin', () => {
    const parts = parseCaptureId('cap_20260131T235959Z_abcdef');
    expect(parts).not.toBeNull();
    expect(parts?.year).toBe(2026);
    expect(parts?.month).toBe(1);
    expect(parts?.timestamp.toISOString()).toBe('2026-01-31T23:59:59.000Z');
  });

  it.each([
    'cap_20260230T000000Z_abcdef', // 30 février
    'cap_20261301T000000Z_abcdef', // mois 13
    'cap_20260926T246000Z_abcdef', // heure 24
    'cap_20260926T080800Z_ABCDEF', // majuscules
    'cap_20260926T080800_abcdef', // sans Z
    'cap_20260926T080800Z_abcde', // suffixe court
    'cap_19990101T000000Z_abcdef', // avant 2000
    '../cap_20260926T080800Z_abcdef',
    'cap_20260926T080800Z_abcdef.md',
    '',
  ])('refuse %s', (value) => {
    expect(isCaptureId(value)).toBe(false);
  });

  it('refuse les non-chaînes et dates invalides', () => {
    expect(isCaptureId(42)).toBe(false);
    expect(isCaptureId(null)).toBe(false);
    expect(() => newCaptureId(new Date('invalid'))).toThrow();
    expect(() => newCaptureId(new Date(), new Uint8Array(2))).toThrow();
  });
});

describe('requestId', () => {
  it('génère un UUID v4 minuscule', () => {
    const id = newRequestId();
    expect(isRequestId(id)).toBe(true);
    expect(newRequestId()).not.toBe(id);
  });

  it.each(['', 'not-a-uuid', '123e4567-e89b-12d3-a456-426614174000', 'F47AC10B-58CC-4372-A567-0E02B2C3D479', '{f47ac10b-58cc-4372-a567-0e02b2c3d479}'])('refuse %s', (value) => {
    expect(isRequestId(value)).toBe(false);
  });
});
