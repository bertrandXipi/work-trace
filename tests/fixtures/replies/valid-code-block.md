CAPTURE_ARCHIVE_V1
# Calcul du SHA-256 d'un fichier par blocs

## Objectif
Disposer d'une fonction Python fiable pour hacher de gros fichiers.

## Ce qui a réellement été fait ou testé
- Rapporté par l'utilisateur : test sur un fichier de 2 Go, résultat identique à `shasum -a 256`.

## Résultats et éléments réutilisables
```python
import hashlib

def sha256_file(path: str, chunk: int = 65536) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(chunk), b""):
            h.update(block)
    return h.hexdigest()
```

## Décisions prises et raisons
- Lecture par blocs de 64 Kio pour une mémoire constante.

## Incertitudes et éléments non faits
- Performances non mesurées.

## Prochaine action
Intégrer la fonction au script de sauvegarde.
