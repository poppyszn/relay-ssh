package engine

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

// Options are for the tests; the zero value is what relay-engine uses.
type Options struct {
	Build string
	Keep  int           // bytes remembered of each terminal
	Idle  time.Duration // how long it stays without a terminal or a visitor
}

type engine struct {
	Options
	mu     sync.Mutex
	terms  map[string]*terminal
	guests int // open connections
	left   time.Time
	hooks  *net.TCPListener
	users  int // of hooks
}

type terminal struct {
	info Info
	cmd  *exec.Cmd
	pty  *os.File
	done chan struct{} // the program is gone and all it printed is here

	mu     sync.Mutex
	cond   *sync.Cond
	story  story
	guest  *wire
	paused bool // someone is being told the past
	seen   bool // someone was attached before
	code   int
}

// Socket is where the engine listens, in a folder only the user can open.
func Socket(dir string) string { return filepath.Join(dir, "engine.sock") }

// ErrRunning says that another engine has this folder.
var ErrRunning = errors.New("an engine is running already")

// Serve runs an engine until it has had nothing to do for a while.
func Serve(dir string, o Options) error {
	if o.Keep == 0 {
		o.Keep = 8 << 20
	}
	if o.Idle == 0 {
		o.Idle = 30 * time.Second
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if err := os.Chmod(dir, 0o700); err != nil {
		return err
	}
	lock, err := os.OpenFile(filepath.Join(dir, "engine.lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if unix.Flock(int(lock.Fd()), unix.LOCK_EX|unix.LOCK_NB) != nil {
		return ErrRunning
	}
	e := &engine{Options: o, terms: map[string]*terminal{}, left: time.Now()}
	if tcp, err := net.Listen("tcp", "127.0.0.1:0"); err == nil {
		e.hooks = tcp.(*net.TCPListener)
		defer tcp.Close()
		go e.absent()
	}
	_ = os.Remove(Socket(dir)) // left by one that was ended
	d := &door{path: Socket(dir)}
	if err := d.open(e); err != nil {
		return err
	}
	defer d.close()
	for range time.Tick(o.Idle / 4) {
		e.mu.Lock()
		idle := len(e.terms) == 0 && e.guests == 0 && time.Since(e.left) > o.Idle
		e.mu.Unlock()
		if idle {
			break
		}
		// Whoever cleaned up the folder doesn't know that terminals are still running.
		if _, err := os.Lstat(d.path); errors.Is(err, os.ErrNotExist) {
			_ = os.MkdirAll(dir, 0o700)
			_ = d.open(e)
		}
	}
	return nil
}

// door is the socket. Its path may by now belong to another engine, so only what this one made is removed.
type door struct {
	path string
	ln   *net.UnixListener
	file os.FileInfo
}

func (d *door) open(e *engine) error {
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: d.path, Net: "unix"})
	if err != nil {
		return err
	}
	ln.SetUnlinkOnClose(false)
	d.close()
	d.ln = ln
	if d.file, err = os.Lstat(d.path); err == nil {
		err = os.Chmod(d.path, 0o600)
	}
	if err != nil {
		return err
	}
	go e.receive(ln)
	return nil
}

func (d *door) close() {
	if d.ln == nil {
		return
	}
	if f, err := os.Lstat(d.path); err == nil && d.file != nil && os.SameFile(f, d.file) {
		_ = os.Remove(d.path)
	}
	d.ln.Close()
}

func (e *engine) receive(ln *net.UnixListener) {
	for {
		c, err := ln.AcceptUnix()
		if errors.Is(err, net.ErrClosed) {
			return
		}
		if err != nil {
			time.Sleep(50 * time.Millisecond)
			continue
		}
		e.mu.Lock()
		e.guests++
		e.mu.Unlock()
		go func() {
			defer func() { e.mu.Lock(); e.guests--; e.left = time.Now(); e.mu.Unlock() }()
			defer c.Close()
			if mine(c) {
				e.serve(&wire{c: c})
			}
		}()
	}
}

// mine says that the other side runs as the same user.
func mine(c *net.UnixConn) bool {
	raw, err := c.SyscallConn()
	if err != nil {
		return false
	}
	uid := -1
	_ = raw.Control(func(fd uintptr) { uid = peer(int(fd)) })
	return uid == os.Getuid()
}

