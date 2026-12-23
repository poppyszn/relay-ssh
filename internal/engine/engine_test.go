package engine

import (
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

// serve starts an engine in a folder of its own, short enough for a socket.
func serve(t *testing.T, o Options) *Client {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "relay-e")
	if err != nil {
		t.Fatal(err)
	}
	if o.Idle == 0 {
		o.Idle = time.Minute
	}
	c := &Client{Dir: dir, Build: o.Build, Begin: func() error { go func() { _ = Serve(dir, o) }(); return nil }}
	t.Cleanup(func() {
		all, _ := c.List()
		for _, i := range all {
			_ = c.Kill(i.ID)
		}
		os.RemoveAll(dir)
	})
	return c
}

func shell(script string) Start {
	return Start{Argv: []string{"/bin/sh", "-c", script}, Env: []string{"PATH=/usr/bin:/bin"}, Dir: "/", Cols: 80, Rows: 24, Meta: []byte(`{"a":1}`)}
}

// hear reads until what was printed holds a text, or the end.
func hear(t *testing.T, term *Terminal, until string) (out, kinds string, code int64) {
	t.Helper()
	stop := time.AfterFunc(5*time.Second, func() { term.w.c.Close() })
	defer stop.Stop()
	for {
		k, data, err := term.Next()
		if err != nil {
			t.Fatalf("%v, after %q", err, out)
		}
		if k != Time && (k != Output || !strings.HasSuffix(kinds, "o")) {
			kinds += string(rune(k))
		}
		switch k {
		case Output:
			out += string(data)
		case Exit:
			return out, kinds, Number(data)
		}
		if until != "" && k == Output && strings.Contains(out, until) {
			return out, kinds, 0
		}
	}
}

func TestATerminalOutlivesWhoLooksAtIt(t *testing.T) {
	c := serve(t, Options{})
	a, err := c.Start("one", shell(`echo first; read x; echo "got $x"; read y; echo "then $y"; exit 3`))
	if err != nil {
		t.Fatal(err)
	}
	hear(t, a, "first")
	if err := a.Remember(Note, 5, []byte("here")); err != nil {
		t.Fatal(err)
	}
	if err := a.Resize(100, 30); err != nil {
		t.Fatal(err)
	}
	if _, err := a.PTY.WriteString("mine\n"); err != nil {
		t.Fatal(err)
	}
	hear(t, a, "got mine")
	a.Leave()
	for end := time.Now().Add(2 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		all, err := c.List()
		if err != nil || len(all) != 1 || string(all[0].Meta) != `{"a":1}` || time.Now().After(end) {
			t.Fatalf("%+v, %v", all, err)
		}
		if !all[0].Attached {
			break
		}
	}
	b, err := c.Attach("one")
	if err != nil {
		t.Fatal(err)
	}
	if w, err := unix.IoctlGetWinsize(int(b.PTY.Fd()), unix.TIOCGWINSZ); err != nil || w.Col != 100 || w.Row != 30 {
		t.Errorf("size %+v, %v", w, err)
	}
	if _, err := b.PTY.WriteString("again\n"); err != nil {
		t.Fatal(err)
	}
	out, kinds, code := hear(t, b, "")
	if strings.Count(out, "first") != 1 || !strings.Contains(out, "got mine") || !strings.Contains(out, "then again") || code != 3 {
		t.Errorf("%q, code %d", out, code)
	}
	if !strings.HasPrefix(kinds, "sono") || !strings.Contains(kinds, "g") || !strings.Contains(kinds, "lo") || !strings.HasSuffix(kinds, "x") {
		t.Errorf("told %s", kinds)
	}
	// It has ended, and is still there to be looked at until it is let go of.
	b.Leave()
	d, err := c.Attach("one")
	if err != nil {
		t.Fatal(err)
	}
	if again, _, code := hear(t, d, ""); again != out || code != 3 {
		t.Errorf("later: %q, %d", again, code)
	}
	if err := c.Kill("one"); err != nil {
		t.Error(err)
	}
	if _, err := c.Attach("one"); err == nil {
		t.Error("it is still there")
	}
}

