# Relay: design

How Relay works and why. The rules it keeps are in [AGENTS.md](../AGENTS.md); what comes next is in [roadmap.md](roadmap.md).
The screens follow the "Overline" design: Geist and Geist Mono, 12 px minimum, one accent used only for focus and selection.

Relay is a terminal that shows command output in a readable form. You type ordinary commands into your ordinary shell. One
sidebar holds an assistant, your connections and a password vault. Relay starts, remembers and signs in to the tools you
already use. It does not replace them.

## 1. The session page

### Structure

A tab is a page of finished commands with one live xterm.js terminal at the bottom.

- **Finished command:** page content, drawn from a stored record.
- **Live terminal:** holds the prompt being typed and the running command. The shell still owns line
  editing, completion and history. The PTY always has the full height of the tab, so programs see a
  stable size; only the rows in use are visible.
- **Full-screen program** (`vim`, `htop`, `less`): when the alternate screen is active, the live
  terminal fills the tab. On exit the page returns as it was.
- **No shell integration:** the tab is one plain xterm, exactly like an ordinary terminal.
- **Sidebar:** a slim vertical rail on its left holds the sections (Assistant, Connections, Vault) as icons,
  scrolling if more are added, rather than crowding a row of labelled tabs across its top.

### Split tabs

A tab can hold several panes side by side or one above the other, each a session of its own: an agent in one half and a shell in
the other. ⌘D, ⌘⇧D and the two buttons beside the settings split the pane in front, with a new shell in its folder.

- A line above each pane says whose it is. The one with the keyboard has the accent along its top. ⌥⌘ and an arrow goes to the
  pane on that side, and ⌘W closes the one in front. The line between two panes is dragged, or moved with the arrow keys.
- A tab or a pane is dragged to a side of another pane, along the tabs to another place, or, for a pane, to the tabs to be one of its own.
  Esc puts it back.
- A pane that is on screen has no news: only one that can't be seen gives a notification or marks its tab.
- The strip shows a split tab by the pane that was used last, and how many more there are. Closing it asks about every pane that is busy.
- `panes.ts` is the tree of halves. The sessions stay where they are in the page and only their place changes, so nothing is
  drawn again. The tree is kept with the tabs, and comes back with them.

A double-click on a tab's name changes it. The name stays with the session; left empty, the tab names itself again.

### Command record

`id, command, cwd, branch, host, startedAt, duration, exitCode, lines, dropped, ranBy`

`lines` are the rows the terminal ended up showing, with wrapped rows joined and colours kept as style
runs. This is what "Raw" shows and what Copy uses. Progress bars therefore appear in their final state,
as they do in any terminal.

Limit: 200,000 lines for one tab, adjustable in Settings. The oldest lines go first and the page says how
many were dropped. Nothing is written to disk.

### Shell markers

A (prompt start), B (prompt end), C (command started) and D (finished, with exit code). C comes from
`preexec` in zsh, `PS0` in bash 4.4 and later, a DEBUG trap in the older bash that ships with macOS.

Integration hides the user's own prompt, because the page shows directory and branch above the command.
A setting, "Keep my prompt", turns that off.

Any program can print these markers. They control display only. No security decision may use them.

### Suggestions at the prompt

While a command is typed, the rest of an earlier one shows in grey. → takes it and ⌥→ takes one word.

- It is the newest command that starts the same: from this folder, then any folder, then the shell's history file. Commands
  that weren't found, or that the assistant ran, don't count. Folders are only known for what ran since Relay started.
- On another machine, where blocks are on, they come from what ran there since Relay started and from that shell's own last
  500 commands. The line that turns blocks on reads those once and tells them to the page, which believes it only while a
  prompt is being drawn. Each host and user has its own: nothing typed on one is offered on another, or on this Mac.
- Nothing is sent anywhere or written. It is drawn over the terminal, so it is never part of what is run or copied.
- Where zsh-autosuggestions is loaded, Relay suggests nothing.

## 2. Views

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
| Terraform | `terraform` / `tofu` plans, applies and `output` | Summary with destroy/replace first, forces-replacement callouts, folded changed attributes, filter, output table |

A long document is drawn only near the screen, like the other views: all of it on the page slowed down whatever was printed next.
Markdown found anywhere else is only offered. Its HTML is reduced to text, pictures to their description, and nothing
is loaded. Only web and mail links open, and only on a click. Above 300,000 characters the original stays.
YAML is only detected when the command or file name says so, because most plain text is valid YAML.
The log view also works while a command is still running, reading completed lines from the live terminal.
Scrolling up pauses the view. It doesn't stop the program. While a command runs the view keeps its last 10,000 lines.
In a flood it shows the newest 500 and catches up afterwards. It gives way to the terminal when the program rewrites its own lines.

