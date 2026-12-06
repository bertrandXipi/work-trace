# Adaptateur `claude-ai-v1` — mode chat

> **État : NON VALIDÉ sur l'interface réelle** (`validated: false`). Développé et testé uniquement sur des fixtures fictives (`tests/fixtures/claude-ai/`). Il est **inactif par défaut** : la commande principale sur claude.ai renvoie `UNSUPPORTED_SITE` et propose le mode sélection, tant que l'utilisateur ne l'a pas activé explicitement après la checklist ci-dessous.

## Déroulé (design §5)

1. **Background** : cible figée, exclusions vérifiées **avant** toute injection (T070), adaptateur prêt ? (`chat-catalog.ts`).
2. **Phase courte**, dans l'onglet (`injected/chat-controller.ts`, awaitée par `executeScript`) :
   - précontrôles sans effet de bord : URL `https://claude.ai/chat/<uuid>` (fil identifiable), structure attendue présente (sinon `ADAPTER_BROKEN`), champ vide (sinon `DRAFT_PRESENT`, champ jamais modifié), aucune génération (sinon `GENERATION_ACTIVE`) ; mémorisation des messages existants ;
   - insertion du prompt versionné `chat-closing-v1` (`execCommand('insertText')`, repli : paragraphes + événement `input`) et vérification qu'il est présent tel quel ;
   - bouton d'envoi devenu actif, puis **un seul clic** ;
   - attente (≤ 10 s) d'un **nouveau** message utilisateur identique au prompt. Texte resté dans le champ → `NOT_SUBMITTED` (notre texte est retiré) ; champ vidé sans message visible → `SUBMISSION_UNCERTAIN`, **aucun renvoi**.
3. **Phase longue**, dans l'onglet : `MutationObserver` sur `main` + contrôle périodique ; la réponse retenue est le **premier message assistant qui suit** le message du prompt et n'existait pas avant. Fin = `data-is-streaming="false"` **et** bouton stop absent **et** texte stable pendant `stabilityMs` (1,5 s par défaut). Timeout global (180 s par défaut, 30–900 s). Changement d'URL/fil, message du prompt retiré du DOM → `THREAD_CHANGED`. Observer et timers nettoyés dans tous les cas.
4. Extraction Markdown de la **seule** réponse (`.font-claude-message` : titres, listes, code avec langage, liens, ordre), validation locale (`validateClosingSummary` : marqueur, sections, taille, refus, troncature), puis `runtime.sendMessage` → réveil du background.
5. **Background** : jeton + onglet vérifiés, URL du fil identique, revalidation, requête `chat_closing_summary` (`summary_only`, `siteAdapter`, `promptVersion`), hôte natif, commit vérifié, garde de fermeture, `tabs.remove` du seul onglet figé.

Aucun second LLM ; seul `summaryMarkdown` part vers l'hôte (ni fil, ni DOM). Le fichier porte `completeness: unknown` et la mention « Synthèse produite par le service IA dans la conversation, pas une transcription ».

## Reprise sans second prompt (T084, AC-06)

L'état minimal de l'opération (cible figée, IDs, jeton, requête prête) est dans `storage.session` (`chatOperations`).

| État | Nouvel appui sur le raccourci |
|---|---|
| `submitting` (< 60 s), `waiting` (< timeout + 30 s), `saving` | « déjà en cours » : rien n'est envoyé. |
| `reply_ready` (Git/hôte en échec après réponse) | Renvoie **la même requête** (mêmes `requestId`/`captureId`/contenu). |
| `uncertain`, `failed_after_submit` (timeout, réponse invalide, fil changé…), `waiting` expiré | **Reprise en lecture seule** : retrouve le dernier message utilisateur égal au prompt et sa réponse ; attend si elle est encore en génération ; **n'envoie jamais**. Prompt introuvable → `NOT_SUBMITTED`, l'état est effacé ; un appui suivant relancera explicitement. |

Double appui, réinjection du script : l'attribut `data-work-trace-chat` sur `<html>` et l'état du contrôleur renvoient `busy`.

Limite : après un redémarrage de Firefox, `storage.session` est vidé ; un nouvel appui enverrait un nouveau prompt. Si un prompt de clôture est déjà dans le fil, préférer « Capturer la sélection » sur la réponse.

## Sélecteurs supposés (à confirmer)

