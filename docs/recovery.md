# Reprises après état incertain (T115)

Règles communes : **jamais** de deuxième prompt automatique, **jamais** un autre onglet fermé, **toujours** les mêmes `requestId`/`captureId` pour une même capture.

| Étape où tout s'arrête | État conservé | Nouvel appui sur le même onglet | Test |
|---|---|---|---|
| Avant envoi (précontrôle refusé, contrôleur non injectable) | Aucun | Nouvelle tentative normale | `tests/crash-recovery.test.ts` « avant envoi » ; `extension/test/chat-flow.test.ts` (brouillon, DOM changé, exclu) |
| Envoi incertain (champ vidé, message non vu) | `uncertain` | Reprise en lecture seule : prompt trouvé → attente/lecture de sa réponse ; absent → état effacé, aucun envoi | `chat-flow.test.ts` « envoi incertain » |
| Après envoi, background arrêté (résultat perdu) | `waiting` | « Déjà en cours » jusqu'à timeout + marge, puis reprise en lecture seule | `crash-recovery.test.ts` « background arrêté » |
| Timeout / réponse invalide / fil changé | `failed_after_submit` | Reprise en lecture seule de la réponse au prompt existant | `chat-flow.test.ts` « timeout », « hors format », « navigation » |
| Après réponse, hôte absent ou Git en échec | `reply_ready` + requête | Renvoi de la **même** requête à l'hôte | `crash-recovery.test.ts` « hôte absent », « dépôt verrouillé » ; `chat-flow.test.ts` « Git en échec » |
| Après écriture, commit en échec | fichier dans le vault | Même requête → l'hôte commit le fichier existant | `host/test/save.test.ts` (T040/T048) |
| Après commit, accusé perdu | reçu dans `.git/work-trace/` | Même requête → `already_saved`, même commit | `crash-recovery.test.ts` « après commit » ; `host/test/e2e.test.ts` |
| Mode sélection / page : échec hôte | requête en `storage.session` | Même requête si le contenu est identique | `extension/test/capture-and-close.test.ts` « reprise après échec » |
| Redémarrage complet de Firefox | Aucun (`storage.session` vidé) | Nouvelle capture ; en chat, si un prompt est déjà dans le fil, préférer la sélection | Limite documentée (`docs/limitations.md`) |
