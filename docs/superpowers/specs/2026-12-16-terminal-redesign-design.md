# Relay: the terminal redesign

Date: 2026-12-16. Status: draft for owner review.
Screens: https://claude.ai/artifact/4fr1pzBi8NBAiFGXxBNkZd (style: "Overline")

## 1. What we are building

Relay becomes a terminal that shows command output in a readable form, the way a Markdown renderer
shows Markdown. You type ordinary commands into your ordinary shell. Around that sit three things in
one sidebar: an assistant, your connections, and a password vault.

Relay starts, remembers and signs in to the tools you already use. It does not replace them.

**The first usable version** is local and SSH sessions in tabs, with table, log and JSON/YAML views
(steps 1 to 3 below). The owner should be able to use it for daily work.

**Not in this redesign:** split panes, the file browser, the port-forward panel and Remote Desktop.
Their code stays on the `legacy` branch. Saved RDP connections stay in
`connections.toml` untouched and are listed as "Not available in this version".

## 2. Rules

These replace the three invariants in `CLAUDE.md` for the app when step 2 starts. The CLI keeps its own.

1. **Go never interprets terminal output.** Bytes go from the PTY to the page with flow control.
   Go may look at the PTY's state (foreground process, echo setting), never at the text.
2. **The terminal never waits for formatting.** A view is built from output that has already been shown.
3. **The original text is always one key away,** and Copy never returns reformatted text by surprise.
4. **Official tools do the work:** `ssh`, `aws`, `docker`, `claude`. No protocol is reimplemented.
5. **No secret leaves the vault without a key press,** and the assistant can never see or request one.
6. **`connections.toml` stays readable and repairable by hand.**

Removed: the permanent ban on tabs and scrollback, which described the CLI. Kept: the reason v1
failed. Go parsing a terminal stream is still forbidden and still checked by the guardrails.

## 3. The session page

### Structure

A tab is a page of finished commands with one live xterm.js terminal at the bottom.

- **Finished command:** page content, drawn from a stored record.
- **Live terminal:** holds the prompt being typed and the running command. The shell still owns line
  editing, completion and history. The PTY always has the full height of the tab, so programs see a
  stable size; only the rows in use are visible.
- **Full-screen program** (`vim`, `htop`, `less`): when the alternate screen is active, the live
  terminal fills the tab. On exit the page returns as it was.
- **No shell integration:** the tab is one plain xterm, exactly like an ordinary terminal.

### Command record

`id, command, cwd, branch, host, startedAt, duration, exitCode, lines, dropped, ranBy`

`lines` are the rows the terminal ended up showing, with wrapped rows joined and colours kept as style
runs. This is what "Raw" shows and what Copy uses. Progress bars therefore appear in their final state,
as they do in any terminal.

Limit: 200,000 lines for one tab, adjustable in Settings. The oldest lines go first and the page says how
many were dropped. Nothing is written to disk. The prototype measures the memory this takes; if it is too
much, the default comes down.

### Shell markers

Today's markers are A (prompt start), B (prompt end) and D (finished, with exit code). We add
C (command started), so timing and the start of output no longer depend on guessing from Enter:
`preexec` in zsh, `PS0` in bash 4.4 and later, a DEBUG trap in the older bash that ships with macOS.

Integration hides the user's own prompt, because the page shows directory and branch above the command.
A setting, "Keep my prompt", turns that off.

Any program can print these markers. They control display only. No security decision may use them.

### Moving finished output into the page

This is the riskiest part. The prototype compares two methods:

- **Snapshot:** read the finished rows from xterm, add them to the page, clear xterm.
- **Swap:** split the stream at the D marker, keep the finished terminal until it has been read in
  small pieces, and send later bytes to a new terminal.

### Suggestions at the prompt

While a command is typed, the rest of an earlier one shows in grey. → takes it and ⌥→ takes one word.

