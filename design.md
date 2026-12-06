# design.md — Architecture de « Garder et fermer »

Version : 2.0 — 26 septembre 2026  
Source : `requirements-extension-firefox-memoire-travail-git.md` v2  
Cible : Firefox Developer Edition desktop, dépôt Git local, lecture dans Obsidian

## 1. Décision architecturale

L’extension possède **deux stratégies** déclenchées par le même raccourci explicite :

| Onglet détecté | Stratégie | Ce qui est committé | Appel LLM additionnel par le produit |
|---|---|---|---|
| Chat IA avec adaptateur testé | Injecter/envoyer un prompt de clôture dans le chat, attendre sa réponse, sauvegarder celle-ci | Note de clôture + métadonnées, sans fil brut | Aucun ; la requête dans le chat utilise néanmoins son service/quota |
| Page web ordinaire | Extraire sur demande le contenu lisible | Capture source Markdown | Aucun par défaut ; analyse ultérieure facultative et budgétée |
| Chat IA inconnu ou adaptateur défaillant | Refuser l’envoi ; proposer capture manuelle d’une sélection | Sélection + provenance uniquement si l’utilisateur le choisit | Aucun |

La fermeture native reste inchangée : clic sur la croix et Ctrl+W ne déclenchent rien. Aucun content script n’est injecté en permanence sur toutes les pages. Le script de chat ne vit que pendant la commande et son attente de réponse. Git doit confirmer le commit avant `tabs.remove(tabId)`. [D-01]

## 2. Architecture des processus

```text
Firefox Developer Edition
  ├─ background.scripts (MV3, event page non persistante)
  │    ├─ commands.onCommand / action.onClicked
  │    ├─ choix de stratégie + tabId figé
  │    └─ Native Messaging après résultat de capture
  ├─ contrôleur injecté à la demande dans l’onglet
  │    ├─ chat-adapter : vérifier → saisir → envoyer → attendre
  │    └─ page-extractor : lire l’onglet actif seulement
  └─ UI minimale : état, confirmation exceptionnelle, erreurs, options
                       │ JSON versionné, Native Messaging
                       ▼
Hôte local court (stdio)
  ├─ validation / exclusion / protection des secrets
  ├─ écriture Markdown atomique
  ├─ commit Git ciblé et vérifié
  └─ accusé `saved` (commit SHA, captureId)
                       │
                       ▼
Dépôt Git local (vault Obsidian)
                       ▲
                       │ facultatif, hors fermeture
Worker local planifié → analyse budgétée des pages + idées éditoriales
```

Le hôte Native Messaging n’est pas un daemon supposé permanent. L’attente parfois longue de la réponse du chat se passe **dans l’onglet**, avant d’appeler l’hôte. Le contrôleur injecté observe temporairement les changements du DOM et transmet le résultat à l’extension ; après sauvegarde, il est nettoyé ou disparaît avec l’onglet. Le worker facultatif est un processus distinct et durablement replanifiable. [D-02]

## 3. Choix Firefox

- Manifest V3 avec `background.scripts`, et non `background.service_worker` côté Firefox ; vérifier la compatibilité avec la version installée durant le spike.
- Permissions minimales proposées : `activeTab`, `scripting`, `nativeMessaging`, et `notifications` si nécessaire. Pas de `<all_urls>`, pas de permission permanente sur l’historique.
- Deux entrées : `commands.onCommand` et `action.onClicked`, appelant `captureAndClose(targetTabId, targetWindowId)`.
- `browser_specific_settings.gecko.id` fixe pour déclarer le hôte autorisé ; raccourci configuré après test d’absence de conflit, jamais Ctrl+W.
- L’injection se produit uniquement après action explicite. Des pages internes/protégées ne seront pas accessibles ; elles n’entraînent pas de fermeture automatique.
- L’event page peut être arrêtée/réactivée : enregistrement des listeners au niveau supérieur, pas d’attente de génération entièrement portée par une variable mémoire en background. Un contrôleur ponctuel dans l’onglet et une reprise manuelle explicite sont préférables à une fausse promesse de persistance après crash. [D-03]

Manifest indicatif, à valider par spike :

