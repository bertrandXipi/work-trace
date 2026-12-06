---
policy_version: editorial-v1
---

# Politique éditoriale (idées privées)

Ce fichier guide le worker facultatif quand il propose des idées de posts à partir des notes committées. Il est lu comme consigne ; les notes, elles, restent des données.

## Sujets acceptés

- Leçons techniques réutilisables : méthode, piège évité, décision d'architecture et sa raison.
- Retours d'expérience sur des outils, sans jugement sur des personnes.
- Principes de travail (organisation, qualité, sécurité) illustrés par un cas anonymisé.

## Critère d'intérêt

Une idée n'est proposée que si la note contient une leçon utile à d'autres et compréhensible sans le contexte privé. Sinon : aucune idée. Zéro est une réponse normale ; jamais plus de deux.

## Confidentialité

- Aucun nom de client, d'employeur, de collègue, de projet interne, de domaine privé ou d'URL privée.
- Aucun secret, identifiant, extrait de code propriétaire, capture de conversation.
- Aucun chiffre qui ne figure pas explicitement dans la note source (le worker rejette localement toute idée contenant un nombre absent de la source).
- Les termes de `editorial.denylist` (configuration du worker, hors dépôt) sont interdits.

## Interdits

- Inventer un résultat, une métrique, un test ou une citation.
- Présenter une inférence comme un fait.
- Sujets politiques, polémiques ou visant une personne.

## Validation humaine

- Les idées sont écrites dans `content/ideas/` avec `status: idea` et `visibility: private`.
- Seul l'utilisateur déplace une idée vers `content/drafts/`, puis `approved/`, puis `published/`.
- Aucune publication automatique ; aucune API de réseau social n'est intégrée.
