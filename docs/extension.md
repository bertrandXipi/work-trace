# Extension Firefox « Garder et fermer »

Extension MV3 (event page `background.scripts`), ID Gecko `garder-et-fermer@work-trace.local`, Firefox ≥ 142 (poste cible : Developer Edition 157).

## Construire et charger (T012)

```sh
npm ci
npm run build            # produit extension/dist/ (manifest.json, background.js, injected/*.js, icons/)
```

1. Firefox Developer Edition → `about:debugging#/runtime/this-firefox`.
2. « Charger un module complémentaire temporaire… » → choisir `extension/dist/manifest.json`.
3. Après modification : `npm run build` puis bouton « Recharger » de l'extension.
4. Console du background : bouton « Examiner ».

L'extension temporaire disparaît au redémarrage de Firefox.

## Raccourcis (T006, T013 — validation humaine)

| Commande | Défaut | macOS |
|---|---|---|
| `capture-close-current-tab` — Garder et fermer | Alt+Shift+K | Ctrl+Shift+K (`MacCtrl`) |
| `capture-selection-close` — Capturer la sélection et fermer | Alt+Shift+S | Ctrl+Shift+Q (`MacCtrl`) — Ctrl+Shift+S est souvent pris par les outils de capture d’écran |

Sur macOS, Option+Shift+K produit le caractère  : `MacCtrl` (touche Contrôle) est utilisé. Cmd+W / Ctrl+W ne sont jamais réaffectés. Personnalisation : `about:addons` → roue dentée → « Gérer les raccourcis des extensions ».

Procédure de test manuel T013 :
1. Charger l'extension, ouvrir une page `https://example.org/`, sélectionner un paragraphe.
2. Appuyer sur Ctrl+Shift+S : une notification « Capture… » puis « Sauvegarde Git… » doit apparaître (ou « Hôte local indisponible » si l'hôte n'est pas installé — l'onglet reste alors ouvert).
3. Même test avec le bouton de la barre d'outils (mode principal : pour l'instant « non pris en charge, utilisez la sélection », onglet ouvert).
4. Vérifier dans `about:addons` que les raccourcis ne sont pas signalés en conflit.
5. Fermer 10 onglets par la croix / Cmd+W : aucune notification, aucun commit dans le vault.

## Test de l'hôte (`ping`)

Après installation du manifest natif (`docs/host.md`), dans la console du background :

```js
await browser.runtime.sendNativeMessage('work_trace_host', { protocolVersion: 2, requestId: crypto.randomUUID(), operation: 'ping' })
```

Réponse attendue : `status: "pong"` avec la version de l'hôte. Hôte absent → erreur « No such native application » → l'extension affiche `HOST_UNAVAILABLE`.

## Permissions

| Permission | Pourquoi |
|---|---|
| `activeTab` | Accès temporaire à l'onglet actif, accordé seulement par le raccourci ou le bouton. |
| `scripting` | `scripting.executeScript` ponctuel dans l'onglet déclencheur. |
| `nativeMessaging` | Envoi de la capture à `work_trace_host`. |
| `notifications` | États courts (capture, sauvegarde, succès, erreur), sans contenu ni URL. |
| `storage` | `storage.local` : politique d'exclusion et réglages ; `storage.session` : état minimal de reprise. |

Aucune `host_permissions`, aucun `<all_urls>`, aucun `content_scripts`, aucun listener `tabs.onRemoved/onUpdated/onActivated`, `webNavigation` ou `webRequest` : une fermeture ordinaire ne réveille rien (vérifié par `extension/test/build.test.ts`). `data_collection_permissions: none` : rien ne quitte le poste.

## Déroulement (mode sélection)

1. `captureAndClose({ tabId, windowId, mode })` — seule fonction métier, appelée par `commands.onCommand` et `action.onClicked` enregistrés au niveau supérieur.
2. Verrou par `tabId` : un second appui pendant l'opération ne relance rien (« déjà en cours »).
3. Cible figée : `tabId`, `windowId`, URL brute et épurée, titre, `requestId`, `captureId`, horodatage. Jamais recalculée.
4. Précontrôles : page injectable (http/https hors pages protégées) puis `isExcluded` **avant** toute injection.
5. Injection ponctuelle de `injected/selection-extractor.js` dans l'onglet figé ; sélection vide → `EMPTY_SELECTION`.
6. Envoi natif avec timeout ; timeout / crash / réponse non rattachée → même requête (mêmes IDs et contenu) réessayée au plus N fois. Un nouvel appui après échec réutilise la requête mémorisée si le contenu est identique.
7. Fermeture seulement si la réponse est `saved`/`already_saved` pour ces IDs (`isCommitConfirmedFor`), puis garde de fermeture.

## Garde de fermeture et fenêtre de course

Avant `tabs.remove(tabId)` : l'onglet existe, même fenêtre, même URL épurée. Sinon `saved_not_closed` (la note est sauvegardée, l'onglet reste). Si `tabs.remove` échoue : `saved_not_closed`, le commit n'est jamais annulé. Une navigation entre ce dernier contrôle et `tabs.remove` reste possible (quelques millisecondes) : limite documentée, aucune atomicité n'est promise.

## Event page non persistante (T016)

Firefox peut arrêter le background à tout moment. Conséquences :
- listeners enregistrés synchronement au niveau supérieur ;
- aucune attente longue portée par une variable mémoire du background : l'attente d'une réponse de chat (sprint s4) vit dans le script injecté dans l'onglet ;
- l'état de reprise minimal (requête en attente par onglet, borné et expirant) est dans `storage.session` ; après un redémarrage de Firefox il est perdu, et l'utilisateur relance explicitement.

## Pages non injectables (T015)

`about:`, `moz-extension:`, `view-source:`, `file:`, visionneuse PDF, `addons.mozilla.org` et pages d'erreur : erreur contrôlée `NOT_INJECTABLE`, onglet ouvert, aucune permission supplémentaire demandée.

## Mode principal

Routage et mode page : `docs/pages.md`. Chat IA connu sans adaptateur prêt : `UNSUPPORTED_SITE`, aucun envoi, onglet ouvert, mode sélection proposé.
