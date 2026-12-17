# Security policy

Relay handles passwords and starts programs on your servers, so security reports matter. Thank you for taking the time.

## Reporting a vulnerability

**Please do not open a public issue.** Report it privately through GitHub: **Security → Report a vulnerability** on this
repository.

Include what you found, how to reproduce it, and the impact you expect. You will get an acknowledgement and be kept updated on
the fix. Please allow reasonable time to ship it before disclosing publicly.

## What is in scope

- Anything that makes Relay **store, log, show or send a secret** it shouldn't, or fill one without a key press or into the
  wrong program or host.
- Anything that lets the **assistant** see a vault value, run a command without the approval it needs, or use a tool that isn't
  Relay's. Text printed in the terminal must not be able to do this either.
- **Injection** into `ssh`, `aws` or a shell through connection names, hosts, other fields or a restored backup.
- Weaknesses in the **local socket** (token, Origin check, loopback binding) or in what the page may ask for.
- Writes outside Relay's own folder, `~/.ssh/relay-ssh.d/` and its marked block in `~/.ssh/config`.
- Problems with **backup and restore**: weak use of encryption, paths that escape, unsafe permissions.

## What Relay does today

- **Vault:** one file encrypted with [age](https://age-encryption.org) (`~/.config/relay-ssh/vault.age`, mode `0600`), opened by a
  master password Relay can't recover. It locks after a while, and when the Mac sleeps or its screen locks. Five wrong tries cost
  a 30-second wait. Key passphrases and 2FA codes are never stored.
- **Filling:** who asks comes from the terminal's state, the program in front, its arguments and `ssh -G`, not from the words on
  the screen. Where that can't be checked, such as `sudo` on a server, filling needs ⌘⇧↵. Go writes the secret straight to the
  terminal, and only if the same program is still asking.
- **A secret for one command** goes through a private pipe that is read once, and never appears in the command line or the shell's
  history. The program that gets it can read it, as with any environment variable.
- **The assistant** runs the user's own Claude Code or Antigravity with its shell, file and web tools turned off. It only has Relay's
  tools, behind a secret made for it. Commands it wants to run are checked by Relay: a short list of read-only ones on this Mac run
  without asking, everything else asks, and a connection marked as production needs ⌘⇧↵. Vault values are taken out of what is
  sent while the vault is open. What you choose to share does go to the agent's provider.
- **Agents in a tab** are the user's own programs under their own rules. Relay shows their questions and never reads their
  credentials.
- **The local socket** listens on `127.0.0.1` only, with a token made at each start and an exact list of origins.
- **Programs** are started from argument lists. A saved command is your own command line and runs in your login shell; one that came
  from a backup has to be confirmed before it runs for the first time.
- **Marks** a shell prints around commands can be forged by any program. They decide what is drawn and nothing else.
- **On servers,** Relay types one line after you agree. It sets up the marks for that session and, with suggestions on, reads the
  shell's last commands for its prompt. They stay in memory.
- **Backups** are encrypted with age under a passphrase of their own and written with mode `0600`. A restore checks everything before
  it writes anything, and never overwrites a key.
- **No network of its own:** no account, no telemetry, no update check. Links open in your browser, and only when clicked.

Relay has not had an independent security audit.

## Supported versions

Relay is before 1.0. Fixes land on the `main` branch. The earlier app on the `legacy` branch gets none.
