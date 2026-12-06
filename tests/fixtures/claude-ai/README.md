# Fixtures claude.ai (structure SUPPOSÉE, non validée)

Pages statiques **fictives** reproduisant une structure DOM *plausible* de claude.ai, utilisée par l'adaptateur `claude-ai-v1` (`validated: false`). Elles ne sont pas une copie du vrai site : les sélecteurs doivent être confirmés par la checklist de `docs/adapter-claude-ai.md` (T017/T018).

Sélecteurs supposés : `div.ProseMirror[contenteditable]` (champ), `button[aria-label="Send message"]` (envoi), `button[aria-label="Stop response"]` (génération), `[data-testid="user-message"]`, `div[data-is-streaming]` + `.font-claude-message` (réponses). URL de fil : `https://claude.ai/chat/<uuid>`.

| Fichier | Cas |
|---|---|
| `thread-ready.html` | Fil prêt : 2 échanges, champ vide, envoi désactivé. Base des scénarios simulés (fil court, long, code, réponse lente, stop, timeout, navigation, refus, hors format, double appui, reprise). |
| `draft.html` | Brouillon présent → `DRAFT_PRESENT`, champ jamais modifié. |
| `generating.html` | Génération en cours (bouton stop, `data-is-streaming="true"`) → `GENERATION_ACTIVE`. |
| `dom-changed.html` | Champ de saisie non reconnu → `ADAPTER_BROKEN` (AC-18). |
| `logged-out.html` | Déconnecté → aucune structure de fil → arrêt sûr. |

Le fil long et l'ancien résumé ressemblant sont construits par les tests à partir de `thread-ready.html`.
