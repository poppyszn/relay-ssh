# Design language

Read this before changing anything the user sees. A screen that breaks one of these is a defect. When in doubt, copy what the
table, log and JSON views already do (`app/web/src/views`).

## The look

- **Text on the page, not boxes.** Views are coloured text on `--bg`. No cards, pills, badges, coloured side bars or dividing
  lines inside a view. `--l1` is for hover and for a row being acted on; `--l2` for raised things such as menus and dialogs.
- **One accent** (`--accent`), only for focus and selection: the focused control, the picked cell, the chosen filter, the
  marker beside the focused block. Never for decoration or emphasis.
- **Meaning colours:** `--ansi-2` added or good, `--warn` changed or warning, `--err` removed, failed or dangerous. Colour is
  never the only signal: a word or symbol says the same thing.
- **Greys for weight:** `--text` what matters, `--body` content, `--sec` supporting, `--muted` labels and hints.
- **Size and change, where words are slow:** a thin bar of meaning colours (6 px, rounded, striped for "replaced") with the
  same counts in words under it, and old values struck through in `--err` beside new ones on `--l1`. The Terraform plan map
  is the example. Use these only where a view summarises changes.
- **Corners:** 3–4 px on rows and fields, 6–8 px only on menus and dialogs.
- Every colour comes from the variables in `style.css`, which have a dark and a light value. No hex values in components.

## Type

- **Geist Mono** for output and everything in a view that came from it. **Geist Sans** (`--ui`) for Relay's own words:
  captions, buttons, labels, notes.
- Only the bundled weights: Mono 400, 500 and 700; Sans 400 and 500. No 600, no italic. The Mac fakes anything else.
- 12 px minimum, always as `calc(12px * var(--k))` so text size follows the setting. Rows use `line-height: var(--row)`.

## A view

- It starts from the original output and never changes it. Copy and ⌘R follow the rules in [AGENTS.md](../AGENTS.md).
- Actions live in the block's caption (Filter, Original, Copy…), not in a toolbar of the view's own. Filtering uses `Bar.svelte`
  and is opened through the view's `search()`. Keep only the main actions in the caption — view menu, Original,
  Filter/Search, Copy output and Explain on a failure — and put the rest (Copy command, Run again, Save as runbook, Ask)
  behind a `⋯` menu.
- Fold arrows (▸ ▾) hang in the left margin, as in the log and JSON views. Folded rows say how much is inside: "4 lines".
- Long lists draw only what is on screen (`Rows.svelte`).
- Selecting across rows copies the printed lines (`lines()`), in the order they were printed.

## Words

- Sentence case everywhere: "Changes to outputs", not "Changes to Outputs".
- Plain verbs: Open, Close, Filter, Copy, Show all. Say what happened and what to do next.
- Use Relay's words: connection, block, view, original, vault, jump host, port forward, assistant.

## Behaviour

- Everything works from the keyboard, with a visible focus. Anything you can click is a `button` or a real control.
- Nothing appears from nowhere: things come and go through `motion.ts`, which respects reduced motion.
- The terminal never waits for a view: parsing runs in slices (`source.ts`), and short output is ready in the same frame.

## Before saying it's done

A window check in `checks.ts` for the new screen, `make check`, `make checks ONLY=<the area>`, and a look at a screenshot in
both themes.
