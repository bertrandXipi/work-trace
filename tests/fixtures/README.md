# Fixture corpus (T009)

**Anonymised, simulated** corpus: no real data, no accounts, no excerpts from real conversations. The chat pages use a **generic** DOM structure (`data-role="user|assistant"`, `.composer-input`, `.send-button`, `.stop-button`): this is **not** the DOM of claude.ai or any other service. The real selectors for adapter no. 1 are to be established in spike T017 against the real interface.

| File | Case covered |
|---|---|
| `pages/standard-article.html` | Standard web page: title, list, code block, table, link; plus navigation, cookie banner and a form (with a dummy password field) that must **not** be extracted. |
| `pages/long-documentation.html` | Long documentation (block repeated by the test beyond the limit) → `partial` truncation. |
| `pages/dynamic-page.html` | Dynamic page: content injected after load, extracted at trigger time. |
| `pages/code-page.html` | Code blocks with language, inline code, table, cleaned link, trapped `javascript:` link, image with alt text. |
| `pages/form-page.html` | Pre-filled form (username, password, hidden field, textarea, select): no value extracted. |
| `pages/selection-page.html` | Page with a selection placed at the top of the capture. |
| `chats/short-chat.html` | Short chat (4 messages). |
| `chats/long-chat.html` | Long chat (60 messages), for the "start out of context" case. |
| `chats/code-chat.html` | Chat with a code block. |
| `chats/generating-chat.html` | Generation in progress: last message `data-streaming="true"`, stop button present (French label « Arrêter »), send disabled → `GENERATION_ACTIVE`. |
| `chats/draft-chat.html` | Unsent draft in the input → `DRAFT_PRESENT`; the input must never be modified. |
| `replies/*.md` | Simulated closing replies; expected result of `validateClosingSummary` in `replies/manifest.json`. |

Closing replies:

- `valid-*`: exact marker, decorated marker (`**…**`), reply wrapped in a ```` ```markdown ```` block, CRLF line endings, code block, partial sections with reported context loss.
- `invalid-*`: missing marker, marker not on the first line, refusal (fr/en), truncated reply (unclosed code block), empty, prompt echo (user message captured instead of the reply), missing sections, too short.

Rules: adding a case means adding the file **and** its entry in `manifest.json` (otherwise the test fails). Never put a real secret, client name or private URL here.
