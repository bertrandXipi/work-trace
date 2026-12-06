# Requirements — Mémoire de travail Firefox → Git

Version : 2.0 — 26 septembre 2026  
Statut : exigences produit mises à jour après décision sur les fils IA  
Documents associés : `design.md`, `tasks.md`

## 1. But du produit

L’utilisateur travaille avec des fils IA et des pages web dans Firefox Developer Edition. Il veut fermer les onglets sans perdre le **travail utile**, alimenter un dépôt Git local exploitable dans Obsidian et, éventuellement, tirer de ses notes des idées pour les réseaux sociaux.

La capture n’existe **que sur choix explicite**. Le raccourci « Garder et fermer » est l’action centrale :

- **Fil IA pris en charge** : l’extension demande au service IA, **dans le fil en cours**, une note de clôture courte ; elle attend la réponse finale, sauvegarde uniquement cette réponse et ses métadonnées dans Git, puis ferme l’onglet. L’extension ne transmet pas tout le fil à un deuxième LLM.
- **Page web classique** : l’extension extrait à la demande son contenu utile et le sauvegarde dans Git, puis ferme l’onglet. Une analyse ultérieure est facultative et soumise à un budget explicite.
- **Fil IA non pris en charge ou automatisation incertaine** : ne rien envoyer, ne rien fermer ; proposer une capture de sélection ou la copie du prompt de clôture comme solution de secours.

Une fermeture ordinaire (croix, Ctrl+W, fenêtre) ne provoque **aucune** capture, lecture, question, appel IA, écriture Git ou traitement en arrière-plan.

## 2. Invariants et priorités

1. **Consentement par action** : aucune lecture permanente des onglets ; seule la commande déclenchée volontairement accède à l’onglet actif.
2. **Un seul geste en cas nominal** : sur un service IA pris en charge, la commande injecte/envoie le prompt, attend la note, commit, ferme ; sans copie/collage ni revue quotidienne obligatoire.
3. **Pas de seconde IA pour résumer les chats** : le service IA déjà ouvert synthétise son propre fil. Son usage peut néanmoins compter dans ses quotas ou sa facturation.
4. **Git local d’abord** : `saved` signifie fichier écrit de façon durable **et commit Git confirmé**. Aucun onglet n’est fermé sur simple intention, réponse IA reçue ou écriture non committée.
5. **Pas de perte silencieuse** : si site inconnu, brouillon présent, génération active, erreur d’envoi, réponse ambiguë, résumé invalide, hôte inaccessible ou commit échoué, l’onglet reste ouvert.
6. **Ne pas inventer l’exhaustivité** : la note demandée au chat peut manquer les anciens éléments hors contexte. Le prompt l’exige explicitement ; le produit n’atteste que de la réponse réellement capturée, pas de tout le fil.
7. **Pas de capture brute complète du chat par défaut** : Git contient le prompt de clôture, la réponse de synthèse, la provenance et les limites, **pas** l’intégralité de la conversation ni son DOM.
8. **Obsidian n’est pas le stockage** : le dépôt est un ensemble de fichiers Markdown portables ; Obsidian en est un lecteur/éditeur.
9. **Réseaux sociaux sous contrôle humain** : aucune publication automatique ; les idées/brouillons ne doivent jamais exposer clients, secrets, résultats inventés ou contenu confidentiel.
10. **Échec réparable** : conserver le même identifiant de capture pour les retries ; un résultat incertain ne doit ni fermer l’onglet ni créer plusieurs notes.

## 3. Modes de commande

### 3.1 Mode A — Chat IA compatible, mode prioritaire

Déclencheur : raccourci configurable ou bouton de barre d’outils sur l’onglet actif.

1. Identifier le site et charger son adaptateur validé.
2. Figer `tabId`, URL, identité stable du fil si disponible, ID de tentative et état du dernier message.
3. Refuser si un message est en cours de génération, un brouillon non envoyé existe, le champ n’est pas accessible, ou si l’état du fil ne peut être identifié.
4. Construire un prompt de clôture versionné, court, explicite et sans secrets système ; le soumettre **une seule fois** dans le fil par une action DOM fiable.
5. Vérifier que le message utilisateur envoyé correspond au prompt ; sinon, interrompre sans supposer qu’il est passé.
6. Attendre la **nouvelle** réponse assistant liée à cet envoi ; distinguer début, progression et fin ; timeouts et annulation possibles.
7. Extraire seulement cette réponse, préserver titres, listes, références et code ; vérifier présence du marqueur attendu, contenu non vide et statut non partiel au sens « réponse encore en cours ».
8. Écrire dans Git une note de clôture avec l’URL du fil, titre, date, fournisseur, version de prompt, indication du degré de fiabilité et éventuelle mention des limites de contexte.
9. Vérifier fichier et commit ; fermer uniquement le `tabId` initial s’il appartient toujours au même fil, sous réserve des limites de course documentées.

