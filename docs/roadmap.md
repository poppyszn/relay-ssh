# Roadmap

Where Relay is going: **the terminal that understands what's happening, and keeps you and your agents safe on real
systems.** Relay already knows each command, where it ran, whether it failed and what its output means. These build on that.

Nothing here is promised or dated. Each item gets its own design before it is built, and keeps the rules in
[AGENTS.md](../AGENTS.md).

## Next

In this order. It is built on the branch `next`, as an app of its own beside this one with its own copy of the data, and replaces
this one only when it has proven better.

1. **Terminals that keep running.** A small engine in the background owns the terminals, and the window attaches to them. They
   survive a closed window, a crash and an update of Relay. After a restart of the Mac the tabs, folders and connections come back;
   commands aren't run again. Quitting asks first. Reid sits in the menu bar with what is still running, and macOS notifications
   say when it is done.
2. **Agents on real systems.** Agents work through Relay on servers and databases, under its approval rules. An approval says what
   will happen and where, not only the command, with Reid at the gate, and counts the
   rows a statement is about. With it come tunnels (SSH, AWS SSM or a script of your own), each with its own switch and status, and
   Postgres through the official `psql`: read-only unless you say otherwise, with production marked. Relay also
   keeps a record, in memory only, of what each agent ran, where, who said yes and what came of it. All of it is built. This is what
   Relay is for, so it came first.
3. **Live reading.** Built. Each line is read once, as it arrives, and what matters so far stands beside "running": errors, warnings,
   what passed, progress. A flood shows counts and the newest lines, then catches up. A short output is kept back for at most 0.05
   seconds to be shown already read; the command is never slowed, and typing, passwords, questions and full-screen programs are never held.
   Web links and `file:line` open with ⌘-click. Another terminal renderer was tried and not taken (design, "While it runs").
4. **A small classifier.** See below.

Alongside, only where they are missed in daily use: split view, renaming and reordering tabs, several windows, search across tabs, one
sign-in shared by tabs on a server, a better import of `~/.ssh/config`, and settings in a file you can read.

## Reading any output

Today each view knows its own shape: table, log, JSON, YAML, Markdown. The goal is for Relay to understand output from any tool,
including ones that don't exist yet, on the Mac, offline, without code for each tool.

1. **A reading engine, without AI.** Built. It finds what output means from its shape: values every tool prints alike, lines from
   the same template, what changed since the last run, how the screen moved, and sections. The exit code always wins over a
   summary, anything unclear stays as printed, and every label points back to the line it came from. Relay keeps a record of
   where it reads wrong. Its parts (a summary bar, groups that fold, a diff, a timeline) are shared; the older views move onto
   them over time.
2. **A small classifier.** It gives each line one of a few fixed labels (error, step, result, heading, noise), and the engine
   builds the view from them. It never writes, changes or hides text; the exit code wins, and what it is unsure of stays as printed.
   The engine's rules are the first classifier. A model of a few megabytes, made from an existing one and running on the Mac, takes
   their place only if it clearly beats them on tools it never saw.

Extensions add to this: a file for a tool where reading isn't enough, or for what can be done with a row.

## Extensions

A small file teaches Relay a tool it doesn't know: how to recognise its output, how to read it as a table or log, and what can be
done with a row. Relay's own tools (Docker, `pm2`, Git and ports) are described this way already.

- **Made by an agent, from an example.** Choose "Make an extension" on a block, or paste output or code, and the connected agent
  writes the file. Relay tries it on that output and shows the result before it is kept.
- **A description, not a program.** It can't run code, read files or reach the network. Its actions are commands with blanks, typed
  where they can be seen, under the same approval rules as any other.
- Values from output are untrusted: they are quoted as one argument and never read by a shell as part of the command.
- Readable, and repairable by hand. One from somebody else shows its commands before it is turned on.

Next is opening the format to others.

## Later

Ideas, not promises.

- **Split view.** Two buttons by the tab bar split the tab beside or below, so an agent works in one half and a shell in the
  other, or several sessions are in view at once. Drag a tab into a side of the window to split it there, drag a pane to move it,
  and drag the line between them to resize. Each pane keeps its own blocks, views and keys, and the one with the keyboard is marked.
- **Compare two runs.** What is different between two runs of a command, or between two servers.
- **A readable view of a Postgres tab.** Its databases and tables in a list, a table's rows a page at a time with filters the
  database runs, and a box for longer queries with the result under it. Through `psql`, read-only unless the connection allows
  changes, with the prompt one key away. No editing of cells, table design, diagrams or other kinds of database.
- **Know before you run.** The effect of a risky command, shown for what you type as well as for what an agent proposes.
- **A memory you can search.** Earlier commands and their output, on every server. Off until it is turned on, encrypted, and easy to
  wipe. It changes the promise that output is never written to disk, so it needs its own design first.
- **What a public release needs:** signing and notarization with an Apple Developer account; signed updates, which the
  earlier Relay had (`git show legacy:docs/releasing.md`); and an answer from Anthropic about an app that starts the user's own
  Claude Code (design, section 5).
- **Touch ID for the vault.** Needs a signed app.

## Known problems

- Drawing a log of 100,000 lines holds the page for about 0.15 seconds.

## Not planned

What Relay will not become, and what a new idea has to answer first, is in [AGENTS.md](../AGENTS.md).
