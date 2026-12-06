/** Réexporte les outils de test de l'hôte et ajoute une capture de sélection. */
import type { Capture } from '@work-trace/shared';

export * from '../host/test/helpers.js';

export function selectionCaptureFor(overrides: Partial<Record<string, unknown>> = {}): Capture {
  return {
    id: 'cap_20260926T100000Z_0a0b0c',
    kind: 'selection',
    capturedAt: '2026-09-26T12:00:00+02:00',
    sourceTitle: 'Réponse sélectionnée',
    sourceUrl: 'https://chat.example/c/9',
    contentMarkdown: 'Extrait choisi par l’utilisateur.\n\n```sh\nnpm test\n```',
    quality: 'selection_only',
    userNote: null,
    ...overrides,
  } as Capture;
}
