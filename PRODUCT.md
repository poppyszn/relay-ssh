# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Ships as a native macOS window (Wails shell, Svelte page in a webview), with the native frame and menu. macOS 14 or newer. No
Windows, Linux, iOS or Android version.

## Users

Developers and people who run servers, who live in a terminal all day and read a lot of output: tables from `docker` and
`kubectl`, logs, JSON. Many of them also work with a coding agent. Power users set the bar. A first session should still make
sense to someone who only knows a plain terminal.

## Product Purpose

A terminal that shows command output in a readable form, with an assistant, connections and a vault in one sidebar. Success is
reading an answer at a glance instead of piping it through another tool, and never doubting what was really printed.

## Positioning

Relay starts, remembers and signs in to the tools people already use. It does not replace them. The system's `ssh` and `aws` make
the connections, and the user's own Claude Code or Antigravity does the thinking. The original text is always one key
away.

## Operating Context

Used all day with many tabs, mostly from the keyboard. Local shells, servers over SSH, AWS SSM sessions. Dark and light themes,
or whatever the system uses.

## Capabilities and Constraints

What Relay does is in the README, its rules are in CLAUDE.md, and its look in docs/design-language.md. Words to use: "connection" (not "host" or "server
profile"), "block", "view", "original", "vault", "jump host", "port forward", "assistant".

## Brand Commitments

The name is Relay (repository `relay-ssh`). Tagline: "Command output, made readable." The mark is an r-shaped bracket with an
accent line above it; the app icon is the dark one. Images are in `docs/assets/`. Geist and Geist Mono. Open source, MIT.

## Evidence on Hand

A working app with its tests and window checks. There are no testimonials, usage data
or published benchmarks. Do not invent any.

## Product Principles

1. The terminal comes first. A view may never slow it down, hide what was printed or change what is copied.
2. Official tools do the work. Relay gets out of the way.
3. Honest about secrets: nothing is stored without a choice, nothing is filled without a key press.
4. The data stays repairable by hand.
5. Speed and keyboard first.
6. Plain language: say what happened and what to do next.

## Accessibility & Inclusion

Every control works from the keyboard with a visible focus. Text contrast of at least 4.5:1 and outlines of at least 3:1 in both
themes. Colour is never the only signal. Motion follows the system's reduced-motion setting, or Relay's own.