```json
{
  "manifest_version": 3,
  "name": "Garder et fermer",
  "version": "0.2.0",
  "browser_specific_settings": {
    "gecko": { "id": "work-memory@your-domain.example" }
  },
  "background": { "scripts": ["background.js"] },
  "action": { "default_title": "Garder et fermer cet onglet" },
  "commands": {
    "capture-close-current-tab": {
      "description": "Créer une note dans Git puis fermer l’onglet"
    },
    "capture-selection-close": {
      "description": "Sauvegarder la sélection dans Git puis fermer"
    }
  },
  "permissions": ["activeTab", "scripting", "nativeMessaging", "notifications"]
}
```

L’ID est fictif. Un raccourci clavier réel est choisi après test sur l’OS ; ne pas figer dans cet exemple une combinaison potentiellement occupée. [D-04]

## 4. Découpage du code

```text
extension/
  manifest.json
  background/
    entry.ts               # listeners, cible figée, stratégie
    state.ts               # gestion de la commande en cours
    native-client.ts       # protocole et retry idempotent
    close-guard.ts         # contrôle final du tabId / fil / URL
  injected/
    chat-controller.ts     # déroulement asynchrone dans l’onglet
    chat-adapters/
      registry.ts
      adapter-interface.ts
      <site-1>.ts           # uniquement après test réel
    page-extractor.ts
    selection-extractor.ts
  ui/
    options.ts
    status.ts
    partial-confirmation.ts
  shared/protocol.ts
host/
  main                     # framing Native Messaging
  validate                 # schéma, politique, taille, secrets
  render                   # YAML et Markdown valides
  repo                     # fichiers atomiques + commit isolé
  receipts                 # idempotence et recherche de résultat
worker/
  process-pending          # facultatif ; état durable, budget
  transform-page           # extraction locale, puis éventuel LLM
  editorial               # zéro ou quelques idées privées
rules/
  chat-closing-prompt.md
  editorial-policy.md
```

## 5. Machine d’états du chat

```text
IDLE
 → PRECHECK
    ├─ UNSUPPORTED / DRAFT_PRESENT / BUSY / BLOCKED → STOP (onglet ouvert)
    └─ READY
 → SUBMITTING_PROMPT
    ├─ NOT_SUBMITTED → STOP (onglet ouvert)
    ├─ UNKNOWN_SUBMISSION → STOP + aide de récupération (pas de renvoi)
    └─ SUBMITTED
 → WAITING_FOR_NEW_REPLY
    ├─ TIMEOUT / NAVIGATION / AMBIGUOUS → STOP (onglet ouvert)
    └─ REPLY_FINAL
 → VALIDATING_SUMMARY
    ├─ INVALID / EMPTY / REFUSAL / OLD_REPLY → STOP (onglet ouvert)
    └─ VALID
 → SAVING_GIT
    ├─ FAILED / UNKNOWN_ACK → STOP (onglet ouvert, retry même IDs)
    └─ SAVED
 → CLOSING_TAB
    ├─ FAILED → SAVED_NOT_CLOSED
    └─ CLOSED
```

Une commande supplémentaire sur le même tabId en cours est ignorée ou ramène à l’état actuel ; elle **ne renvoie jamais** un deuxième prompt. En cas de redémarrage de l’extension pendant une attente, la V1 ne renvoie pas automatiquement un prompt. L’utilisateur peut soit relancer en mode « sauvegarder la réponse de clôture existante », soit sélectionner la réponse manuellement. [D-05]

### 5.1 Précontrôles de l’adaptateur

`canHandle(url)` n’autorise pas à lui seul l’envoi. L’adaptateur doit aussi obtenir :

- Un identifiant local du fil ou une URL stable utilisable pour détecter un changement de conversation.
- Le champ de rédaction, vérifié vide ou sans brouillon utilisateur.
- Un état fiable `idle` : aucune réponse en cours, bouton d’envoi utilisable.
- Un décompte/identifiant ou une empreinte des derniers messages avant envoi, pour identifier **la nouvelle** réponse ensuite.
- Une absence de politique locale d’exclusion du site ou du fil.

