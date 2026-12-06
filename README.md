# work-trace: "Keep and close"

A Firefox extension plus a Native Messaging host that saves, **on explicit action only**, the useful part of a tab
into a local Git repository readable in Obsidian: a closing note for an AI chat thread, a web page, or a selection.
Then it closes the tab.

I work with many AI threads open at once. The valuable part of each (what was actually done, decisions and why,
what is left) used to die with the tab. work-trace turns "close the tab" into "write it down, commit it, then close".

## How it behaves

- **Nothing is ever triggered by closing a tab.** No tab listener, no navigation listener: Cmd+W, the tab cross or
  quitting Firefox never read, capture, ask, call an AI or commit anything.
- **"Keep and close"** (shortcut or button) freezes the active tab, then:
  - on an AI chat: asks the assistant for a structured closing note with a versioned prompt
    ([`rules/chat-closing-prompt.md`](rules/chat-closing-prompt.md)): objective, what was *really* done or tested,
    reusable results, decisions and reasons, uncertainties, next action. It must separate what I reported from the
    assistant's unexecuted suggestions, and invent no tests, results or numbers;
  - on a page or a selection: saves cleaned content with its stripped URL.
- The host validates the note, **blocks it if a secret is detected** (nothing written, no commit, the value is never
  echoed back), writes atomically and makes a verified Git commit.

## Engineering

TypeScript strict monorepo (`shared`, `extension`, `host`, `worker`), Firefox MV3 bundled with esbuild, Native
Messaging protocol v2 with typed errors and limits, exact dependency pinning, an audit script that checks the
extension package has no network access and no keys. Released as V1 1.0.0 after real-world validation.

```sh
npm install
npm run typecheck && npm test && npm run lint
npm run build
npm run audit:extension
```

Docs (in French): install, exact behaviour, limits, incidents, recovery, acceptance criteria, human validation
protocol, decisions, in [`docs/`](docs/).

Licence: MIT.
