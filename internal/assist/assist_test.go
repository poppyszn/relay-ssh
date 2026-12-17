package assist

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const session = "0b7a6f0e-0000-4000-8000-000000000001"

// desk is an assistant whose program is a shell script, and the page's side of it.
func desk(t *testing.T, script string) (*Assistant, chan Event) {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "claude")
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+script), 0o700); err != nil {
		t.Fatal(err)
	}
	heard := make(chan Event, 100)
	a := &Assistant{Dir: filepath.Join(dir, "chats"), Find: func() (string, []string, error) { return path, []string{"PATH=/usr/bin:/bin", "HOME=" + dir}, nil },
		Tell: func(e Event) bool { heard <- e; return true }}
	web := httptest.NewServer(a)
	a.URL = web.URL
	t.Cleanup(func() { a.Close(); web.Close() })
	return a, heard
}

func next(t *testing.T, heard chan Event) Event {
	t.Helper()
	select {
	case e := <-heard:
		return e
	case <-time.After(5 * time.Second):
		t.Fatal("nothing was heard")
		return Event{}
	}
}

func TestAMessageGoesInAndLinesComeOut(t *testing.T) {
	a, heard := desk(t, `echo "{\"said\":\"$(cat)\",\"dir\":\"$(basename "$PWD")\"}"; echo noise; for x; do printf '%s\n' "$x" >> "$HOME/args"; done; echo oops >&2; exit 3`)
	if err := a.Send(Message{Chat: "1", Session: session, Text: "hello", Model: "haiku"}); err != nil {
		t.Fatal(err)
	}
	if e := next(t, heard); string(e.Line) != `{"said":"hello","dir":"chats"}` {
		t.Errorf("%s", e.Line)
	}
	if e := next(t, heard); e.Done == nil || *e.Done != (Done{Code: 3, Said: "oops"}) {
		t.Errorf("%+v", e.Done)
	}
	for _, bad := range []Message{{Chat: "1", Session: "x; y", Text: "a"}, {Chat: "1", Session: session}, {Chat: "1", Session: session, Text: "a", Model: "--settings"}} {
		if a.Send(bad) == nil {
			t.Errorf("sent %+v", bad)
		}
	}
}

func TestItsOwnToolsAreOff(t *testing.T) {
	got := args(Message{Session: session, Resume: true}, "http://127.0.0.1:1/")
	for _, pair := range [][]string{{"--tools", ""}, {"--allowedTools", "mcp__relay__*"}, {"--resume", session}} {
		if i := slices.Index(got, pair[0]); i < 0 || got[i+1] != pair[1] {
			t.Errorf("%v is missing from %v", pair, got)
		}
	}
	for _, flag := range []string{"--restricted", "--strict-mcp-config", "--disable-slash-commands"} {
		if !slices.Contains(got, flag) {
			t.Errorf("without %s", flag)
		}
	}
	for _, x := range tools {
		var schema map[string]any
		if err := json.Unmarshal(x.schema(), &schema); err != nil {
			t.Errorf("%s: %v", x.name, err)
		}
	}
}

func connect(t *testing.T, a *Assistant, key string) (*mcp.ClientSession, error) {
	t.Helper()
	c := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	return c.Connect(context.Background(), &mcp.StreamableClientTransport{Endpoint: a.URL, DisableStandaloneSSE: true,
		HTTPClient: &http.Client{Transport: signed{key}}}, nil)
}

type signed struct{ key string }

func (s signed) RoundTrip(r *http.Request) (*http.Response, error) {
	r.Header.Set("Authorization", "Bearer "+s.key)
	return http.DefaultTransport.RoundTrip(r)
}

func TestACallWaitsForThePage(t *testing.T) {
	a, heard := desk(t, "exec sleep 20")
	if err := a.Send(Message{Chat: "1", Session: session, Text: "hello"}); err != nil {
		t.Fatal(err)
	}
	if a.Send(Message{Chat: "1", Session: session, Text: "again"}) == nil {
		t.Error("two runs of one chat")
	}
	if _, err := connect(t, a, "wrong"); err == nil {
		t.Fatal("the tools answered without the secret")
	}
	c, err := connect(t, a, a.runs["1"].secret)
	if err != nil {
		t.Fatal(err)
	}
	call := func() chan *mcp.CallToolResult {
		out := make(chan *mcp.CallToolResult, 1)
		go func() {
			got, _ := c.CallTool(context.Background(), &mcp.CallToolParams{Name: "run_command", Arguments: map[string]any{"command": "ls", "reason": "to look"}})
			out <- got
		}()
		return out
	}
	got := call()
	e := next(t, heard)
	if e.Call == nil || e.Call.Tool != "run_command" || !strings.Contains(string(e.Call.Input), `"ls"`) {
		t.Fatalf("%+v", e)
	}
	if err := a.Answer(Answer{Chat: "1", ID: e.Call.ID, Text: "README.md"}); err != nil {
		t.Fatal(err)
	}
	if r := <-got; r == nil || r.IsError || r.Content[0].(*mcp.TextContent).Text != "README.md" {
		t.Errorf("%+v", r)
	}
	if a.Answer(Answer{Chat: "1", ID: e.Call.ID}) == nil {
		t.Error("answered twice")
	}
	// Stopping it takes the question back.
	_ = call()
	waits := next(t, heard).Call.ID
	go a.Stop("1")
	gone, done := false, false
	for !gone || !done {
		e := next(t, heard)
		gone = gone || e.Gone == waits
		done = done || e.Done != nil && e.Done.Stopped
	}
}

func TestTheEnvironmentOfTheUsersShell(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "claude"), nil, 0o700); err != nil {
		t.Fatal(err)
	}
	env := Environment([]byte("Welcome!\n\x01HOME=/h\x00A=two\nlines\x00CLAUDECODE=1\x00PATH=.:/nowhere:" + dir + "\x00"))
	if want := []string{"HOME=/h", "A=two\nlines", "PATH=.:/nowhere:" + dir}; !slices.Equal(env, want) {
		t.Errorf("%q", env)
	}
	if got := Look("claude", env); got != filepath.Join(dir, "claude") {
		t.Error(got)
	}
	if Environment([]byte("no mark")) != nil || Look("codex", env) != "" {
		t.Error("found something that isn't there")
	}
}
