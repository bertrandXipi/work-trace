# Coût et quotas

## Chats : aucun second LLM

La note de clôture est demandée **dans le fil déjà ouvert** : c'est un vrai message envoyé au service (il apparaît dans l'historique de la conversation) et sa réponse compte dans le quota ou la facturation de **ce** service, comme n'importe quel message. Ordre de grandeur : une réponse de 300–500 mots, plus la relecture du fil par le modèle (un fil long coûte donc plus cher côté service).

Le produit n'appelle **aucun** autre LLM pour les chats : il n'envoie pas le fil à une API tierce, ne reformule pas la réponse, ne la vérifie pas par IA. Une validation locale (marqueur, sections, taille, refus) suffit à décider si la note est enregistrable.

## Pages et sélections : aucun LLM par défaut

Capture brute, sans analyse. Le worker facultatif (`docs/worker.md`) est désactivé (`aiMode: off`).

## Worker facultatif, s'il est activé

- `local` : pas de facture API ; consomme CPU/RAM/énergie de la machine.
- `remote` : facturé par le fournisseur choisi. Plafonds obligatoires : tokens d'entrée et de sortie par tâche, tokens et dollars par mois (usage réel renvoyé par l'API). Au plafond, tout est suspendu ; les pages restent capturées dans Git.
- Seule une sélection locale et bornée des passages part vers le modèle, jamais la page entière.
- Les tarifs utilisés pour le plafond en dollars sont ceux saisis dans `worker.json` : les vérifier sur la page de prix du fournisseur (ils changent).

État de consommation : `node ~/.local/share/work-trace/worker/cli.js status` ou le diagnostic de la page d'options.
