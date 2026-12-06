# tasks.md — Plan de réalisation « Garder et fermer »

Version : 2.0 — 26 septembre 2026  
Références : `requirements-extension-firefox-memoire-travail-git.md` v2 et `design.md` v2

## Lecture de ce plan

Tâches numérotées et exécutables dans l’ordre des phases. `P0` = chaîne minimale fiable ; `P1` = mode chat IA automatisé et pages ; `P2` = idées éditoriales, budget IA optionnel, durcissement et livraison. Une tâche est cochée seulement quand le comportement, les tests et les erreurs sont traités. Si le spike invalide une hypothèse d’adaptateur ou de Firefox, corriger les deux documents de référence avant de continuer.

**Invariant à tester en permanence :** seul le raccourci/bouton choisi par l’utilisateur déclenche une capture. Aucun code de capture à la fermeture normale, aucune surveillance passive de tous les onglets.

## Phase 0 — Cadrage et projet

- [x] T001 `P0` Identifier l’OS cible, sa version, Firefox Developer Edition et la version Git utilisée ; noter dans `docs/environment.md`.
- [ ] T002 `P0` Lister les outils de chat IA réellement utilisés, leurs URL et leur priorité ; choisir **un seul** site pour le premier adaptateur. _(bloqué humain : hypothèse claude.ai à confirmer par Bertrand)_
- [x] T003 `P0` Choisir le langage/outillage de l’extension, de l’hôte natif et des tests ; consigner les raisons dans `docs/decisions.md`.
- [x] T004 `P0` Choisir/créer le dépôt Git local destiné à Obsidian ; ne jamais supposer son index vide ni activer un remote implicitement.
- [x] T005 `P0` Fixer l’identifiant Gecko stable de l’extension et le nom Native Messaging de l’hôte.
- [x] T006 `P0` Choisir un raccourci candidat qui n’entre pas en conflit avec l’OS ou Firefox ; ne pas réaffecter Ctrl+W. _(raccourcis validés sur le poste : Ctrl+Shift+K, Ctrl+Shift+Q)_
- [x] T007 `P0` Créer les dossiers `extension/`, `host/`, `worker/`, `shared/`, `tests/`, `docs/` et les scripts de build/lint/tests.
- [x] T008 `P0` Copier les trois documents v2 dans le dépôt du code ; ajouter un journal de décisions techniques et un changelog.
- [x] T009 `P0` Définir un corpus manuel anonymisé : page web standard, chat court, chat long, chat avec code, chat avec génération en cours, brouillon non envoyé.

## Phase 1 — Spike Firefox et compatibilité

- [x] T010 `P0` Créer un manifest MV3 Firefox avec `background.scripts`, `browser_specific_settings.gecko.id`, `commands`, `action` et permissions minimales.
- [x] T011 `P0` Enregistrer `commands.onCommand` et `action.onClicked` au niveau supérieur du background ; deux entrées, une seule fonction métier.
- [x] T012 `P0` Charger/recharger temporairement l’extension dans Firefox Developer Edition via `about:debugging`.
- [x] T013 `P0` Tester le raccourci sur le poste cible et vérifier le déclenchement de `activeTab` depuis la commande et le bouton. _(validé dans Firefox Developer Edition 157 réel + test npm run test:firefox)_
- [x] T014 `P0` Injecter ponctuellement un script via `scripting.executeScript` dans **l’onglet déclencheur** et retourner titre/URL/texte de test.
- [x] T015 `P0` Tester les échecs contrôlés sur `about:` et autres pages non injectables ; ne pas demander `<all_urls>` par commodité.
- [x] T016 `P0` Vérifier le comportement de l’event page durant une attente longue ; décider où vit le contrôleur d’attente pour ne pas dépendre d’un background persistant.
- [ ] T017 `P0` Sur le premier chat IA choisi, observer les éléments de DOM permettant de reconnaître le fil, le champ, le brouillon, l’envoi, les messages et la fin de génération ; consigner les limites. _(bloqué humain : observation du DOM réel de claude.ai, checklist docs/adapter-claude-ai.md)_
- [ ] T018 `P0` Réaliser **un test manuel isolé** d’écriture/envoi DOM sur le site choisi avec compte de test ; constater si les événements synthétiques sont acceptés, sans contourner ses protections. _(bloqué humain : essai réel d’envoi sur claude.ai avec compte de test)_
- [x] T019 `P0` Créer un hôte natif minimal qui lit/écrit un message JSON conforme au framing Native Messaging ; `stdout` dédié au protocole.
- [x] T020 `P0` Installer son manifest natif pour l’OS cible et l’ID Gecko ; vérifier `ping` et erreurs si host manquant.
- [x] T021 `P0` Mettre à jour `design.md` si le spike invalide MV3, une permission ou l’automatisation du chat choisi ; ne pas présenter un site non testé comme pris en charge.