### While it runs

- Every other command keeps its own output while it runs. Relay reads the finished lines beside it (`reader.ts`), once each and at most
  a fifth of the time, and says what matters next to "running": errors, warnings, what passed, progress such as "3 of 40", and the address
  a server listens at. The heading stays at the top once it would scroll away. Pressing the errors goes to the next one. "+" after a
  number means that lines left the terminal before they were read. When the command ends, its view takes over.
- A command's first output is kept back for at most 0.05 seconds, so a short one appears already read. Only the drawing waits, never the
  program. A question, an unfinished line, a key press or a full-screen program ends the wait at once.
- ⌘-click opens a web link in the browser, and `file:line` in the user's editor (the one in `$VISUAL` or `$EDITOR` if Relay knows it, else
  the first of VS Code, Cursor, Windsurf, VSCodium, Zed and Sublime Text, else the Mac's text editor). A path comes from whatever was
  printed, so it only ever goes to a text editor. Files on a server aren't opened.
- xterm.js stays. Ghostty's web build (0.4.0, December 2026) parses about twice as fast, but it has no hooks for the shell's markers and no
  markers that move with the text, which blocks are built on, and xterm.js already takes about 30 MB a second.

Selecting inside one row copies that text. Over several rows of a table or log it copies the printed lines; in JSON,
the rows as shown. "Copy output" is always the original. Find searches the original too, and shows it.

### Actions on a row

A picked row of a table offers what can be done with it next to its cell, as `1`–`9` keys or buttons: a Docker container's
logs, restart, stop or shell; a pm2 process's logs, restart, start, stop or details; a Git branch's switch, log, diff or
merge; what is using a port, its process details, or stopping it.

- An action is a command with blanks filled from the row. Every value is quoted as one argument; control characters and
  values starting with `-` are refused.
- The command is typed into the terminal where it can be seen.
- It goes through the same approval rules as the assistant (`assist-check`): a read-only command on this Mac runs straight
  away, using the checked line with `command` so aliases and functions are bypassed; anything else, a remote shell,
  production, or a shell Relay can't place shows the exact command first and asks. Production and unplaced shells need
  `⌘⇧↵`; the command can be edited, and Esc or typing in the terminal cancels.
- Reid reacts to the command like any other it sees finish.

### Extensions

Each tool is described in a TOML file under `internal/ext/builtin/`, parsed and checked by Go, and sent to the page when
the window opens. Relay's own tools use the same format an extension will: a table's command prefixes and columns (or,
for headerless output such as `git branch`, a pattern with capture groups), fields taken from a cell or a regex group,
and actions as command templates. An extension is a description, not a program: it cannot run code, read files or reach
the network. Values from output stay untrusted and are only ever substituted as one quoted argument.

### Notifications

When a command starts in a tab that isn't in front and then finishes after 5 seconds, or fails (except with ⌃C), Relay
shows a quiet card in the corner with a short rising tone (a falling pair on failure): finished or failed, the tab, the
command and its duration or exit code. Clicking it opens that tab and picks out the block; it never takes the keyboard.
Background agents get the same card when they finish or wait for an answer. Settings → Terminal can turn this off or
mute the sound.

### Failures that explain themselves

`⌘E` (or **Explain** on a failed block) asks the connected assistant why the failed command failed. Nothing is sent
before that key. The reply appears in the assistant sidebar; its last fenced shell block is offered as **Run fix** and
runs under the same approval rules as any assistant command. A new command clears the old fix.

### Mission control

`⌥⌘M` opens a short list: first what needs you, then what is running, in every tab, and under it what happened lately. A row
opens its tab. Nothing is answered here: the whole question is in its tab. Reid's menu in the Mac's menu bar shows the same list.

Its second page, **What agents ran**, is the record: every command, edit and other step an agent took through Relay, where, who
said yes ("didn't ask", "you said yes", "you said no"), what Relay said it would do, and whether it failed. An entry opens its block,
or its line in the conversation. It comes from what the agents report (Claude Code's hooks, Antigravity's messages, the sidebar's
own questions), not from their output, so an agent on a server that Relay can't hear isn't in it. Steps that only read files or search
are left out. It holds the newest 1,000 entries, in memory only: Relay writes no commands to disk, and quitting ends the record.

### Where it runs

