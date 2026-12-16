# Prototype (throwaway)

Step 1 of the [redesign spec](../docs/superpowers/specs/2026-12-16-terminal-redesign-design.md): one local zsh
tab where finished commands become page content. It exists to answer "is this fast and correct enough?".

```bash
cd web && npm ci && npm run build && cd ..
go run .                                  # open it
RELAY_BENCH=all go run .                  # run every check, print JSON, quit
go run . -serve                           # serve it to a browser instead (prints the address)
```
