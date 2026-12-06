# claude.ai fixtures (ASSUMED structure, not validated)

**Fictional** static pages reproducing a *plausible* claude.ai DOM structure, used by the `claude-ai-v1` adapter (`validated: false`). They are not a copy of the real site: the selectors must be confirmed with the checklist in `docs/adapter-claude-ai.md` (T017/T018).

Assumed selectors: `div.ProseMirror[contenteditable]` (input), `button[aria-label="Send message"]` (send), `button[aria-label="Stop response"]` (generation), `[data-testid="user-message"]`, `div[data-is-streaming]` + `.font-claude-message` (replies). Thread URL: `https://claude.ai/chat/<uuid>`.

| File | Case |
|---|---|
| `thread-ready.html` | Thread ready: 2 exchanges, empty input, send disabled. Base for the simulated scenarios (short thread, long thread, code, slow reply, stop, timeout, navigation, refusal, off-format reply, double press, resume). |
| `draft.html` | Draft present → `DRAFT_PRESENT`, input never modified. |
| `generating.html` | Generation in progress (stop button, `data-is-streaming="true"`) → `GENERATION_ACTIVE`. |
| `dom-changed.html` | Input not recognised → `ADAPTER_BROKEN` (AC-18). |
| `logged-out.html` | Logged out → no thread structure → safe stop. |

The long thread and the look-alike previous summary are built by the tests from `thread-ready.html`.