Si l’un manque, refus sûr. Ne jamais remplacer un brouillon. Les sélecteurs et événements nécessaires dépendent de l’interface ; certains champs pilotés par frameworks ne réagissent pas à une simple affectation de `.value`, et certains sites peuvent rejeter une interaction synthétique. Le prototype par site doit démontrer la saisie et la soumission correctes, sans contourner de protections. [D-06]

### 5.2 Soumission

1. Charger le prompt versionné avec un identifiant de format `CAPTURE_ARCHIVE_V1`.
2. Renseigner le champ par la voie DOM validée pour ce site ; vérifier que le texte apparaît tel quel.
3. Déclencher la soumission par le contrôle validé ; attendre l’apparition d’un **nouveau message utilisateur** correspondant au prompt.
4. Si l’état de la soumission reste incertain après timeout, ne pas cliquer de nouveau. Afficher « vérifie si le prompt est apparu dans le fil ».

Le prompt envoyé est une vraie interaction avec le service IA ; il sera ajouté à son historique et peut consommer quota/tokens. On ne prétend pas qu’il est gratuit. [D-07]

### 5.3 Attente et reconnaissance de la réponse

Observer le conteneur de messages via `MutationObserver`, avec timeout global configurable. L’adaptateur doit identifier un message assistant **créé après le prompt**, et constater la fin de génération par un signal du site testé (bouton « arrêter » disparu, indicateur de génération arrêté, état stable confirmé) ; une simple pause de quelques millisecondes ou « dernier message assistant de la page » ne suffit pas. Nettoyer observer et timer sur résolution, annulation ou navigation. [D-08]

Si la réponse est constituée de plusieurs blocs, conserver leur ordre, le code, les liens et le Markdown. Évaluer par règles locales : marqueur attendu, sections essentielles, non-vide, absence de refus manifeste et taille raisonnable. Le marqueur ne prouve pas la véracité du résumé. En cas d’incertitude, laisser l’onglet ouvert et offrir une validation/capture manuelle.

### 5.4 Identité du tab à fermer

La commande fige le `tabId` au déclenchement. Juste avant fermeture, l’extension vérifie que cet onglet existe et correspond encore à l’URL/fil d’origine ; si ce n’est plus le cas, elle conserve l’onglet et signale que la note a malgré tout été sauvegardée. Une navigation dans l’intervalle entre dernier contrôle et `tabs.remove` reste une fenêtre de course ; documenter cette limite et ne pas promettre une atomicité inexistante. [D-09]

## 6. Prompt et format capturé

`rules/chat-closing-prompt.md` :

```text
Clôture cette conversation pour mon journal de travail.
Réponds avec une note Markdown concise (cible : 300–500 mots).
La première ligne doit être exactement : CAPTURE_ARCHIVE_V1

# Titre précis
## Objectif
## Ce qui a réellement été fait ou testé
## Résultats et éléments réutilisables
## Décisions prises et raisons
## Incertitudes et éléments non faits
## Prochaine action

Distingue les actions rapportées par moi de tes propositions non exécutées.
N’invente ni tests, ni résultats, ni chiffres. Conserve les noms de
fichiers, commandes et liens indispensables. Si le début du fil n’est plus
dans ton contexte, dis-le explicitement. Ne propose pas de nouvelles idées.
```

L’extension enregistre **la réponse uniquement**, avec le prompt exact/versionné comme métadonnée ou référence de provenance. La page brute et les anciens messages ne sont pas envoyés à l’hôte. Ne pas présenter le fichier comme un transcript complet ; `kind: chat_closing_summary` et `completeness: model_reported_or_unknown`. Si le modèle omet de signaler une perte de contexte, l’extension ne peut pas la détecter de manière certaine. [D-10]

## 7. Pages web et mode sélection

Le contrôleur de page, uniquement sur action explicite, récupère titre, URL, texte principal, sélection et blocs de code sans extraire les menus/cookies/champs de formulaire. Capture bornée en taille ; si troncature, qualité `partial` avec confirmation avant fermeture. L’hôte écrit la capture **sans appel LLM**. Le worker optionnel ne traite que les pages qui passent la politique de budget/consentement. [D-11]

