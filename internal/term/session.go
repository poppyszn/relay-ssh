// Package term runs programs in a PTY and carries their bytes to the page over a loopback
// socket. It never looks at what the bytes say.
package term

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"slices"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/creack/pty"
	"golang.org/x/sys/unix"

	"github.com/poppyszn/relay-ssh/internal/engine"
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
	// Tab is the page's own description, given back to it with a terminal that kept running.
	Tab json.RawMessage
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

	// Of a terminal that the engine keeps: its name there, where what is still known of it begins, and what the page
	// asked to be told again, with its place.
	ID   string          `json:"id,omitempty"`
	At   int64           `json:"at,omitempty"`
	Mark bool            `json:"mark,omitempty"`
	Note json.RawMessage `json:"note,omitempty"`
}

type session struct {
	pid  int
	pty  *os.File
	cmd  *exec.Cmd // started here; otherwise the engine has it
	far  *engine.Terminal
	end  func(id string) error // ends a terminal of the engine
	back bool                  // it was running already

	mu       sync.Mutex
	cond     *sync.Cond
	inFlight int
	pending  []part
	waiting  int // bytes in pending
	eof      bool
	code     int
	over     bool        // the page has closed the tab: the program goes too
	quit     func() bool // Relay is quitting, and nothing is to stay

	ask    sync.Mutex
	asking asking
	gifts  gifts

	hook      string                          // what its Claude Code signs its events with
	questions map[string]chan json.RawMessage // that wait for the page, by id
	line      *line                           // to an agent without a screen
}

// part is something for the page: what was printed, or a message at that place.
type part struct {
	data []byte
	text bool
}

// meta is what the engine keeps for whoever attaches later.
type meta struct {
	Integrated bool            `json:"integrated,omitempty"`
	Hook       string          `json:"hook,omitempty"`
	Gifts      string          `json:"gifts,omitempty"`
	Tab        json.RawMessage `json:"tab,omitempty"` // the page's own words for what this is
}

func newSession() *session {
	s := &session{}
	s.cond = sync.NewCond(&s.mu)
	return s
}

// start runs a program, in the engine if there is one. Whatever is wrong with the engine, the tab still opens: it just
// ends with the window.
func start(c Command, cols, rows uint16, far *engine.Client, id string) (*session, error) {
	if len(c.Argv) == 0 {
		return nil, errors.New("nothing to run")
	}
	env := append(append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Relay"), c.Env...)
	if c.Dir != "" {
		env = append(env, "PWD="+c.Dir) // so that a folder reached through a link keeps its name
	}
	s := newSession()
	if c.Gifts && s.gifts.open() == nil {
		env = append(env, "RELAY_PIPE="+s.gifts.path)
	}
	if c.agentURL != "" {
		if hook, err := secret(); err == nil {
			s.hook = hook
			env = append(env, "RELAY_HOOK="+hook, "RELAY_LINE="+c.agentURL+"/line")
			if c.Hooks {
				env = append(env, "RELAY_AGENT="+agentSettings(c.agentURL))
			}
		}
	}
	if far != nil {
		note, _ := json.Marshal(meta{c.Integrated, s.hook, s.gifts.dir, c.Tab})
		path, err := exec.LookPath(c.Argv[0])
		if err == nil {
			t, err := far.Start(id, engine.Start{Argv: append([]string{path}, c.Argv[1:]...), Env: env, Dir: c.Dir, Cols: cols, Rows: rows, Meta: note})
			if err == nil {
				s.far, s.pty, s.pid, s.end = t, t.PTY, t.Info.PID, far.Kill
				return s, nil
			}
		}
	}
	cmd := exec.Command(c.Argv[0], c.Argv[1:]...)
	cmd.Dir, cmd.Env = c.Dir, env
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: cols, Rows: rows})
	if err != nil {
		s.gifts.close()
		return nil, err
	}
	s.cmd, s.pty, s.pid = cmd, f, cmd.Process.Pid
	return s, nil
}

// attach goes back to a terminal that kept running.
func attach(far *engine.Client, id string) (*session, meta, error) {
	var m meta
	t, err := far.Attach(id)
	if err != nil {
		return nil, m, err
	}
	_ = json.Unmarshal(t.Info.Meta, &m)
	s := newSession()
	s.far, s.pty, s.pid, s.end, s.hook = t, t.PTY, t.Info.PID, far.Kill, m.Hook
	s.gifts.at(m.Gifts)
	s.back = true
	return s, m, nil
}

