// Fichier GÉNÉRÉ par shared/scripts/gen-closing-prompt.mjs depuis rules/chat-closing-prompt.md.
// Ne pas modifier à la main : éditer le fichier .md puis lancer `npm run gen -w @work-trace/shared`.

export const GENERATED_PROMPT_VERSION = "chat-closing-v1";
export const GENERATED_MARKER = "CAPTURE_ARCHIVE_V1";
export const GENERATED_TARGET_WORDS = { min: 300, max: 500 } as const;
export const GENERATED_PROMPT_TEXT = "Clôture cette conversation pour mon journal de travail.\nRéponds avec une note Markdown concise (cible : 300–500 mots).\nLa première ligne doit être exactement : CAPTURE_ARCHIVE_V1\n\n# Titre précis\n## Objectif\n## Ce qui a réellement été fait ou testé\n## Résultats et éléments réutilisables\n## Décisions prises et raisons\n## Incertitudes et éléments non faits\n## Prochaine action\n\nDistingue les actions rapportées par moi de tes propositions non exécutées.\nN’invente ni tests, ni résultats, ni chiffres. Conserve les noms de\nfichiers, commandes et liens indispensables. Si le début du fil n’est plus\ndans ton contexte, dis-le explicitement. Ne propose pas de nouvelles idées.";