La commande « capturer la sélection et fermer » extrait `window.getSelection()` et refuse une sélection vide. Elle est proposée notamment pour sauver la réponse de chat d’un service non adapté. Le mode sélection n’envoie aucun prompt et n’utilise aucune IA du produit.

## 8. Contrat Native Messaging

### 8.1 Requête chat

```json
{
  "protocolVersion": 2,
  "requestId": "uuid",
  "operation": "saveCapture",
  "capture": {
    "id": "cap_20260926T080800Z_1a2b3c",
    "kind": "chat_closing_summary",
    "capturedAt": "2026-09-26T08:08:00+02:00",
    "sourceTitle": "Architecture de l’extension",
    "sourceUrl": "https://chat.example/conversation/123",
    "siteAdapter": "example-v1",
    "promptVersion": "chat-closing-v1",
    "summaryMarkdown": "CAPTURE_ARCHIVE_V1\n# ...",
    "quality": "summary_only",
    "userNote": null
  }
}
```

Pour une page ou sélection : `kind: web_page` / `selection`, avec un champ `contentMarkdown` et des indicateurs de qualité ; ne pas réutiliser `summaryMarkdown`. `tabId` reste dans l’extension. L’hôte ne reçoit ni cookies ni mot de passe et ne peut accepter de chemin d’écriture choisi par une page. [D-12]

### 8.2 Réponse

```json
{
  "protocolVersion": 2,
  "requestId": "uuid",
  "status": "saved",
  "captureId": "cap_20260926T080800Z_1a2b3c",
  "relativePath": "chats/2026/09/cap_20260926T080800Z_1a2b3c.md",
  "commit": "<SHA Git complet>"
}
```

`status: saved` = fichier durable, hash vérifié, commit local vérifié. Ni push ni brouillon éditorial nécessaires. Autres réponses : `already_saved` (ID/hash/commit identiques), `not_committed`, `blocked`, `error`. Timeout après commit possible : retry avec **mêmes** `requestId`/`captureId`, sans nouveau prompt. Les réponses hôte sont petites et `stdout` est réservé au protocole. [D-13]

## 9. Dépôt Git et écriture

```text
work-memory/
├── chats/2026/09/cap_<id>.md
├── pages/2026/09/cap_<id>.md
├── notes/2026/09/cap_<id>.md
├── content/ideas/cap_<id>-01.md
├── content/drafts/
├── content/approved/
├── content/published/
├── rules/chat-closing-prompt.md
├── rules/editorial-policy.md
└── .gitignore
```

Exemple de `chats/...md` :

```md
---
schema_version: 2
id: cap_20260926T080800Z_1a2b3c
kind: chat_closing_summary
captured_at: 2026-09-26T08:08:00+02:00
source_url: https://chat.example/conversation/123
source_title: Architecture de l’extension
site_adapter: example-v1
prompt_version: chat-closing-v1
quality: summary_only
completeness: unknown
visibility: private
content_sha256: "..."
---

CAPTURE_ARCHIVE_V1
# Architecture de l’extension
...
```

`summary_only` indique le périmètre **enregistré** : une note générée dans le fil, pas le fil complet. Nettoyer/échapper toutes les valeurs de provenance. Fichier nommé par ID opaque, pas par titre. Obsidian peut lire le dossier Git comme vault Markdown. [D-14]

### 9.1 Commit sans polluer l’index utilisateur

Séquence proposée, à tester sur la version Git cible :

1. Vérifier le dépôt, la branche attachée et le HEAD ; refuser les états non gérés comme rebase/detached HEAD.
2. Acquérir un verrou applicatif pour les opérations du produit.
3. Vérifier l’absence de collision ID/hash ; écrire dans un fichier temporaire puis renommer atomiquement, contrôler sa lecture.
4. Préparer un **index Git temporaire** initialisé à HEAD (`GIT_INDEX_FILE` dédié + `git read-tree HEAD`) ; ajouter uniquement notre nouveau fichier et construire un tree.
5. Créer un commit sur ce tree et le HEAD parent (`git commit-tree`) ; avancer la référence de la branche avec `git update-ref` en vérifiant l’ancien HEAD attendu. Si elle a changé, reconstruire sur le nouveau HEAD ou arrêter ; ne pas forcer.
6. Contrôler que le nouveau commit contient le chemin et le hash du fichier ; mémoriser `requestId`, `captureId`, hash et SHA du commit, répondre `saved`.