- It is the newest command that starts the same: from this folder, then any folder, then the shell's history file. Commands
  that weren't found, or that the assistant ran, don't count. Folders are only known for what ran since Relay started.
- On another machine, where blocks are on, they come from what ran there since Relay started and from that shell's own last
  500 commands. The line that turns blocks on reads those once and tells them to the page, which believes it only while a
  prompt is being drawn. Each host and user has its own: nothing typed on one is offered on another, or on this Mac.
- Nothing is sent anywhere or written. It is drawn over the terminal, so it is never part of what is run or copied.
- Where zsh-autosuggestions is loaded, Relay suggests nothing.

## 4. Views

A view is a separate unit: `detect(sample) -> confidence` and `render(record)`. It can't change the record.

- Detection reads the command name and at most the first 200 lines.
- High confidence shows the view. Medium confidence shows the original with a quiet offer. Low shows nothing.
- ⌘R switches between view and original. Choosing "Always show original for this command" is remembered.
- Only visible rows are drawn. Parsing runs on the page in slices of 8 ms, not in a worker: copying a large
  result back from one would hold the page longer than the parsing does. Short output is ready in the same frame.
  Above 20 MB, or once the beginning of the output is gone, the original is shown (a log can still be a log).
- A parse that fails at any point returns to the original with no error dialog.

| View | Recognises | Does |
|---|---|---|
| Table | Aligned headers and columns: `docker ps`, `kubectl get`, `ps`, `df`, `systemctl` | Sort, filter, copy a cell, row or column |
| Log | Repeated timestamps or levels: `journalctl`, `docker logs`, `tail -f` | Highlight levels, filter, pause and follow, collapse repeats, keep stack traces together |
| JSON/YAML | Output that parses completely | Collapse, search, copy a value or its path |
| Markdown | A `.md` file printed whole (`cat`, `curl`, `git show x:README.md`), answers from `claude -p` and similar | Headings that fold, search, follow a link, copy a code block |

Markdown found anywhere else is only offered. Its HTML is reduced to text, pictures to their description, and nothing
is loaded. Only web and mail links open, and only on a click. Above 300,000 characters the original stays.
YAML is only detected when the command or file name says so, because most plain text is valid YAML.
The log view also works while a command is still running, reading completed lines from the live terminal.
Scrolling up pauses the view. It doesn't stop the program. While a command runs the view keeps its last 10,000 lines,
and gives way to the terminal when output comes too fast to follow or the program rewrites its own lines.

Selecting inside one row copies that text. Over several rows of a table or log it copies the printed lines; in JSON,
the rows as shown. "Copy output" is always the original. Find searches the original too, and shows it.

## 5. Connections

A connection is a saved command with named fields. An adapter turns it into an argument list:
`validate(profile)`, `argv(profile)`, `check()` (is the tool installed, is its sign-in valid).

| Type | Runs | Fields |
|---|---|---|
| `ssh` | `ssh` through the generated config, as today | as today |
| `ssm` | `aws ssm start-session` | instance, region, AWS profile |
| `command` | the saved command line, in your login shell | command |

- `ssh` and `ssm` are built as argument lists, which no shell ever splits. `aws` is started by the login shell
  (`exec "$@"`), because an app opened from the Finder has no PATH to find it or its plugin with. A custom command is your own
  command line, so it runs in your login shell, exactly as if you had typed it.
- Values are refused if they start with `-` where a tool could read them as an option, or contain
  control characters.
- The form and the list both show the exact command Relay will run. For SSH that is `ssh <name>`, using the
  generated config, with "Show settings" listing host, user, key, jump host and forwards. Flags can't show
  it truthfully: `-J` has no way to give a jump host its own key.
- `~/.ssh/config` applies when connecting, unless turned off in Settings. Today the app ignores it.
- Automatic reconnect only happens when the login needs nothing from you. Otherwise Relay waits for a key.
- A `command` connection that came from a backup must be confirmed once before it runs, because a
  backup could contain anything.
