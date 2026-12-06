# Corpus de fixtures (T009)

Corpus **anonymisé et simulé** : aucune donnée réelle, aucun compte, aucun extrait de conversation réelle. Les pages de chat reproduisent une structure DOM **générique** (`data-role="user|assistant"`, `.composer-input`, `.send-button`, `.stop-button`) : ce n'est **pas** le DOM de claude.ai ni d'un autre service. Les sélecteurs réels de l'adaptateur n°1 seront établis au spike T017 sur l'interface réelle.

| Fichier | Cas couvert |
|---|---|
| `pages/standard-article.html` | Page web standard : titre, liste, bloc de code, tableau, lien ; plus navigation, bandeau cookies et formulaire (avec champ mot de passe fictif) qui ne doivent **pas** être extraits. |
| `pages/long-documentation.html` | Documentation longue (bloc répété par le test au-delà de la limite) → troncature `partial`. |
| `pages/dynamic-page.html` | Page dynamique : contenu injecté après chargement, extrait au moment du déclenchement. |
| `pages/code-page.html` | Blocs de code avec langage, code en ligne, tableau, lien épuré, lien `javascript:` piégé, image avec texte alternatif. |
| `pages/form-page.html` | Formulaire pré-rempli (identifiant, mot de passe, champ caché, textarea, select) : aucune valeur extraite. |
| `pages/selection-page.html` | Page avec une sélection placée en tête de capture. |
| `chats/short-chat.html` | Chat court (4 messages). |
| `chats/long-chat.html` | Chat long (60 messages), pour le cas « début hors contexte ». |
| `chats/code-chat.html` | Chat avec bloc de code. |
| `chats/generating-chat.html` | Génération en cours : dernier message `data-streaming="true"`, bouton « Arrêter » présent, envoi désactivé → `GENERATION_ACTIVE`. |
| `chats/draft-chat.html` | Brouillon non envoyé dans le champ → `DRAFT_PRESENT`, le champ ne doit jamais être modifié. |
| `replies/*.md` | Réponses de clôture simulées ; résultat attendu de `validateClosingSummary` dans `replies/manifest.json`. |

Réponses de clôture :

- `valid-*` : marqueur exact, marqueur décoré (`**…**`), réponse enveloppée dans un bloc ```` ```markdown ````, fins de ligne CRLF, bloc de code, sections partielles avec perte de contexte signalée.
- `invalid-*` : marqueur absent, marqueur non en première ligne, refus (fr/en), réponse tronquée (bloc de code non fermé), vide, écho du prompt (message utilisateur capturé au lieu de la réponse), sections manquantes, trop court.

Règles : ajouter un cas = ajouter le fichier **et** son entrée dans `manifest.json` (le test échoue sinon). Ne jamais y placer de vrai secret, nom de client ou URL privée.
