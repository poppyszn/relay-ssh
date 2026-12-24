<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-header-dark.png">
    <img src="docs/assets/readme-header-light.png" alt="Relay. Command output, made readable.">
  </picture>
</p>

Relay is a terminal for macOS that shows command output in a readable form, the way a Markdown renderer shows
Markdown. You type ordinary commands into your ordinary shell. Tables, logs, JSON, YAML and Markdown get a view you can
sort, filter, fold and search, and the original text is always one key away (⌘R).

One sidebar holds the rest: an assistant, your connections and a password vault.

![A Relay session: each command is a block, with its output as a table and a log](docs/assets/session.png)

> **Status: early.** Relay is for macOS 14 or newer, and you build it yourself for now: there is no download, no
> notarized app and no automatic update yet. The earlier Relay, an SSH and remote desktop manager with a command-line
> tool, is kept whole on the [`legacy`](https://github.com/poppyszn/relay-ssh/tree/legacy) branch.

## What it does

**Readable output**

- Each command and its output form a block with its folder, git branch, exit status and duration. Copy the command, the
  output, or a single cell.
- Views appear by themselves where Relay is sure, and are offered quietly where it isn't. Logs also work while they are
  still being written.
- `vim`, `less`, `htop` and other full-screen programs work as in any terminal.
- The rest of an earlier command shows in grey as you type: → takes it, ⌥→ takes one word. Each server has its own.

**Coding agents**

- `claude` (Claude Code) and `agy` (Antigravity) open as a conversation in the tab, with edits as diffs, output in the same
  views, and questions you answer with a key. You use your own installed program and your own sign-in; Relay never
  asks for either.
- The sidebar's assistant is one of those two, with Relay's tools instead of its own. It reads what you share, types
  commands into the visible terminal, and manages connections and settings. Read-only commands on this Mac run without
  asking. Everything else waits for you.

**Connections**

- Saved SSH hosts with folders, jump hosts, port forwards and agent forwarding; AWS SSM sessions; and any command you want to
  keep. Relay shows the exact command it will run.
- Your system's `ssh` and `aws` make the connections, so keys, agents, 2FA and `~/.ssh/config` behave as they always do, and
  `ssh <name>` works in any other terminal too.
- Blocks and views work on servers as well, after you agree to the one line Relay types there. Nothing is installed on them.

**Vault and backups**

- Passwords and secrets in one file, encrypted with [age](https://age-encryption.org) and opened by your master password.
  Relay offers the right one at a password prompt, or hands it to a single command as a variable. Nothing is filled without a
  key press.
- One encrypted backup file holds connections, managed keys, the vault and settings.

## Build and run

You need macOS 14, [Go](https://go.dev) 1.27.5, [Node.js](https://nodejs.org) 24 and Apple's command-line tools
(`xcode-select --install`).

```bash
git clone https://github.com/poppyszn/relay-ssh && cd relay-ssh
make app                      # build/Relay.app
cp -R build/Relay.app ~/Applications/
```

`make run` builds the app and opens it from `build/`. To try it without touching your own connections, give it another home:

```bash
RELAY_SSH_HOME=/tmp/relay-home build/Relay.app/Contents/MacOS/relay
```

The first time, open the sidebar with ⌘J. **Shell → Import from ~/.ssh/config…** takes over the hosts you already have.

| Key | |
|---|---|
| ⌘K | Quick open: connections and tabs |
| ⌘⇧P | Every command |
| ⌘R | Switch between a view and the original |
| ⌘F | Find, also in a conversation with an agent |
| ⌘J | Sidebar |
| ⌘/ | All shortcuts. They can be changed in Settings |

Blocks and views need zsh or bash. Other shells open as a plain terminal.

## Your data

| Where | What |
|---|---|
| `~/.config/relay-ssh/connections.toml` | Your connections, in a file you can read and repair by hand |
| `~/.config/relay-ssh/vault.age` | The vault, encrypted |
| `~/.ssh/relay-ssh.d/` | The ssh config Relay generates, and the keys you let it manage |
| `~/.ssh/config` | One marked block that includes the generated config. Nothing else in it is changed |

Relay has no account and no telemetry, and it never writes your commands or their output to disk. A coding agent keeps its own
history, as it does anywhere else.

```toml
version = 1

[[profile]]
id = "@a1b2c3d4e5f6"             # permanent; added for you
name = "bastion"
host = "bastion.example.com"
user = "ops"
port = 22
auth = "agent"                   # agent | key | password

[[profile]]
id = "@0f9e8d7c6b5a"
name = "web-1"
folder = "prod/eu"               # names only need to be unique within a folder
host = "10.0.0.5"
user = "deploy"
port = 22
auth = "key"
key = "id_ed25519"
jump = "@a1b2c3d4e5f6"           # the id of another connection
production = true                # the assistant always asks, and needs ⌘⇧↵

  [[profile.tunnel]]
  type = "local"                 # local | remote | dynamic
  listen = "8080"
  target = "localhost:80"

[[profile]]
id = "@112233445566"
name = "batch"
protocol = "ssm"
instance = "i-0123456789abcdef0"
region = "eu-west-1"
aws_profile = "staging"

[[profile]]
id = "@223344556677"
name = "orders-tunnel"
protocol = "tunnel"              # through jump, instance or command
jump = "@a1b2c3d4e5f6"
port = 5433                      # on this Mac
target = "db.internal:5432"      # as seen from there

[[profile]]
id = "@334455667788"
name = "orders"
protocol = "postgres"
jump = "@223344556677"           # a tunnel, or give host and port
user = "app"
database = "orders"
writes = false                   # true lets it change data
```

Remote Desktop connections saved by the earlier Relay stay in the file and are listed, but this version can't open them.

## How it works

```
the window (Svelte, xterm.js)        Go                             your machine
-----------------------------        --------------------------     --------------------------
live terminal, finished blocks <---> PTY sessions, as raw bytes <-> zsh, bash, ssh, aws, claude
views, conversation, sidebar   <---> connections, vault, backup <-> connections.toml, vault.age
```

Go moves bytes between the PTY and the page and never reads what they say. The shell marks where each command starts and ends,
and a view is built only from output that has already been shown, so formatting can't slow the terminal down. The
[design](docs/design.md) explains the decisions.

## Roadmap

What comes next, and what is left out on purpose: [docs/roadmap.md](docs/roadmap.md).

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) has the rules and the checks. Please report security problems privately, as
[SECURITY.md](SECURITY.md) describes. Relay has not had an independent security audit.

## License

[MIT](LICENSE) © 2026 Precious Okpor. Third-party software and the bundled fonts keep their own licenses; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Claude Code and Antigravity belong to their owners, and Relay isn't
affiliated with them.