// run carries bytes both ways until the program ends or the page goes away. When the program ends
// the page is told its exit code after the last of its output.
func (s *session) run(ctx context.Context, c *websocket.Conn) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer s.setLine(nil)
	defer func() { s.ask.Lock(); s.asking.held.drop(); s.ask.Unlock() }()
	stop := context.AfterFunc(ctx, s.wake)
	defer stop()
	c.SetReadLimit(4 << 20)
	go func() { defer cancel(); s.receive(ctx, c) }()
	if s.far != nil {
		go s.follow(ctx, c)
	} else {
		go s.read(ctx, c)
	}

	if !s.send(ctx, c) {
		s.mu.Lock()
		over := s.over || s.quit != nil && s.quit()
		s.mu.Unlock()
		if s.far != nil && !over { // the window has gone, the program stays
			s.gifts.takeBack()
			s.shut()
			return
		}
		s.gifts.close()
		s.kill()
		return
	}
	s.gifts.close()
	if s.far != nil {
		_ = s.end(s.far.Info.ID)
	}
	s.shut()
	if s.cmd != nil {
		_ = s.cmd.Wait()
		s.code = s.cmd.ProcessState.ExitCode()
	}
	_ = write(ctx, c, message{T: "exit", Code: s.code})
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
	if s.far != nil {
		_ = s.end(s.far.Info.ID)
		s.shut()
		return
	}
	pid := s.pid // also its process group: it was started as a session leader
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
	if s.far != nil {
		s.far.Leave()
		return
	}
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
			if m.C > 0 && m.R > 0 && s.far != nil {
				_ = s.far.Resize(m.C, m.R)
			} else if m.C > 0 && m.R > 0 {
				_ = pty.Setsize(s.pty, &pty.Winsize{Cols: m.C, Rows: m.R})
			}
		case "note":
			if s.far != nil {
				kind := engine.Note
				if m.Mark {
					kind = engine.Mark
				}
				_ = s.far.Remember(kind, m.At, m.Note)
			}
		case "close":
			s.mu.Lock()
			s.over = true
			s.mu.Unlock()
			return
		}
	}
}

// send ships whatever has gathered as one frame. It reports whether the program finished.
func (s *session) send(ctx context.Context, c *websocket.Conn) bool {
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
		out := s.pending
		s.inFlight += s.waiting
		s.pending, s.waiting = nil, 0
		s.mu.Unlock()
		s.cond.Broadcast()
		for _, p := range out {
			kind := websocket.MessageBinary
			if p.text {
				kind = websocket.MessageText
			}
			if c.Write(ctx, kind, p.data) != nil {
				return false
			}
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
		s.put(ctx, buf[:n], false)
		if err != nil {
			s.finish(0)
			return
		}
		s.printed(ctx, c)
	}
}

// put adds something for the page, once there is room.
func (s *session) put(ctx context.Context, data []byte, text bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for s.waiting >= maxPending && ctx.Err() == nil {
		s.cond.Wait()
	}
	if ctx.Err() != nil || len(data) == 0 {
		return
	}
	if n := len(s.pending); !text && n > 0 && !s.pending[n-1].text {
		s.pending[n-1].data = append(s.pending[n-1].data, data...)
	} else {
		s.pending = append(s.pending, part{slices.Clone(data), text})
	}
	if !text {
		s.waiting += len(data)
	}
	s.cond.Broadcast()
}

func (s *session) finish(code int) {
	s.mu.Lock()
	s.eof, s.code = true, code
	s.mu.Unlock()
	s.cond.Broadcast()
}

// follow is read for a terminal of the engine: first what it remembers, then what happens. Not reading on is what
// makes the program wait.
func (s *session) follow(ctx context.Context, c *websocket.Conn) {
	live := false
	tell := func(m message) {
		data, _ := json.Marshal(m)
		s.put(ctx, data, true)
	}
	for {
		kind, data, err := s.far.Next()
		if err != nil {
			s.finish(-1) // the engine has gone, and its programs with it
			return
		}
		switch kind {
		case engine.Output:
			s.put(ctx, data, false)
			if live {
				s.printed(ctx, c)
			}
		case engine.Time:
			tell(message{T: "at", At: engine.Number(data)})
		case engine.Size:
			if len(data) == 4 {
				tell(message{T: "size", C: uint16(data[0])<<8 | uint16(data[1]), R: uint16(data[2])<<8 | uint16(data[3])})
			}
		case engine.Note, engine.Mark:
			tell(message{T: "note", Mark: kind == engine.Mark, Note: data})
		case engine.Away:
			tell(message{T: "away"})
		case engine.Live:
			live = true
			if s.back {
				tell(message{T: "live"})
			}
			s.printed(ctx, c) // a password prompt may be open
		case engine.Exit:
			s.finish(int(engine.Number(data)))
			return
		}
	}
}

func write(ctx context.Context, c *websocket.Conn, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return c.Write(ctx, websocket.MessageText, data)
}
