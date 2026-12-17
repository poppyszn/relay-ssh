# Contributing to Relay

Thanks for helping. A few rules decide most questions, so please read them first, and open an issue before anything bigger
than a fix.

## Rules

Breaking one of these is a defect, not a trade-off.

1. **Go never interprets terminal output.** Bytes go from the PTY to the page with flow control. Go may look at the PTY's
   state (foreground process, echo setting), never at the text. An earlier version parsed the stream in Go: copying was
   slow, long output stalled, and the machine ran hot.
2. **The terminal never waits for formatting.** A view is built from output that has already been shown.
3. **The original text is always one key away,** and Copy never returns reformatted text by surprise.
4. **Official tools do the work:** `ssh`, `aws`, `docker`, `claude`. No protocol is reimplemented, and programs are started
   from an argument list, never through a shell line Relay put together.
5. **No secret leaves the vault without a key press,** and the assistant can never see or request one.
6. **`connections.toml` stays readable and repairable by hand.**

Also: Relay stores no secret by default, never stores key passphrases or 2FA codes, and writes only to its own folder,
`~/.ssh/relay-ssh.d/` and one marked block in `~/.ssh/config`. Shell markers can be printed by any program, so they decide what
is drawn and never anything about security.

## Setup

You need macOS 14, Go 1.27.5, Node.js 24 and Apple's command-line tools.

```bash
git clone https://github.com/poppyszn/relay-ssh && cd relay-ssh
make check                            # format, vet, types, rules, Go and page tests
make checks ONLY=find,tabs            # drives the real window; leave ONLY out for everything
make run                              # build the app and open it
```

`RELAY_SSH_HOME` points Relay at another home, so you never touch your real connections. [CLAUDE.md](CLAUDE.md) says where
things are.

## Before you open a pull request

- **Write the test first** and watch it fail. Tests use temporary folders, never the real home. They never open a network
  connection, run `ssh`, or start a real coding agent: `app/testdata/bin` has stand-ins.
- **Run the checks and read their output:** `make check`, and `make checks` for what you touched.
- **Write atomically** where a half-written file could lock someone out of their hosts: a temporary file, then rename.
- **Use conventional commits** (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`), one logical change each.
- **For the interface:** follow the [design](docs/superpowers/specs/2026-12-16-terminal-redesign-design.md). One accent, used for
  focus and selection; text of 12 px or more; every control works from the keyboard; nothing appears from nowhere, and
  "Reduced motion" is respected. Add a screenshot.

## Reporting bugs and ideas

Use the issue templates. For security problems do **not** open a public issue: see [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