func TestAProgramWaitsForWhoIsAttachedAndNotForNobody(t *testing.T) {
	c := serve(t, Options{Keep: 1 << 20})
	a, err := c.Start("one", shell(`i=0; while [ $i -lt 400 ]; do head -c 20000 /dev/zero | tr '\0' x; i=$((i+1)); done; echo; echo finished; sleep 60`))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	all, _ := c.List()
	if len(all) != 1 || all[0].Base != 0 {
		t.Fatalf("it ran on without being read: %+v", all)
	}
	a.Leave()
	for end := time.Now().Add(10 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		if all, _ = c.List(); all[0].Base > 6<<20 {
			break
		}
		if time.Now().After(end) {
			t.Fatalf("it waits for nobody: %+v", all)
		}
	}
	b, err := c.Attach("one")
	if err != nil {
		t.Fatal(err)
	}
	if out, _, _ := hear(t, b, "finished"); b.Info.Base < 6<<20 || int64(len(out)) > 8_000_100-b.Info.Base {
		t.Errorf("%d bytes from %d", len(out), b.Info.Base)
	}
	start := time.Now()
	if err := c.Kill("one"); err != nil || time.Since(start) > time.Second {
		t.Errorf("ending it: %v after %s", err, time.Since(start))
	}
	for end := time.Now().Add(time.Second); unix.Kill(b.Info.PID, 0) == nil; time.Sleep(5 * time.Millisecond) { // it has ended, but may not be collected yet
		if time.Now().After(end) {
			t.Fatal("the program still runs")
		}
	}
}

func TestTheNextOneToAttachTakesOver(t *testing.T) {
	c := serve(t, Options{})
	a, err := c.Start("one", shell(`echo hi; cat`))
	if err != nil {
		t.Fatal(err)
	}
	hear(t, a, "hi")
	b, err := c.Attach("one")
	if err != nil {
		t.Fatal(err)
	}
	for {
		if _, _, err := a.Next(); err != nil {
			break
		}
	}
	_, _ = b.PTY.WriteString("still\n")
	hear(t, b, "still")
}

func TestAgentsAreAnsweredWhileRelayIsAway(t *testing.T) {
	c := serve(t, Options{})
	post := func(url string) string {
		t.Helper()
		r, err := (&http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}).Post(url, "application/json", strings.NewReader(`{"x":1}`))
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		body, _ := io.ReadAll(r.Body)
		return string(body)
	}
	for range 2 {
		l, err := c.Hooks()
		if err != nil {
			t.Fatal(err)
		}
		url := "http://" + l.Addr().String() + "/agent"
		s := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "relay") })}
		go func() { _ = s.Serve(l) }()
		for range 5 {
			if got := post(url); got != "relay" {
				t.Errorf("Relay is there: %q", got)
			}
		}
		s.Close()
		l.Close()
		if got := post(url); got != "{}" {
			t.Errorf("away: %q", got)
		}
		if got := post(url + "/line"); got != "" {
			t.Errorf("away, a start: %q", got)
		}
	}
}

func TestAnIdleEngineGoes(t *testing.T) {
	c := serve(t, Options{Idle: 80 * time.Millisecond})
	a, err := c.Start("one", shell("sleep 60"))
	if err != nil {
		t.Fatal(err)
	}
	a.Leave()
	time.Sleep(300 * time.Millisecond)
	if all, err := c.List(); len(all) != 1 || err != nil {
		t.Fatalf("it went with a terminal: %v, %v", all, err)
	}
	_ = c.Kill("one")
	time.Sleep(300 * time.Millisecond)
	if w, err := c.dial(false); err == nil {
		w.c.Close()
		t.Error("it is still there")
	}
	if b, err := c.Start("two", shell("sleep 60")); err != nil {
		t.Errorf("another one doesn't start: %v", err)
	} else {
		b.Leave()
	}
}

// Its folder can be cleaned up or replaced under it. The terminals are still there, so it has to be reachable again.
func TestAnEngineWhoseSocketWasRemovedComesBack(t *testing.T) {
	c := serve(t, Options{Idle: 200 * time.Millisecond})
	a, err := c.Start("one", shell("sleep 5"))
	if err != nil {
		t.Fatal(err)
	}
	defer a.Leave()
	if err := os.Remove(Socket(c.Dir)); err != nil {
		t.Fatal(err)
	}
	for end := time.Now().Add(3 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		if all, _ := c.List(); len(all) == 1 {
			return
		}
		if time.Now().After(end) {
			t.Fatal("the terminal can't be reached any more")
		}
	}
}

// One that goes away must not take the address of the one that came after it.
func TestAnEngineLeavesTheSocketOfAnotherAlone(t *testing.T) {
	c := serve(t, Options{Idle: time.Minute})
	gone := make(chan error)
	go func() { gone <- Serve(c.Dir, Options{Idle: 400 * time.Millisecond}) }()
	for end := time.Now().Add(3 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		if _, err := os.Stat(Socket(c.Dir)); err == nil {
			break
		}
		if time.Now().After(end) {
			t.Fatal("it doesn't start")
		}
	}
	for _, f := range []string{"engine.lock", "engine.sock"} {
		if err := os.Remove(c.Dir + "/" + f); err != nil {
			t.Fatal(err)
		}
	}
	a, err := c.Start("one", shell("sleep 5"))
	if err != nil {
		t.Fatal(err)
	}
	defer a.Leave()
	if err := <-gone; err != nil {
		t.Fatal(err)
	}
	if all, err := c.List(); len(all) != 1 {
		t.Fatalf("the newer engine can't be reached: %v", err)
	}
}
