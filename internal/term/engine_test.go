package term

import (
	"encoding/json"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"golang.org/x/sys/unix"

	"github.com/poppyszn/relay-ssh/internal/engine"
)

func testEngine(t *testing.T) *engine.Client {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "relay-t") // a socket's path has to be short
	if err != nil {
		t.Fatal(err)
	}
	c := &engine.Client{Dir: dir, Begin: func() error {
		go func() { _ = engine.Serve(dir, engine.Options{Idle: time.Minute}) }()
		return nil
	}}
	t.Cleanup(func() {
		all, _ := c.List()
		for _, i := range all {
			_ = c.Kill(i.ID)
		}
		os.RemoveAll(dir)
	})
	return c
}

func (p *page) told(t string) (m message) {
	p.t.Helper()
	ctx := p.t.Context()
	for {
		typ, data, err := p.c.Read(ctx)
		if err != nil {
			p.t.Fatalf("waiting for %s: %v, after %q", t, err, p.out.String())
		}
		if typ == websocket.MessageBinary {
			p.out.Write(data)
			_ = write(ctx, p.c, message{T: "ack", N: len(data)})
		} else if m = (message{}); json.Unmarshal(data, &m) == nil && m.T == t {
			return m
		}
	}
}

func gone(pid int) bool {
	for range 200 {
		if unix.Kill(pid, 0) != nil {
			return true
		}
		time.Sleep(10 * time.Millisecond)
	}
	return false
}

func TestATabGoesOnWithoutItsPage(t *testing.T) {
	far := testEngine(t)
	open := func(s *Server, base, q string) *page {
		conn, _ := dial(t, base, "/pty?cols=100&rows=30&"+q+"&token="+s.Token(), origin)
		return &page{t: t, c: conn, ack: true}
	}
	begin := func() (*Server, string) {
		s, base := serve(t, func(url.Values) (Command, error) {
			return Command{Argv: []string{"sh", "-c", `echo "pid $$ here"; read a; echo "a is $a"; read b; echo "b is $b"; read c`}}, nil
		})
		if err := s.UseEngine(far); err != nil {
			t.Fatal(err)
		}
		return s, base
	}
	s, base := begin()
	p := open(s, base, "tab=1.1&about="+url.QueryEscape(`{"kind":"local"}`))
	id := p.told("hello").ID
	p.until("here")
	var pid int
	for _, f := range strings.Fields(p.out.String()) {
		if json.Unmarshal([]byte(f), &pid) == nil {
			break
		}
	}
	if err := write(t.Context(), p.c, message{T: "note", At: 4, Note: json.RawMessage(`{"cut":1}`)}); err != nil {
		t.Fatal(err)
	}
	other, _ := serve(t, nil)
	if err := other.UseEngine(far); err != nil {
		t.Fatal(err)
	}
	if kept, err := other.Kept(); err != nil || len(kept) != 0 {
		t.Errorf("another Relay would take an open tab: %v, %v", kept, err)
	}
	other.Keep.Store(true)
	p.send("one\n")
	p.until("a is one")
	p.c.CloseNow() // the page is gone without a word, as when it crashes
	var kept []KeptTab
	for range 200 {
		if all, _ := far.List(); len(all) == 1 && !all[0].Attached {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	kept, _ = s.Kept()
	if len(kept) != 1 || kept[0].ID != id || string(kept[0].Tab) != `{"kind":"local"}` {
		t.Fatalf("kept %+v", kept)
	}

	q := open(s, base, "tab=1.2&attach="+id)
	if m := q.told("hello"); m.ID != id {
		t.Errorf("hello %+v", m)
	}
	if m := q.told("note"); string(m.Note) != `{"cut":1}` || q.out.String() != "pid " {
		t.Errorf("note %+v after %q", m, q.out.String())
	}
	q.told("live")
	if out := q.out.String(); !strings.Contains(out, "a is one") {
		t.Errorf("the past is %q", out)
	}
	q.send("two\n")
	q.until("b is two")

	// Relay quits and is to leave them running; the next Relay finds them.
	s.Keep.Store(true)
	s.Close()
	if gone := unix.Kill(pid, 0) != nil; gone {
		t.Fatal("quitting ended it")
	}
	s, base = begin()
	if kept, _ := s.Kept(); len(kept) != 1 {
		t.Fatalf("the next Relay finds %v", kept)
	}
	r := open(s, base, "tab=1.1&attach="+id)
	r.until("b is two")
	r.told("live")
	// Closing the tab ends the program, unlike losing the page.
	if err := write(t.Context(), r.c, message{T: "close"}); err != nil {
		t.Fatal(err)
	}
	if !gone(pid) {
		t.Error("closing the tab left the program running")
	}
	for end := time.Now().Add(2 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if all, _ := far.List(); len(all) == 0 {
			break
		} else if time.Now().After(end) {
			t.Fatalf("the engine still has %v", all)
		}
	}
}

func TestQuittingEndsWhatIsNotToStay(t *testing.T) {
	far := testEngine(t)
	s, base := serve(t, func(url.Values) (Command, error) {
		return Command{Argv: []string{"sh", "-c", `echo here; sleep 60`}}, nil
	})
	if err := s.UseEngine(far); err != nil {
		t.Fatal(err)
	}
	for _, tab := range []string{"1", "2"} {
		conn, _ := dial(t, base, "/pty?tab="+tab+"&token="+s.Token(), origin)
		p := &page{t: t, c: conn, ack: true}
		p.until("here")
		if tab == "1" {
			conn.CloseNow()
		}
	}
	all, _ := far.List()
	if len(all) != 2 {
		t.Fatalf("%v", all)
	}
	s.Close()
	for _, i := range all {
		if !gone(i.PID) {
			t.Errorf("%d still runs", i.PID)
		}
	}
}

func TestATabOpensWithoutAnEngine(t *testing.T) {
	s, base := serve(t, func(url.Values) (Command, error) { return Command{Argv: []string{"echo", "fine"}}, nil })
	far := testEngine(t)
	if err := s.UseEngine(far); err != nil {
		t.Fatal(err)
	}
	s.Engine = &engine.Client{Dir: "/nowhere", Program: "/nowhere/relay-engine"}
	conn, _ := dial(t, base, "/pty?token="+s.Token(), origin)
	p := &page{t: t, c: conn, ack: true}
	if m := p.finish(); m.T != "exit" || m.Code != 0 || !strings.Contains(p.out.String(), "fine") {
		t.Errorf("%+v, %q", m, p.out.String())
	}
	s.Engine = far
}
