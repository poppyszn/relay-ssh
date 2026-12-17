// Package term runs programs in a PTY and carries their bytes to the page over a loopback
// socket. It never looks at what the bytes say.
package term

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

const (
	readChunk = 64 << 10
	// highWater is how many bytes may be on their way to the page before the PTY read pauses, which
	// in turn pauses the program. The page acknowledges bytes once the terminal has drawn them.
	highWater = 1 << 20
	// maxPending bounds what is buffered while the socket is busy.
	maxPending = 256 << 10
)

// Command is a program to start in a PTY.
type Command struct {
	Argv []string
	Env  []string // added to Relay's own environment
	Dir  string
	// Integrated says the shell will print prompt markers.
	Integrated bool
	// Gifts says the shell can be handed a variable for one command.
	Gifts bool
	// Agent says the shell can start coding agents so that they talk to Relay, and Hooks that this goes for
	// Claude Code too. See agent.go and line.go.
	Agent    bool
	Hooks    bool
	agentURL string
}

// message is every control frame, both ways. Binary frames are terminal bytes.
type message struct {
	T          string `json:"t"`
	N          int    `json:"n,omitempty"`
	C          uint16 `json:"c,omitempty"`
	R          uint16 `json:"r,omitempty"`
	Code       int    `json:"code"`
	Error      string `json:"error,omitempty"`
	Integrated bool   `json:"integrated,omitempty"`
	Worked     bool   `json:"worked,omitempty"`
}

type session struct {
	cmd *exec.Cmd
	pty *os.File

	mu       sync.Mutex
	cond     *sync.Cond
	inFlight int
	pending  []byte
	eof      bool

	ask    sync.Mutex
	asking asking
	gifts  gifts

	hook      string                          // what its Claude Code signs its events with
	questions map[string]chan json.RawMessage // that wait for the page, by id
	line      *line                           // to an agent without a screen
}

func start(c Command, cols, rows uint16) (*session, error) {
	if len(c.Argv) == 0 {
		return nil, errors.New("nothing to run")
	}
	cmd := exec.Command(c.Argv[0], c.Argv[1:]...)
	cmd.Dir = c.Dir
	cmd.Env = append(append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Relay"), c.Env...)
	s := &session{cmd: cmd}
	if c.Gifts && s.gifts.open() == nil {
		cmd.Env = append(cmd.Env, "RELAY_PIPE="+s.gifts.path)
	}
	if c.agentURL != "" {
		if hook, err := secret(); err == nil {
			s.hook = hook
			cmd.Env = append(cmd.Env, "RELAY_HOOK="+hook, "RELAY_LINE="+c.agentURL+"/line")
			if c.Hooks {
				cmd.Env = append(cmd.Env, "RELAY_AGENT="+agentSettings(c.agentURL))
			}
		}
	}
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: cols, Rows: rows})
	if err != nil {
		s.gifts.close()
		return nil, err
	}
	s.pty = f
	s.cond = sync.NewCond(&s.mu)
	return s, nil
}

// run carries bytes both ways until the program ends or the page goes away. When the program ends
// the page is told its exit code after the last of its output.
func (s *session) run(ctx context.Context, c *websocket.Conn) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer s.gifts.close()
	defer s.setLine(nil)
	defer func() { s.ask.Lock(); s.asking.held.drop(); s.ask.Unlock() }()
	stop := context.AfterFunc(ctx, s.wake)
	defer stop()
	c.SetReadLimit(4 << 20)
	go func() { defer cancel(); s.receive(ctx, c) }()
	go s.read(ctx, c)

	if !s.send(ctx, c) {
		s.kill()
		return
	}
	s.shut()
	_ = s.cmd.Wait()
	_ = write(ctx, c, message{T: "exit", Code: s.cmd.ProcessState.ExitCode()})
	_ = c.Close(websocket.StatusNormalClosure, "")
}

// wake takes the lock so a waiter can't check its condition and sleep just as the news arrives.
func (s *session) wake() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cond.Broadcast()
}