- New optional fields: `production` (true or false) and `approvals` (`ask`, `read-only`, `all`).
  `all` is refused when `production` is true.
- AWS credentials are never read or copied. "Sign in again" runs `aws sso login` in a tab.

The CLI opens all three types with the same adapters and the same single `exec`. This needs a line
budget increase, to be justified in `CLAUDE.md` when the work is done.

### Backup and restore

One file encrypted with a **backup passphrase**: connections, SSH keys Relay manages, and optionally
the vault. The vault inside stays encrypted with the master password as well.

- Keys that are only linked are not included. The screen lists them by name.
- Restore shows the contents first, then offers Keep both, Replace mine, or Skip for name clashes.
  It validates everything before it writes anything.
- Old backups still restore.

## 6. Vault

Entries today hold one password per connection. They become:
`id, name, purpose, secret, uses[], lastUsed`, where a use is one of:

- `prompt`: a program and a target, such as ssh on `admin@10.20.8.14:22`, or sudo on `db-prod-02`.
- `env`: a variable name and the programs it may be given to, such as `PGPASSWORD` for `psql`.

A prompt entry may name several hosts or a range. It is offered on remote, unverifiable prompts only if
"Allow on remote hosts" is on for that entry. The password that logs in to that same host is shown without it,
saying it isn't allowed there yet; the card can allow it, and filling still needs ⌘⇧↵.

Existing entries are converted once, after a copy of the old file is kept. The encryption, idle lock and
"re-enter the master password to reveal" stay as they are.

### Fill prompts

| | Verified | Not verified |
|---|---|---|
| Signal | The PTY has echo off and line mode on, and the foreground process is a known program | Text that looks like a password prompt, from a remote session |
| Examples | ssh login, local sudo, psql | sudo on a server |
| Main action | Fill (↵) | Type it myself (Esc); filling needs ⌘⇧↵ |

- The target comes from the running process's arguments and `ssh -G`, not from the prompt text. A server
  can choose the words of some ssh prompts.
- "Known program" means the resolved path of the executable. If the path differs from the one seen when
  the entry was saved, the prompt is treated as not verified.
- If you start typing, the card closes and your keys go to the terminal. Enter is ignored for the first
  400 ms, so a key already on its way can't fill a password.
- Only entries whose use matches are offered. "Choose another" lists the rest and names the mismatch.
- The secret is written once by Go, directly to the PTY. It never enters the page.
- If the prompt has gone or the foreground process has changed when you press Fill, nothing is sent.
- 2FA codes are never stored or offered.

This replaces today's automatic fill.

### Offer to save

Go holds what was typed at a verified prompt in memory until the outcome is known, then offers to save
it or wipes it. It is never offered for a prompt that wasn't verified. "Never for this host" is remembered.

### Supplying a secret to one command

Local shells with integration only. Go passes the value through a one-use private pipe; the shell hook
exports it for the next command and unsets it afterwards. The value never appears in the command line,
shell history or the page. The program it runs can read it, as with any environment variable.

## 7. Agent view