func (e *engine) serve(w *wire) {
	k, data, err := w.read()
	var q ask
	if err != nil || k != request || json.Unmarshal(data, &q) != nil {
		return
	}
	fail := func(err error) { _ = w.give(reply{Error: err.Error()}, -1) }
	e.mu.Lock()
	t := e.terms[q.ID]
	e.mu.Unlock()
	switch q.Op {
	case "list":
		r := reply{Version: Version, Build: e.Build}
		e.mu.Lock()
		for _, t := range e.terms {
			r.All = append(r.All, t.about())
		}
		e.mu.Unlock()
		_ = w.give(r, -1)
	case "hooks":
		e.lend(w)
	case "start":
		if t != nil || q.ID == "" || q.Start == nil || len(q.Start.Argv) == 0 {
			fail(errors.New("nothing to run"))
			return
		}
		if t, err = e.start(q.ID, *q.Start); err != nil {
			fail(err)
			return
		}
		t.attend(w)
	case "attach":
		if t == nil {
			fail(errors.New("that terminal has ended"))
			return
		}
		t.attend(w)
	case "kill":
		if t != nil {
			t.kill()
			e.mu.Lock()
			delete(e.terms, q.ID)
			e.mu.Unlock()
		}
		_ = w.give(reply{}, -1)
	case "leave": // to make room for a newer one
		e.mu.Lock()
		defer e.mu.Unlock()
		if len(e.terms) > 0 {
			fail(errors.New("terminals are running"))
			return
		}
		_ = w.give(reply{}, -1)
		os.Exit(0)
	default:
		fail(errors.New("this engine can't do that"))
	}
}

func (e *engine) start(id string, s Start) (*terminal, error) {
	cmd := exec.Command(s.Argv[0], s.Argv[1:]...)
	cmd.Dir, cmd.Env = s.Dir, s.Env
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: s.Cols, Rows: s.Rows})
	if err != nil {
		return nil, err
	}
	t := &terminal{info: Info{ID: id, PID: cmd.Process.Pid, Meta: s.Meta}, cmd: cmd, pty: f, done: make(chan struct{}), story: story{max: e.Keep}, paused: true}
	t.cond = sync.NewCond(&t.mu)
	t.story.add(Size, 0, size(s.Cols, s.Rows))
	e.mu.Lock()
	e.terms[id] = t
	e.mu.Unlock()
	go t.run()
	return t, nil
}

func size(cols, rows uint16) []byte {
	return binary.BigEndian.AppendUint16(binary.BigEndian.AppendUint16(nil, cols), rows)
}

func (t *terminal) about() Info {
	t.mu.Lock()
	defer t.mu.Unlock()
	i := t.info
	i.Attached, i.Base = t.guest != nil, t.story.base
	return i
}

// run reads the terminal to its end. While someone is attached who doesn't keep up, it waits, and with it the program.
func (t *terminal) run() {
	buf := make([]byte, 64<<10)
	for {
		n, err := t.pty.Read(buf)
		t.mu.Lock()
		for t.paused {
			t.cond.Wait()
		}
		if n > 0 {
			t.story.print(buf[:n])
		}
		g := t.guest
		t.mu.Unlock()
		if g != nil && n > 0 && g.send(Output, buf[:n]) != nil {
			g.c.Close()
		}
		if err != nil {
			break
		}
	}
	_ = t.cmd.Wait()
	t.mu.Lock()
	for t.paused {
		t.cond.Wait()
	}
	t.info.Ended, t.code = true, t.cmd.ProcessState.ExitCode()
	g := t.guest
	t.mu.Unlock()
	close(t.done)
	if g != nil {
		_ = g.send(Exit, exitCode(t.code))
	}
}

func exitCode(n int) []byte { return binary.BigEndian.AppendUint32(nil, uint32(int32(n))) }

