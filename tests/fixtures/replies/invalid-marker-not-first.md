Voici la note demandée :

CAPTURE_ARCHIVE_V1
# Renommage par lot des fichiers .jpeg en .jpg

## Objectif
Renommer tous les fichiers `.jpeg` d'un dossier en `.jpg` sans perte.

## Ce qui a réellement été fait ou testé
- Rapporté par l'utilisateur : essai à blanc avec `echo mv`, puis exécution réelle ; 14 fichiers renommés.

## Résultats et éléments réutilisables
Commande zsh : `for f in *.jpeg; do mv -- "$f" "${f%.jpeg}.jpg"; done`

## Décisions prises et raisons
- Essai à blanc d'abord, pour éviter un écrasement.

## Incertitudes et éléments non faits
- Absence de doublons `.jpg` préexistants non vérifiée (proposition de l'assistant, non exécutée).

## Prochaine action
Vérifier les doublons avec `ls *.jpg | sort | uniq -d`.