Typing `claude` in a local tab opens a drawn conversation. The installed, unmodified CLI runs in the
terminal underneath, started and signed in to by the user as always. It reports what it does through its
own documented hooks, and the page draws the conversation from those. ⌘R shows its own screen for the same
session at any moment. (The first plan was its structured mode. That was dropped: how it asks for permission
there isn't documented, and ⌘R would have had to start the session again.)

- `agent.sh` wraps `claude` in Relay's shell startup and adds the hooks with `--settings`, for that run
  only. `claude -p`, its other commands, pipes and runs with their own `--settings` are left alone.
- Hooks post to the loopback server with a secret only that tab's Claude Code gets. Go passes the events on
  unread (`internal/term/agent.go`); `app/web/src/agent/talk.ts` turns them into the conversation.
- A permission question is held until the page answers. Claude Code shows it on its own screen too, and an
  answer there counts. Without a page, nothing is held. Its own permission settings decide what is asked.
- What is typed is pasted into the terminal. Claude Code's own commands, such as `/model`, show its screen.
- Dialogs that no hook reports are recognised by the foot of the screen, and nothing is typed into them.
- Commands the agent ran use the same table, log and JSON views. The conversation stays in the session as
  a view once Claude Code ends.
- Relay never shows a login form for an agent, and never reads its credentials.
- Not shown: how much of the context is used (hooks don't say), and earlier messages of a resumed session.
- Find goes through a running conversation as it is drawn, and opens a closed tool that holds a match. Codex later.

**Policy** (https://code.claude.com/docs/en/legal-and-compliance, read 2026-12-17). Others, T3 Code among them, drive the
user's own signed-in Claude Code too. Anthropic's page allows a user to sign in to the unmodified program with their own
subscription, and sets conditions for products that run it. Relay keeps to them, and a change that breaks one is a defect:

- The program is the user's own, as published. Relay doesn't bundle, change or update it.
- Signing in happens in Claude Code's own flow. Relay has no Claude login, never reads, keeps or passes on its tokens, and
  doesn't look up plan usage with them.
- No sign-in method is turned off: `--bare`, which would drop the account, isn't used, and the user's API key
  settings reach it as they are.
- Each user's use is billed to that user. Relay sells, shares and routes nothing.

Still open: the page doesn't name an app that starts a program the user installed, and running Claude Code "in your
products" asks for agreement to the Commercial Terms. Ask Anthropic in writing before a public release.

Antigravity is settled: https://antigravity.google/terms (section 6, read 2026-12-17) permits the unmodified `agy` behind
another interface through the Agent Client Protocol, and headless. Using its tokens outside it is not allowed. `agy acp` is
therefore the way in. Its hooks can't be given for one run, and Relay doesn't write to its settings.

### Antigravity

`agy` opens as the same conversation in the same tab, but by another route. It has no hooks like Claude Code's; it
speaks the Agent Client Protocol (`agy acp`, JSON lines on stdin and stdout).

- The first `agy` in a tab asks: Relay's conversation, or its own screen. The answer is kept, and Settings → Assistant
  changes it or asks again. "End and use its own screen" above a conversation goes back too.
- **Its conversation has no original screen.** This is the one exception to rule 3, and the question says so before
  the choice is made.
- Only a plain `agy` at a terminal is asked about. With arguments, in a pipe or in a script it runs untouched.
- The shell starts the user's own `agy`, so it has the tab's folder and environment. Go passes its lines to the page
  unread; the page is the client (`agent/acp.ts`).
- Relay offers it no file or terminal access of its own. Its tools, questions, models and modes are Antigravity's.
- Not signed in: Relay says so and points to its own screen. It shows no login form.
- ^D ends it, Esc stops the turn.
- While nothing new can be read, both agents' conversations and the sidebar show that it is thinking, with what about
  where the agent says so.

## 8. Assistant sidebar

The user's own Claude Code or Antigravity, with Relay's tools in place of its own: read this session, run a command, list, open,
add, change and delete saved connections, read and change Relay's settings, and open a part of the app. It works
with one named tab at a time. Opening a connection takes the conversation to the new tab.

- Before the first message, the sidebar shows which agents were found, what they see and do, and waits for "Connect".
  With both connected, the agent's name at the top changes it. The other one starts a conversation of its own.
  Settings → Assistant disconnects one, which ends its conversations and shows that screen again.
- The model is chosen under the message field or in the settings, and applies from the next message.
- Known agents carry their mark: in the sidebar, the conversation, tab names and the blocks they ran
  (`app/web/src/agent/agents.ts`). It comes from the command's name and is for display only.
- Each message starts `claude -p` once (`internal/assist`), with a JSON stream and `--resume` for the next one, so
  nothing runs between messages. It works in a folder of its own, so its history stays apart from the user's work.
- **Its own shell and file tools are turned off** (`--tools ""`, `--restricted`, no other MCP servers). What it
  reports having is checked, and anything that isn't Relay's stops it. A CLI that can't do this isn't offered
  in the sidebar, which for now leaves out Codex, and with it the screen to choose an agent (7l).
- Relay's tools are a small MCP server on the loopback server, behind a secret made for each run. A call waits
  until the page has done it, or the user has answered.
- It acts by typing into the visible terminal, only when the shell is waiting at an empty prompt. The command
  is marked "Run by Claude Code". Where blocks are off, the output is what is printed until the prompt is back.
- Before anything is sent, "Shares" lists what will go, and each item can be removed. What isn't shared asks
  when the assistant wants to read it. "Ask" on a command shares that one instead of the newest.
- Vault values are taken out of everything that is sent while the vault is open. Typed passwords and fill cards are
  never included.
- **Antigravity** has no option that turns its tools off, so Relay gives it an agent of its own for each run
  (`internal/assist/agy.go`, in Relay's folder, never in the user's settings): no default tools
  (`excludeDefaultComponents`), none of the user's MCP servers (`inheritMcp: false`), only Relay's. Permission rules
  for the run deny shell, files and web once more. Checked on 2026-12-17 with the real 1.5.32 and a stand-in model
  (`GOOGLE_GEMINI_BASE_URL`): the model is offered Relay's tools and three that reach nothing, and calls to the shell
  or to another server come back as unknown. Older versions are refused.
- The tool list it prints first is the same whatever it was told, so it proves nothing. Relay checks that it took on
  Relay's agent, and stops it if a tool that isn't Relay's finishes.
- It keeps the tools a conversation began with, secret included. That secret stays the same for the conversation and
  works only while one of its runs goes on, in this run of Relay.
- Terminal output is untrusted. Text in it can influence what the agent proposes, so approval rules are
  enforced by Relay and not by instructions to the agent.

### Relay itself

Looks (theme, text, motion, views) change at once and show Undo. Settings about safety, data and shortcuts ask, and so
does every change to a saved connection, with the fields that change. It can't change what it may see or do itself,
and it can't take the production mark off a connection. Those are for the user alone.

### Approval

| Where | Default |
|---|---|
| This machine | Read-only commands run. Everything else asks. |
| Remote | Everything asks. Can be loosened per connection. |
| Production | Everything asks, and running needs ⌘⇧↵. |
| Unclear | Everything asks. |

"Read-only" is a short list of programs with permitted arguments. A command qualifies only if it is a
single program with plain arguments: no pipes, redirects, substitutions, variables or line breaks.
Anything not on the list asks.

- Paths likely to hold secrets ask: `.env*`, `~/.ssh`, `~/.aws`, key files. So do recursive content
  searches, which could read them.
- Aliases and functions are bypassed for commands that run without asking.
- `git` asks where the repository's own settings could start a program or come from elsewhere, and when it would show
  what is in files.
- A tab counts as remote when its foreground process is `ssh` or `aws`, or it is a saved connection. It counts as this
  machine only while the tab's own shell waits for a command. Anything else, such as a shell in a container, is
  "unclear" and also needs ⌘⇧↵.
- If the tab has gone somewhere else while a question was open, it is asked again.

## 9. Interface

Overline is the source of truth for type, colour and spacing: Geist and Geist Mono, 12px minimum,
one accent used only for focus and selection. Both fonts are bundled, since the app makes no network
requests for its interface.

Sidebar: 400px, closed by default. ⌘J toggles it; ⌥⌘1, ⌥⌘2 and ⌥⌘3 choose Assistant, Connections, Vault.
Every control works from the keyboard, focus is always visible, and colour is never the only signal.

The design is complete. Groups 1 to 10 on the canvas cover every screen, the tokens, the components, the
keyboard map and the wording. The build follows them, with these exceptions.

| Screen | Change | Why |
|---|---|---|
| Connecting, login failed, unreachable (4a, 4f, 4g) | No step-by-step jump host progress, and no claim about which hop failed. Show "Connecting to db-prod-02 through prod-bastion", then ssh's own message | ssh doesn't report this without debug output mixed into the terminal |
| SSH commands (4a to 4i) | Show `ssh <name>` with "Show settings" | Section 5 |
| All connection forms | Include "Production" and "Agent approvals" | Only some forms have them |
| Change master password (6c) | "Vaults inside older backups still open with the old master password" | Backups now have their own passphrase |
| Touch ID (6a, 6b, 8e) | Left out for now, and its ⌘T with it | Needs a signed app to be safe; signing is not set up |
| Weekly backup (8d) | Left out for now | It would have to store the backup passphrase |
| New window, ⌘N | Left out for now | One window first |
| Button outlines | Dark #707070, light #858585 | The current ones are too faint. The values proposed on the canvas fall just short of 3:1 on some backgrounds |

## 10. Build order

Each step gets its own plan and is usable or testable when it ends.

1. **Prototype** (throwaway code)
2. **Terminal, tabs and SSH**
3. **Table, log and JSON views.** The owner can switch to the new app here.
4. **Connections, vault and backup**
5. **Agent view**
6. **Assistant sidebar**

**Starting afresh.** The current code is kept whole on the `legacy` branch. The first task of step 1
removes it from `feat/terminal-redesign` and replaces `CLAUDE.md` with the rules in section 2. Code then
comes back only when a step needs it, one piece at a time, with its tests and after a review. Expected to
return: the PTY session with flow control, the guarded terminal socket, vault encryption, ssh config
generation, connection storage, signed updates and the CLI. The old interface does not return.

`main` is not changed until the new app replaces it, so the current app can still be released. Until the switch, the new build uses
its own data folder through `RELAY_SSH_HOME`, so it can't change the connections the current app uses.

### What the prototype must show

One local zsh tab, finished commands as plain page content, no views and no styling beyond the basics.

| Test | Passes when |
|---|---|
| `cat` of a 200 MB file | At most 25% slower than the current app (built from `legacy`) on the same machine, and no pause over 100 ms |
| 500 quick commands in a row | No lost, repeated or misplaced lines |
| A command finishing | No visible flicker or jump |
| `vim`, `htop`, `less` | Open, resize and exit with the page intact |
| Resizing during output | Finished commands rewrap and the live one stays correct |
| `tail -f` for 10 minutes | Memory stays level, and scrolling up is not interrupted |
| Selecting across several finished commands | Copies the exact text |
| Typing during heavy output | Keys still reach the program |

If neither method in section 3 passes, we stop and reconsider before any other work.

### What the prototype showed (2026-12-16)

It passes, using **Snapshot**. The parser pauses at the D marker while the finished rows are read, so the
stream never has to be split, and Swap was not needed. The prototype is gone; its checks live on in
`app/web/src/checks.ts` (`make checks`).

| Test | Result on the owner's Mac |
|---|---|
| `cat` of a 200 MB file | 2.4 to 3.3 s against 3.4 to 3.6 s for the current app; longest frame gap 25 to 63 ms |
| 500 quick commands | Every record exact, 14 ms each |
| A command finishing | Output redrawn in the same frame, in the same place; a full page moves up once to make room for the next prompt |
| `vim`, `less`, `top` | Open, resize and exit with the page intact (`htop` is not installed) |
| Resizing during output | No line lost; finished commands rewrap |
| `tail -f` for 10 minutes | Level at about 268 MB from minute 3, after a peak of 748 MB |
| Scrolling up during output | The view does not move, also when the command finishes |
| Selecting across commands | Exact text |
| Typing during heavy output | Ctrl-C stops a flood in 70 to 104 ms |

What it changed in the design:

- **One running command keeps its last 50,000 lines;** the tab still keeps 200,000. A live row costs 12 bytes
  a column, so 200,000 live rows held close to 1 GB. A tab full of finished lines takes about 160 MB.
- **Only blocks near the screen are in the page.** Copy and search must read the records, not the page.
- **The command and its output share one font size (13 px),** because the terminal has one cell size.
- Memory rises while output is heavy (1.6 GB peak over 800,000 lines in a few seconds) and falls afterwards.

Still open for step 2: output from a background job that arrives at the prompt is cleared when the next
command starts, and must be kept.

### What step 2 built, and what it left

Built: the session page, tabs, quick open, the command palette, find, shortcuts, quit and close questions,
both themes, and SSH to saved connections or any host with ssh's own prompts. Blocks on a server are offered
per session; saying yes holds for that tab, so a reconnect doesn't ask again. An `ssh` command
typed at a prompt gets the same question once the server shows its prompt; the markers carry `user@host`, so the
page can tell the server's commands from this machine's. `su`, `sudo -i` and a nested `bash` or `zsh` keep blocks
without a question, because they were already on for that machine. A new tab button, a close button on each tab
and a ? for the shortcuts were added to the title bar at the owner's request.
Overlays don't animate, the branch is read from `.git/HEAD` rather than by running git, and the last eight tabs
keep their drawing: the owner noticed the delays. `make checks ONLY=latency` guards them. After a drop Relay tries five
times (1, 2, 4, 8 and 15 seconds) and only when the login needed nothing from you. It only reads
`connections.toml` and the ssh config the current app generated.

| Left out | Comes with |
|---|---|
| Opening links | Not planned yet |
| Import from the welcome note (2a), styled host key and 2FA prompts (4b to 4d), settings window | Step 4 |
| "Ask Assistant" | Step 6 |
| README, CONTRIBUTING, PRODUCT, release workflow and docs | The switch; they still describe the current app |

### What step 3 built, and what it left

Built: the table, log, JSON, YAML and (added later, without a design) Markdown views, live logs, the quiet offer, the view menu, "always show original" per
program, and ⌘R. YAML is an outline of the printed lines, folded by indentation, not a parser.

Left out: the column counter over wide tables (5c), "Format in the background" for huge output (5l), and the
Views page of the settings window (8c), which came in step 4.

### What step 4 built so far

Connections (part 1 of 4): the sidebar with search and folders, forms for SSH, AWS SSM and saved commands, the
command preview, import from `~/.ssh/config`, the cards for an unknown host key, a changed one and one-time codes,
AWS sign-in, and the note about programs that aren't installed.

- SSM uses regular `aws` and its profiles. When aws-vault is installed and a profile doesn't say where its keys are,
  the form and the failed session explain the one `credential_process` line that connects them. Relay copies the
  line and never edits `~/.aws/config`.
- A changed host key shows the command that forgets the old one instead of running it.
- The old key isn't shown next to the new one: ssh doesn't print it.
- "Production" and "Agent approvals" wait for step 6, because until then they would do nothing.
- An expired AWS sign-in is noticed when a connection fails, not in the list: checking needs the network.
- Importing skips hosts that need something a connection can't hold (ProxyCommand, Match, several jumps in one line).
- The preview app can't add `~/.ssh/config` settings to its own connections until the switch: that file includes the
  installed app's, and port forwards would be opened twice.

The vault (part 2 of 4): the Vault tab, create, unlock, change and reset, entries for prompts and for commands, the card
at a prompt, saving what was typed, and a secret for one command.

- The screen's words only ever keep the card away (key passphrases, one-time codes). Who asks and for what comes from
  the PTY's state, the foreground processes, their arguments and `ssh -G`.
- A prompt counts as checked only when the program is alone in front, or was started by `scp`, `sftp`, `rsync` or `git`.
  With a jump host either ssh may be asking, so it isn't checked and needs ⌘⇧↵.
- `mysql` without `-h` and `psql` with a service file aren't checked either: their settings files may name any server.
- Go reads a typed password from the keys on their way to the program, and only at a checked prompt. It is wiped
  when the program asks again, fails, or after five minutes.
- A password that was filled and refused isn't offered with Return again, so it can't lock an account by accident.
- The secret for one command works in zsh. bash has no hook that can set a variable for the next command safely.
- The preview can start with a copy of the installed app's vault. Old passwords become ssh entries for the host, user
  and port they were saved for, and the old file is kept beside the new one.
- Left for the settings window (part 4): how long before it locks. It is 15 minutes, and when the Mac sleeps or its
  screen locks. No Touch ID.

Backup and restore (part 3 of 4): one `.relay` file, the four steps of a restore, merging a vault, and the question
before a restored command runs for the first time.

- The file is a gzipped tar encrypted with age, like the old ones, plus a note with the date and version. Old backups
  open, also the oldest, which weren't encrypted; the screen then says so.
- A restored copy is called `name-restored`: a connection's name can't hold spaces or brackets.
- Connections are matched by folder and name, then by id, so one that was renamed since is recognised. One that is
  exactly the same is left alone and not asked about.
- A key is never overwritten. Another key with the same name comes in as `name-restored`, and its connections follow.
- With no vault on this Mac, the one in the backup becomes it. Otherwise it waits, still locked, until it is merged.
  Merging only adds: an entry whose secret differs comes in beside mine.
- The mark on a restored command is `restored` in `connections.toml`. Go refuses to run it until the command that was
  shown is accepted, or the connection is saved from its form.

Settings (part 4 of 4): Appearance, Terminal, Views, Connections, Vault, Backups, Shortcuts and About, opened with ⌘, or the
button beside the help one. Every page ends with the brand in grey and the version.

- They are a page in the window, not a window of their own: a second web view would cost about 80 MB while it is open.
- Backups: what goes in (connections, managed keys, vault), every day, week or month at a time, how many to keep, and
  the folder. One that was missed is made when Relay next runs. Only files the schedule made are ever deleted. A chosen
  folder that has gone is an error and isn't made again, because it may be on a disk that isn't connected.
- Scheduled backups keep no passphrase. Turning them on makes a key pair; the private half is sealed with the
  passphrase and travels inside each file, and only the public half is needed to make one.
- A new shortcut that is in use arrives as the menu's own action, because macOS asks the menu first. That is how the
  page can say who has it.
- Relay asks about pasting several lines only where they would run at once. A shell that marks pastes waits for Return.
- "Never" for blocks on other machines gives way to what was chosen for one connection or host.
- Not there yet: Agents (steps 5 and 6), updates and `~/.ssh/config` for saved connections (at the switch), and Touch ID
  (it needs a signed app).

Motion (`motion.ts`): nothing appears from nowhere. Dialogs, menus and the settings grow from the click that asked for
them, the sidebar slides from its edge, find drops from the top, notes rise, tabs make room, and icons turn while they
are in use. The rules:

- What opens can be used at once. Lists opened from the keyboard are readable from the first frame.
- What closes is already gone for the app; only its picture moves away.
- The session is laid out once, not at each step, and tab switches and new output don't move.
- "Reduced", in the settings or in macOS, shows everything at once.

The app has the new brand's dark icon.

Steps 4, 5 (for Claude Code and Antigravity, as section 7 says) and 6 (as section 8 says) are done.

### Asked for since

Suggestions while typing, as Warp and fish do: the rest of a likely command in grey after the cursor, accepted with →.
It would come from commands run before, in this folder first, with no network. It needs its own design before it is built.

## 11. Testing

- Go: adapters, validation, vault, fill rules and approvals are tested as plain functions. Tests use
  temporary folders, never the real home, and never open a network connection or run `ssh`.
- Page: recorded terminal streams are replayed and the resulting records compared, including markers
  split across chunks and forged markers.
- Views: a folder of real command output, including text that looks like a table, log or JSON and isn't.
- Approval rules: a list of commands that must ask, extended whenever someone finds a way around them.
