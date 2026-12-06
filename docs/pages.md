# Mode page web (« Garder et fermer » sur une page ordinaire)

## Routage (T087)

Commande principale (raccourci ou bouton) :

| Onglet | Stratégie |
|---|---|
| Domaine exclu | `EXCLUDED`, rien n'est lu. |
| Page interne / protégée (`about:`, PDF, AMO…) | `NOT_INJECTABLE`, onglet ouvert. |
| Service de chat IA connu (`shared/src/chat-sites.ts`) avec adaptateur **prêt** | Mode chat (voir `docs/adapter-claude-ai.md`). |
| Service de chat IA connu sans adaptateur prêt | `UNSUPPORTED_SITE` : rien n'est envoyé ni extrait, onglet ouvert ; la notification propose de copier le prompt de clôture puis « Capturer la sélection et fermer ». Un fil de chat n'est **jamais** capturé comme une page. |
| Toute autre page http(s) | Mode page. |

## Extraction (T088–T090)

`extension/src/injected/page-extractor.ts`, injecté une seule fois dans l'onglet figé, au moment de la commande (le contenu chargé dynamiquement avant l'appui est donc pris en compte).

- Métadonnées : `document.title`, URL (épurée ensuite par le background), `<html lang>` (ignorée si invalide).
- Sélection non vide : placée en tête sous « Passage sélectionné ».
- Contenu principal, heuristique locale sans dépendance : `main`/`[role=main]` (≥ 200 caractères) → plus gros `article` → bloc `div`/`section` aux paragraphes directs les plus denses → `body`.
- Exclus : `nav`, `aside`, `footer`, `form`, `dialog`, `menu`, `header` hors article/main, rôles `navigation`, `banner`, `contentinfo`, `complementary`, `search`…, éléments `hidden`, `display:none`, `aria-hidden="true"`, scripts, styles, cadres, médias, et **tous** les champs de formulaire.
- Markdown inerte (`extension/src/injected/dom-markdown.ts`, partagé avec la sélection) : titres, paragraphes, listes, tableaux simples (première ligne = en-tête), blocs de code avec langage (`language-*`), code en ligne, gras/italique, citations, liens absolus http(s) épurés (`javascript:`, `data:`… réduits au texte), images → texte alternatif seul. `<` et `>` du texte sont neutralisés : aucun HTML brut hors blocs de code.
- Jamais lus : valeurs de champs, cookies, `localStorage`/`sessionStorage`/IndexedDB, autres onglets (vérifié statiquement sur le bundle construit).

## Taille et capture partielle (T091)

Limite : `LIMITS.maxPageContentBytes` (1 Mio). Au-delà, le contenu est coupé proprement (bloc de code refermé si besoin), suivi de la mention « Capture tronquée… », et `truncated: true`.

Une capture tronquée n'est **jamais** enregistrée silencieusement :

- politique `confirm` (défaut) : une boîte `confirm()` native s'affiche dans l'onglet concerné (monde isolé du script d'extension, la page ne peut pas la remplacer). OK → `quality: partial`, `partialConfirmed: true`, sauvegarde puis fermeture ; Annuler, erreur ou absence de réponse → `PARTIAL_NOT_CONFIRMED`, rien n'est envoyé, onglet ouvert ;
- politique `refuse` (`storage.local.partialPagePolicy = "refuse"`) : `PARTIAL_NOT_CONFIRMED` sans question.

Défense en profondeur : le schéma partagé refuse `truncated: true` sans `partialConfirmed: true` ; l'hôte rejette donc une telle requête (`INVALID_REQUEST`).

Page sans contenu lisible → `EMPTY_CONTENT`, onglet ouvert.

## Sauvegarde (T092)

Requête `web_page` (`contentMarkdown`, `quality`, `truncated`, `partialConfirmed`, `lang`), **aucun appel LLM**. L'hôte écrit `pages/YYYY/MM/<captureId>.md` et commit ; l'extension ferme l'onglet après `saved`/`already_saved` et la garde de fermeture (URL inchangée). Retry idempotent et reprise : comme le mode sélection (`docs/extension.md`).

## Limites

- Heuristique de contenu principal simple : sur des mises en page atypiques, du bruit peut rester ou une partie du contenu manquer ; la sélection permet alors de choisir le passage à garder.
- Contenu dans des `iframe` (y compris même origine) et shadow DOM fermés non extraits.
- Visionneuse PDF de Firefox non injectable : `NOT_INJECTABLE`.
- Pages SPA qui naviguent sans changer d'URL : la garde de fermeture ne voit pas le changement.