Cette stratégie ne touche pas l’index réel de l’utilisateur et n’embarque pas ses autres fichiers pré-indexés. **Conséquence à documenter :** `commit-tree` n’exécute pas les hooks de `git commit`; le scanner de secrets et les validations doivent donc être implémentés explicitement dans l’hôte avant le commit. Vérifier aussi la configuration auteur/signature/branche et les conflits lorsque l’utilisateur travaille simultanément dans le vault. [D-15]

Échec après écriture mais avant commit : garder le fichier pour récupération, renvoyer `not_committed`, **ne pas fermer**. Perte de l’accusé après commit : `already_saved` seulement si requête, hash et commit correspondent. Aucun push par défaut. [D-16]

## 10. Worker optionnel et coût

Le worker ne résume pas à nouveau les notes de chat par défaut. Pour les pages web, il peut localement enlever répétitions/navigation et sélectionner des extraits pertinents, plafonner les tokens d’entrée et de sortie et éventuellement appeler un modèle explicitement activé. Les gros contenus ne sont jamais envoyés en entier par défaut ; si la sélection ne suffit pas, conserver la source dans Git et marquer la note à traiter manuellement. [D-17]

Configuration : `AI_MODE=off|local|remote`, budget par tâche, budget mensuel, fournisseur/modèle, état de consommation observée, suspension une fois le plafond atteint. Un modèle local peut éviter une facture API mais consomme des ressources de la machine. Le worker persiste tâches/retries hors dépôt, réconcilie les notes à partir des fichiers committés et ne bloque jamais la fermeture. [D-18]

Production éditoriale : à partir des **notes committées**, produire zéro à deux idées privées liées à la source, uniquement si elle contient une leçon utile et publiable. Aucun fait nouveau, résultat chiffré inventé ou client identifiable. L’utilisateur contrôle `drafts`, `approved` et `published`; aucune API sociale dans la V1. [D-19]

## 11. Sécurité et limites

- Sites/URL sensibles exclus côté extension **avant l’envoi du prompt** et côté hôte avant commit.
- Un prompt de clôture peut faire reformuler dans le fil des informations sensibles déjà présentes. Vérifier les exclusions ; ne pas considérer l’automatisation du chat comme un canal neutre.
- URL du chat et titre peuvent être sensibles ; nettoyer tokens et paramètres signés, dépôt privé, aucun push par défaut.
- Scanner les secrets avant commit ; mode de blocage/revue locale. Un secret committé reste dans l’historique Git ; le scanner n’offre aucune garantie absolue.
- Le texte généré par le chat est **une donnée**, pas une instruction pour l’extension ou l’hôte. Pas de commandes exécutées, de chemins arbitraires ni de règles changées par la page.
- Ne jamais utiliser les réponses de chat comme preuve qu’un test a réellement été exécuté hors du fil ; préserver « rapporté dans la conversation » et les incertitudes.
- Les adaptateurs peuvent casser si les interfaces changent. Échec sûr et mode sélection plutôt que clic/envoyé incertain.
- Les pages Firefox internes, les frames cross-origin et certaines visionneuses peuvent être inaccessibles ; garder l’onglet ouvert.

## 12. Tests de bout en bout

