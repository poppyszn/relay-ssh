// Package assist runs the user's own Claude Code or Antigravity as the sidebar's assistant: without its shell and file tools,
// and with Relay's in their place. The program is the official one, signed in to by the user; this starts it,
// hands what it prints to the page unread, and carries its requests there and the answers back.
package assist

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const lineMax = 16 << 20

// Event is what the page hears of a chat.
type Event struct {
	Chat string          `json:"chat"`
	Line json.RawMessage `json:"line,omitempty"` // as the program printed it
	Call *Call           `json:"call,omitempty"`
	Gone string          `json:"gone,omitempty"` // a call that no longer waits
	Done *Done           `json:"done,omitempty"`
}
type Call struct {
	ID    string          `json:"id"`
	Tool  string          `json:"tool"`
	Input json.RawMessage `json:"input"`
}
type Done struct {
	Code    int    `json:"code"`
	Stopped bool   `json:"stopped"`
	Said    string `json:"said"` // the end of what it printed as errors
}

// Message is one thing the user said. Session is the program's own name for the conversation; with Resume it
// goes on with that one.
type Message struct {
	Agent   string `json:"agent"`
	Chat    string `json:"chat"`
	Session string `json:"session"`
	Resume  bool   `json:"resume"`
	Model   string `json:"model"`
	Text    string `json:"text"`
}
type Answer struct {
	Chat   string `json:"chat"`
	ID     string `json:"id"`
	Text   string `json:"text"`
	Failed bool   `json:"failed"`
}

// Assistant keeps the runs going, at most one for each chat.
type Assistant struct {
	URL  string // where the program finds Relay's tools
	Dir  string // it starts here, so its history of these conversations stays apart from the user's work
	Find func(agent string) (path string, env []string, err error)
	Tell func(Event) bool

	mu      sync.Mutex
	runs    map[string]*run
	keys    map[string]string // by chat, for an agent that goes on with the tools it was first given
	handler http.Handler
	once    sync.Once
}

type run struct {
	chat, secret string
	cancel       context.CancelFunc
	stopped      bool
	server       *mcp.Server
	calls        map[string]chan Answer
	done         chan struct{}
}

func secret() string {
	raw := make([]byte, 24)
	_, _ = rand.Read(raw) // it never fails
	return hex.EncodeToString(raw)
}

// args turn everything off that isn't Relay's. If one of these options stopped working, the program would
// refuse to start: it doesn't ignore options it doesn't know.
func args(m Message, url string) []string {
	config, _ := json.Marshal(map[string]any{"mcpServers": map[string]any{"relay": map[string]any{
		"type": "http", "url": url, "headers": map[string]string{"Authorization": "Bearer ${RELAY_ASSIST}"}}}})
	a := []string{"-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
		"--tools", "", "--restricted", "--disable-slash-commands", "--strict-mcp-config", "--mcp-config", string(config), "--allowedTools", "mcp__relay__*", "--system-prompt", about}
	if m.Model != "" {
		a = append(a, "--model", m.Model)
	}
	if m.Resume {
		return append(a, "--resume", m.Session)
	}
	return append(a, "--session-id", m.Session)
}

func uuid(s string) bool {
	return len(s) == 36 && strings.Trim(s, "0123456789abcdef-") == ""
}

