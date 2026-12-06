# Protocole d'essai réel (T127)

Durée : 5 jours ouvrés minimum, sur le vrai vault (`~/work-memory`), après la checklist `docs/human-validation.md`.

## Pendant l'essai

- Utiliser « Garder et fermer » à chaque fin de fil IA utile et sur les pages à garder ; la sélection pour le reste.
- Ne rien changer au code ; noter chaque incident dans un fichier hors vault (`~/work-trace-essai.md`) : date, site, commande, message affiché, onglet fermé ou non.

## Mesures quotidiennes (5 min)

```sh
git -C ~/work-memory log --since=yesterday --oneline --grep='^work-trace:' | wc -l      # captures du jour
git -C ~/work-memory log --since=yesterday --name-only --format= | sort | uniq -d        # doublons (doit être vide)
```
Options → « Mesures chat » : taux de réussite, durée médiane, codes d'échec.

| Indicateur | Objectif |
|---|---|
| Prompts de clôture envoyés deux fois dans un même fil | **0** |
| Onglets fermés sans note committée | **0** |
| Mauvais onglet fermé | **0** |
| Notes de chat jugées exactes (relire 3 notes/jour contre le fil) | ≥ 80 % sans erreur de fond |
| Captures de page utiles (contenu principal présent) | ≥ 80 % |
| Coût / quota observé côté service de chat | noter ; pas d'objectif |
| Coût du worker (si activé) | ≤ budget configuré |

## Fin d'essai

- Synthèse dans `docs/decisions.md` (entrée datée) : indicateurs, incidents, corrections à faire.
- Si les objectifs « 0 » sont tenus et les exactitudes acceptables : cocher T127, geler la V1 (`CHANGELOG` 1.0.0).
