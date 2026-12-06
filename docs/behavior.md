# Comportement exact

## Ce qui ne déclenche JAMAIS rien

La croix d'un onglet, Cmd/Ctrl+W, la fermeture d'une fenêtre ou de Firefox : **aucune** lecture, capture, question, requête, appel IA ou commit. L'extension n'a aucun listener d'onglet ni de navigation, aucun content script permanent, aucun accès `<all_urls>` (vérifié par `npm run audit:extension`).

## « Garder et fermer » (raccourci principal ou bouton)

L'onglet actif est figé au moment de l'appui (`tabId`, fenêtre, URL épurée, identifiants). Puis :

| Onglet | Ce qui se passe | Ce qui est enregistré |
|---|---|---|
| Domaine exclu (options / config hôte) | Rien : `EXCLUDED`. | Rien. |
| Page interne ou protégée (`about:`, PDF, AMO…) | Refus contrôlé, onglet ouvert. | Rien. |
| Chat IA connu **sans** adaptateur prêt | Rien n'est envoyé ni lu ; notification : copier le prompt de clôture (options), le coller soi-même, puis capturer la réponse par sélection. | Rien. |
| Chat IA avec adaptateur prêt (`claude-ai-v1` activé) | Précontrôles (fil identifié, champ vide, pas de génération) ; **un seul** prompt de clôture envoyé dans le fil ; attente de la **nouvelle** réponse terminée ; validation locale ; commit ; fermeture. | `chats/AAAA/MM/<id>.md` : la seule réponse de clôture + provenance, `completeness: unknown`, sans le fil. |
| Page web ordinaire | Extraction ponctuelle du contenu principal ; si trop longue : confirmation (OK = partiel, Annuler = rien). | `pages/AAAA/MM/<id>.md` : Markdown extrait, sans analyse IA. |

## « Capturer la sélection et fermer »

Sur n'importe quelle page injectable (y compris un chat non pris en charge) : seule la sélection et sa provenance sont enregistrées dans `selections/AAAA/MM/<id>.md`. Sélection vide : rien. Aucun prompt, aucune IA.

## Fermeture

L'onglet n'est fermé qu'après la réponse `saved`/`already_saved` de l'hôte (fichier relu + commit vérifié), et seulement s'il est toujours le même (même fenêtre, même URL). Sinon : « sauvegardé, onglet encore ouvert ». Tout échec (hôte absent, Git, réponse invalide, timeout) laisse l'onglet ouvert.

## Double appui

Pendant une opération sur un onglet, un nouvel appui ne relance rien (« déjà en cours »). En mode chat, un appui après un échec reprend l'opération **sans renvoyer le prompt** (voir `docs/recovery.md`).

## Git

Un commit par capture, ne contenant que ce fichier (index temporaire : les changements déjà indexés par l'utilisateur ne sont jamais embarqués). Aucun push, aucun remote. Les commits de capture n'exécutent pas les hooks Git ; le scanner de secrets de l'hôte bloque avant écriture.
