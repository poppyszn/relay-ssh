# Relay: working agreement

How it works is in [docs/design.md](docs/design.md), and what comes next in [docs/roadmap.md](docs/roadmap.md). **Read
[docs/design-language.md](docs/design-language.md) before changing anything the user sees.**

## The point of view

**The terminal that understands what's happening, and keeps you and your agents safe on real systems.**

It is made for one person: a developer who works in a terminal all day, on servers and cloud accounts that matter, with coding
agents beside them. It answers three questions for them, and everything in it serves at least one:

1. **What just happened?** Output that can be read at a glance, with the original one key away.
2. **What is about to happen?** What a command or an agent will change, and where, before it does.
3. **Who is in charge?** The person. Agents ask, secrets stay in the vault, and nothing is hidden.

It is one app with one voice. A connection, a password and Reid are all ways to answer those questions, not products
of their own.

## Do we need to make this app?

As another terminal, SSH manager, password manager or home for agents: **no.** Good ones exist, and Relay loses to each of them on
its own ground.

For what happens between them: **yes.** The terminal is the one place that sees the command, the machine it ran on, what came out
and who ran it. So it can explain a result, show what an agent is about to do in production, and withhold the password. Separate
tools each see only a part of that.

That is a claim to prove, not a fact. It holds if the owner works in Relay every day without going back to another terminal, and
lets an agent near a real system because of it. If the agent gate (roadmap, "Agents on real systems") is in daily use and neither
is true, stop adding and ask this again.

## What we don't build

- **A shell.** People keep their own, with their own setup.
- **A code editor.**
- **An agent or a chat model.** Relay shows and checks the agents people already use. It doesn't replace Claude Code,
  Antigravity or T3 Code.
- **AI that writes, changes or hides output.** The classifier only labels it.
- **A view written by hand for each tool.** The reading engine or an extension file does it.
- **A full database client.** Reading a result and approving a change, through `psql`. No schema designer, no diagrams.
- **Our own version of a protocol or an official tool.**
- **A general password manager.** The vault is for what a terminal asks for.
- **One command on many servers at once.**
- **Team accounts, or a service that Relay needs in order to work.**

## Before adding anything

More features don't make it better. Adding is easy, and each one is then drawn, tested, explained and carried for good. A new idea
has to pass all four:

1. Which of the three questions does it answer? None: don't build it.
2. Can something that is already here do it, with a small change? Then change that.
3. Would the owner use it every week? If not, it waits.
4. What does it replace or make simpler? If nothing, say what it costs.

Finish and prove the step in hand before starting another. "Then" and "Later" in the roadmap are ideas, not promises, and an idea
leaves the list as easily as it came. An agent that is asked for something on the list above, or that fails these questions, says
so before building it. The owner decides.

## Rules

Breaking one of these is a defect, not a trade-off.

1. **Go never interprets terminal output.** Bytes go from the PTY to the page with flow control. Go may look
   at the PTY's state (foreground process, echo setting), never at the text. Version 1 parsed the stream in
   Go: copying was slow, long output stalled, and the machine ran hot.
2. **The terminal never waits for formatting.** A view is built from output that has already been shown.
3. **The original text is always one key away,** and Copy never returns reformatted text by surprise.
4. **Official tools do the work:** `ssh`, `aws`, `docker`, `claude`. No protocol is reimplemented.
5. **No secret leaves the vault without a key press,** and the assistant can never see or request one.
6. **`connections.toml` stays readable and repairable by hand.**

Also:

- Relay stores no secrets by default. Saved ones live only in the age-encrypted vault, never in
  `connections.toml`, the generated SSH config or logs. Key passphrases and 2FA codes are never stored.
- Relay writes only to its own folder, `~/.ssh/relay-ssh.d/` and one marked block in `~/.ssh/config`.
  `known_hosts` is merged, never overwritten.
- Shell markers (OSC 133) can be printed by any program. They control display only, never a security decision.

## How to work

- **Test first** for anything that will be kept.
- **Hermetic tests.** Use temporary folders, never the real home. Never open a network connection or run `ssh`.
- **Atomic writes** for anything that could lock the user out of their hosts: temp file, then rename.
- **Conventional commits**, one per task.
- The app uses the real `~/.config/relay-ssh` and `~/.ssh`. `RELAY_SSH_HOME` moves both. Set it for anything you start
  yourself: `make run` opens the owner's own connections.
- Run the checks and read their output before saying something is done: `make check` is the gate, and
  `make checks` drives the real window (`ONLY=ssh,find` for some). Its `ssh` is a stand-in.

## Where things are

- `internal/engine`, `cmd/relay-engine`: the program that keeps terminals running without the window. `internal/term`: PTY sessions, the guarded loopback socket, the shell markers. `internal/config`, `paths`,
  `sshconfig`: saved connections and the ssh config generated from them. `internal/connections`: changing and
  importing them. `internal/vault`: the encrypted file and what each entry may be used for.
  `internal/backup`: the backup file, and which keys to write when restoring one. `internal/fsutil`: atomic file writes.
  `internal/ext`: declarative TOML tool extensions for actionable table rows.
- `app/`: the window, the menu, and what the page may ask Go for (`core.go`, `connections.go`,
  `vault.go`, `backup.go`, `settings.go`; `prompt.go` works out which program is asking for a password). `app/web/src/session`: one tab;
  `recorder.ts` and `harvest.ts` turn finished output into page records; `reader.ts` reads a running one, and `links.ts` finds what ⌘-click opens (`app/files.go`). `app/web/src/panes.ts`: how the panes of a split tab lie. `app/web/src/views`: tables, logs, JSON,
  YAML, Markdown, Terraform, and the deterministic reading engine (`read/`, `blocks/`, `detect.ts`, `show.svelte.ts`). `app/web/src/db`: the tables of a Postgres tab. `app/web/src/actions`: row actions from extensions. `app/web/src/agent`: Claude Code as a
  conversation, from its hooks (`internal/term/agent.go`), and Antigravity, over its protocol (`acp.ts`, `internal/term/line.go`); `ledger.ts` is the record of what agents ran, in memory only. `internal/assist` and `app/web/src/assist`: the sidebar's
  assistant and its tools, with Claude Code or Antigravity (`agy.go`); `internal/approve` decides which of its commands run without asking (`approve.go`), and says what a command will do (`effect.go`), which decides nothing. `app/web/src/reid`: Reid, the companion in the bar at the bottom (`frames.ts` comes from the design; `reid.ts` decides what he does). `app/web/src/ui`: everything around it;
  `motion.ts` is how it comes and goes.
- `make app` builds `build/Relay.app`, and `make run` opens it. `make next` builds Relay Next, which runs beside it with a copy of
  its data. The version is in `app/macos/Info.plist`. There are no releases
  yet: a build is `make check`, the full `make checks`, then `make app` (signed ad hoc).