| Rôle | Sélecteur |
|---|---|
| Champ de saisie | `div.ProseMirror[contenteditable="true"]` |
| Envoyer | `button[aria-label="Send message"]`, `button[aria-label="Envoyer le message"]` |
| Arrêter (génération en cours) | `button[aria-label="Stop response"]`, `button[aria-label="Arrêter la réponse"]` |
| Message utilisateur | `[data-testid="user-message"]` |
| Réponse assistant | `div[data-is-streaming]` (valeur `true` pendant la génération), contenu `.font-claude-message` |
| Conteneur observé | `main` |
| Fil | URL `https://claude.ai/chat/<uuid>` |

## Checklist de validation réelle (T017, T018, T083 — Bertrand)

Compte de test, conversation sans donnée sensible. Extension chargée via `about:debugging`, hôte installé (`docs/host.md`), vault de test.

1. **Observer le DOM (T017)** : dans un fil existant, inspecteur Firefox. Vérifier chaque sélecteur du tableau ; noter les écarts (libellés `aria-label` selon la langue, attribut de streaming, conteneur du texte de réponse). Pendant une génération : présence du bouton stop et de `data-is-streaming="true"`.
2. **Activer l'adaptateur** (console du background, `about:debugging` → Examiner) :
   `await browser.storage.local.set({ adapterOverrides: { 'claude-ai-v1': 'enabled' } })`
3. **Saisie/envoi (T018)** : fil court prêt, champ vide → raccourci. Attendu : le prompt apparaît **une fois** comme message utilisateur, la réponse se génère, puis fermeture de l'onglet et note dans `chats/AAAA/MM/`. Si le texte n'apparaît pas ou n'est pas envoyé (site refusant les événements synthétiques) : noter l'erreur (`NOT_SUBMITTED`), **ne pas contourner**, désactiver l'adaptateur (`'disabled'`).
4. **Cas T083 réels**, un par un : fil long ; fil avec code ; réponse lente ; bouton « Arrêter » pendant la génération (attendu : pas de note valide, onglet ouvert) ; brouillon dans le champ (attendu : rien n'est touché) ; double appui rapide (un seul prompt) ; changement de conversation pendant l'attente (onglet ouvert, pas de note) ; session expirée.
5. **Reprise** : couper l'hôte (renommer temporairement le manifest natif) → raccourci → attendre la réponse → onglet ouvert ; restaurer l'hôte → raccourci → note créée **sans nouveau prompt**.
6. Si tout est conforme : passer `validated: true` dans `extension/src/background/chat-catalog.ts` et `claude-ai.ts`, consigner la date et la version de l'interface dans `docs/decisions.md`. Sinon : corriger les sélecteurs (`CLAUDE_SELECTORS`) et les fixtures, relancer les tests, recommencer.

## Mesures (T086)

`storage.local.chatMetrics` (50 dernières opérations, sans contenu, sans URL) : `adapterId`, `ok`, `code`, `precheckMs`, `submitMs`, `waitMs`, `replyChars`. Consultables dans la console du background ; exploitables pour mesurer latence de bout en bout, taux de réponses identifiées et taux d'échec lors de l'essai réel.

Limites observées sur fixtures : la détection de fin dépend de `data-is-streaming` et du bouton stop, **hypothèses** à confirmer ; un changement de libellé ou de structure désactive l'automatisation (`ADAPTER_BROKEN`) au lieu d'envoyer à l'aveugle.

## Ajouter un second adaptateur (T094, ex. chatgpt.com)

1. Observer l'interface réelle (même checklist, étape 1).
2. Créer `extension/src/injected/chat-adapters/<site>.ts` implémentant `ChatAdapter` (aucun code partagé implicite avec claude-ai hormis `dom-wait`, `dom-markdown`, `adapter-interface`).
3. L'enregistrer dans `registry.ts` et dans `CHAT_ADAPTERS` (`chat-catalog.ts`) avec `validated: false` ; vérifier que le site figure dans `KNOWN_CHAT_SITES`.
4. Fixtures `tests/fixtures/<site>/` + simulateur, et **tous** les tests de `chat-controller.test.ts` / `chat-flow.test.ts` rejoués pour ce site (T067–T086).
5. Validation réelle puis `validated: true`. Jamais d'activation d'un adaptateur incomplet.