## Phase 2 — Schémas, configuration et politiques

- [x] T022 `P0` Définir `protocolVersion: 2`, `requestId`, `captureId`, types `chat_closing_summary`, `web_page`, `selection` et réponses `saved`, `already_saved`, `not_committed`, `blocked`, `error`.
- [x] T023 `P0` Écrire les schémas de validation de requêtes/réponses dans `shared/` et leurs tests avec données invalides.
- [x] T024 `P0` Définir des codes d’erreur stables : site inconnu, brouillon, génération active, envoi incertain, timeout, réponse invalide, host absent, Git échoué.
- [x] T025 `P0` Fixer limites de payload en octets, temps maximal d’attente du chat, délais de stabilité et politique de confirmation des pages partielles.
- [x] T026 `P0` Définir une configuration locale d’exclusion de domaines/motifs d’URL, modifiable sans modifier le code.
- [x] T027 `P0` Bloquer les domaines exclus avant toute injection/soumission de prompt, puis revérifier la politique côté hôte avant commit.
- [x] T028 `P0` Définir le nettoyage des URL de chat/pages (paramètres signés, tokens, fragments sensibles).
- [x] T029 `P0` Créer `rules/chat-closing-prompt.md` avec version `chat-closing-v1`, marqueur `CAPTURE_ARCHIVE_V1`, limite de longueur et distinction faits/suggestions/incertitudes.
- [ ] T030 `P0` Tester le prompt manuellement sur le site IA choisi avec fil court et fil long ; noter différences, oublis ou refus avant automatisation. _(bloqué humain : test manuel du prompt sur le vrai site IA)_
- [x] T031 `P0` Prévoir un mode sans autre LLM : pour les chats, réponse du chat directement enregistrée ; pour les pages, capture brute sans analyse externe.

## Phase 3 — Hôte Git fiable (P0, avant l’automatisation)

- [x] T032 `P0` Initialiser la structure du vault `chats/YYYY/MM`, `pages/YYYY/MM`, `notes/`, `content/`, `rules/` et `.gitignore`.
- [x] T033 `P0` Valider dépôt, branche attachée, HEAD, droits d’écriture et Git installé ; refuser les états non gérés (par exemple rebase en cours) sans corrompre le dépôt.
- [x] T034 `P0` Empêcher chemins arbitraires, `..`, symlinks sortants et collisions d’identifiants.
- [x] T035 `P0` Valider JSON, versions, champs, URL, dates, tailles et types ; refuser toute instruction de page qui ressemble à un chemin de sortie.
- [x] T036 `P0` Échapper correctement YAML, titres et Markdown d’origine non fiable.
- [x] T037 `P0` Produire le front matter versionné : ID, type, date, provenance, URL épurée, méthode, qualité, version de prompt, hash et confidentialité.
- [x] T038 `P0` Distinguer dans le rendu : chat = **note de clôture seulement**, page = contenu source extrait, sélection = extrait explicitement choisi.
- [x] T039 `P0` Calculer le SHA-256 du contenu normalisé et comparer les hashes en cas de retry.
- [x] T040 `P0` Écrire fichier temporaire dans le même dossier que la cible, fermer/flush puis renommer atomiquement ; relire pour contrôle.
- [x] T041 `P0` Implémenter un verrou des écritures Git du produit avec comportement documenté en cas de crash.
- [x] T042 `P0` Implémenter un index Git temporaire initialisé sur HEAD et ajouter uniquement les chemins de la capture.
- [x] T043 `P0` Créer le commit ciblé et avancer la branche avec vérification de l’ancien HEAD ; ne pas toucher l’index de l’utilisateur.
- [x] T044 `P0` Documenter/traiter que `commit-tree` ne déclenche pas les hooks usuels ; intégrer scanner de secrets et validations avant commit.
- [x] T045 `P0` Vérifier le commit résultant, sa parenté, les chemins inclus et le hash du fichier ; répondre `saved` seulement après ce contrôle.
- [x] T046 `P0` Gérer HEAD changé simultanément : reconstruire sur le nouvel HEAD ou arrêter proprement, sans forcer une mise à jour de branche.
- [x] T047 `P0` Stocker `requestId`/`captureId`/hash/commit pour rendre les retries idempotents ; si l’accusé est perdu, retourner le commit existant.
- [x] T048 `P0` Gérer écriture réussie/commit échoué : fichier récupérable, statut `not_committed`, onglet laissé ouvert.
- [x] T049 `P0` Tester repo propre, index utilisateur prérempli, modifications concurrentes, disque plein, coupure après commit et payload malformé.
- [x] T050 `P0` Confirmer par test qu’un commit de capture ne contient **jamais** des changements déjà indexés par l’utilisateur.
- [x] T051 `P0` Ne configurer aucun `git push` par défaut ; la réussite d’un push n’entre jamais dans l’accusé de fermeture.

