package term

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// standIn is a program called claude that shows what it was started with.
const standIn = "#!/bin/sh\necho \"hook=[$RELAY_HOOK] args=[$*]\"\n"

func agentShellFor(t *testing.T, sh, rc string) *page {
	t.Helper()
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte(standIn), 0o700); err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	for _, name := range []string{".zshrc", ".bashrc"} {
		if err := os.WriteFile(filepath.Join(home, name), []byte("PATH="+bin+":$PATH\n"+rc), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("ZDOTDIR", "")
	os.Unsetenv("ZDOTDIR")
	c := Shell(sh, filepath.Join(t.TempDir(), "shell"), false)
	if !c.Agent {
		t.Fatalf("%s can't start an agent", sh)
	}
	c.Hooks, c.Dir, c.Env = true, home, append(c.Env, "HOME="+home, "USER=me", "HISTFILE=")
	p := run(t, true, c)
	p.until("\x1b]133;B\a")
	p.out.Reset()
	return p
}

func TestClaudeStartsWithRelaysHooks(t *testing.T) {
	for _, sh := range shells(t) {
		t.Run(sh, func(t *testing.T) {
			p := agentShellFor(t, sh, "")
			p.send("claude --model 'a b'; echo \"left=[$RELAY_HOOK$RELAY_AGENT]\"\r")
			p.until("133;D;0")
			got := regexp.MustCompile(`hook=\[(\w{48})\] args=\[--settings (.*) --model a b\]`).FindStringSubmatch(strings.ReplaceAll(p.out.String(), "\r\n", ""))
			if got == nil {
				t.Fatalf("not started with hooks: %q", p.out.String())
			}
			if strings.Contains(got[2], got[1]) {
				t.Error("the secret is on the command line")
			}
			if !strings.Contains(p.out.String(), "left=[]") {
				t.Errorf("other programs can see the secret: %q", p.out.String())
			}
			// What isn't a conversation is left alone.
			for _, args := range []string{"-p hello", "mcp list", "--settings mine.json", "--version"} {
				p.out.Reset()
				p.send("claude " + args + "\r")
				p.until("133;D;0")
				if !strings.Contains(p.out.String(), "hook=[] args=["+args+"]") {
					t.Errorf("claude %s was changed: %q", args, p.out.String())
				}
			}
			p.out.Reset()
			p.send("claude hello | cat\r")
			p.until("133;D;0")
			if !strings.Contains(p.out.String(), "hook=[] args=[hello]") {
				t.Errorf("a pipe was changed: %q", p.out.String())
			}
		})
	}
}

func TestTheUsersOwnClaudeFunctionStays(t *testing.T) {
	for _, sh := range shells(t) {
		p := agentShellFor(t, sh, "claude() { echo mine=$1; }\n")
		p.send("claude x\r")
		p.until("mine=x")
	}
}

func TestAnAliasForClaudeStillReports(t *testing.T) {
	for _, sh := range shells(t) {
		p := agentShellFor(t, sh, "alias claude='claude --model opus'\n")
		p.send("claude\r")
		p.until("--model opus]")
		if strings.Contains(p.out.String(), "hook=[]") {
			t.Errorf("%s: no hooks with an alias", sh)
		}
	}
}

// --- the events --------------------------------------------------------------------------------------

type agentEnd struct {
	t     *testing.T
	s     *Server
	url   string
	hook  string
	tab   *page
	heard chan event
}

func agentRunning(t *testing.T) *agentEnd {
	t.Helper()
	s, base := serve(t, func(url.Values) (Command, error) {
		return Command{Argv: []string{"/bin/sh", "-c", "echo hook=$RELAY_HOOK.; cat"}, Agent: true}, nil
	})
	control, _ := dial(t, base, "/control?token="+s.Token(), origin)
	a := &agentEnd{t: t, s: s, url: "http" + strings.TrimPrefix(base, "ws") + "/agent", heard: make(chan event, 100)}
	a.listen(control)
	conn, _ := dial(t, base, "/pty?cols=100&rows=30&tab=1.1&token="+s.Token(), origin)
	a.tab = &page{t: t, c: conn, ack: true}
	a.tab.until(".\r\n")
	a.hook = regexp.MustCompile(`hook=(\w+)\.`).FindStringSubmatch(a.tab.out.String())[1]
	return a
}

func (a *agentEnd) listen(control *websocket.Conn) {
	go func() {
		for {
			_, data, err := control.Read(a.t.Context())
			if err != nil {
				return
			}
			var m struct{ Event, Value string }
			var e event
			_ = json.Unmarshal(data, &m)
			if m.Event == "agent" && json.Unmarshal([]byte(m.Value), &e) == nil {
				a.heard <- e
			}
		}
	}()
}

func (a *agentEnd) post(body string, change func(*http.Request)) (int, string) {
	req, _ := http.NewRequestWithContext(a.t.Context(), http.MethodPost, a.url, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+a.hook)
	if change != nil {
		change(req)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, err.Error()
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	return res.StatusCode, strings.TrimSpace(string(out))
}

func (a *agentEnd) next() event {
	a.t.Helper()
	select {
	case e := <-a.heard:
		return e
	case <-time.After(5 * time.Second):
		a.t.Fatal("the page heard nothing")
		return event{}
	}
}

func TestOnlyTheTabsOwnAgentIsHeard(t *testing.T) {
	a := agentRunning(t)
	for name, change := range map[string]func(*http.Request){
		"no secret":    func(r *http.Request) { r.Header.Del("Authorization") },
		"an empty one": func(r *http.Request) { r.Header.Set("Authorization", "Bearer ") },
		"a wrong one":  func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+strings.Repeat("0", 48)) },
		"the page's":   func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+a.s.Token()) },
		"a web page":   func(r *http.Request) { r.Header.Set("Origin", "https://example.com") },
		"a GET":        func(r *http.Request) { r.Method = http.MethodGet },
	} {
		if code, _ := a.post(`{"hook_event_name":"Stop"}`, change); code != http.StatusForbidden {
			t.Errorf("%s: got %d, want 403", name, code)
		}
	}
	if code, out := a.post(`{"hook_event_name":"Stop","n":1}`, nil); code != 200 || out != "{}" {
		t.Errorf("got %d %s", code, out)
	}
	if e := a.next(); e.Tab != "1.1" || e.ID != "" || string(e.Event) != `{"hook_event_name":"Stop","n":1}` {
		t.Errorf("heard %+v", e)
	}
	if code, out := a.post(`not json`, nil); code != 200 || out != "{}" {
		t.Errorf("nonsense: got %d %s", code, out)
	}
}

