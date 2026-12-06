/**
 * Contrat entre l'extracteur de page injecté et le background.
 * Fichier sans code exécutable (le background n'embarque pas l'extracteur).
 */

export const PAGE_RESULT_VERSION = 1;

export type PageExtraction =
  | {
      readonly v: typeof PAGE_RESULT_VERSION;
      readonly status: 'ok';
      readonly url: string;
      readonly title: string;
      readonly lang: string | null;
      readonly markdown: string;
      /** Contenu coupé par la limite de taille : capture `partial`. */
      readonly truncated: boolean;
      /** Une sélection non vide a été placée en tête. */
      readonly hadSelection: boolean;
    }
  | { readonly v: typeof PAGE_RESULT_VERSION; readonly status: 'empty'; readonly url: string };