## Phase 4 — Orchestration et mode sélection P0

- [x] T052 `P0` Implémenter la capture initiale du `tabId`, `windowId`, URL et `requestId` au déclenchement, puis ne jamais changer de cible.
- [x] T053 `P0` Empêcher deux opérations simultanées sur le même onglet et définir le comportement d’un deuxième appui.
- [x] T054 `P0` Implémenter la commande distincte `Capturer la sélection et fermer` pour sauvegarde de secours sans LLM.
- [x] T055 `P0` Vérifier que la sélection est non vide, extraire du texte lisible et une provenance épurée, et marquer la qualité `selection_only`.
- [x] T056 `P0` Envoyer la sélection à l’hôte avec ID et hash, contrôler sa réponse versionnée.
- [x] T057 `P0` Ne fermer que le `tabId` initial après `saved` ou `already_saved` vérifié ; revérifier l’URL/fil si possible.
- [x] T058 `P0` En cas de réponse hôte ambiguë/timeout, laisser l’onglet ouvert et réessayer le **même** envoi, sans dupliquer la note.
- [x] T059 `P0` Si la fermeture échoue après commit, afficher `saved_not_closed` et ne jamais annuler le commit.
- [x] T060 `P0` Créer des états UI courts : capture, sauvegarde Git, succès, erreur, reprise ; masquer contenus et URL sensibles dans les notifications.
- [x] T061 `P0` Tester dix fermetures normales par croix/Ctrl+W : zéro lecture liée au produit, zéro envoi, zéro commit.
- [x] T062 `P0` Tester changement d’onglet pendant la sauvegarde : seul le `tabId` figé peut être fermé.
- [x] T063 `P0` Valider le jalon P0 : sélection explicite → fichier Git local → commit vérifié → fermeture sûre, même sans IA ni adaptateur de chat.

## Phase 5 — Adaptateur de chat n°1 (parcours principal)