- Terminals belong to `relay-engine`, a program of its own, so they outlive the window, a crash and an update. It listens on a
  socket in Relay's folder that only the same user can reach; any program of that user can. What was printed is kept in memory
  only, never on disk. It ends when it has no terminals left. After a restart of the Mac, tabs, folders and connections come
  back, and no command is run again.
- `make next` builds Relay Next, which runs beside Relay with a copy of its data and never writes to `~/.ssh/config`.

## 3. Connections

A connection is a saved command with named fields. An adapter turns it into an argument list:
`validate(profile)`, `argv(profile)`, `check()` (is the tool installed, is its sign-in valid).

| Type | Runs | Fields |
|---|---|---|
| `ssh` | `ssh` through the generated config | host, user, port, auth, key, jump host, forwards |
| `ssm` | `aws ssm start-session` | instance, region, AWS profile |
| `postgres` | `psql` | host and port or a saved tunnel, user, database, whether it may change data |
| `tunnel` | `ssh`, `aws ssm start-session` or a command of your own | port on this Mac, where it leads, what it goes through |
| `command` | the saved command line, in your login shell | command |

- `ssh` and `ssm` are built as argument lists, which no shell ever splits. `aws` is started by the login shell
  (`exec "$@"`), because an app opened from the Finder has no PATH to find it or its plugin with. A custom command is your own
  command line, so it runs in your login shell, exactly as if you had typed it.
- Values are refused if they start with `-` where a tool could read them as an option, or contain
  control characters.
- The form and the list both show the exact command Relay will run. For SSH that is `ssh <name>`, using the
  generated config, with "Show settings" listing host, user, key, jump host and forwards. Flags can't show
  it truthfully: `-J` has no way to give a jump host its own key.
- `~/.ssh/config` applies when connecting, unless turned off in Settings.
- Automatic reconnect only happens when the login needs nothing from you. Otherwise Relay waits for a key.
- A `command` connection that came from a backup must be confirmed once before it runs, because a
  backup could contain anything.
- Optional fields: `production` (true or false) and `approvals` (`ask`, `read-only`, `all`).
  `all` is refused when `production` is true.
- AWS credentials are never read or copied. "Sign in again" runs `aws sso login` in a tab.

### Tunnels

A tunnel is a saved connection with a switch. It keeps a port of this Mac, only on 127.0.0.1, open to something behind a saved ssh
connection, an AWS instance or a command of your own.

- It is a session like any other, kept out of the tabs. It comes to the front only when it has something to ask, such as a password
  or a new host key, and steps back once it is up. "Show its output" brings it forward.
- It is on when `ssh` has logged in with the forward open, when `aws` prints that it waits for connections, or when a command's port
  answers. The sidebar says Starting, On, Reconnecting or why it is off.
- One that ends by itself is started again, as often as a dropped ssh connection. It keeps running with Relay's other terminals
  when the window closes. After a restart of the Mac it is off.
- Through ssh it has a `Host` block of its own, with the settings of the connection it goes through but not its forwards. It
  isn't started on a port that another program uses.

### Postgres

`psql` runs in a tab of its own. Through a saved tunnel, that is turned on first.

- **It only reads unless the connection allows changes.** Relay starts it with `default_transaction_read_only=on`, so the database
  refuses changes, not Relay. It guards against accidents: someone who types `SET` can lift it, and the assistant has to ask for
  that. PgBouncer may refuse the setting, and then the connection doesn't open.
- **Blocks come from psql's own prompt,** which Relay gives its markers with `-v PROMPT1`. psql has no marker for a statement that
  begins, so one that brings no prompt within 0.15 seconds counts as running. A `~/.psqlrc` that sets a prompt wins, and the tab is
  then a plain terminal.
- The caption names the database, says "production", and says when a transaction is open. A line above the prompt says it too.

**Tables** (⌥⌘R) covers the prompt with the database's tables, a page of rows and a box for longer queries. ⌘R goes back.

- It has no connection of its own. Every statement is typed at the tab's `psql`, one at a time, so the sign-in, the read-only rule and
  an open transaction are the same, and each is a block at the prompt, marked "Run for the tables".
- The database filters, sorts and pages: 50 rows at a time, in the order of the primary key unless another is chosen. The number
  of rows is the database's own estimate.
- Values come back as JSON text (`db/sql.ts`), so a line break or a bar in one can't be taken for another row, and long numbers keep
  their digits. A value is cut at 1,000 characters. A row that can't be read is said, never left out quietly.
- A query is run as typed and its result is drawn as at the prompt.
- Nothing is edited here, and there is no table design. It needs psql 13 or newer. A password question brings the prompt back.

