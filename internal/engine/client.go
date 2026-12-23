package engine

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"
)

// Client reaches the engine of a folder, and starts it when there is none.
type Client struct {
	Dir     string
	Program string // relay-engine
	Build   string
	// Begin replaces starting the program, for tests.
	Begin func() error

	mu sync.Mutex
}

func (c *Client) dial(begin bool) (*wire, error) {
	if len(Socket(c.Dir)) > 103 { // the system's limit
		return nil, errors.New("the path to the engine is too long")
	}
	try := func() (*wire, error) {
		n, err := net.DialUnix("unix", nil, &net.UnixAddr{Name: Socket(c.Dir), Net: "unix"})
		if err != nil {
			return nil, err
		}
		return &wire{c: n}, nil
	}
	w, err := try()
	if err == nil || !begin {
		return w, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if w, err = try(); err == nil {
		return w, nil
	}
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); {
		if err := c.begin(); err != nil {
			return nil, err
		}
		for range 50 {
			if w, err = try(); err == nil {
				return w, nil
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	return nil, err
}

func (c *Client) begin() error {
	if c.Begin != nil {
		return c.Begin()
	}
	cmd := exec.Command(c.Program, c.Dir)
	cmd.Dir = "/"
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	// Only what goes wrong is in it, never anything a terminal printed. A second engine that finds the first one
	// running adds nothing.
	if err := os.MkdirAll(c.Dir, 0o700); err != nil {
		return err
	}
	if f, err := os.OpenFile(filepath.Join(c.Dir, "engine.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		defer f.Close()
		if i, err := f.Stat(); err == nil && i.Size() > 1<<20 {
			_ = f.Truncate(0)
		}
		cmd.Stderr = f
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

func (c *Client) ask(q ask, begin bool) (*wire, reply, error) {
	w, err := c.dial(begin)
	if err != nil {
		return nil, reply{}, err
	}
	data, err := json.Marshal(q)
	if err == nil {
		err = w.send(request, data)
	}
	var r reply
	if err == nil {
		r, err = w.answer()
	}
	if err != nil {
		w.c.Close()
		return nil, r, err
	}
	return w, r, nil
}

// List gives the terminals that are there. Without an engine there are none.
func (c *Client) List() ([]Info, error) {
	w, r, err := c.ask(ask{Op: "list"}, false)
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, syscall.ECONNREFUSED) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	w.c.Close()
	return r.All, nil
}

// Renew asks an engine of another build to go, if it has no terminals. One that has them stays as it is.
func (c *Client) Renew() {
	w, r, err := c.ask(ask{Op: "list"}, false)
	if err != nil {
		return
	}
	w.c.Close()
	if r.Build == c.Build || len(r.All) > 0 {
		return
	}
	if w, _, err := c.ask(ask{Op: "leave"}, false); err == nil {
		_, _, _ = w.read() // until it is gone
		w.c.Close()
	}
}

// Kill ends a terminal and forgets it.
func (c *Client) Kill(id string) error {
	w, _, err := c.ask(ask{Op: "kill", ID: id}, false)
	if err == nil {
		w.c.Close()
	}
	return err
}

// Hooks borrows the address agents post to, for as long as Relay runs.
func (c *Client) Hooks() (net.Listener, error) {
	w, _, err := c.ask(ask{Op: "hooks"}, true)
	if err != nil {
		return nil, err
	}
	f, err := w.file("hooks")
	if err != nil {
		w.c.Close()
		return nil, err
	}
	defer f.Close()
	l, err := net.FileListener(f)
	if err != nil {
		w.c.Close()
		return nil, err
	}
	return &borrowed{l, w}, nil
}

type borrowed struct {
	net.Listener
	w *wire
}

func (b *borrowed) Close() error { b.w.c.Close(); return b.Listener.Close() }

// Terminal is one that Relay is attached to.
type Terminal struct {
	Info Info
	PTY  *os.File // the terminal itself. Only the engine reads it
	w    *wire
}

func (c *Client) Start(id string, s Start) (*Terminal, error) {
	return c.attach(ask{Op: "start", ID: id, Start: &s}, true)
}

func (c *Client) Attach(id string) (*Terminal, error) {
	return c.attach(ask{Op: "attach", ID: id}, false)
}

func (c *Client) attach(q ask, begin bool) (*Terminal, error) {
	w, r, err := c.ask(q, begin)
	if err != nil {
		return nil, err
	}
	f, err := w.file("pty")
	if err != nil {
		w.c.Close()
		return nil, err
	}
	return &Terminal{Info: *r.Info, PTY: f, w: w}, nil
}

// Next is the next thing that happened. It is asked for only when there is room for it: until then the program waits.
func (t *Terminal) Next() (Kind, []byte, error) { return t.w.read() }

func (t *Terminal) Resize(cols, rows uint16) error { return t.w.send(Size, size(cols, rows)) }

// Remember keeps a note with a place in what was printed.
func (t *Terminal) Remember(k Kind, pos int64, note []byte) error {
	return t.w.send(k, append(binary.BigEndian.AppendUint64(nil, uint64(pos)), note...))
}

// Leave lets the program run on.
func (t *Terminal) Leave() { t.w.c.Close(); t.PTY.Close() }

// Number reads what Time, Size and Exit hold.
func Number(data []byte) int64 {
	switch len(data) {
	case 4:
		return int64(int32(binary.BigEndian.Uint32(data)))
	case 8:
		return int64(binary.BigEndian.Uint64(data))
	}
	return 0
}