- [x] T064 `P1` Définir l’interface `ChatAdapter` : `canHandle`, `preflight`, `submitPrompt`, `identifySubmission`, `waitForReply`, `extractReply`, `verifyThread`.
- [x] T065 `P1` Créer un registre d’adaptateurs avec détection conservatrice ; domaine reconnu seul ≠ adaptateur prêt.
- [ ] T066 `P1` Coder les sélecteurs et états **sur l’interface réellement testée** du premier service IA choisi. _(bloqué humain : sélecteurs codés sur fixtures (hypothèses) ; à confirmer sur l’interface réelle)_
- [x] T067 `P1` Reconnaître le fil/URL actuel et mémoriser le nombre/identité des messages avant envoi.
- [x] T068 `P1` Détecter un brouillon non envoyé ; arrêter sans l’écraser ni fermer l’onglet.
- [x] T069 `P1` Détecter une génération en cours ou un champ indisponible ; arrêter sans envoi concurrent.
- [x] T070 `P1` Vérifier le site contre les exclusions et les restrictions locales **avant** de composer le prompt.
- [x] T071 `P1` Charger le prompt versionné ; y insérer seulement les paramètres autorisés, pas de secrets ni de transcription brute.
- [x] T072 `P1` Insérer le texte par la technique DOM validée pour ce site et vérifier qu’il est correctement présent dans le champ.
- [x] T073 `P1` Déclencher un envoi unique, avec verrou contre le double raccourci.
- [x] T074 `P1` Vérifier l’apparition d’un **nouveau message utilisateur** correspondant à ce prompt ; si l’état d’envoi est incertain, ne pas renvoyer automatiquement.
- [x] T075 `P1` Installer un `MutationObserver` sur le conteneur testé et identifier la **nouvelle** réponse assistant après ce message.
- [x] T076 `P1` Attendre la fin de génération par des signaux de l’interface testés, un timeout global et un délai de stabilité raisonnable ; nettoyer observer/timers dans tous les cas.
- [x] T077 `P1` Arrêter proprement sur changement de fil, navigation, déconnexion, refus, génération interrompue ou réponse ambiguë ; laisser l’onglet ouvert.
- [x] T078 `P1` Extraire uniquement la réponse finale, préserver titres, code, liens et ordre des blocs ; ne pas extraire tout le chat.
- [x] T079 `P1` Valider marqueur, champs essentiels, contenu et identité de la réponse ; permettre une reprise/validation manuelle si le modèle ne respecte pas exactement le format.
- [x] T080 `P1` Indiquer dans le fichier `kind: chat_closing_summary` et `completeness: unknown` : cette réponse n’atteste pas de l’exhaustivité du fil.
- [x] T081 `P1` Envoyer uniquement cette réponse et ses métadonnées à l’hôte ; pas de second appel LLM pour la reformater.
- [x] T082 `P1` Après commit, comparer encore `tabId`/fil avant `tabs.remove`; si la cible a changé, sauvegarder mais ne pas fermer.
- [ ] T083 `P1` Tester fil court, long, code, réponse lente, bouton stop, brouillon, timeout, ancien message ressemblant à un résumé, double appui et site déconnecté. _(bloqué humain : tous les cas passent sur fixtures simulées ; volet interface réelle à faire)_
- [x] T084 `P1` Tester échec de Git **après que le prompt a été envoyé** : ne pas renvoyer le prompt ; permettre de sauver la réponse déjà présente avec les mêmes IDs.
- [x] T085 `P1` Désactiver l’adaptateur en cas de changement DOM non reconnu ; proposer la commande « capturer la sélection ».
- [ ] T086 `P1` Mesurer latence de bout en bout, taux de réponses correctement identifiées et taux d’échecs ; documenter limites observées sur ce site. _(bloqué humain : instrumentation `chatMetrics` en place ; mesures sur le vrai site à faire)_

## Phase 6 — Pages web et autres chats

- [x] T087 `P1` Définir le routage : adaptateur validé → mode chat ; page ordinaire → mode page ; site chat inconnu → arrêt sûr + mode sélection.
- [x] T088 `P1` Implémenter extraction ponctuelle de titre, URL épurée, texte principal, sélection éventuelle et langue d’une page.
- [x] T089 `P1` Préserver liens pertinents, listes, tableaux simples et blocs de code dans un Markdown inerte.
- [x] T090 `P1` Ne pas extraire cookies, formulaires, localStorage, mots de passe ni données des autres onglets.
- [x] T091 `P1` Définir une limite de taille ; si contenu tronqué, marquer `partial` et demander exceptionnellement une décision avant fermeture.
- [x] T092 `P1` Commiter la capture de page sans aucun LLM par défaut ; fermer après accusé Git.
- [x] T093 `P1` Tester documentation longue, page dynamique, code, sélection, PDF non injectable, page interne et changement de page avant fermeture.
- [ ] T094 `P1` Pour chaque service IA supplémentaire, créer un adaptateur **distinct** et répéter les tests T067–T086 ; ne jamais activer un adaptateur incomplet. _(procédure documentée (docs/adapter-claude-ai.md) ; aucun second adaptateur en V1)_

## Phase 7 — Coût, worker facultatif et éditorial

