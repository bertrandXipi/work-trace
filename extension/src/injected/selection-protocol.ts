/**
 * Contrat entre l'extracteur de sélection injecté et le background.
 * Fichier sans code exécutable pour ne pas embarquer l'extracteur dans le
 * bundle du background.
 */

export const SELECTION_RESULT_VERSION = 1;

export type SelectionExtraction =
  | { readonly v: typeof SELECTION_RESULT_VERSION; readonly status: 'ok'; readonly markdown: string; readonly url: string }
  | { readonly v: typeof SELECTION_RESULT_VERSION; readonly status: 'empty'; readonly url: string }
  | { readonly v: typeof SELECTION_RESULT_VERSION; readonly status: 'too_large'; readonly url: string };