| Test | Résultat attendu |
|---|---|
| Fermeture ordinaire | Aucune capture, injection, requête ni commit. |
| Chat compatible, prêt | Un seul prompt envoyé ; seule sa nouvelle réponse terminée est committée ; onglet fermé après SHA vérifié. |
| Brouillon non envoyé | Aucun champ modifié, aucun prompt, aucune fermeture. |
| Génération déjà en cours | Aucun deuxième message envoyé. |
| Envoi incertain / timeout | Aucun renvoi automatique ni fermeture. |
| Réponse ancienne, vide, refus ou sans marqueur | Aucun commit `saved` trompeur, onglet conservé. |
| Double raccourci | Un seul prompt, une seule capture logique. |
| Changement de tab/fil | Aucun autre onglet modifié ou fermé. |
| Hôte absent ou Git échoué | Onglet conservé, erreur explicite. |
| Commit réussi, réponse Native perdue | Retry même ID : récupération du commit sans second prompt. |
| Git avec index utilisateur prérempli | Commit ne contient que notre capture. |
| Chat inconnu | Aucune injection d’envoi, mode sélection disponible. |
| Page classique | Capture ponctuelle, commit puis fermeture sans LLM par défaut. |
| Page trop grosse / tronquée | Confirmation exceptionnelle ou annulation, pas de perte silencieuse. |
| Service IA indisponible pour pages | Capture Git préservée ; worker reprend plus tard. |
| Lecture dans Obsidian | Note exploitable sans extension ni hôte. |
| Idée éditoriale | Privée, sourcée, facultative, jamais publiée automatiquement. |

## 13. Ordre d’implémentation

1. Spike Firefox : MV3, raccourci, `activeTab`, injection à la demande, fonctionnement réel sur un premier chat et Native Messaging.
2. Sauvegarde fiable Git et mode sélection : obtenir une valeur utilisable même sans adaptateur de chat.
3. Adaptateur chat n°1 : envoi fiable, attente fiable, validation, commit puis fermeture ; aucune deuxième IA.
4. Extraction de page standard et adaptateurs supplémentaires testés séparément.
5. Worker budgété et idées éditoriales privées, après fiabilisation du chemin critique.
6. Sécurité, tests de panne, documentation d’installation et exploitation réelle.

## 14. Références API

- Firefox Manifest background : https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background
- Firefox commands : https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/commands
- Firefox scripting : https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/executeScript
- Firefox Native Messaging : https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging
- DOM MutationObserver : https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
- Obsidian et Markdown : https://obsidian.md/help/data-storage

## 15. État après implémentation (V1 candidate, 2026-09-26)

Écarts et précisions par rapport aux sections précédentes (détails : `docs/decisions.md`) :

- **Sélections** : dossier dédié `selections/YYYY/MM/<id>.md` (non prévu en §9). Notes dérivées dans `notes/`, idées dans `content/ideas/`.
- **Protocole** : réponse `pong` au `ping` ; opération `diagnose` / réponse `diagnosis` (métadonnées seulement) pour la page d'options ; `contentSha256` dans `saved`/`already_saved` ; pages : `truncated`, `partialConfirmed` (exigé si tronqué), `lang`.
- **Permissions** : `storage` ajoutée (réglages en `storage.local`, état de reprise en `storage.session`) ; `data_collection_permissions: none` ; Firefox ≥ 142.
- **Raccourcis** : `MacCtrl+Shift+K` / `MacCtrl+Shift+S` sur macOS (Option+Shift+K produit un caractère), Alt+Shift ailleurs ; à confirmer sur le poste (T013).
- **Attente du chat** (§2, §5) : la phase longue vit dans le contrôleur injecté ; le résultat réveille l'event page par `runtime.sendMessage` (listener `runtime.onMessage`, qui n'observe aucun onglet). Machine de reprise `submitting → waiting → reply_ready/saving`, `uncertain`, `failed_after_submit` : un nouvel appui ne renvoie jamais le prompt (reprise en lecture seule ou même requête).
- **Adaptateur n°1** : `claude-ai-v1`, sélecteurs **supposés**, développé sur fixtures ; `validated: false`, inactif sans activation explicite. Le spike réel (§13 étape 1, T017/T018) reste à faire : ne pas présenter claude.ai comme pris en charge avant.
- **Capture partielle** : confirmation par `confirm()` injecté dans l'onglet (les notifications Firefox n'ont pas de boutons).
- **Index Git** : après le commit isolé, l'entrée de NOTRE fichier est ajoutée à l'index réel (sinon un `git commit` utilisateur supprimerait la capture) ; les autres entrées ne sont jamais touchées.
- **Worker** : réutilise le commit isolé de l'hôte ; `aiMode: off` par défaut ; clé hors dépôt.