func TestAPermissionQuestionWaitsForThePage(t *testing.T) {
	a := agentRunning(t)
	const ask = `{"hook_event_name":"PermissionRequest","tool_name":"Bash"}`
	got := make(chan string, 1)
	send := func(change func(*http.Request)) {
		go func() { _, out := a.post(ask, change); got <- out }()
	}

	send(nil)
	e := a.next()
	if e.ID == "" {
		t.Fatal("the question has no id")
	}
	select {
	case out := <-got:
		t.Fatalf("answered by itself: %s", out)
	case <-time.After(100 * time.Millisecond):
	}
	if a.s.Answer("1.1", "another", json.RawMessage(`{}`)) == nil || a.s.Answer("2.1", e.ID, json.RawMessage(`{}`)) == nil {
		t.Error("an answer to nothing was taken")
	}
	if err := a.s.Answer("1.1", e.ID, json.RawMessage(`{"behavior":"allow"}`)); err != nil {
		t.Fatal(err)
	}
	if out := <-got; out != `{"hookSpecificOutput":{"decision":{"behavior":"allow"},"hookEventName":"PermissionRequest"}}` {
		t.Errorf("answered %s", out)
	}
	if a.s.Answer("1.1", e.ID, json.RawMessage(`{"behavior":"deny"}`)) == nil {
		t.Error("answered twice")
	}

	// Left to Claude Code's own screen.
	send(nil)
	if err := a.s.Answer("1.1", a.next().ID, nil); err != nil {
		t.Fatal(err)
	}
	if out := <-got; out != "{}" {
		t.Errorf("answered %s", out)
	}

	// Answered there: Claude Code hangs up, and the page is told.
	client := &http.Client{Timeout: 200 * time.Millisecond}
	req, _ := http.NewRequest(http.MethodPost, a.url, strings.NewReader(ask))
	req.Header.Set("Authorization", "Bearer "+a.hook)
	_, _ = client.Do(req)
	if asked, gone := a.next(), a.next(); gone.Gone != asked.ID {
		t.Errorf("asked %+v, then %+v", asked, gone)
	}
}

func TestWithoutAPageNothingWaits(t *testing.T) {
	s, base := serve(t, func(url.Values) (Command, error) {
		return Command{Argv: []string{"/bin/sh", "-c", "echo hook=$RELAY_HOOK.; cat"}, Agent: true}, nil
	})
	conn, _ := dial(t, base, "/pty?cols=100&rows=30&tab=1.1&token="+s.Token(), origin)
	p := &page{t: t, c: conn, ack: true}
	p.until(".\r\n")
	a := &agentEnd{t: t, s: s, url: "http" + strings.TrimPrefix(base, "ws") + "/agent", hook: regexp.MustCompile(`hook=(\w+)\.`).FindStringSubmatch(p.out.String())[1]}
	if code, out := a.post(`{"hook_event_name":"PermissionRequest"}`, nil); code != 200 || out != "{}" {
		t.Errorf("got %d %s", code, out)
	}
	_ = conn.Close(websocket.StatusNormalClosure, "")
}
