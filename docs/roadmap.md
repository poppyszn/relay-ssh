# Roadmap

Where Relay is going: **you and your agents work in the same terminal, on the same real commands, and you can see and approve
everything.** Relay already knows each command, where it ran, whether it failed and what its output means. These build on that.

Nothing here is promised or dated. Each item gets its own design before it is built, and keeps the rules in
[CLAUDE.md](../CLAUDE.md).

## Next, in this order

1. **Output you can act on.** A row in a table offers what can be done with it: a container's logs, restart or shell; a pod's
   description; what is using a port. Relay types the real command where it can be seen, and risky ones ask first. No AI.
   Starts with Docker, `pm2`, Git and ports.
2. **Failures that explain themselves.** One key on a failed command asks the connected agent for the cause and a fix that is
   ready to run. Nothing is sent before that key.
3. **Runbooks.** Finished blocks saved as steps with blanks to fill in, run again here or on another server, with a stop before
   anything risky. An agent can write one or follow one. Builds on 1.
4. **One command, many servers.** The same command on several connections, as one table with a column for the server. Production
   connections keep their own approval. Builds on 1.
5. **Mission control for agents.** Every agent in every tab in one place: working, finished or waiting, with a notification, its
   question answerable there, and what it changed.

## Later

- **T3 Code threads in Relay.** List, open, answer and start threads of the T3 Code that is already running, through its `t3`
  commands and its MCP server. Not through its internal connection, and without bundling its engine. First to find out: whether an
  agent's approvals can be answered from outside.
- **Codex**, in a tab and in the sidebar. It may come through T3 Code instead.
- **What a public release needs:** see [releasing.md](releasing.md).
- **Touch ID for the vault.** Needs a signed app.

## Known problems

- Drawing a log of 100,000 lines holds the page for about 0.15 seconds.

## Not planned

A code editor, an AI model of our own, and team accounts.