// kill hangs up, as closing a terminal window does, and forces the matter after two seconds. The
// signal is sent directly because closing the PTY waits for the read in progress. The shell passes
// it on to its own jobs; the program in front gets it from here.
func (s *session) kill() {
	pid := s.cmd.Process.Pid // also its process group: it was started as a session leader
	groups := []int{pid}
	if front, err := unix.IoctlGetInt(int(s.pty.Fd()), unix.TIOCGPGRP); err == nil && front > 1 && front != pid {
		groups = append(groups, front)
	}
	signal := func(sig unix.Signal) {
		for _, g := range groups {
			_ = unix.Kill(-g, sig)
		}
	}
	signal(unix.SIGHUP)
	deadline := time.Now().Add(2 * time.Second)
	force := time.AfterFunc(2*time.Second, func() { signal(unix.SIGKILL) })
	_ = s.cmd.Wait()
	// The shell is gone, but the program that was in front may still be saving its work.
	for _, g := range groups[1:] {
		for unix.Kill(-g, 0) == nil && time.Now().Before(deadline) {
			time.Sleep(20 * time.Millisecond)
		}
	}
	if force.Stop() && len(groups) > 1 {
		_ = unix.Kill(-groups[1], unix.SIGKILL)
	}
	go s.shut() // waits for the read in progress, which something left behind may keep going
}

// shut closes the PTY. Its number may then belong to another terminal, so nothing may look at it again.
func (s *session) shut() {
	s.ask.Lock()
	s.asking.closed = true
	s.ask.Unlock()
	s.pty.Close()
}

func (s *session) receive(ctx context.Context, c *websocket.Conn) {
	for {
		typ, data, err := c.Read(ctx)
		if err != nil {
			return
		}
		if typ == websocket.MessageBinary {
			s.typing(ctx, c, data)
			if _, err := s.pty.Write(data); err != nil {
				// The program has closed its side. Keep the socket: its last output and exit code are still to come.
				continue
			}
			continue
		}
		var m message
		if json.Unmarshal(data, &m) != nil {
			continue
		}
		switch m.T {
		case "ack":
			s.mu.Lock()
			s.inFlight = max(0, s.inFlight-m.N)
			s.mu.Unlock()
			s.cond.Broadcast()
		case "resize":
			if m.C > 0 && m.R > 0 {
				_ = pty.Setsize(s.pty, &pty.Winsize{Cols: m.C, Rows: m.R})
			}
		}
	}
}

// send ships whatever has gathered as one frame. It reports whether the program finished.
func (s *session) send(ctx context.Context, c *websocket.Conn) bool {
	var out []byte
	for {
		s.mu.Lock()
		for (len(s.pending) == 0 && !s.eof || s.inFlight >= highWater) && ctx.Err() == nil {
			s.cond.Wait()
		}
		if ctx.Err() != nil {
			s.mu.Unlock()
			return false
		}
		if len(s.pending) == 0 {
			s.mu.Unlock()
			return true
		}
		out, s.pending = s.pending, out[:0]
		s.inFlight += len(out)
		s.mu.Unlock()
		s.cond.Broadcast()
		if c.Write(ctx, websocket.MessageBinary, out) != nil {
			return false
		}
	}
}

// read reads the PTY on its own, because programs write a few bytes at a time and one frame per
// read would be millions of frames. It reads to the end even when the page has gone: a program
// can't finish exiting while the terminal still holds output nobody has read.
func (s *session) read(ctx context.Context, c *websocket.Conn) {
	buf := make([]byte, readChunk)
	for {
		n, err := s.pty.Read(buf)
		s.mu.Lock()
		for len(s.pending) >= maxPending && ctx.Err() == nil {
			s.cond.Wait()
		}
		if ctx.Err() == nil {
			s.pending = append(s.pending, buf[:n]...)
		}
		s.eof = err != nil
		s.mu.Unlock()
		s.cond.Broadcast()
		if err != nil {
			return
		}
		s.printed(ctx, c)
	}
}

func write(ctx context.Context, c *websocket.Conn, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return c.Write(ctx, websocket.MessageText, data)
}