// attend tells a visitor the past and then what happens, and takes sizes and notes from them. A new visitor takes the
// place of the one before.
func (t *terminal) attend(w *wire) {
	t.mu.Lock()
	if t.guest != nil {
		t.guest.c.Close()
	}
	t.guest, t.paused = w, true
	first := !t.seen
	t.seen = true
	info, past := t.info, t.story.copy()
	info.Base = past.base
	t.mu.Unlock()
	defer t.leave(w)

	if w.give(reply{Info: &info}, int(t.pty.Fd())) != nil {
		return
	}
	if !first && past.tell(w.send) != nil {
		return
	}
	if w.send(Live, nil) != nil {
		return
	}
	t.mu.Lock()
	if t.guest == w {
		t.paused = false
		t.cond.Broadcast()
	}
	ended := t.info.Ended
	t.mu.Unlock()
	if ended {
		_ = w.send(Exit, exitCode(t.code))
	}
	for {
		k, data, err := w.read()
		if err != nil {
			return
		}
		switch {
		case k == Size && len(data) == 4:
			t.mu.Lock()
			if !t.info.Ended {
				_ = pty.Setsize(t.pty, &pty.Winsize{Cols: binary.BigEndian.Uint16(data), Rows: binary.BigEndian.Uint16(data[2:])})
			}
			t.story.add(Size, t.story.end, data)
			t.mu.Unlock()
		case (k == Note || k == Mark) && len(data) >= 8:
			t.mu.Lock()
			t.story.add(k, int64(binary.BigEndian.Uint64(data)), data[8:])
			t.mu.Unlock()
		}
	}
}

func (t *terminal) leave(w *wire) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.guest != w {
		return
	}
	t.guest, t.paused = nil, false
	t.story.add(Away, t.story.end, nil)
	t.cond.Broadcast()
}

// kill hangs up, as closing a terminal window does, and forces the matter after two seconds. The shell passes the
// signal on to its own jobs; the program in front gets it from here.
func (t *terminal) kill() {
	t.mu.Lock()
	ended := t.info.Ended
	if g := t.guest; g != nil {
		g.c.Close() // it may be what the reader waits for
	}
	t.mu.Unlock()
	if !ended {
		pid := t.info.PID // also its process group: it was started as a session leader
		groups := []int{pid}
		if front, err := unix.IoctlGetInt(int(t.pty.Fd()), unix.TIOCGPGRP); err == nil && front > 1 && front != pid {
			groups = append(groups, front)
		}
		signal := func(sig unix.Signal) {
			for _, g := range groups {
				_ = unix.Kill(-g, sig)
			}
		}
		signal(unix.SIGHUP)
		// The shell may be gone while the program that was in front is still saving its work.
		alive := func() bool {
			for _, g := range groups {
				if unix.Kill(-g, 0) == nil {
					return true
				}
			}
			return false
		}
		for end := time.Now().Add(2 * time.Second); alive() && time.Now().Before(end); {
			time.Sleep(20 * time.Millisecond)
		}
		signal(unix.SIGKILL)
	}
	go func() { // something left behind may keep the terminal open
		select {
		case <-t.done:
		case <-time.After(2 * time.Second):
		}
		t.pty.Close()
	}()
}

// --- the address agents post their events to ------------------------------------------------------------------

// A program that was told where to post its events keeps that address for as long as it runs, so it belongs to the
// engine and Relay borrows it. While nobody does, every event gets an empty answer at once: the agent then carries
// on as if Relay weren't there.

func (e *engine) lend(w *wire) {
	if e.hooks == nil {
		_ = w.give(reply{Error: "no address"}, -1)
		return
	}
	f, err := e.hooks.File()
	if err != nil {
		_ = w.give(reply{Error: err.Error()}, -1)
		return
	}
	defer f.Close()
	e.borrow(1)
	defer e.borrow(-1)
	if w.give(reply{}, int(f.Fd())) == nil {
		_, _, _ = w.read() // until they go
	}
}

func (e *engine) borrow(n int) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.users += n; e.users > 0 {
		_ = e.hooks.SetDeadline(time.Unix(1, 0))
	} else {
		_ = e.hooks.SetDeadline(time.Time{})
	}
}

type patient struct{ *net.TCPListener }

func (p patient) Accept() (net.Conn, error) {
	for {
		c, err := p.TCPListener.Accept()
		if errors.Is(err, os.ErrDeadlineExceeded) {
			time.Sleep(100 * time.Millisecond)
			continue
		}
		return c, err
	}
}

func (e *engine) absent() {
	s := http.Server{ReadTimeout: 10 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, http.MaxBytesReader(w, r.Body, 32<<20))
		if !strings.HasSuffix(r.URL.Path, "/line") { // there, nothing means the agent's own screen
			_, _ = io.WriteString(w, "{}")
		}
	})}
	s.SetKeepAlivesEnabled(false)
	_ = s.Serve(patient{e.hooks})
}