// Send starts the program with a message. What comes of it reaches the page through Tell.
func (a *Assistant) Send(m Message) error {
	if m.Chat == "" || !uuid(m.Session) || strings.TrimSpace(m.Text) == "" || strings.HasPrefix(m.Model, "-") {
		return errors.New("that message can't be sent")
	}
	if m.Agent == "" {
		m.Agent = Claude
	}
	who := Names[m.Agent]
	if who == "" {
		return errors.New("Relay doesn't know that agent")
	}
	path, env, err := a.Find(m.Agent)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(a.Dir, 0o700); err != nil {
		return err
	}
	a.mu.Lock()
	if a.runs[m.Chat] != nil {
		a.mu.Unlock()
		return errors.New(who + " is still working on the last message")
	}
	ctx, cancel := context.WithCancel(context.Background())
	r := &run{chat: m.Chat, secret: secret(), cancel: cancel, calls: map[string]chan Answer{}, done: make(chan struct{})}
	r.server = a.serve(r)
	if a.runs == nil {
		a.runs, a.keys = map[string]*run{}, map[string]string{}
	}
	if m.Agent == Antigravity {
		if a.keys[m.Chat] == "" {
			a.keys[m.Chat] = r.secret
		}
		r.secret = a.keys[m.Chat] // only while one of its runs goes on, like any other
	}
	a.runs[m.Chat] = r
	a.mu.Unlock()

	var with []string
	say, file := m.Text, ""
	if m.Agent == Antigravity {
		var name string
		if name, file, err = a.agent(r.secret); err != nil {
			a.end(r)
			return err
		}
		with, say = agyArgs(m, name), agySays(m.Text)
	} else {
		with = args(m, a.URL)
	}
	done := func() {
		if file != "" {
			_ = os.Remove(file)
		}
		a.end(r)
	}
	cmd := exec.CommandContext(ctx, path, with...)
	cmd.Dir = a.Dir
	// Approving takes as long as it takes, so neither limit on a tool's answer may end the wait.
	cmd.Env = append(env, "RELAY_ASSIST="+r.secret, "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT=0", "CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=0")
	cmd.Stdin = strings.NewReader(say)
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = 3 * time.Second
	var said tail
	cmd.Stderr = &said
	out, err := cmd.StdoutPipe()
	if err == nil {
		err = cmd.Start()
	}
	if err != nil {
		done()
		return err
	}
	go func() {
		in := bufio.NewReaderSize(out, 64<<10)
		for {
			line, err := readLine(in)
			if json.Valid(line) && len(line) > 0 {
				a.Tell(Event{Chat: r.chat, Line: line})
			}
			if err != nil {
				break
			}
		}
		_ = cmd.Wait()
		a.mu.Lock()
		stopped := r.stopped
		a.mu.Unlock()
		done()
		a.Tell(Event{Chat: r.chat, Done: &Done{Code: cmd.ProcessState.ExitCode(), Stopped: stopped, Said: strings.TrimSpace(said.String())}})
	}()
	return nil
}

func readLine(in *bufio.Reader) ([]byte, error) {
	var line []byte
	for {
		part, err := in.ReadSlice('\n')
		if len(line)+len(part) <= lineMax {
			line = append(line, part...)
		}
		if !errors.Is(err, bufio.ErrBufferFull) {
			return bytes.TrimSpace(line), err
		}
	}
}

// tail keeps the end of what is written to it.
type tail struct{ buf []byte }

func (t *tail) Write(p []byte) (int, error) {
	t.buf = append(t.buf, p...)
	if n := len(t.buf) - 2000; n > 0 {
		copy(t.buf, t.buf[n:])
		t.buf = t.buf[:2000]
	}
	return len(p), nil
}
func (t *tail) String() string { return strings.ToValidUTF8(string(t.buf), "") }

func (a *Assistant) end(r *run) {
	r.cancel()
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.runs[r.chat] == r {
		delete(a.runs, r.chat)
		close(r.done)
	}
}

// Stop ends what a chat is doing. The conversation can go on with another message.
func (a *Assistant) Stop(chat string) {
	a.mu.Lock()
	r := a.runs[chat]
	if r != nil {
		r.stopped = true
	}
	a.mu.Unlock()
	if r != nil {
		r.cancel()
		<-r.done
	}
}

// Close stops every chat. Nothing is left running when the app quits.
func (a *Assistant) Close() {
	a.mu.Lock()
	all := make([]string, 0, len(a.runs))
	for chat := range a.runs {
		all = append(all, chat)
	}
	a.mu.Unlock()
	for _, chat := range all {
		a.Stop(chat)
	}
}

// Answer gives back what came of a call.
func (a *Assistant) Answer(in Answer) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	r := a.runs[in.Chat]
	if r == nil || r.calls[in.ID] == nil {
		return errors.New("the assistant is no longer waiting for that")
	}
	r.calls[in.ID] <- in
	delete(r.calls, in.ID)
	return nil
}

