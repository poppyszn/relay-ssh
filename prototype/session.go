package main

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"sync"

	"github.com/coder/websocket"
	"github.com/creack/pty"
)

const (
	highWater  = 1 << 20   // bytes in flight to the page before the PTY read pauses
	maxPending = 256 << 10 // bytes buffered while the sender is busy
)

type control struct {
	T      string `json:"t"`
	N      int    `json:"n"`
	C      uint16 `json:"c"`
	R      uint16 `json:"r"`
	Result string `json:"result"`
}

// session ties one PTY to one WebSocket. The bytes pass through unread.
type session struct {
	cmd      *exec.Cmd
	pty      *os.File
	onReport func(string)

	mu       sync.Mutex
	cond     *sync.Cond
	inFlight int
	pending  []byte
	eof      bool
}

// The user's own startup files run first; the markers are added after them.
// D;<exit> finished, A;<branch>;<cwd> prompt, B prompt end, C;<command> started.
var zshFiles = map[string]string{
	".zshenv":   `[ -f "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zshenv" ] && source "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zshenv"` + "\n",
	".zprofile": `[ -f "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zprofile" ] && source "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zprofile"` + "\n",
	".zlogin":   `[ -f "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zlogin" ] && source "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zlogin"` + "\n",
	".zshrc": `[ -f "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zshrc" ] && source "${RELAY_ORIG_ZDOTDIR:-$HOME}/.zshrc"
unsetopt PROMPT_SP
__relay_precmd() { local e=$? b d; b=$(git symbolic-ref --short -q HEAD 2>/dev/null); [ $? = 1 ] && b=$(git rev-parse --short HEAD 2>/dev/null); d=${(%):-%~}; print -rn -- $'\e]133;D;'"$e"$'\a\e[0m\r\e[J\e]133;A;'"${b//[[:cntrl:];]/}"\;"${d//[[:cntrl:]]/}"$'\a'; }
__relay_ps1() { PS1=$'%{\e]133;B\a%}'; RPS1=; }
__relay_preexec() { local c=${1[1,4096]}; c=${c//\%/%25}; c=${c//$'\n'/%0A}; print -rn -- $'\e]133;C;'"${c//[[:cntrl:]]/}"$'\a'; }
precmd_functions=(__relay_precmd $precmd_functions __relay_ps1)
preexec_functions+=(__relay_preexec)
if [ -n "$RELAY_ORIG_ZDOTDIR" ]; then ZDOTDIR="$RELAY_ORIG_ZDOTDIR"; else unset ZDOTDIR; fi
unset RELAY_ORIG_ZDOTDIR
`,
}

func startSession(cols, rows uint16) (*session, error) {
	dir, err := os.MkdirTemp("", "relay-prototype-")
	if err != nil {
		return nil, err
	}
	for name, body := range zshFiles {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			return nil, err
		}
	}
	cmd := exec.Command("/bin/zsh", "-l")
	cmd.Dir, _ = os.UserHomeDir()
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor",
		"RELAY_ORIG_ZDOTDIR="+os.Getenv("ZDOTDIR"), "ZDOTDIR="+dir)
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: cols, Rows: rows})
	if err != nil {
		return nil, err
	}
	s := &session{cmd: cmd, pty: f}
	s.cond = sync.NewCond(&s.mu)
	return s, nil
}

func (s *session) run(ctx context.Context, c *websocket.Conn) {
	ctx, cancel := context.WithCancel(ctx)
	defer func() {
		cancel()
		s.cond.Broadcast()
		s.pty.Close()
		_ = s.cmd.Process.Kill()
		_ = s.cmd.Wait()
	}()
	go func() { <-ctx.Done(); s.cond.Broadcast() }()
	c.SetReadLimit(4 << 20)

	go func() { // page -> PTY, acks and resizes
		defer cancel()
		for {
			typ, data, err := c.Read(ctx)
			if err != nil {
				return
			}
			if typ == websocket.MessageBinary {
				if _, err := s.pty.Write(data); err != nil {
					return
				}
				continue
			}
			var m control
			if json.Unmarshal(data, &m) != nil {
				continue
			}
			switch m.T {
			case "ack":
				s.mu.Lock()
				s.inFlight -= m.N
				s.mu.Unlock()
				s.cond.Broadcast()
			case "resize":
				_ = pty.Setsize(s.pty, &pty.Winsize{Cols: m.C, Rows: m.R})
			case "report":
				s.onReport(m.Result)
			}
		}
	}()
	go s.fill(ctx)

	var out []byte
	for {
		s.mu.Lock()
		for (len(s.pending) == 0 || s.inFlight >= highWater) && !s.eof && ctx.Err() == nil {
			s.cond.Wait()
		}
		if ctx.Err() != nil || (len(s.pending) == 0 && s.eof) {
			s.mu.Unlock()
			_ = c.Close(websocket.StatusNormalClosure, "process exited")
			return
		}
		out, s.pending = s.pending, out[:0]
		s.inFlight += len(out)
		s.mu.Unlock()
		s.cond.Broadcast()
		if c.Write(ctx, websocket.MessageBinary, out) != nil {
			return
		}
	}
}

func (s *session) fill(ctx context.Context) {
	buf := make([]byte, 64<<10)
	for ctx.Err() == nil {
		n, err := s.pty.Read(buf)
		s.mu.Lock()
		for len(s.pending) >= maxPending && ctx.Err() == nil {
			s.cond.Wait()
		}
		s.pending = append(s.pending, buf[:n]...)
		s.eof = err != nil
		s.mu.Unlock()
		s.cond.Broadcast()
		if err != nil {
			return
		}
	}
}
