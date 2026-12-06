# Incidents et récupération

| Symptôme | Cause probable | Que faire |
|---|---|---|
| « Hôte local indisponible » | Manifest natif absent, mauvais ID, node déplacé | `scripts/install-macos.sh` ; vérifier `~/Library/Application Support/Mozilla/NativeMessagingHosts/work_trace_host.json` ; diagnostic dans les options. L'onglet est resté ouvert : réappuyer ensuite. |
| « Configuration invalide » | `~/.config/work-trace/host.json` ou politique d'exclusion illisible | Corriger le JSON (clés inconnues refusées) ; `ping` → `repoStatus`. |
| Dépôt `unsupported_state` | Rebase/merge/cherry-pick en cours, HEAD détaché | Terminer ou annuler l'opération Git dans le vault, puis réappuyer (mêmes identifiants). |
| « Dépôt occupé » (`REPO_BUSY`) | Une autre capture en cours, ou verrou orphelin après crash | Réappuyer ; un verrou orphelin (processus mort ou > 120 s) est repris automatiquement. |
| `not_committed` | Fichier écrit, commit échoué (Git, HEAD concurrent) | Onglet ouvert ; réappuyer : l'hôte reprend le fichier existant et commit sans le réécrire. En dernier recours le fichier est dans le vault, non commité. |
| Commit fait mais « accusé perdu » | L'hôte est mort après le commit | Réappuyer (ou retry automatique) : réponse `already_saved`, même commit, aucune note en double. |
| `SECRET_DETECTED` | Motif de secret dans le contenu | Rien n'a été écrit. Retirer le secret de la page/sélection, ou capturer une sélection sans lui. |
| Prompt de clôture envoyé mais pas de note | Timeout, réponse hors format, fil changé, hôte en échec | L'onglet est ouvert. Réappuyer sur le raccourci : **reprise sans nouveau prompt** (lecture de la réponse existante ou renvoi de la même requête). Sinon : sélectionner la réponse → « Capturer la sélection et fermer ». |
| « Envoi incertain » | Le champ s'est vidé sans message visible | Regarder le fil. Si le prompt y est : réappuyer (reprise). S'il n'y est pas : l'appui suivant le constate, efface l'état, puis un nouvel appui relancera. Jamais de renvoi automatique. |
| « Interface du chat non reconnue » | DOM du service modifié | Mode sélection ; mettre à jour l'adaptateur (`docs/adapter-claude-ai.md`), ou le désactiver dans les options. |
| « Sauvegardé, onglet encore ouvert » | Onglet navigué/déplacé pendant la sauvegarde, ou fermeture refusée | Rien à faire : la note est committée. Fermer l'onglet à la main. |

Tableau détaillé des reprises : `docs/recovery.md`.