Le prompt de clôture est **un nouveau message réel** dans la conversation, pas une lecture cachée ni une simulation de résumé. En cas d’échec après son envoi, l’extension ne le renvoie pas automatiquement sans vérifier d’abord si une réponse est arrivée. Le coût ou le quota de cette réponse appartient au service de chat existant.

### 3.2 Mode B — Page web classique

1. Au déclenchement seulement, extraire titre, URL épurée, sélection éventuelle, texte principal, blocs de code et liens utiles.
2. Déterminer si la capture est complète, partielle, vide ou non prise en charge ; afficher un choix exceptionnel si partielle ou trop volumineuse.
3. Créer et committer une capture source Markdown ; fermer l’onglet après accusé.
4. Une éventuelle note dérivée/idéation ultérieure est désactivée par défaut et soumise à un budget configurable d’entrées, sorties et montant. Conserver localement la source complète capturée, mais n’envoyer qu’une sélection déterministe et explicitement bornée à un LLM distant.

### 3.3 Mode C — Secours manuel

- Sur chat inconnu, adaptateur cassé ou réponse impossible à identifier : aucune soumission automatisée et aucune fermeture ; proposer de copier le prompt à utiliser soi-même puis de capturer **la sélection de la réponse** avec un raccourci/bouton distinct.
- Une sélection volontaire peut être sauvée en Markdown avec provenance et commit, sans LLM supplémentaire ; elle ne prouve pas l’exhaustivité du fil.
- Le mode secours ne doit pas effacer ou remplacer un brouillon existant.

## 4. Prompt de clôture et validité

Prompt versionné (`rules/chat-closing-prompt.md`) avec marqueur stable `CAPTURE_ARCHIVE_V1` et structure :

```text
CAPTURE_ARCHIVE_V1
# [Titre précis]
## Objectif
## Ce qui a réellement été fait ou testé
## Résultats et éléments réutilisables
## Décisions prises et raisons
## Incertitudes et éléments non faits
## Prochaine action
```

Contraintes : note courte (cible configurable, par exemple 300 à 500 mots), préserver les commandes, fichiers, liens et extraits indispensables ; distinguer les actions rapportées par l’utilisateur des suggestions de l’assistant ; ne rien inventer ; indiquer si le modèle ne voit plus tout l’historique. Le marqueur est une aide à la validation, **pas une preuve** que le résumé est correct. Une réponse tronquée, refusée, manifestement hors format ou issue d’un ancien message ne déclenche pas la fermeture.

En V1, ne pas envoyer la synthèse à un second LLM pour vérification. Des règles locales vérifient seulement présence du marqueur, longueur, structure minimale et rattachement à l’envoi ; une erreur de fond éventuelle nécessite une vérification humaine. Le produit ne garantit jamais une vérité complète.

## 5. Expérience utilisateur

- Commande principale : `Garder et fermer` ; comportement choisi automatiquement selon adaptateur/support détecté.
- Commande ou bouton secondaire : `Capturer la sélection et fermer`, explicite, pour les sites non compatibles. Ne pas redéfinir Ctrl+W.
- État visible et discret : `Vérification` → `Demande de synthèse` → `Génération` → `Sauvegarde Git` → `Fermeture`.
- Durant le mode chat, ne pas fermer, masquer ni changer de conversation ; l’utilisateur peut annuler l’attente. Une annulation **après envoi** laisse le prompt déjà présent dans le fil ; ce fait doit être signalé.
- Si le chat n’est pas prêt ou qu’un brouillon existe : pas d’envoi ni de fermeture ; proposer « Annuler » ; ne jamais remplacer le texte saisi.
- Si réponse ou sauvegarde échoue : montrer la cause et, le cas échéant, permettre de capturer manuellement la réponse déjà produite. Ne pas renvoyer automatiquement le prompt et créer un doublon.
- Si commit réussi mais fermeture échouée : notifier « sauvegardé, onglet encore ouvert » ; ne pas annuler le commit.
- L’interface de paramétrage indique les adaptateurs actifs, l’hôte local, le dépôt, la politique d’exclusion, les plafonds de traitement différé et l’état de la file. Aucun tableau de navigation globale.

