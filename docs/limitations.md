# Limites connues (V1)

## Mode chat

- **Adaptateur non validé** : `claude-ai-v1` repose sur des sélecteurs DOM supposés, testés sur fixtures. Tant que la checklist réelle n'est pas faite (`docs/adapter-claude-ai.md`), il reste inactif. Un seul service est couvert ; ChatGPT et les autres passent par le mode sélection.
- **DOM changeant** : si le site modifie son interface, l'adaptateur refuse d'envoyer (`ADAPTER_BROKEN`) au lieu d'agir à l'aveugle ; il faut alors mettre à jour les sélecteurs.
- **Contexte perdu par le modèle** : sur un fil très long, le modèle peut ne plus voir le début de la conversation. Le prompt lui demande de le dire, sans garantie ; la note est marquée `completeness: unknown`.
- **Réponse hors format** : marqueur absent, sections manquantes, refus ou réponse tronquée → pas de note, onglet ouvert ; capturer la réponse par sélection si elle est utile.
- **Le marqueur ne prouve pas la véracité** : la note est une synthèse du modèle, pas une preuve que des tests ont été exécutés.
- **Prompt visible** : le prompt de clôture reste dans l'historique du fil et consomme le quota du service.
- **Redémarrage de Firefox pendant une attente** : l'état de reprise (`storage.session`) est perdu ; un nouvel appui enverrait un nouveau prompt. Si un prompt de clôture est déjà dans le fil, utiliser la sélection.

## Pages

- Heuristique de contenu principal simple : bruit résiduel ou partie manquante possibles sur des mises en page atypiques (utiliser la sélection).
- Non injectables : pages `about:`, visionneuse PDF, addons.mozilla.org, pages d'erreur ; contenu des `iframe` et shadow DOM fermés non extrait.
- Au-delà de 1 Mio de Markdown : capture partielle seulement avec accord explicite.

## Fermeture

- Course inévitable : entre le dernier contrôle de l'onglet et `tabs.remove`, une navigation de quelques millisecondes reste possible. Seul l'onglet figé peut être fermé.
- Applications monopages qui changent de contenu sans changer d'URL : non détecté par la garde de fermeture.

## Sécurité

- Le scanner de secrets est par motifs : un secret de format inconnu peut passer. Un secret committé reste dans l'historique Git.
- Les commits de capture n'exécutent pas les hooks Git de l'utilisateur.
- Les URL et titres de chat sont conservés (épurés des jetons connus) : le dépôt doit rester privé.

## Installation

- Extension chargée en temporaire (`about:debugging`) : à recharger après chaque redémarrage de Firefox, sauf signature.
- macOS uniquement pour les scripts d'installation.
