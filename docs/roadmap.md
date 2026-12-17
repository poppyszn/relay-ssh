# Roadmap

Where Relay is going: **you and your agents work in the same terminal, on the same real commands, and you can see and approve
everything.** Relay already knows each command, where it ran, whether it failed and what its output means. These build on that.

Nothing here is promised or dated. Each item gets its own design before it is built, and keeps the rules in
[CLAUDE.md](../CLAUDE.md).

## Next, in this order

1. **Output you can act on.** A row in a table offers what can be done with it: a container's logs, restart or shell; a pod's
   description; what is using a port. Relay types the real command where it can be seen, and risky ones ask first. No AI.
   Starts with Docker, `pm2`, Git and ports. Each tool is described in a file from the start, the same kind an extension uses.
2. **Failures that explain themselves.** One key on a failed command asks the connected agent for the cause and a fix that is
   ready to run. Nothing is sent before that key.
3. **Runbooks.** Finished blocks saved as steps with blanks to fill in, run again here or on another server, with a stop before
   anything risky. An agent can write one or follow one. Builds on 1.
4. **One command, many servers.** The same command on several connections, as one table with a column for the server. Production
   connections keep their own approval. Builds on 1.
5. **Mission control for agents.** Every agent in every tab in one place: working, finished or waiting, with a notification, its
   question answerable there, and what it changed.

## Reading any output

Today each view knows its own shape: table, log, JSON, YAML, Markdown. The goal is for Relay to understand output from any tool,
including ones that don't exist yet, on the Mac, offline, without code for each tool.

1. **Building blocks.** A few parts that any view is made from: a summary bar, a table, groups that fold, a tree, a diff, a timeline
   of steps, a log, and the original text. The views of today move onto them.
2. **A reading engine, without AI.** It finds what output means from its shape:
   - values every tool prints alike: `file:line`, addresses, ports, durations, sizes, counts, versions, and words like *passed*,
     *failed* or *error*;
   - lines printed from the same template, whose changing parts become columns;
   - what stays the same from run to run and what changes, so a repeated command shows what is new;
   - how the screen moves: rewritten lines are progress or steps, added lines are a log, a line that stays is a state;
   - sections, from blank lines, indentation and rules, with a stack trace kept under its error.

   This gives views such as test results, install and build steps, and a running app with its address and state. The exit code
   always wins over a summary, anything unclear stays as printed, and every label points back to the line it came from. Relay keeps
   a record of where it reads wrong.
3. **Our own small model, only if the engine falls short.** Relay's first AI of its own, separate from the agents it uses. A model of a few megabytes, made from an existing one, that runs on
   the Mac. It labels lines and parts of lines and never writes text, so it can't invent a result. It learns from tools run twice,
   once readable and once as JSON, so the JSON says what each line means. It ships only if it clearly beats the engine on tools it
   never saw. The record from step 2 decides whether it is needed.

Extensions add to this: a file for a tool where reading isn't enough, or for what can be done with a row.

## Extensions

A small file teaches Relay a tool it doesn't know: how to recognise its output, how to read it as a table or log, and what can be
done with a row. Relay's own tools are described the same way, so nothing is possible for them only.

- **Made by an agent, from an example.** Choose "Make an extension" on a block, or paste output or code, and the connected agent
  writes the file. Relay tries it on that output and shows the result before it is kept.
- **A description, not a program.** It can't run code, read files or reach the network. Its actions are commands with blanks, typed
  where they can be seen, under the same approval rules as any other.
- Values from output are untrusted: they are quoted as one argument and never read by a shell as part of the command.
- Readable, and repairable by hand. One from somebody else shows its commands before it is turned on.

The format settles while item 1 is built. Opening it to others comes after that.

## Small, and soon

- **Tell me when it's done.** A notification when a long command ends or fails in a tab that isn't in front.
- **Pick up where you left off.** Tabs, folders and connections come back after a restart. Commands aren't run again.

## Then

- **Split view.** Two buttons by the tab bar split the tab beside or below, so an agent works in one half and a shell in the
  other, or several sessions are in view at once. Drag a tab into a side of the window to split it there, drag a pane to move it,
  and drag the line between them to resize. Each pane keeps its own blocks, views and keys, and the one with the keyboard is marked.
- **Live blocks.** A pinned command refreshes in place and marks what changed. Several side by side make a dashboard. Only commands
  that read can be pinned.
- **Compare two runs.** What is different between two runs of a command, or between two servers.
- **Know before you run.** What a risky command will touch, before it runs: the files, the server, or the tool's own dry run. For
  what you type and for what an agent proposes.
- **Project awareness.** A folder's scripts, Make targets and containers, ready to run.
- **Share a block.** A command and its output as an image or Markdown, with likely secrets hidden.
- **A memory you can search.** Earlier commands and their output, on every server. Off until it is turned on, encrypted, and easy to
  wipe. It changes the promise that output is never written to disk, so it needs its own design first.

## Later

- **T3 Code threads in Relay.** List, open, answer and start threads of the T3 Code that is already running, through its `t3`
  commands and its MCP server. Not through its internal connection, and without bundling its engine. First to find out: whether an
  agent's approvals can be answered from outside.
- **Answer from your phone.** An agent's question, answered away from the desk. Needs a service outside the Mac.
- **Codex**, in a tab and in the sidebar. It may come through T3 Code instead.
- **What a public release needs:** signing and notarization with an Apple Developer account; signed updates, which the
  earlier Relay had (`git show legacy:docs/releasing.md`); and an answer from Anthropic about an app that starts the user's own
  Claude Code (design, section 5).
- **Touch ID for the vault.** Needs a signed app.
- **Remote Desktop, in a window of its own.** Saved RDP connections open in a separate window instead of a tab, with the vault
  filling the password and jump hosts as for SSH. The earlier Relay's working client is on `legacy`, and comes back after a review.

## Known problems

- Drawing a log of 100,000 lines holds the page for about 0.15 seconds.

## Not planned

A code editor, team accounts, and an assistant of our own: the sidebar and conversations keep using the agents you already have,
such as Claude Code and Antigravity. The small reading model above is the one exception, and it only labels output.
