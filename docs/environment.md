# Environnement cible (T001)

Relevé le 2026-09-26 sur le poste de développement, qui est aussi le poste cible.

| Élément | Valeur | Vérification |
|---|---|---|
| OS | macOS 14.4.1 (build 23E224), Apple Silicon | `sw_vers` |
| Shell | zsh | — |
| Navigateur cible | Firefox Developer Edition **157.0b4** (`/Applications/Firefox Developer Edition.app`) | `firefox --version` |
| Firefox standard (non ciblé) | 156.0.1 | `firefox --version` |
| Git | 2.39.3 (Apple Git-146), `/usr/bin/git` | `git --version` |
| Node.js | v24.1.0 (`/opt/homebrew/bin/node`) | `node -v` |
| npm | 11.6.1 | `npm -v` |
| Python | 3.14 (non utilisé par le produit) | — |
| web-ext / geckodriver | non installés globalement ; à ajouter en devDependencies épinglées si nécessaire | — |

## Conséquences

- Hôte natif : manifest Native Messaging utilisateur macOS dans
  `~/Library/Application Support/Mozilla/NativeMessagingHosts/work_trace_host.json`
  (à confirmer au sprint hôte, T020). Le script wrapper appellera Node par chemin
  absolu (`/opt/homebrew/bin/node`), Firefox ne héritant pas du `PATH` du shell.
- Git 2.39 supporte `GIT_INDEX_FILE`, `read-tree`, `commit-tree`, `update-ref <ref> <new> <old>` utilisés par la stratégie d'index isolé (design §9.1).
- Firefox 157 : MV3 avec `background.scripts` supporté ; bundle ciblé `firefox128` (esbuild) par prudence.

## Vault

Chemin par défaut `~/work-memory`, configurable (`config/work-trace.example.json`).
Il n'est **jamais** créé implicitement par les tests (qui utilisent des dépôts temporaires `mkdtemp`), et aucun remote n'est configuré.
