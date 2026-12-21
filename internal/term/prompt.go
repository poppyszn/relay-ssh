package term

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/coder/websocket"
	"golang.org/x/sys/unix"
)

// A program that asks for a password turns the terminal's echo off and leaves line mode on. That state,
// and which processes are in front, is all Relay goes by: never the words on the screen.

// Proc is one process of the foreground group.
type Proc struct {
	PID, Parent int
	Path        string // its executable, resolved by the system
	Args, Env   []string
}

// Front is who has the terminal, at one moment.
type Front struct {
	Prompt int // counts the password prompts of this session; 0 when none is open
	Group  int
	Procs  []Proc
	Shell  bool // the program the tab was opened with waits for a command, with nothing else in front
	typed  int  // how many bytes had been typed by then
}

var (
	ErrGone  = errors.New("the prompt is gone, so nothing was sent")
	ErrTyped = errors.New("something was typed at the prompt already, so nothing was sent")
)

const (
	settle   = 50 * time.Millisecond // a program may print its prompt before it turns the echo off
	watching = 100 * time.Millisecond
	// answered is how long the echo may stay off after Return before it means another prompt.
	answered = 300 * time.Millisecond
	heldFor  = 5 * time.Minute
	heldMax  = 1024
)

// asking is the part of a session that knows about password prompts.
type asking struct {
	front   Front // of the open prompt
	count   int
	typed   int
	entered time.Time // when Return was pressed at the open prompt
	checks  bool      // a check is on its way
	closed  bool
	held    held
}

// held is a password typed at a checked prompt, until it is known whether it was right.
type held struct {
	prompt int // 0: nothing is held
	group  int
	ready  bool // Return was pressed
	told   bool
	secret []byte
	until  time.Time
}

func (h *held) drop() { clear(h.secret[:cap(h.secret)]); *h = held{} }

// mode reads the terminal's state. The caller holds s.ask.
func (s *session) mode() (hidden, raw bool, group int) {
	if s.asking.closed {
		return
	}
	t, err := unix.IoctlGetTermios(int(s.pty.Fd()), getTermios)
	if err != nil {
		return
	}
	group, err = unix.IoctlGetInt(int(s.pty.Fd()), unix.TIOCGPGRP)
	line := t.Lflag&unix.ICANON != 0
	return err == nil && line && t.Lflag&unix.ECHO == 0, !line, group
}

// look notices a prompt opening or closing. It runs after output, because every prompt prints something.
func (s *session) look(ctx context.Context, c *websocket.Conn) {
	s.ask.Lock()
	a := &s.asking
	var tell []message
	hidden, raw, front := s.mode()
	again := !a.entered.IsZero() && time.Since(a.entered) > answered
	switch {
	case hidden && (a.front.Prompt == 0 || a.front.Group != front || again):
		if a.held.ready && a.held.group == front {
			a.held.drop() // asked again: it was wrong
			tell = append(tell, message{T: "held"})
		}
		a.count++
		a.entered = time.Time{}
		a.front = Front{Prompt: a.count, Group: front, Procs: group(front), typed: a.typed}
		tell = append(tell, message{T: "prompt", N: a.count})
	case !hidden && a.front.Prompt != 0:
		a.front, a.entered = Front{}, time.Time{}
		tell = append(tell, message{T: "prompt"})
		if !a.held.ready {
			a.held.drop()
		}
	}
	if a.held.ready {
		// Line mode is off with the same program in front: it has let the user in.
		if !a.held.told && raw && a.held.group == front {
			a.held.told = true
			tell = append(tell, message{T: "held", N: a.held.prompt, Worked: true})
		}
		if time.Now().After(a.held.until) {
			a.held.drop()
			tell = append(tell, message{T: "held"})
		}
	}
	if !a.entered.IsZero() || a.held.ready && !a.held.told {
		s.lookIn(ctx, c, watching)
	}
	s.ask.Unlock()
	for _, m := range tell {
		_ = write(ctx, c, m)
	}
}

