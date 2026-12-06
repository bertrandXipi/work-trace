# Changelog

Format inspiré de Keep a Changelog. Versions : `protocolVersion` (Native Messaging) et `schema_version` (front matter) évoluent indépendamment de la version des paquets.

## [1.0.0] — 2026-09-26 — V1

Validée par Bertrand dans le vrai Firefox Developer Edition 157 : sélection et page (raccourcis et bouton) enregistrées dans Git sur des sites réels, lecture dans Obsidian. Le mode chat (`claude-ai-v1`) reste **non validé et inactif par défaut** ; l'essai de plusieurs jours (T127) est à faire en usage réel.

### Corrigé après essai réel
- Scripts injectés compatibles Xray (itérateurs de `URLSearchParams`/`NodeList` refusés dans Firefox) : les captures échouaient sur toute page avec lien ou paramètre d'URL.
- Bouton épinglé dans la barre d'outils ; message explicite pour les pages non capturables ; journal « Dernières opérations » dans les options.
- Chemin de node stable à l'installation ; raccourci de sélection macOS par défaut Ctrl+Shift+Q (Ctrl+Shift+S pris par les outils de capture d'écran).
- `npm run test:firefox` : test de bout en bout dans le vrai Firefox (Marionette), refuse de tourner si Firefox est ouvert.

## [0.9.0-rc] — 2026-09-26 — V1 candidate

Gel en 1.0.0 seulement après `docs/human-validation.md` (vrai Firefox, vrai claude.ai, Obsidian, essai de plusieurs jours).

### Ajouté — sprint s7
- Page d'options (hôte/dépôt via diagnostic, adaptateurs et activation explicite, exclusions, délais chat, pages partielles, hôte natif, état du worker, copie du prompt de clôture) ; opération native `diagnose`.
- `npm run audit:extension` ; tests de données hostiles, de lisibilité des notes, d'arrêts brutaux à chaque étape.
- `scripts/install-macos.sh`, `scripts/uninstall-macos.sh` (testés en HOME temporaire ; le vault n'est jamais supprimé).
- Documentation : install, behavior, cost, limitations, incidents, recovery, acceptance, human-validation, trial-protocol, maintenance ; section « État après implémentation » dans design.md.

### Limites connues
Voir `docs/limitations.md` (adaptateur claude.ai non validé, DOM changeant, contexte perdu par le modèle, pages non injectables, course avant fermeture).

## [Non publié — historique des sprints]

### Ajouté — sprint s6 (2026-09-26)
- `@work-trace/worker` : `process-pending` / `status`, `aiMode: off` par défaut, fournisseurs `local` (commande sans shell) et `remote` (API Anthropic Messages, clé hors dépôt), état durable hors vault et réconciliation depuis le dépôt, sélection extractive locale bornée, budgets par tâche et mensuels (tokens, dollars) sur usage réel, notes dérivées (constats/inférences/limites) et 0–2 idées privées en commits isolés séparés.
- `host` : API interne `@work-trace/host/lib` réutilisée par le worker ; `init-vault` installe `rules/editorial-policy.md`.
- `rules/editorial-policy.md`, `config/worker.example.json`, `docs/worker.md` ; tests avec faux serveur HTTP local.

### Ajouté — sprint s4 (2026-09-26)
- Mode chat : interface `ChatAdapter`, catalogue et registre conservateurs (adaptateur non validé inactif sans activation explicite), adaptateur `claude-ai-v1` (sélecteurs supposés, non validé sur l'interface réelle), contrôleur injecté (précontrôles, envoi unique, identification du message, attente MutationObserver + stabilité + timeout, extraction et validation locale), résultat par `runtime.sendMessage`, état de reprise en `storage.session` (même requête ou reprise en lecture seule, jamais de second prompt), mesures sans contenu.
- Fixtures claude.ai fictives, simulateur de streaming, tests contrôleur, intégration background et chat → hôte réel ; `docs/adapter-claude-ai.md`.

### Ajouté — sprint s5 (2026-09-26)
- Mode page : routage (chat connu sans adaptateur → `UNSUPPORTED_SITE` ; page ordinaire → extraction), extracteur de page injecté ponctuellement (heuristique locale de contenu principal, Markdown inerte partagé avec la sélection : tableaux, code, liens épurés, images → alt), limite de taille avec troncature propre et confirmation explicite (`confirm()` dans l'onglet ou politique `refuse`), capture `web_page` sans LLM.
- `shared` : `KNOWN_CHAT_SITES` / `knownChatSite` ; le schéma exige `partialConfirmed` pour toute page tronquée.
- Fixtures de pages, tests extracteur, background, bundle construit et intégration extracteur → hôte réel ; `docs/pages.md`.

### Ajouté — sprint s2 (2026-09-26)
- `@work-trace/host` : hôte Native Messaging `work_trace_host` (framing stdio, `ping`, `saveCapture`), configuration hors dépôt, `init-vault`, `install-manifest` (macOS, dossier cible surchargeable), validation stricte, rendu Markdown + YAML échappé, scanner de secrets, écriture atomique, verrou, commit isolé (index temporaire + `commit-tree` + `update-ref` avec ancien HEAD) vérifié, reçus idempotents.
- Tests sur dépôts temporaires (index utilisateur prérempli, HEAD concurrent, pannes, symlinks, secrets, exclusions, absence de remote) et e2e sur le binaire réel.
- `docs/host.md`.

### Ajouté — sprint s3 (2026-09-26)
- `@work-trace/extension` : manifest MV3 Firefox (event page, permissions minimales, deux commandes), `captureAndClose` unique, cible figée, verrou par onglet, précontrôles d'injection et d'exclusion, extracteur de sélection injecté ponctuellement, client natif avec retry idempotent, garde de fermeture, notifications sans contenu.
- Tests avec faux `browser` : invariants T061/T062, double appui, hôte absent/timeout/réponses invalides, reprise, pages non injectables, exclusions, garde de fermeture ; tests statiques du manifest et des bundles.
- `docs/extension.md`.

### Ajouté — sprint s1 (2026-09-26)
- Monorepo npm workspaces (`shared`, `extension`, `host`, `worker`), TypeScript strict, vitest, ESLint, esbuild ; scripts `typecheck`, `test`, `build`, `lint`.
- `@work-trace/shared` : protocole Native Messaging v2 (requêtes `saveCapture`/`ping`, réponses `saved`, `already_saved`, `not_committed`, `blocked`, `error`, `pong`) avec validateurs stricts ; codes d'erreur stables ; limites et délais ; politique d'exclusion `isExcluded` ; nettoyage d'URL ; identifiants `captureId`/`requestId` ; configuration locale ; prompt de clôture `chat-closing-v1` embarqué ; validation locale des notes de clôture.
- `rules/chat-closing-prompt.md` (version `chat-closing-v1`, marqueur `CAPTURE_ARCHIVE_V1`).
- Corpus de fixtures anonymisé (`tests/fixtures/`), exemples `config/*.example.json`.
- Documentation : `docs/environment.md`, `docs/decisions.md`.