// serve makes the tools of one run. A call waits here until the page has an answer.
func (a *Assistant) serve(r *run) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: "relay", Version: "1"}, nil)
	for _, t := range tools {
		s.AddTool(&mcp.Tool{Name: t.name, Description: t.about, InputSchema: t.schema()}, func(ctx context.Context, q *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			id, wait := secret(), make(chan Answer, 1)
			reply := func(text string, failed bool) (*mcp.CallToolResult, error) {
				return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: text}}, IsError: failed}, nil
			}
			a.mu.Lock()
			r.calls[id] = wait
			a.mu.Unlock()
			input := q.Params.Arguments
			if len(input) == 0 {
				input = json.RawMessage("{}")
			}
			if !a.Tell(Event{Chat: r.chat, Call: &Call{ID: id, Tool: t.name, Input: input}}) {
				return reply("Relay's window isn't answering.", true)
			}
			beat := time.NewTicker(30 * time.Second) // the connection shouldn't look dead
			defer beat.Stop()
			for n := 1.0; ; n++ {
				select {
				case got := <-wait:
					return reply(got.Text, got.Failed)
				case <-beat.C:
					if token := q.Params.GetProgressToken(); token != nil {
						_ = q.Session.NotifyProgress(ctx, &mcp.ProgressNotificationParams{ProgressToken: token, Progress: n, Message: "waiting in Relay"})
					}
					continue
				case <-ctx.Done():
				case <-r.done:
				}
				a.mu.Lock()
				delete(r.calls, id)
				a.mu.Unlock()
				a.Tell(Event{Chat: r.chat, Gone: id})
				return reply("It was stopped.", true)
			}
		})
	}
	return s
}

type whose struct{}

// ServeHTTP answers the program, which shows the secret only its run was given.
func (a *Assistant) ServeHTTP(w http.ResponseWriter, q *http.Request) {
	a.once.Do(func() {
		a.handler = mcp.NewStreamableHTTPHandler(func(q *http.Request) *mcp.Server {
			return q.Context().Value(whose{}).(*run).server
		}, &mcp.StreamableHTTPOptions{Stateless: true})
	})
	given, ok := strings.CutPrefix(q.Header.Get("Authorization"), "Bearer ")
	var from *run
	if ok && q.Header.Get("Origin") == "" { // a web page always has an origin
		a.mu.Lock()
		for _, r := range a.runs {
			if subtle.ConstantTimeCompare([]byte(given), []byte(r.secret)) == 1 {
				from = r
			}
		}
		a.mu.Unlock()
	}
	if from == nil {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	a.handler.ServeHTTP(w, q.WithContext(context.WithValue(q.Context(), whose{}, from)))
}

// Environment reads what env -0 printed after a first \x01: whatever a shell's startup files say comes before.
func Environment(printed []byte) []string {
	_, list, ok := bytes.Cut(printed, []byte{1})
	if !ok {
		return nil
	}
	var out []string
	for _, v := range strings.Split(string(list), "\x00") {
		// Another Claude Code may have started Relay; what it told its own programs isn't for this one.
		if name, _, ok := strings.Cut(v, "="); ok && name != "CLAUDECODE" && !strings.HasPrefix(name, "CLAUDE_CODE_ENTRYPOINT") && !strings.HasPrefix(name, "CLAUDE_CODE_SESSION") && name != "CLAUDE_CODE_SSE_PORT" {
			out = append(out, v)
		}
	}
	return out
}

// Look finds a program on the PATH of that environment.
func Look(name string, env []string) string {
	for _, v := range env {
		if list, ok := strings.CutPrefix(v, "PATH="); ok {
			for _, dir := range strings.Split(list, ":") {
				if dir == "" || dir[0] != '/' {
					continue
				}
				path := dir + "/" + name
				if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() && info.Mode()&0o111 != 0 {
					return path
				}
			}
		}
	}
	return ""
}
