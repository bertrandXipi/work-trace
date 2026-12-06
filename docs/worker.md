# Worker facultatif `work-trace-worker`

Processus local **séparé**, lancé à la main ou par un planificateur. Il ne participe jamais à la fermeture d'un onglet et reste **désactivé par défaut** (`aiMode: off`) : aucun appel LLM additionnel du produit.

## Ce qu'il fait

1. **Réconciliation** : relit les notes committées (`pages/`, et selon la config `notes/`, `chats/`) et reconstruit sa file. Idempotent : une note dérivée ou une idée déjà présente dans le dépôt n'est jamais recréée, même si l'état local est perdu.
2. **Pages** (si IA activée) : sélection extractive **locale** et déterministe des passages importants (titres, densité, mots-clés, code, dédoublonnage) bornée par le budget d'entrée ; seule cette sélection est envoyée au modèle. La source complète reste dans Git.
3. **Note dérivée** `notes/YYYY/MM/<captureId>.md` : sections « Constats », « Inférences », « Limites » ; lien `[[pages/…]]`, fournisseur, modèle, `prompt_version: derive-page-v1`, taille de l'extrait, usage. Commit **séparé**, via le même commit isolé que l'hôte (index temporaire, rien de l'index utilisateur), scanner de secrets avant écriture.
4. **Idées privées** (si `editorial.enabled`) : 0 à 2 idées `content/ideas/<captureId>-0N.md`, `status: idea`, `visibility: private`, liées à la note ; filtres locaux : aucun nombre absent de la source, aucun terme de `editorial.denylist`. `content/drafts`, `approved`, `published` ne sont **jamais** écrits ; aucune API de publication.
5. Les notes de chat ne sont **pas** résumées à nouveau. Avec `editorial.includeChats: true`, elles peuvent seulement servir de source d'idées (budgétées).

## Configuration (hors dépôt)

`~/.config/work-trace/worker.json` (ou `$WORK_TRACE_WORKER_CONFIG`) ; exemple : `config/worker.example.json`. Le vault et les exclusions viennent de la configuration de l'hôte (`docs/host.md`).

| Clé | Rôle |
|---|---|
| `aiMode` | `off` (défaut), `local`, `remote`. |
| `remote.endpoint`, `remote.model` | API compatible Anthropic Messages ; `https` obligatoire (`http` seulement vers 127.0.0.1/localhost). |
| `remote.apiKeyEnv` / `remote.apiKeyFile` | Clé lue dans une variable d'environnement (défaut `ANTHROPIC_API_KEY`) ou un fichier **hors vault**. Une clé écrite dans la config est refusée. |
| `remote.inputUsdPerMTok`, `outputUsdPerMTok` | Tarifs pour le plafond en dollars (à renseigner depuis la page de prix du fournisseur). |
| `local.command` | Exécutable absolu + arguments (ex. `["/opt/homebrew/bin/ollama","run","llama3.1"]`), prompt sur stdin, sans shell. Consomme les ressources de la machine, pas de facture API. |
| `budgets.maxInputTokensPerTask` / `maxOutputTokensPerTask` | Plafonds par tâche (tâche trop grosse → `skipped`, à traiter à la main). |
| `budgets.monthlyTokenBudget` / `monthlyUsdBudget` | Plafonds mensuels ; atteints → **suspension**, les tâches restent en attente. |
| `editorial.enabled`, `includeChats`, `denylist` | Idées privées. |
| `statePath` | État durable (défaut `~/.local/state/work-trace/worker-state.json`), refusé s'il est dans le vault. |

Comptage : l'usage **réel** renvoyé par le fournisseur (`usage.input_tokens/output_tokens`) est cumulé par mois ; le fournisseur local n'en donne pas, l'usage est alors estimé (~4 caractères/token) et marqué `usage_estimated: true` dans la note.

Confidentialité : capture `visibility: local_only` ou URL source exclue par la politique → **aucun appel distant** (la tâche est `skipped`). Le texte source est encapsulé dans `<source_data>` avec la consigne de n'y voir que des données ; ses éventuelles balises de fermeture sont neutralisées. Une sortie de modèle ne peut choisir ni chemin, ni commande, ni règle : les chemins sont calculés depuis le `captureId`.

## Utilisation

```sh
npm run build
node worker/dist/cli.js status
node worker/dist/cli.js process-pending --dry-run      # plan et estimation, aucun appel
node worker/dist/cli.js process-pending --limit 5
```

Sortie : résumé JSON (compteurs, suspension éventuelle, usage), sans contenu ni clé. Fournisseur indisponible ou en erreur : la tâche reste en attente (5 tentatives max), le passage s'arrête et reprendra au suivant.

## Planification (optionnelle, macOS)

LaunchAgent d'exemple — **non installé automatiquement** (voir `scripts/install-macos.sh --with-worker` quand disponible) :

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.work-trace.worker</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>/CHEMIN/VERS/work-trace/worker/dist/cli.js</string>
    <string>process-pending</string>
    <string>--limit</string><string>10</string>
  </array>
  <key>StartInterval</key><integer>3600</integer>
  <key>StandardErrorPath</key><string>/tmp/work-trace-worker.err</string>
  <key>StandardOutPath</key><string>/tmp/work-trace-worker.out</string>
</dict>
</plist>
```

À placer dans `~/Library/LaunchAgents/local.work-trace.worker.plist`, puis `launchctl load ~/Library/LaunchAgents/local.work-trace.worker.plist`. Pour une clé distante, préférer `remote.apiKeyFile` (un LaunchAgent n'hérite pas des variables du shell).

## Limites

- La sélection extractive est heuristique : un passage important peut être écarté ; la source reste consultable dans Git.
- Les filtres d'idées (nombres, liste d'exclusion) ne garantissent pas l'absence d'information sensible : validation humaine obligatoire.
- Le plafond en dollars dépend des tarifs saisis ; vérifier les prix réels auprès du fournisseur.
