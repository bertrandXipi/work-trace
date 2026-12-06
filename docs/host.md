# Hôte natif `work_trace_host`

Processus court lancé par Firefox (Native Messaging, stdio) à chaque message. Il valide la capture, écrit un fichier Markdown dans le vault Git et crée un commit isolé vérifié. Il ne fait **jamais** de push et n'ajoute aucun remote.

## Protocole

- Framing : entier 32 bits little-endian (longueur) + JSON UTF-8. Taille entrante max : `LIMITS.maxRequestBytes` (shared). Trame invalide ou trop longue → réponse `error` / `INVALID_REQUEST`, puis arrêt de la lecture.
- `stdout` est réservé aux trames ; `console.log` est redirigé vers `stderr`. Les journaux (`stderr`) ne contiennent ni texte capturé ni URL.
- Opérations : `ping` (version protocole/hôte, état du dépôt sans contenu) et `saveCapture` (`chat_closing_summary`, `web_page`, `selection`).
- Réponses : `saved`, `already_saved`, `not_committed`, `blocked`, `error` (voir `shared/src/protocol.ts`). `saved` = fichier relu avec le bon hash **et** commit vérifié.

## Configuration

Fichier JSON hors dépôt : `$WORK_TRACE_HOST_CONFIG` ou `~/.config/work-trace/host.json`.

```json
{ "version": 1, "vaultPath": "~/work-memory", "expectedBranch": null, "exclusionsPath": "~/.config/work-trace/exclusions.json", "lockStaleMs": 120000 }
```

Clé inconnue ou valeur invalide → `CONFIG_INVALID` (fail-closed). Le vault n'est **jamais** créé implicitement :

```sh
npm run build -w @work-trace/host
node host/dist/main.js init-vault /Users/<vous>/work-memory
```

`init-vault` crée `chats/ pages/ selections/ notes/ content/{ideas,drafts,approved,published}/ rules/`, copie `rules/chat-closing-prompt.md`, ajoute un bloc `.gitignore` (temporaires, verrous, caches, files, logs, clés) et fait `git init` si besoin, sans remote.

## Installation du manifest (macOS)

```sh
npm run install-manifest -w @work-trace/host            # ~/Library/Application Support/Mozilla/NativeMessagingHosts/work_trace_host.json
node host/dist/main.js install-manifest --manifest-dir /tmp/test-nm   # dossier cible explicite (tests)
```

Le manifest autorise uniquement `garder-et-fermer@work-trace.local`. Le wrapper `host/bin/work-trace-host` lit le chemin absolu de `node` dans `host/bin/node-path` (écrit à l'installation, non versionné), car Firefox ne transmet pas le `PATH` du shell.

## Écriture et commit

1. Validation stricte (shared) ; tout champ ressemblant à un chemin de sortie est refusé. Politique d'exclusion revérifiée côté hôte (`blocked` / `EXCLUDED`).
2. Scanner de secrets (`host/src/secrets.ts`) → `blocked` / `SECRET_DETECTED`, rien n'est écrit.
3. Préflight : Git présent, dépôt valide, branche attachée, aucun rebase/merge/cherry-pick/bisect en cours, droits d'écriture.
4. Verrou `<gitDir>/work-trace.lock` (O_EXCL, PID + hôte + horodatage).
5. Chemin calculé **uniquement** depuis `kind` + date + `captureId` (`chats|pages|selections/YYYY/MM/<id>.md`), `realpath` contrôlé (pas de symlink sortant).
6. Écriture atomique : fichier temporaire caché dans le même dossier, `fsync`, `rename`, `fsync` du dossier, relecture + SHA-256.
7. Index temporaire (`GIT_INDEX_FILE`) initialisé par `read-tree HEAD`, ajout du seul chemin, `write-tree`, `commit-tree -p <HEAD>`, `update-ref refs/heads/<branche> <nouveau> <ancien>`. Si HEAD a bougé : une reconstruction sur le nouveau HEAD, puis `HEAD_CHANGED` sans forcer.
8. Vérification : `diff-tree` = exactement notre chemin, blob = hash du fichier, parent = ancien HEAD. Reçu ajouté à `<gitDir>/work-trace/receipts.jsonl`.

L'index réel de l'utilisateur n'est jamais lu ni modifié ; ses fichiers déjà indexés ne sont pas embarqués.

### Conséquence de `commit-tree`

`commit-tree` + `update-ref` **n'exécutent pas** les hooks `pre-commit`/`commit-msg`. Les contrôles (schéma, exclusions, secrets) sont donc faits explicitement par l'hôte avant l'écriture. Auteur : `user.name`/`user.email` du vault, sinon `Work Trace <work-trace@localhost>`.

## Pannes et reprises

| Situation | Réponse | Onglet |
|---|---|---|
| Écriture OK, commit KO | `not_committed` + `relativePath` ; le fichier reste pour récupération | ouvert |
| Accusé perdu après commit | retry mêmes `requestId`/`captureId`/hash → `already_saved`, même commit | fermé au retry |
| Même `captureId`, hash différent | `error` (collision) | ouvert |
| Fichier écrit mais jamais commité (crash) | le retry retente le commit | selon résultat |
| Verrou tenu par un processus vivant | `error` `REPO_BUSY` (réessayable) | ouvert |

Verrou après crash : considéré orphelin si le PID (même machine) est mort, ou si son âge dépasse `lockStaleMs` ; il est alors renommé atomiquement (`work-trace.lock.stale-<aléa>`) avant reprise. Limite : une opération réelle plus longue que `lockStaleMs` pourrait voir son verrou repris ; la valeur par défaut (120 s) dépasse largement la durée d'une capture.

## Limites du scanner de secrets

Détection par motifs (clés AWS, PEM privées, jetons GitHub/Slack, clés `sk-…`, JWT, affectations `password=`/`api_key=`…). Il n'est **pas exhaustif** : un secret de format inconnu passera. Un secret committé reste dans l'historique Git même après suppression du fichier.