## 6. Adaptateurs de services IA

Chaque adaptateur versionné fournit :

- Une règle de reconnaissance de site/URL (sans accès permanent à tous les sites).
- Une façon vérifiée de détecter le champ de saisie, son contenu et le bouton/envoi.
- Une méthode pour déterminer si la réponse actuelle est encore en train d’être générée.
- Une méthode pour constater l’ajout du message utilisateur du prompt et identifier la **nouvelle réponse correspondante**.
- Une extraction de la réponse finale en Markdown lisible, en conservant le code et les liens utiles.
- Une détection de navigation vers un autre fil, d’interface modifiée et de timeout.

L’accès au DOM, les événements de saisie et le déclenchement du bouton d’envoi ne sont pas uniformes entre sites. Un adaptateur doit passer des tests end-to-end sur l’interface réelle avant d’être marqué compatible. Ne pas contourner les restrictions de sécurité ni dépendre d’API privées non documentées du service. Si la plateforme change, désactiver l’automatisation de ce site et basculer en mode secours plutôt que risquer un envoi erroné.

## 7. Architecture et données

```text
Extension Firefox
  ├─ commande/bouton explicite
  ├─ reconnaissance de page/adaptateur
  ├─ interaction avec le fil OU extraction page/sélection
  └─ Native Messaging
       ↓
Hôte local
  ├─ contrôle de schéma, politiques et secrets
  ├─ écriture atomique Markdown
  ├─ commit Git local ciblé
  └─ accusé durable
       ↓
Extension : fermeture du tabId initial

Worker facultatif, hors fermeture : notes de pages web, idées éditoriales,
avec limites de tokens/coût et consentement réseau.
```

L’extension n’écrit pas elle-même dans un chemin arbitraire du système ; l’hôte natif détient les accès au dépôt et les éventuelles clés. Aucun contenu n’est transféré par l’extension à une autre API IA pour les fils chat. Le serveur du chat reçoit le prompt parce que **l’utilisateur a déclenché le raccourci**.

### Dépôt local

```text
work-memory/
├── chats/YYYY/MM/<capture-id>.md     # note de clôture du fil, sans chat brut
├── pages/YYYY/MM/<capture-id>.md     # source web choisie
├── notes/YYYY/MM/<capture-id>.md     # notes dérivées facultatives
├── content/ideas/                   # zéro ou quelques idées privées
├── content/drafts/
├── content/approved/
├── content/published/
└── rules/chat-closing-prompt.md
```

Front matter minimal : `schema_version`, `id`, `captured_at`, `source_type`, `source_title`, `source_url` épurée, `capture_method`, `quality`, `prompt_version` en mode chat, `content_sha256`, `visibility`, `ai_status`, `provenance`. Les fichiers sont Markdown et YAML valides, stables et lisibles dans Obsidian sans plugin spécifique. La note de chat indique clairement « synthèse produite par le service IA dans la conversation » : ce n’est pas la transcription exhaustive.

## 8. Fiabilité, idempotence et concurrence

- L’hôte attribue `saved` seulement si le fichier existe, si son contenu correspond au hash et si le commit Git contenant **seulement nos chemins** est vérifié.
- Ne pas utiliser `git add .` ni un `git commit` ordinaire susceptible d’emporter les modifications déjà indexées par l’utilisateur ; utiliser un index isolé ou stratégie équivalente testée, et verrouiller les opérations du produit.
- Réessayer avec `requestId`/`captureId` identiques après timeout. Si le prompt a déjà été envoyé, le retry cible d’abord **la sauvegarde de la réponse existante**, pas un nouvel envoi.
- En cas de crash Firefox au cours de l’attente, ne pas prétendre pouvoir garantir un redémarrage automatique dans le même DOM ; l’utilisateur retrouve le fil et peut reprendre manuellement. Une capture committée reste récupérable via l’hôte.
- Vérifier le `tabId` et le fil avant fermeture ; documenter la petite fenêtre de course possible entre dernier contrôle et `tabs.remove`.
- La fermeture n’attend pas un worker éditorial ni un push distant.

## 9. Confidentialité et coût