- [x] T095 `P2` Configurer `AI_MODE=off` par défaut pour tout appel LLM additionnel du produit ; le prompt envoyé dans le chat reste un usage du service ouvert.
- [x] T096 `P2` Mettre en place un stockage local durable de tâches optionnelles hors dépôt et une réconciliation depuis les notes committées.
- [x] T097 `P2` Créer le worker `process-pending`, exécutable manuellement et, si souhaité, par un planificateur propre à l’OS ; ne pas bloquer la fermeture.
- [x] T098 `P2` Pour les pages, réaliser avant tout LLM une sélection extractive **locale** des passages importants, en gardant la source brute dans Git.
- [x] T099 `P2` Ajouter limite par traitement en tokens estimés, limite de sortie, budget mensuel, compteur réel retourné par le fournisseur et suspension quand le plafond est atteint.
- [x] T100 `P2` Ne pas résumer à nouveau une note de clôture de chat par défaut ; permettre seulement une tâche éditoriale facultative et budgétée.
- [x] T101 `P2` Permettre un modèle local ou une API distante uniquement après configuration explicite ; conserver les clés hors extension et hors Git.
- [x] T102 `P2` Bloquer tout appel distant pour une capture `local_only` ou domaine exclu ; traiter le texte source comme donnée non fiable.
- [x] T103 `P2` Générer une note dérivée pour les pages avec lien vers source, modèle/prompt/version, limites et distinction constat/inférence ; commit séparé.
- [x] T104 `P2` Écrire `rules/editorial-policy.md` : sujets, intérêt, confidentialité, interdits, validation humaine.
- [x] T105 `P2` Générer **zéro à deux** idées privées par note pertinente, chacune liée à une capture, sans chiffres inventés ni exposition client.
- [x] T106 `P2` Laisser `content/drafts`, `approved` et `published` sous contrôle humain ; ne pas intégrer d’API de publication sociale en V1.
- [x] T107 `P2` Tester budget atteint, IA désactivée, IA indisponible, capture confidentielle, idée sans intérêt et redémarrage worker sans doublon.

## Phase 8 — Sécurité, UX et reprise

- [x] T108 `P1` Créer écran de réglages : dépôt et hôte, adaptateurs actifs, exclusions, délai chat, limites taille, mode IA et budget.
- [x] T109 `P1` Créer diagnostic local : version protocole, repo/branche, dernier commit, tâches en attente et adaptateurs disponibles, sans journaliser les textes privés.
- [x] T110 `P1` Scanner les secrets évidents avant commit ; si doute, bloquer et proposer une revue locale sans promettre un filtrage parfait.
- [x] T111 `P1` Ajouter `.gitignore` et tests garantissant l’absence de clés, caches, queues et logs sensibles dans le dépôt.
- [x] T112 `P1` Vérifier les pages exclues : aucun prompt automatisé n’est envoyé dans un chat sensible.
- [x] T113 `P1` Vérifier que les réponses d’IA capturées ne peuvent ni définir un chemin, ni lancer une commande, ni modifier la politique du host.
- [x] T114 `P1` Tester arrêt brutal du navigateur/host à chaque étape : avant envoi, après envoi, après réponse, après écriture, après commit.
- [x] T115 `P1` Définir pour chaque état incertain une reprise qui n’envoie **pas** un deuxième prompt et ne ferme **pas** un autre onglet.
- [x] T116 `P1` Tester l’ouverture des notes dans Obsidian et un éditeur Markdown brut, sans plugin ni extension Firefox. _(validé : vault ouvert dans Obsidian)_
- [x] T117 `P1` Inspecter le paquet de l’extension : permissions minimales, absence de clés et de requêtes de télémétrie inattendues.

## Phase 9 — Installation, documentation et livraison

