# Relay: working agreement

Relay is a terminal that shows command output in a readable form, with an assistant, connections and a
password vault in one sidebar. It starts, remembers and signs in to the tools you already use. It does not
replace them. How it works is in
[docs/design.md](docs/design.md), and what comes next in [docs/roadmap.md](docs/roadmap.md). **Read
[docs/design-language.md](docs/design-language.md) before changing anything the user sees.**

The app before this one, and its CLI, are whole on the `legacy` branch. Code comes back only when a build step needs it,
one piece at a time, with its tests and after a review. `git show legacy:<path>` reads it.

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

- `internal/term`: PTY sessions, the guarded loopback socket, the shell markers. `internal/config`, `paths`,
  `sshconfig`: saved connections and the ssh config generated from them. `internal/connections`: changing and
  importing them. `internal/vault`: the encrypted file and what each entry may be used for.
  `internal/backup`: the backup file, and which keys to write when restoring one. `internal/fsutil`: atomic file writes.
  `internal/ext`: declarative TOML tool extensions for actionable table rows. `internal/runbook`: saved multi-step runbooks.
- `app/`: the window, the menu, and what the page may ask Go for (`core.go`, `connections.go`,
  `vault.go`, `backup.go`, `runbooks.go`, `settings.go`; `prompt.go` works out which program is asking for a password). `app/web/src/session`: one tab;
  `recorder.ts` and `harvest.ts` turn finished output into page records. `app/web/src/views`: tables, logs, JSON,
  YAML, Markdown, Terraform, and the deterministic reading engine (`read/`, `blocks/`, `detect.ts`, `show.svelte.ts`). `app/web/src/actions`: row actions from extensions. `app/web/src/agent`: Claude Code as a
  conversation, from its hooks (`internal/term/agent.go`), and Antigravity, over its protocol (`acp.ts`, `internal/term/line.go`). `internal/assist` and `app/web/src/assist`: the sidebar's
  assistant and its tools, with Claude Code or Antigravity (`agy.go`); `internal/approve` decides which of its commands run without asking. `app/web/src/reid`: Reid, the companion in the bar at the bottom (`frames.ts` comes from the design; `reid.ts` decides what he does). `app/web/src/ui`: everything around it;
  `motion.ts` is how it comes and goes.
- `make app` builds `build/Relay.app`, and `make run` opens it. The version is in `app/macos/Info.plist`. There are no releases
  yet: a build is `make check`, the full `make checks`, then `make app` (signed ad hoc).