// lookIn asks for a check soon, once. The caller holds s.ask.
func (s *session) lookIn(ctx context.Context, c *websocket.Conn, d time.Duration) {
	if s.asking.checks || ctx.Err() != nil {
		return
	}
	s.asking.checks = true
	time.AfterFunc(d, func() {
		s.ask.Lock()
		s.asking.checks = false
		s.ask.Unlock()
		if ctx.Err() == nil {
			s.look(ctx, c)
		}
	})
}

func (s *session) printed(ctx context.Context, c *websocket.Conn) {
	s.ask.Lock()
	defer s.ask.Unlock()
	s.lookIn(ctx, c, settle)
}

// typing counts what is typed, and at a prompt that is being held, remembers it up to Return.
func (s *session) typing(ctx context.Context, c *websocket.Conn, data []byte) {
	s.ask.Lock()
	defer s.ask.Unlock()
	a := &s.asking
	a.typed += len(data)
	if a.front.Prompt == 0 || !a.entered.IsZero() {
		return
	}
	h := &a.held
	holding := h.prompt == a.front.Prompt && !h.ready
	for _, b := range data {
		if b == '\r' || b == '\n' {
			a.entered = time.Now()
			var tell *message
			if holding && h.prompt != 0 && len(h.secret) > 0 {
				h.ready, h.until = true, time.Now().Add(heldFor)
				m := message{T: "held", N: h.prompt}
				tell = &m
			}
			s.lookIn(ctx, c, watching)
			if tell != nil {
				s.ask.Unlock()
				_ = write(ctx, c, *tell)
				s.ask.Lock()
			}
			return
		}
		if !holding || h.prompt == 0 {
			continue
		}
		switch {
		case b == 0x7f || b == 0x08: // one character back, which may be several bytes
			for n := len(h.secret); n > 0; n-- {
				last := h.secret[n-1]
				h.secret = h.secret[:n-1]
				if last&0xC0 != 0x80 {
					break
				}
			}
		case b == 0x15:
			h.secret = h.secret[:0]
		case b < 0x20 || len(h.secret) == cap(h.secret): // not something to reconstruct
			h.drop()
		default:
			h.secret = append(h.secret, b)
		}
	}
}

// --- what the app may ask about a session ------------------------------------------------------------

func (s *session) inFront() Front {
	s.ask.Lock()
	defer s.ask.Unlock()
	if s.asking.front.Prompt != 0 {
		return s.asking.front
	}
	_, _, pgid := s.mode()
	return Front{Group: pgid, Procs: group(pgid), Shell: s.cmd.Process != nil && pgid == s.cmd.Process.Pid, typed: s.asking.typed}
}

// hold remembers what is typed at this prompt, if nothing has been yet.
func (s *session) hold(prompt int) {
	s.ask.Lock()
	defer s.ask.Unlock()
	a := &s.asking
	if prompt != 0 && a.front.Prompt == prompt && a.typed == a.front.typed {
		a.held.drop()
		a.held = held{prompt: prompt, group: a.front.Group, secret: make([]byte, 0, heldMax)}
	}
}

// fill types a secret and Return, provided everything is still as it was in f.
func (s *session) fill(f Front, secret string) error {
	s.ask.Lock()
	defer s.ask.Unlock()
	a := &s.asking
	hidden, _, front := s.mode()
	if f.Prompt != a.front.Prompt || f.Prompt != 0 && !hidden || front != f.Group || !a.entered.IsZero() {
		return ErrGone
	}
	same := func(x, y Proc) bool { return x.PID == y.PID && x.Path == y.Path }
	if now := group(front); len(now) == 0 || !slices.EqualFunc(now, f.Procs, same) {
		return ErrGone
	}
	if a.typed != f.typed {
		return ErrTyped
	}
	line := append([]byte(secret), '\r')
	defer clear(line)
	a.typed += len(line)
	if f.Prompt != 0 {
		a.entered = time.Now()
	}
	_, err := s.pty.Write(line)
	return err
}