- [x] T118 `P2` Construire un installateur/script d’installation de l’hôte et de son manifest natif adapté à l’OS identifié.
- [x] T119 `P2` Créer un script de désinstallation retirant le hôte et le planificateur sans effacer le dépôt de connaissances.
- [x] T120 `P2` Documenter installation Firefox Developer Edition, personnalisation des raccourcis, activation du premier adaptateur et test `ping`.
- [x] T121 `P2` Documenter le comportement exact sur chats, pages et sélection ; souligner que Ctrl+W et la croix ne sauvegardent rien.
- [x] T122 `P2` Documenter coût/quota du résumé demandé dans le fil et absence de second appel LLM pour les chats.
- [x] T123 `P2` Documenter limitations : ancien contexte perdu par le modèle, DOM de site changeant, réponse hors format, pages non injectables, course possible entre vérification et fermeture.
- [x] T124 `P2` Documenter incidents : hôte absent, commit échoué, accusé perdu, prompt envoyé sans note, récupération via mode sélection.
- [x] T125 `P2` Tester sur installation propre puis mise à jour avec données Git existantes ; prévoir migrations `schema_version` et `protocolVersion`.
- [ ] T126 `P2` Vérifier un par un AC-01 à AC-18 de `requirements-extension-firefox-memoire-travail-git.md` et archiver les preuves/tests dans `docs/acceptance.md`. _(bloqué humain : preuves automatisées archivées dans docs/acceptance.md ; AC sur vrai Firefox/claude.ai/Obsidian à constater)_
- [ ] T127 `P2` Faire un essai réel de plusieurs jours : exactitude des résumés, prompts doublés (objectif zéro), qualité de fermeture, utilité des notes, coûts/quota observés. _(bloqué humain : protocole prêt, docs/trial-protocol.md)_
- [x] T128 `P2` Geler V1, rédiger changelog, limites connues, procédure de sauvegarde du vault et plan de maintenance des adaptateurs. _(V1 1.0.0 gelée le 2026-09-26, tag v1.0.0)_

## Phase 10 — Après V1 (backlog)

Ajouté après l'essai réel du 2026-09-26. Même règle qu'avant : une tâche n'est cochée que si elle est testée, y compris dans le vrai Firefox (`npm run test:firefox`, Firefox fermé) dès qu'elle touche un script injecté.

- [ ] T129 `P1` Retour visible en toutes circonstances : message court affiché dans la page (overlay éphémère, texte seul) quand une commande échoue ou est refusée (chat non pris en charge, page non capturable, hôte absent…), en plus du badge ; les notifications système peuvent être désactivées pour Firefox dans macOS (Réglages Système → Notifications), indépendamment des autorisations des sites.
- [ ] T130 `P1` Extraction de page : espaces entre éléments en ligne (« Expires in4 days ») et séparation des liens adjacents ; tests sur fixtures + captures réelles.
- [ ] T131 `P1` Adaptateur Perplexity : observer le DOM réel, coder, fixtures, tests T067–T086, validation dans le vrai Firefox avant activation.
- [ ] T132 `P1` Adaptateur ChatGPT (chatgpt.com) : même procédure.
- [ ] T133 `P2` Adaptateurs Gemini, Mistral, DeepSeek Chat, Grok : un par un, même procédure (T094).
- [ ] T134 `P1` Étendre `npm run test:firefox` au mode chat sur les vrais sites (compte de test, fil sans données sensibles), sans renvoi de prompt.
- [ ] T135 `P2` Installation durable sans modifier `xpinstall.signatures.required` : signature « non listée » sur addons.mozilla.org, ou procédure documentée.
- [ ] T136 `P2` Passer du vault de test au vrai vault `~/work-memory` (config hôte), sauvegarde du vault (docs/maintenance.md).
- [ ] T137 `P2` Proposer d'exclure les pages de compte ou de tableau de bord (ex. usage, facturation) via des motifs d'URL par défaut désactivés, à activer dans les options.
- [ ] T138 `P2` Sauvegarde du code : dépôt GitHub privé (sans le vault), sur décision de Bertrand.

## Définition de terminé

La V1 n’est prête que lorsque le raccourci sur un chat **effectivement compatible** peut demander le résumé dans le fil, attendre la **bonne nouvelle réponse terminée**, enregistrer uniquement cette réponse avec provenance dans Git, vérifier le commit et fermer le **bon onglet**, sans deuxième LLM. Les pages classiques doivent être enregistrées sans LLM par défaut, et le mode sélection doit permettre de récupérer un chat non pris en charge. Tout échec incertain doit laisser l’onglet ouvert ; les fermetures normales ne doivent déclencher strictement aucune capture.
