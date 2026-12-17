# Third-party notices

Relay is released under the [MIT License](LICENSE). It builds on the open-source software below, each under
its own license. This list covers direct dependencies and everything bundled into the app; transitive
dependencies carry their own licenses, which their packages include.

## Go

| Module | License |
| --- | --- |
| [filippo.io/age](https://github.com/FiloSottile/age) | BSD-3-Clause |
| [github.com/BurntSushi/toml](https://github.com/BurntSushi/toml) | MIT |
| [github.com/coder/websocket](https://github.com/coder/websocket) | ISC |
| [github.com/creack/pty](https://github.com/creack/pty) | MIT |
| [github.com/modelcontextprotocol/go-sdk](https://github.com/modelcontextprotocol/go-sdk) | Apache-2.0 and MIT |
| [github.com/wailsapp/wails/v3](https://github.com/wailsapp/wails) | MIT |
| [golang.org/x/sys](https://pkg.go.dev/golang.org/x/sys) | BSD-3-Clause |

## The page (bundled into the app)

| Package | License |
| --- | --- |
| [@xterm/xterm](https://github.com/xtermjs/xterm.js) and its WebGL addon | MIT |
| [@wailsio/runtime](https://github.com/wailsapp/wails) | MIT |
| [marked](https://github.com/markedjs/marked) | MIT |
| [Svelte](https://github.com/sveltejs/svelte) | MIT |

## Agent marks (bundled into the app)

The marks beside coding agents are drawn from [Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT):
[`licenses/MIT-LobeIcons.txt`](licenses/MIT-LobeIcons.txt). The names and marks are trademarks of their owners. Relay
uses them only to say which agent is meant, and isn't endorsed by or affiliated with them.

## Fonts (bundled into the app)

Geist and Geist Mono ([vercel/geist-font](https://github.com/vercel/geist-font)), packaged by
[Fontsource](https://fontsource.org), under the SIL Open Font License 1.1:
[`licenses/OFL-GeistSans.txt`](licenses/OFL-GeistSans.txt),
[`licenses/OFL-GeistMono.txt`](licenses/OFL-GeistMono.txt).

## Tools used to build, not shipped

Vite, TypeScript, Vitest and svelte-check (MIT/Apache-2.0).
