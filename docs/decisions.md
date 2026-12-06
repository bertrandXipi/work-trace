# Journal des décisions techniques

Journal **append-only** : on ajoute des entrées datées, on ne réécrit pas les anciennes (une décision remplacée est marquée « remplacée par … » dans une nouvelle entrée).

---

## 2026-09-26 — Sprint s1 (socle, cadrage, contrats partagés)

### D-STACK — Stack (décision orchestrateur, T003)
- Monorepo npm workspaces : `shared/`, `extension/`, `host/`, `worker/` ; `tests/` (fixtures, e2e) ; `docs/`.
- TypeScript strict partout (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ESM, `module/moduleResolution: NodeNext`.
- Hôte et worker : Node 24. Extension : bundle esbuild (IIFE, cible `firefox128`) pour MV3 `background.scripts`.
- Tests : vitest. Lint : ESLint 10 + typescript-eslint (`strict`), règle `no-warning-comments` (TODO/FIXME interdits), vérification d'épinglage exact des dépendances, vérification que le prompt embarqué est à jour.
- Raisons : un seul langage pour extension/hôte/contrats (types partagés sans duplication), Node déjà installé, pas de chaîne de compilation native.

### D-S1-01 — TypeScript 6.0.3 et non 7.x
TypeScript 7.0.2 est publié, mais `typescript-eslint` 8.70.1 exige `typescript <6.1.0`. On épingle **6.0.3** pour garder un lint typé cohérent. À revoir quand typescript-eslint supportera TS 7.

### D-S1-02 — Résolution de `@work-trace/shared` sans build préalable
`shared/package.json` expose une condition d'export `source` → `src/index.ts`, puis `types`/`default` → `dist/`.
- `npm run typecheck` (racine) utilise `customConditions: ["source"]` : tout le monorepo est vérifié depuis les sources.
- vitest : alias vers `shared/src/index.ts`.
- esbuild (extension) : `conditions: ['source']`, le bundle embarque les sources TS de shared.
- `host`/`worker` compilés par `tsc` consomment `shared/dist` (npm construit les workspaces dans l'ordre déclaré, `shared` en premier).

### D-S1-03 — Validateurs écrits à la main, sans zod
Aucune dépendance runtime. Validateurs **stricts** : toute clé inconnue est refusée (empêche une page d'imposer `relativePath`, commande, règle). Résultat typé `{ ok, value } | { ok, errors[] }`. Les erreurs ne recopient jamais les valeurs reçues (pas de fuite de contenu dans les logs).

### D-S1-04 — T002 : premier adaptateur cible = claude.ai (HYPOTHÈSE à confirmer par Bertrand)
Décision orchestrateur : adaptateur n°1 = **claude.ai** (identifiant d'adaptateur prévu `claude-ai-v1`), second candidat **chatgpt.com**. Hypothèse non validée par l'utilisateur ni par un spike DOM (T017/T018). Aucun site n'est présenté comme pris en charge tant que ses tests réels ne sont pas passés.

### D-S1-05 — T005 : identifiants
- Gecko ID : `garder-et-fermer@work-trace.local` (constante `GECKO_EXTENSION_ID`).
- Nom de l'hôte Native Messaging : `work_trace_host` (constante `NATIVE_HOST_NAME`).

### D-S1-06 — T006 : raccourcis candidats (macOS)
- `Alt+Shift+K` : garder et fermer ; `Alt+Shift+S` : capturer la sélection et fermer.
- Jamais Ctrl/Cmd+W. **À valider sur le poste réel (T013)** : absence de conflit avec macOS, Firefox et les dispositions clavier (Alt+Shift produit des caractères spéciaux sur clavier FR ; la commande WebExtension est prioritaire mais cela doit être constaté).

### D-S1-07 — Validation locale de la note de clôture : tolérances
`validateClosingSummary` (aucun LLM) :
- Marqueur `CAPTURE_ARCHIVE_V1` exigé sur la **première ligne non vide**. Toléré avec avertissement : marqueur décoré (`**…**`, `` `…` ``, `# …`) ; réponse entièrement enveloppée dans un bloc ```` ``` ````/`~~~` commençant par le marqueur (déballée).
- Bloquant : marqueur absent (`MARKER_MISSING`) ou non en tête (`MARKER_NOT_FIRST`, ex. « Voici la note : »), réponse vide, < 120 caractères, > 64 Kio, caractères de contrôle, refus manifeste (fr/en) dans les 300 premiers caractères, bloc de code non fermé (`TRUNCATED`), écho du prompt (le message utilisateur a été capturé à la place de la réponse → `PROMPT_ECHO`), absence de titre H1, moins de 4 des 6 sections.
- Sections reconnues par mots-clés normalisés (accents/casse ignorés), ordre de priorité pour ne pas confondre « non faits » et « fait ». Titres dans les blocs de code ignorés.
- Avertissements non bloquants : sections incomplètes (4–5/6), « Prochaine action » absente (`POSSIBLY_TRUNCATED`), note > 2× la cible de mots.
- Une réponse refusée par ces règles n'est jamais sauvegardée automatiquement ; l'UI proposera une validation/capture manuelle (T079).

### D-S1-08 — Prompt de clôture : source unique + génération
`rules/chat-closing-prompt.md` contient un front matter (`prompt_version`, `marker`, `target_words`) et le texte exact du design §6. `shared/scripts/gen-closing-prompt.mjs` génère `shared/src/generated/closing-prompt.generated.ts` (versionné, pour que l'extension n'ait pas besoin d'accès disque). `npm run lint` échoue si le fichier généré est obsolète ; un test vérifie l'égalité texte embarqué ↔ fichier.

### D-S1-09 — Sélections dans `selections/YYYY/MM/`
Le design §9 ne prévoit pas de dossier pour le mode sélection (`notes/` est réservé aux notes dérivées du worker). Pour ne pas mélanger extraits volontaires, pages et notes dérivées : `kind: selection` → `selections/YYYY/MM/<captureId>.md`. Le chemin est calculé **uniquement** par `captureRelativePath(kind, captureId)` (mois UTC de l'ID). Écart au design à reporter dans design.md lors du sprint hôte (T032).

### D-S1-10 — Réponse `pong` au `ping`
Le design liste `saved`, `already_saved`, `not_committed`, `blocked`, `error`. Le `ping` (T020) exige une réponse dédiée : `status: "pong"`, `hostVersion`, `supportedProtocolVersions`. Ajout minimal, ne modifie pas la sémantique des autres statuts.

### D-S1-11 — Champs de requête complémentaires pour les pages
`web_page` porte `quality: complete|partial`, `truncated`, `partialConfirmed`, `lang` (BCP 47 ou null). Cohérence imposée : `truncated ⇒ partial`, `partialConfirmed ⇒ partial`. `selection` porte `quality: selection_only` (T055). Réponses `saved/already_saved` : ajout de `contentSha256` pour la comparaison de hash au retry (T039/T047).

### D-S1-12 — Fermeture autorisée par une seule fonction
`isCommitConfirmedFor(response, request)` : vrai seulement si statut `saved|already_saved`, mêmes `requestId` **et** `captureId`, chemin attendu et SHA complet. L'extension ne doit fermer un onglet que sur ce prédicat.

### D-S1-13 — Limites (T025)
Résumé 64 Kio (min 120 caractères) ; page 1 Mio (au-delà : troncature → `partial`) ; sélection 256 Kio ; note utilisateur 4 Kio ; titre 500 caractères ; URL 4096 ; requête sérialisée 1 Mio + 64 Kio ; réponse hôte 16 Kio (Firefox limite hôte→extension à 1 Mo). Attente chat 180 s par défaut (30–900 s) ; confirmation d'envoi 10 s (au-delà : `SUBMISSION_UNCERTAIN`, pas de renvoi) ; stabilité 1,5 s **en plus** du signal de fin du site ; hôte 30 s par tentative, 3 tentatives avec mêmes IDs. Politique partielle : `confirm` (défaut) ou `refuse` — pas de mode silencieux.

### D-S1-14 — Exclusions (T026/T027)
Politique JSON locale (`version: 1`, `domains`, `urlPatterns`), exemple `config/exclusions.example.json`, à copier hors dépôt. Domaine = domaine + sous-domaines ; motifs glob `*` sans regex (pas de ReDoS). **Fail-closed** : URL invalide/non http(s) exclue ; politique invalide ⇒ capture refusée (`CONFIG_INVALID`). `isExcluded` teste l'URL brute ET l'URL nettoyée, pour que l'extension (URL brute) et l'hôte (URL nettoyée) décident pareil sur les motifs de chemin.

### D-S1-15 — Nettoyage d'URL (T028)
Retire userinfo, paramètres de jeton/clé/session/OAuth (`token`, `code`, `state`, `key`, `sig`…), préfixes `X-Amz-*`, `X-Goog-*`, `utm_*`, `oauth_*`, traceurs (`fbclid`, `gclid`…), compagnons Azure SAS (si `sig`) et CloudFront (si `Signature`), toute valeur au format JWT, et tout fragment non trivial (`#access_token=…`, `#:~:text=…`). Limite : un jeton dans le chemin n'est pas détectable génériquement (le scanner de secrets de l'hôte reste nécessaire). Effet de bord assumé : des paramètres anodins homonymes (`?state=open`) sont aussi retirés.

### D-S1-16 — Configuration (T004, T031)
`config/work-trace.example.json` : `vaultPath` (défaut `~/work-memory`), `exclusionsPath`, délais, politique partielle, `aiMode` (défaut `off`). **Aucune option de push ni de remote** : une clé `push`/`remote` est refusée. Le vault n'est jamais créé implicitement.

### D-S1-17 — T031 : mode sans autre LLM
Chats : la réponse du chat est directement la donnée sauvegardée (`summaryMarkdown`), aucun second appel. Pages : capture brute sans analyse. `aiMode: off` par défaut. Test d'invariant : aucun `fetch`/WebSocket/API LLM dans le code des paquets.

### D-S1-18 — T008 : documents de référence
Les trois documents v2 sont déjà à la racine du dépôt de code (commit initial) ; pas de copie supplémentaire.

## Sprint s2 — hôte Git (2026-09-26)

### D-S2-01 — Reçus et verrou dans `.git/`
Reçus `<gitDir>/work-trace/receipts.jsonl` et verrou `<gitDir>/work-trace.lock` : hors arbre suivi, jamais commités, propres au dépôt. Verrou orphelin = PID mort (même machine) ou âge > `lockStaleMs` (120 s par défaut) ; repris par rename atomique.

### D-S2-02 — Reconstruction unique si HEAD bouge
Entre `write-tree` et `update-ref`, si la branche a avancé : une reconstruction sur le nouveau HEAD, puis `HEAD_CHANGED` (réessayable) ; jamais de mise à jour forcée.

### D-S2-03 — Auteur par défaut
Identité Git du vault ; à défaut `Work Trace <work-trace@localhost>` (évite l'échec de `commit-tree` sans config).

### D-S2-04 — Wrapper et chemin de node
`host/bin/work-trace-host` exécute le chemin absolu de node écrit dans `host/bin/node-path` par `install-manifest` (Firefox ne transmet pas le PATH). `WORK_TRACE_NODE` le surcharge pour les tests.

### D-S2-05 — Scanner de secrets sans `\b` initial
Les affectations `DB_PASSWORD=...` n'étaient pas détectées (`_` est un caractère de mot). Remplacé par un lookbehind non alphanumérique. Reprise par l'orchestrateur après interruption du worker (limite de session).

### D-S2-06 — Synchronisation de l'index réel pour NOS seuls chemins (finding F-S2-01)
Après un commit vérifié, l'hôte ajoute à l'index réel l'entrée de la capture (`update-index --cacheinfo`, aucune autre entrée modifiée). Sans cela, `git status` montrerait la capture comme « supprimée » et un `git commit` ordinaire de l'utilisateur l'effacerait de la branche. Les entrées déjà indexées par l'utilisateur ne sont ni lues, ni modifiées, ni committées (T043/T050, test `save.test.ts`). Échec de synchronisation non bloquant (journalisé).

## Sprint s3 — extension (2026-09-26)

### D-S3-01 — Raccourcis macOS `MacCtrl`
Option+Shift+K produit « » sur macOS : suggested_key `mac` = `MacCtrl+Shift+K` / `MacCtrl+Shift+S`, défaut Alt+Shift+K / Alt+Shift+S. Validation réelle : T013 (humain).

### D-S3-02 — `strict_min_version` 142 et `data_collection_permissions: none`
Requis par Firefox pour déclarer l'absence de collecte ; poste cible en 157.

### D-S3-03 — Permission `storage`
`storage.local` pour la politique d'exclusion et les réglages, `storage.session` pour l'état de reprise borné (T016/T058). Ajoutée aux permissions design §3.

### D-S3-04 — Attente longue hors background (T016)
Le background ne porte aucune attente longue en mémoire ; le mode chat attendra dans le script injecté. Pas de promesse de reprise après redémarrage du navigateur.

### D-S3-05 — Mode principal non branché
Jusqu'à s4/s5, `not_implemented_yet` explicite (pas de faux succès), suggestion du mode sélection.

## Sprint s5 — pages web (2026-09-26)

### D-S5-01 — Confirmation de capture partielle par `confirm()` injecté
Les notifications Firefox n'ont pas de boutons. La décision explicite (T091) passe par `scripting.executeScript({ func })` qui affiche `window.confirm()` dans l'onglet concerné (monde isolé : non falsifiable par la page, aucune permission ni page d'extension supplémentaire). Erreur ou absence de réponse = refus.

### D-S5-02 — `truncated ⇒ partialConfirmed` dans le schéma
Défense en profondeur : l'hôte refuse une page tronquée non confirmée.

### D-S5-03 — Moteur Markdown partagé `dom-markdown.ts`
Sélection et page utilisent le même rendu inerte ; ajout des tableaux Markdown, gras/italique, texte alternatif des images, résolution des liens relatifs, neutralisation de `<`/`>` hors code.

### D-S5-04 — Chats connus jamais capturés comme pages
Liste `KNOWN_CHAT_SITES` (claude.ai, chatgpt.com, chat.openai.com, gemini, mistral, perplexity, copilot, deepseek, grok, poe). Domaine reconnu sans adaptateur prêt → `UNSUPPORTED_SITE` (AC-05).

### D-S5-05 — Sprint réalisé par l'orchestrateur
Workers Claude en limite de session : implémentation directe par l'orchestrateur, sur la branche feat/s5-pages.

## Sprint s4 — mode chat (2026-09-26)

### D-S4-01 — Attente dans l'onglet, résultat par `runtime.sendMessage`
La phase longue (génération) est portée par le contrôleur injecté ; son résultat réveille l'event page via `runtime.onMessage` (listener top-level). L'état nécessaire à la suite est dans `storage.session`, jamais seulement en mémoire (design D-03). `runtime.onMessage` n'est pas un listener d'onglet : l'invariant T061 tient (aucun réveil sur fermeture ordinaire).

### D-S4-02 — Jeton d'opération
Chaque opération porte un jeton aléatoire ; un message sans jeton/onglet/ID d'extension concordant est ignoré.

### D-S4-03 — Machine de reprise
États `submitting`, `waiting`, `saving`, `uncertain`, `failed_after_submit`, `reply_ready`. Seuls un précontrôle refusé ou un « non envoyé » certain effacent l'état ; sinon un nouvel appui renvoie la même requête ou fait une reprise en lecture seule. Voir docs/adapter-claude-ai.md.

### D-S4-04 — `claude-ai-v1` non validé, activable explicitement
`validated: false` ; activation par `storage.local.adapterOverrides['claude-ai-v1'] = 'enabled'` ; `'disabled'` coupe tout adaptateur. Sélecteurs = hypothèses à confirmer (T017/T018).

### D-S4-05 — Comparaison prompt/message par texte de blocs normalisé
`textContent` colle les paragraphes ; `blockText` sépare les blocs avant normalisation des espaces.

### D-S4-06 — Sprint réalisé par l'orchestrateur, directement sur feat/v1
Workers Claude en limite de session.

## Sprint s6 — worker facultatif (2026-09-26)

### D-S6-01 — Réutilisation du commit isolé de l'hôte
`host/src/lib.ts` exporte l'API interne (preflight, verrou, écriture atomique, commit isolé, scanner) ; le worker est bundlé par esbuild (condition `source`). Aucun changement de comportement de l'hôte.

### D-S6-02 — Deux sources de configuration
Vault et exclusions : configuration de l'hôte (source unique). IA, budgets, éditorial : `~/.config/work-trace/worker.json`. Clé : variable d'environnement ou fichier hors vault ; une clé dans la config est refusée.

### D-S6-03 — Suspension plutôt qu'échec
Plafond mensuel atteint, fournisseur indisponible ou clé absente : le passage s'arrête, les tâches restent `pending`. Tâche trop grosse pour le budget par tâche : `skipped` (traitement manuel).

### D-S6-04 — Remote bloqué pour `local_only` et domaines exclus
Revérifié par le worker au moment du traitement (la politique a pu changer depuis la capture).

### D-S6-05 — Réalisé par l'orchestrateur sur feat/v1.

## Sprint s7 — options, sécurité, installation, docs (2026-09-26)

### D-S7-01 — Opération `diagnose`
Réponse `diagnosis` : version, état/branche/chemin du vault, dernier commit work-trace, compteurs, verrou, état du worker ; jamais de contenu, titre ou URL capturés.

### D-S7-02 — Installation hors du dépôt de code
L'hôte est copié dans `~/.local/share/work-trace/` : le manifest natif ne pointe pas vers le dépôt de développement. Config créée seulement si absente ; vault initialisé seulement avec `--vault`.

### D-S7-03 — Version 0.9.0-rc
Pas de 1.0.0 avant validation humaine (adaptateur non validé, Obsidian, essai réel).

### D-S7-04 — Timeouts de test
`testTimeout` 30 s : les tests Git/DOM parallèles dépassaient 5 s sous charge.

## V1 — 2026-09-26

### D-V1-01 — Raccourcis définitifs (T006)
macOS : Ctrl+Shift+K (garder et fermer), Ctrl+Shift+Q (sélection) — validés sur le poste ; Ctrl+Shift+S est pris par Awesome Screenshot / outils de capture. Autres OS : Alt+Shift+K / Alt+Shift+S.

### D-V1-02 — Gel V1 sur décision de Bertrand
V1 = sélection + page validées en réel, Obsidian validé. Chat claude.ai livré désactivé (validation réelle à venir). Merge feat/v1 → main, tag v1.0.0, aucun push.

### D-V1-03 — Leçon : tests hors navigateur insuffisants
Les tests happy-dom ne reproduisent pas les restrictions Xray des scripts d'extension. Toute modification des scripts injectés doit passer `npm run test:firefox` (Firefox fermé).
