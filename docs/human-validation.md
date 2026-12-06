# Validation humaine — checklist unique (Bertrand)

Tout le reste est automatisé et vert. Ces étapes demandent le vrai Firefox, le vrai service IA ou Obsidian. Compter 1 h 30 pour les étapes 1 à 7 ; l'étape 8 dure plusieurs jours.

## 0. Préparer (10 min)

```sh
cd ~/Sites/work-trace
npm ci && npm run build && npm test && npm run audit:extension
scripts/install-macos.sh --vault ~/work-memory-test   # vault de TEST d'abord
```
Charger `extension/dist/manifest.json` via `about:debugging` (docs/install.md §3). Options → « Diagnostiquer l'hôte » : dépôt `ready`.

## 1. Choix confirmés (T002, T006)

- [ ] Premier service IA = claude.ai ? (hypothèse D-S1 ; sinon le noter dans docs/decisions.md : un autre adaptateur sera à écrire).
- [ ] `about:addons` → gérer les raccourcis : Ctrl+Shift+K et Ctrl+Shift+Q sans conflit ; les changer au besoin.

## 2. Raccourcis et invariant de fermeture (T013, AC-01)

- [ ] Sur `https://example.org`, sélectionner un paragraphe → Ctrl+Shift+Q → notification « Sauvegardé… », onglet fermé, fichier dans `selections/AAAA/MM/`.
- [ ] Même chose avec le bouton de la barre d'outils sur une page (mode page).
- [ ] Fermer 10 onglets à la croix / Cmd+W → aucune notification ; `git -C ~/work-memory-test log --oneline` inchangé.

## 3. Pages (AC-08, AC-11)

- [ ] Documentation longue → capture `pages/…` lisible ; page très longue → boîte de confirmation (tester OK puis Annuler).
- [ ] PDF ouvert dans Firefox / `about:preferences` → refus propre, onglet ouvert.
- [ ] Pendant « Sauvegarde Git… », changer d'onglet : seul l'onglet d'origine se ferme.

## 4. Chat non pris en charge (AC-05, AC-12)

- [ ] Sur chatgpt.com (ou claude.ai avant activation) : raccourci principal → « non pris en charge », rien n'est envoyé.
- [ ] Options → copier le prompt de clôture, le coller dans le fil, sélectionner la réponse → Ctrl+Shift+Q → note dans `selections/`.

## 5. Pannes (AC-09)

- [ ] Renommer temporairement le manifest natif → capture → « Hôte local indisponible », onglet ouvert ; remettre le manifest → réappuyer → sauvegardé.
- [ ] Dans le vault : `git add` d'un fichier quelconque, puis une capture → `git show --stat HEAD` ne contient que la capture ; `git diff --cached` montre toujours ton fichier.

## 6. Adaptateur claude.ai (T017, T018, T030, T083, T086, AC-02…AC-07, AC-10, AC-18)

Suivre `docs/adapter-claude-ai.md` § « Checklist de validation réelle » (compte de test, conversation sans données sensibles) :
- [ ] Sélecteurs confirmés ou corrigés (T017).
- [ ] T030 : coller le prompt à la main sur un fil court et un fil long ; noter oublis/refus.
- [ ] Activation dans les options ; envoi réel accepté par le site (T018).
- [ ] Cas T083 réels (long, code, lent, stop, brouillon, double appui, changement de fil, session expirée) ; reprise sans nouveau prompt.
- [ ] Mesures relevées dans Options → « Mesures chat » (T086).
- [ ] Si conforme : passer `validated: true` (chat-catalog.ts et claude-ai.ts), consigner dans docs/decisions.md.

## 7. Obsidian (T116, AC-15)

- [ ] Ouvrir `~/work-memory-test` comme vault Obsidian : notes lisibles, propriétés (front matter) affichées, liens `[[pages/…]]` des notes dérivées résolus.
- [ ] Ouvrir une note dans un éditeur texte brut : lisible.

## 8. Essai réel (T127)

Suivre `docs/trial-protocol.md` pendant plusieurs jours sur le vrai vault `~/work-memory`.

## Après validation

Cocher dans `tasks.md` les tâches concernées (T002, T006, T013, T017, T018, T030, T066, T083, T086, T116, T127), passer le CHANGELOG de `0.9.0-rc` à `1.0.0`, puis décider du merge de `feat/v1` vers `main`.
