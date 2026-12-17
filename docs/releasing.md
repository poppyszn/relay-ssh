# Releasing Relay

There is no release pipeline for this version yet. Relay is built from source, and an installed copy doesn't update itself.

## Make a build

1. Change both version numbers in `app/macos/Info.plist`.
2. Run `make check` and the full `make checks`, and read the output.
3. Run `make app`. The result is `build/Relay.app`, signed ad hoc: it opens on the Mac that built it, and other Macs warn about it.

Replacing an installed copy keeps all data, because that is in `~/.config/relay-ssh` and `~/.ssh/relay-ssh.d`.

## Before a public release

- **Signing and notarization**, with an Apple Developer account. Without it macOS stops a downloaded app.
- **Signed updates.** The earlier Relay had them: a workflow on the `release` branch, an ed25519 key, and a check of the
  signature before anything is replaced. `git show legacy:docs/releasing.md` describes it. It comes back with the same key or
  a new one, after a review.
- **An answer from Anthropic** about an app that starts the user's own Claude Code; see the policy notes in section 7 of the
  [design](superpowers/specs/2026-12-16-terminal-redesign-design.md).
