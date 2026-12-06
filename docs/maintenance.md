# Maintenance

## Sauvegarde du vault

Le vault est un dépôt Git local **sans remote** (volontaire). Pour le sauvegarder :
- Time Machine (le dossier et son `.git/` suffisent) ;
- ou un bundle chiffré : `git -C ~/work-memory bundle create /Volumes/Sauvegarde/work-memory-$(date +%F).bundle --all` ;
- un remote privé ne doit être ajouté qu'en connaissance de cause (URL et titres de chats, contenus de pages) ; le produit ne pousse jamais.

Restauration : `git clone work-memory-AAAA-MM-JJ.bundle ~/work-memory`.

Fichiers hors vault à sauvegarder aussi : `~/.config/work-trace/` (config hôte, exclusions, worker) — **sans** les clés API, à ressaisir.

## Mises à jour

```sh
git pull   # dépôt de code, pas le vault
npm ci && npm run build && npm test && npm run audit:extension
scripts/install-macos.sh            # recopie l'hôte ; config et vault conservés
```
Puis recharger l'extension dans `about:debugging`.

## Versions et migrations (T125)

- `protocolVersion` (extension ↔ hôte) : actuellement **2**. L'hôte refuse toute autre version (`PROTOCOL_MISMATCH`) et l'annonce dans `supportedProtocolVersions` du `ping` ; l'extension ne réessaie pas sur ce code. Un changement incompatible incrémente la version et impose de mettre à jour les deux ensemble (même build).
- `schema_version` du front matter : actuellement **2**. Les notes existantes ne sont jamais réécrites par une mise à jour ; un futur schéma lira les anciens (clés ajoutées = facultatives). Toute migration de notes devra être une commande explicite, commitée à part.
- Configurations `host.json` / `worker.json` : champ `version: 1` ; une clé inconnue est refusée (fail-closed) pour éviter une configuration silencieusement ignorée.

## Adaptateurs de chat

- Un service qui change son interface déclenche `ADAPTER_BROKEN` : rien n'est envoyé. Mettre à jour `CLAUDE_SELECTORS` (`extension/src/injected/chat-adapters/claude-ai.ts`) et les fixtures, relancer `npm test`, puis la checklist réelle (`docs/adapter-claude-ai.md`).
- En attendant : Options → « Désactiver » l'adaptateur ; utiliser la sélection.
- Relire les mesures (Options → « Mesures chat ») après chaque mise à jour du service : hausse de `SUBMISSION_UNCERTAIN`, `ADAPTER_BROKEN` ou `INVALID_REPLY` = signal de changement.
- Nouvel adaptateur : procédure `docs/adapter-claude-ai.md` § « Ajouter un second adaptateur ».

## Diagnostic

Options → « Diagnostiquer l'hôte » (version, dépôt, branche, dernier commit, verrou, worker). En ligne de commande : `node ~/.local/share/work-trace/worker/cli.js status`.
