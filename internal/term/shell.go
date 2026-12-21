package term

import (
	"bytes"
	_ "embed"
	"encoding/base64"
	"os"
	"path/filepath"

	"github.com/poppyszn/relay-ssh/internal/fsutil"
)

// The page learns where each prompt and command begins from markers the shell prints (OSC 133).
// marks.sh holds the hooks for zsh and bash. Local shells load it after the user's own startup
// files, which are never changed; on a server the page types it in, once the user agrees.

//go:embed marks.sh
var marks []byte

// gift.zsh lets a local zsh take a variable for one command.
//
//go:embed gift.zsh
var gift string

// past.sh tells the page the last commands of a shell on another machine, which it can't read from a file.
//
//go:embed past.sh
var past []byte

// suggest.zsh says when the user has suggestions of their own.
//
//go:embed suggest.zsh
var suggests string

// zsh reads its startup files from ZDOTDIR, so Relay points that at its own folder and sources the
// user's files from there. The user's .zshenv may move ZDOTDIR; .zshrc puts it back before anything
// else runs, including the history file that macOS has by then placed in Relay's folder.
const (
	zshenv = `__relay_dir=$ZDOTDIR
if [ -n "$RELAY_ORIG_ZDOTDIR" ]; then ZDOTDIR=$RELAY_ORIG_ZDOTDIR; else unset ZDOTDIR; fi
[ -f "${ZDOTDIR:-$HOME}/.zshenv" ] && source "${ZDOTDIR:-$HOME}/.zshenv"
RELAY_ORIG_ZDOTDIR=$ZDOTDIR
ZDOTDIR=$__relay_dir
`
	zprofile = `[ -f "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zprofile" ] && source "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zprofile"
`
	zshrc = `if [ -n "$RELAY_ORIG_ZDOTDIR" ]; then ZDOTDIR=$RELAY_ORIG_ZDOTDIR; else unset ZDOTDIR; fi
[ "$HISTFILE" = "$__relay_dir/.zsh_history" ] && HISTFILE="${ZDOTDIR:-$HOME}/.zsh_history"
unset RELAY_ORIG_ZDOTDIR __relay_dir
[ -f "${ZDOTDIR:-$HOME}/.zshrc" ] && source "${ZDOTDIR:-$HOME}/.zshrc"
`
)

const bashLogin = `[ -r /etc/profile ] && . /etc/profile
for __relay_f in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile" "$HOME/.bashrc"; do
  if [ -r "$__relay_f" ]; then . "$__relay_f"; break; fi
done
unset __relay_f
`

// Shell returns how to start the user's local shell with markers on. dir receives the startup files.
// Other shells start plainly. keepPrompt leaves the user's own prompt visible.
func Shell(shell, dir string, keepPrompt bool) Command {
	c := Command{Argv: []string{shell, "-l"}}
	var files map[string]string
	switch filepath.Base(shell) {
	case "zsh":
		files = map[string]string{".zshenv": zshenv, ".zprofile": zprofile, ".zshrc": zshrc + string(marks) + gift + suggests + agentShell}
		c.Gifts, c.Agent = true, true
		c.Env = []string{"ZDOTDIR=" + dir, "RELAY_ORIG_ZDOTDIR=" + os.Getenv("ZDOTDIR")}
	case "bash":
		files = map[string]string{"bashrc": bashLogin + string(marks) + agentShell}
		c.Agent = true
		c.Argv = []string{shell, "--rcfile", filepath.Join(dir, "bashrc"), "-i"}
	default:
		return c
	}
	plain := Command{Argv: []string{shell, "-l"}}
	if os.MkdirAll(dir, 0o700) != nil {
		return plain
	}
	for name, body := range files {
		if fsutil.WriteFile(filepath.Join(dir, name), []byte(body), 0o600) != nil {
			return plain
		}
	}
	if keepPrompt {
		c.Env = append(c.Env, "RELAY_KEEP_PROMPT=1")
	}
	c.Integrated = true
	return c
}

// RemoteLine is what the page types into a remote shell to turn markers on for that session, and
// RemoteScript is what that line runs, to show to anyone who asks. The leading space keeps it out of
// history in shells set up that way. history adds that shell's own last commands, for the suggestions.
func RemoteLine(history bool) string {
	return ` eval "$(printf %s '` + base64.StdEncoding.EncodeToString(RemoteScript(history)) + `' | base64 -d)"`
}

func RemoteScript(history bool) []byte { // without the comments, which would only make the line longer
	script := marks
	if history {
		script = append(bytes.Clone(marks), past...)
	}
	var out []byte
	for _, line := range bytes.SplitAfter(script, []byte("\n")) {
		if t := bytes.TrimSpace(line); len(t) > 0 && t[0] != '#' {
			out = append(out, line...)
		}
	}
	return out
}
