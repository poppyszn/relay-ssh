package term

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// agyStandIn answers each line it reads, and says so on the screen when its input has ended.
const agyStandIn = `#!/bin/sh
if [ "$1" != acp ]; then echo "own=[$RELAY_HOOK$RELAY_LINE] args=[$*]"; exit; fi
while IFS= read -r l; do echo "{\"got\":$l}"; done
echo "over" >&2
`

// agyShell is a shell with the stand-in, and a page that hears it.
func agyShell(t *testing.T, sh string) *agentEnd {
	t.Helper()
	home, bin := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "agy"), []byte(agyStandIn), 0o700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{".zshrc", ".bashrc"} {
		if err := os.WriteFile(filepath.Join(home, name), []byte("PATH="+bin+":$PATH\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("ZDOTDIR", "")
	os.Unsetenv("ZDOTDIR")
	c := Shell(sh, filepath.Join(t.TempDir(), "shell"), false)
	c.Dir, c.Env = home, append(c.Env, "HOME="+home, "USER=me", "HISTFILE=")
	s, base := serve(t, func(url.Values) (Command, error) { return c, nil })
	go func() { _ = s.Serve(s.Handler()) }() // where the shell calls
	a := &agentEnd{t: t, s: s, heard: make(chan event, 100)}
	control, _ := dial(t, base, "/control?token="+s.Token(), origin)
	a.listen(control)
	conn, _ := dial(t, base, "/pty?cols=100&rows=30&tab=1.1&token="+s.Token(), origin)
	a.tab = &page{t: t, c: conn, ack: true}
	a.tab.until("\x1b]133;B\a")
	a.tab.out.Reset()
	return a
}

func TestAntigravityWithoutAScreen(t *testing.T) {
	for _, sh := range shells(t) {
		t.Run(sh, func(t *testing.T) {
			a := agyShell(t, sh)
			a.tab.send("agy; echo \"left=[$RELAY_HOOK$RELAY_LINE]\"\r")
			e := a.next()
			if e.ID == "" || e.Start == "" {
				t.Fatalf("heard %+v", e)
			}
			if err := a.s.OpenLine("1.1", e.ID); err != nil {
				t.Fatal(err)
			}
			big := `{"text":"` + strings.Repeat("x", 300_000) + `"}`
			for _, text := range []string{`{"a":1}`, big} {
				if err := a.s.SendLine("1.1", json.RawMessage(text)); err != nil {
					t.Fatal(err)
				}
				if got := a.next(); string(got.Line) != `{"got":`+text+`}` {
					t.Fatalf("heard %.80s", got.Line)
				}
			}
			a.s.CloseLine("1.1")
			a.tab.until("left=[]")
			if !strings.Contains(a.tab.out.String(), "over") {
				t.Errorf("it wasn't told to go: %q", a.tab.out.String())
			}
			if a.s.SendLine("1.1", json.RawMessage(`{}`)) == nil {
				t.Error("a line was sent to nobody")
			}
		})
	}
}

func TestAntigravityOnItsOwnScreen(t *testing.T) {
	for _, sh := range shells(t) {
		t.Run(sh, func(t *testing.T) {
			a := agyShell(t, sh)
			a.tab.send("agy\r")
			if err := a.s.Answer("1.1", a.next().ID, nil); err != nil {
				t.Fatal(err)
			}
			a.tab.until("own=[] args=[]")
			for _, args := range []string{"-c", "models", "-p hi"} {
				a.tab.send("agy " + args + "\r")
				a.tab.until("own=[] args=[" + args + "]")
			}
			a.tab.send("agy | cat\r")
			a.tab.until("133;C;agy | cat")
			a.tab.until("own=[] args=[]")
			select {
			case e := <-a.heard:
				t.Errorf("the page was asked: %+v", e)
			case <-time.After(100 * time.Millisecond):
			}
		})
	}
}
