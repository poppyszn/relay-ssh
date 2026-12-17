# Contributing to Relay

Thanks for helping. A few rules decide most questions, so please read them first, and open an issue before anything bigger
than a fix.

## Rules

The rules are in [CLAUDE.md](CLAUDE.md). Breaking one is a defect, not a trade-off. Most decisions follow from them.

## Setup

You need macOS 14, Go 1.27.5, Node.js 24 and Apple's command-line tools.

```bash
git clone https://github.com/poppyszn/relay-ssh && cd relay-ssh
make check                            # format, vet, types, rules, Go and page tests
make checks ONLY=find,tabs            # drives the real window; leave ONLY out for everything
make run                              # build the app and open it
```

`RELAY_SSH_HOME` points Relay at another home, so you never touch your real connections.

## Before you open a pull request

- **Write the test first** and watch it fail. Tests use temporary folders, never the real home. They never open a network
  connection, run `ssh`, or start a real coding agent: `app/testdata/bin` has stand-ins.
- **Run the checks and read their output:** `make check`, and `make checks` for what you touched.
- **Write atomically** where a half-written file could lock someone out of their hosts: a temporary file, then rename.
- **Use conventional commits** (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`), one logical change each.
- **For the interface:** one accent, used for
  focus and selection; text of 12 px or more; every control works from the keyboard; nothing appears from nowhere, and
  "Reduced motion" is respected. Add a screenshot.

## Reporting bugs and ideas

Use the issue templates. For security problems do **not** open a public issue: see [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