### Backup and restore

One file encrypted with a **backup passphrase**: connections, SSH keys Relay manages, the vault
and settings, each of which can be left out. Settings that protect a Mac or say yes to something aren't in it. The vault inside stays encrypted with the master password as well.

- Keys that are only linked are not included. The screen lists them by name, each with **Keep a copy**. So does the connection's
  form, and the assistant can do it once the user approves (`keep_key`). Relay then has a copy among its own keys, every saved
  connection that used the file uses the copy, and the file stays (`app/keys.go`). The assistant never sees what is in a key.
- Restore shows the contents first, then offers Keep both, Replace mine, or Skip for name clashes.
  It validates everything before it writes anything.
- A vault that is already here stays as it is, and the one in the backup is left out. Two are never mixed.
- Old backups still restore, also the automatic ones an earlier Relay made.

## 4. Vault

Each entry is:
`id, name, purpose, secret, uses[], lastUsed`, where a use is one of:

- `prompt`: a program and a target, such as ssh on `admin@10.20.8.14:22`, or sudo on `db-prod-02`.
- `env`: a variable name and the programs it may be given to, such as `PGPASSWORD` for `psql`.

A prompt entry may name several hosts or a range. It is offered on remote, unverifiable prompts only if
"Allow on remote hosts" is on for that entry. The password that logs in to that same host is shown without it,
saying it isn't allowed there yet; the card can allow it, and filling still needs ⌘⇧↵.

Revealing a value needs the master password again.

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

### Offer to save

Go holds what was typed at a verified prompt in memory until the outcome is known, then offers to save
it or wipes it. It is never offered for a prompt that wasn't verified. "Never for this host" is remembered.

### Supplying a secret to one command

Local shells with integration only. Go passes the value through a one-use private pipe; the shell hook
exports it for the next command and unsets it afterwards. The value never appears in the command line,
shell history or the page. The program it runs can read it, as with any environment variable.

## 5. Agent view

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

## 6. Assistant sidebar

The user's own Claude Code or Antigravity, with Relay's tools in place of its own: read a tab, run a command, list
open tabs, list, open, add, change and delete saved connections, read and change Relay's settings, and open a part of
the app. There is one conversation across all tabs; the tab in front is its default context, and the message lists the
other open tabs. `list_tabs`, `read_session` and `run_command` can name another tab by number, saved connection name
or host, so the agent can open a connection and work in one tab while comparing another. Approvals always name the
tab they act on and follow that tab's connection rules; Stop and Take over reach the tab where the command is running.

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
  in the sidebar, which for now leaves out Codex.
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
- In a `psql` tab the command is read as SQL. It runs without asking only if every statement reads, the connection allows it, isn't
  production, and is read-only, so that the database stands behind Relay's reading. psql's variables and its `\` commands ask,
  except the ones that describe (`\d`, `\l`).
- If the tab has gone somewhere else while a question was open, it is asked again.

### What it will do

Every question about a command says in words what the command will do, before anyone says yes: "Deletes build and everything in
it: 214 files, 38 MB", "Deletes every row in orders, in the database shop, on db1". The sidebar, the actions on a row and the
agents' own questions share it (`internal/approve/effect.go`, `Effect.svelte`). If it can't be taken back, Reid asks it too:
"This deletes … Allow?"

- It is read from the command alone, never from output. It counts files only on this Mac, for at most 0.15 seconds, and only
  before anything else in the line has changed the disk.
- It decides nothing. Which commands run without asking is still the approval rules' decision.
- What Relay can't read ahead (a substitution, a script, a tool it doesn't know) it says it can't. A wrong sentence is worse
  than none: when in doubt, a rule here says "unknown".
- **How many rows** a `DELETE` or `UPDATE` is about takes a question to the database, so it waits for a key press (C). In a
  `psql` tab it is asked there, in a transaction that can only read and is thrown away. For an agent's own `psql` command, Relay
  runs `psql` with the same host, user and database, reading only. It is offered only for simple statements, and where the command
  names all three, since a count from another database would be worse than none. Rows removed by cascades aren't in it.

## 7. Testing

- Go: adapters, validation, vault, fill rules and approvals are tested as plain functions. Tests use
  temporary folders, never the real home, and never open a network connection or run `ssh`.
- Page: recorded terminal streams are replayed and the resulting records compared, including markers
  split across chunks and forged markers.
- Views: a folder of real command output, including text that looks like a table, log or JSON and isn't.
- Approval rules: a list of commands that must ask, extended whenever someone finds a way around them.
