# Installation (macOS, Firefox Developer Edition)

Prérequis : macOS, Firefox Developer Edition (≥ 142 ; testé en 157), Node ≥ 24 (`/opt/homebrew/bin/node`), Git.

## 1. Construire

```sh
cd /Users/<vous>/Sites/work-trace
npm ci
npm run build
npm run audit:extension      # contrôle du paquet : permissions, pas de réseau, pas de clé
```

## 2. Installer l'hôte local (et créer le vault)

```sh
scripts/install-macos.sh --dry-run --vault ~/work-memory    # voir ce qui sera fait
scripts/install-macos.sh --vault /Users/<vous>/work-memory  # installe et initialise le vault
```

- L'hôte est copié dans `~/.local/share/work-trace/host/` ; le manifest Native Messaging va dans `~/Library/Application Support/Mozilla/NativeMessagingHosts/work_trace_host.json` et n'autorise que l'extension `garder-et-fermer@work-trace.local`.
- `~/.config/work-trace/host.json` est créé s'il n'existe pas (jamais écrasé).
- `--vault` initialise le dépôt : structure, `rules/`, `.gitignore`, **aucun remote**. Sans `--vault`, rien n'est créé : lancer plus tard `node ~/.local/share/work-trace/host/dist/main.js init-vault <chemin>`.
- Worker facultatif : ajouter `--with-worker` (LaunchAgent horaire ; reste inactif tant que `~/.config/work-trace/worker.json` n'active pas l'IA, voir `docs/worker.md`).
- Réinstaller après une mise à jour du code : relancer la même commande (config et vault conservés).
- Désinstaller : `scripts/uninstall-macos.sh` (le vault n'est jamais touché ; `--purge-config` retire aussi la configuration).

## 3. Charger l'extension

1. Firefox Developer Edition → `about:debugging#/runtime/this-firefox`.
2. « Charger un module complémentaire temporaire… » → `extension/dist/manifest.json`.
3. L'extension temporaire disparaît au redémarrage de Firefox : la recharger au besoin (ou la signer pour une installation durable, hors périmètre V1).

## 4. Tester l'hôte (`ping`)

- Page d'options : `about:addons` → Garder et fermer → Préférences → « Diagnostiquer l'hôte ». Attendu : version de l'hôte, dépôt `ready`, branche, compteurs.
- Ou console du background (`about:debugging` → Examiner) :
  ```js
  await browser.runtime.sendNativeMessage('work_trace_host', { protocolVersion: 2, requestId: crypto.randomUUID(), operation: 'ping' })
  ```
  Attendu : `{ status: "pong", repoStatus: "ready", … }`. « No such native application » : manifest absent ou mauvais ID.

## 5. Raccourcis

| Commande | macOS | Autres OS |
|---|---|---|
| Garder et fermer | Ctrl+Shift+K | Alt+Shift+K |
| Capturer la sélection et fermer | Ctrl+Shift+Q | Alt+Shift+S |

Personnaliser : `about:addons` → roue dentée → « Gérer les raccourcis des extensions ». Ne jamais utiliser Cmd/Ctrl+W. Le bouton de la barre d'outils déclenche « Garder et fermer ».

## 6. Activer l'adaptateur de chat (après validation)

`claude-ai-v1` est livré **non validé** et inactif : sur claude.ai la commande principale refuse proprement et propose le mode sélection. Après la checklist de `docs/adapter-claude-ai.md`, l'activer dans la page d'options (« Activer explicitement »).