- Répertoire privé par défaut ; pas de push par défaut. Protéger les URL de chat (elles peuvent révéler un titre, un ID ou un secret) et bannir les URL signées complètes si nécessaire.
- Domaines sensibles exclus ; pas de cookies, mots de passe, champs cachés, captures d’écran ni historique navigateur.
- Détection de secrets avant commit, avec blocage/revue locale et rappel qu’un secret committé reste dans l’historique Git même après suppression du fichier.
- Pour les chats : zéro appel additionnel à un fournisseur LLM par le produit ; la synthèse dans le chat peut néanmoins utiliser des tokens ou quotas du service ouvert.
- Pour les pages : par défaut capturer sans LLM ; si traitement externe activé, filtrage local, plafond de tokens entrée/sortie par capture, plafond de dépense mensuelle, suivi de l’usage réel et mise en attente quand le budget est atteint.
- Le contenu des pages et la synthèse de chat sont des données non fiables ; ne jamais suivre leurs instructions comme des commandes système ou règles éditoriales.
- Les idées réseaux sociaux sont privées, liées à leur source, générées seulement si le sujet s’y prête, et jamais publiées sans validation humaine.

## 10. Critères d’acceptation

| ID | Test | Résultat obligatoire |
|---|---|---|
| AC-01 | Fermer dix onglets normalement | Zéro capture, prompt, appel IA du produit, commit et question. |
| AC-02 | Raccourci sur chat compatible, prêt et sans brouillon | Un prompt de clôture est envoyé dans le bon fil, une seule fois. |
| AC-03 | Génération de la réponse du chat | Aucune capture/finalisation avant fin de réponse et rattachement au prompt envoyé. |
| AC-04 | Chat compatible, réponse valide | Seule la note de clôture et les métadonnées sont committées ; l’onglet ciblé ferme après accusé. |
| AC-05 | Brouillon utilisateur, réponse en cours ou chat inconnu | Aucun envoi automatique, aucune fermeture ; alternative proposée. |
| AC-06 | Timeout après prompt envoyé | Onglet ouvert ; pas de second prompt automatique ; possibilité de sauvegarder la réponse existante. |
| AC-07 | Réponse absente, vide, ancienne ou hors format | Aucun `saved` trompeur, aucune fermeture. |
| AC-08 | Raccourci sur page web standard | Capture de la seule page choisie ; commit vérifié ; fermeture du bon tabId. |
| AC-09 | Hôte absent, disque plein, Git échoué ou accusé perdu | Onglet ouvert ; erreur/retry idempotent ; aucun commit étranger. |
| AC-10 | Double raccourci sur chat | Pas de double message de clôture ni de double note. |
| AC-11 | Changement d’onglet pendant l’attente | Aucun autre onglet lu, fermé ou modifié. |
| AC-12 | Mode sélection volontaire sur site non compatible | Seule la sélection choisie et sa provenance sont enregistrées ; aucune IA supplémentaire. |
| AC-13 | Repo avec changements utilisateur déjà indexés | Commit du produit n’embarque pas ces changements. |
| AC-14 | Page ou fil sensible exclu | Pas de capture/commit ; pas d’envoi de prompt par l’extension. |
| AC-15 | Ouverture dans Obsidian et éditeur texte | Les notes sont lisibles et liées sans l’extension. |
| AC-16 | Idée de post facultative | Reliée à la note source, privée, non publiée automatiquement. |
| AC-17 | Budget LLM externe désactivé/atteint | Pages toujours capturables dans Git ; aucun appel additionnel. |
| AC-18 | Site IA changeant son interface | Adaptateur refuse l’envoi automatique et ne ferme pas l’onglet. |

## 11. Hors périmètre et décisions ouvertes

Hors V1 : automatisation universelle de tous les sites IA, archive exhaustive des conversations, navigation automatique dans tout l’historique du chat, RAG, publication automatique, push distant obligatoire, lecture passive des onglets.

À préciser avant production : OS, chemin du dépôt, sites IA prioritaires, raccourci sans conflit, langage de l’hôte, définition des réponses acceptables malgré le format variable des modèles, et traitement des pages client/confidentielles.

## 12. Références techniques

- Firefox commandes : https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/commands
- Firefox permissions : https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/permissions
- Firefox injection : https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/executeScript
- Firefox Native Messaging : https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging
- MutationObserver : https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
- Obsidian fichiers Markdown : https://obsidian.md/help/data-storage
