package term

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
)

// Claude Code tells Relay what it is doing through its own hooks: agent.sh starts it with settings that
// post each event here. It stays the unmodified program, running in the terminal as always. Relay passes
// the events to the page unread, and the page's answer to a permission question back.

//go:embed agent.sh
var agentShell string

const (
	agentMax = 32 << 20 // of one event; a tool's answer can hold a whole file
	agentAsk = 12 * time.Hour
)

// event is what the page hears. ID is there when an agent waits for an answer.
type event struct {
	Tab   string          `json:"tab"`
	ID    string          `json:"id,omitempty"`
	Gone  string          `json:"gone,omitempty"` // a question that no longer waits
	Event json.RawMessage `json:"event,omitempty"`
	Start string          `json:"start,omitempty"` // the folder an agent is about to start in
	Line  json.RawMessage `json:"line,omitempty"`  // a message from an agent without a screen
}

// agentSettings are the hooks, as settings for one run of Claude Code. The secret isn't in them: each hook
// takes it from the environment that agent.sh gives to Claude Code alone.
func agentSettings(url string) string {
	type hook map[string]any
	post := func(timeout int) []any {
		return []any{hook{"hooks": []any{hook{"type": "http", "url": url, "timeout": timeout,
			"headers": map[string]string{"Authorization": "Bearer $RELAY_HOOK"}, "allowedEnvVars": []string{"RELAY_HOOK"}}}}}
	}
	hooks := hook{}
	for _, name := range []string{"UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "MessageDisplay",
		"Notification", "Stop", "StopFailure", "Interrupt", "SessionEnd", "PreCompact", "PostCompact"} {
		hooks[name] = post(10)
	}
	hooks["PermissionRequest"] = post(int(agentAsk / time.Second))
	// This one can't be sent over http; pass the bearer header via fd 3 so $RELAY_HOOK stays out of argv.
	hooks["SessionStart"] = []any{hook{"hooks": []any{hook{"type": "command", "timeout": 10,
		"command": `exec 3<<EOF
header = "Authorization: Bearer $RELAY_HOOK"
EOF
curl -s -m 5 -o /dev/null -K /dev/fd/3 -H "Content-Type: application/json" --data-binary @- ` + url + ` || true`}}}}
	out, _ := json.Marshal(hook{"hooks": hooks})
	return string(out)
}

func secret() (string, error) {
	raw := make([]byte, 24)
	_, err := rand.Read(raw)
	return hex.EncodeToString(raw), err
}

// agentTab finds the terminal a hook belongs to by the secret only that terminal was given.
func (s *Server) agentTab(r *http.Request) (string, *session) {
	given, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || r.Method != http.MethodPost || r.Header.Get("Origin") != "" { // a web page always has an origin
		return "", nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for tab, sess := range s.tabs {
		if sess.hook != "" && subtle.ConstantTimeCompare([]byte(given), []byte(sess.hook)) == 1 {
			return tab, sess
		}
	}
	return "", nil
}

func (s *Server) agent(w http.ResponseWriter, r *http.Request) {
	tab, sess := s.agentTab(r)
	if sess == nil {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, agentMax))
	var head struct {
		Name string `json:"hook_event_name"`
	}
	// Whatever goes wrong, the answer is empty: Claude Code then carries on as if Relay weren't there.
	if err != nil || json.Unmarshal(body, &head) != nil {
		_, _ = w.Write([]byte("{}"))
		return
	}
	if head.Name != "PermissionRequest" {
		s.tellAgent(event{Tab: tab, Event: body})
		_, _ = w.Write([]byte("{}"))
		return
	}
	// Claude Code shows the question on its own screen too. Answered there, it hangs up here.
	decision := s.question(r, tab, sess, event{Event: body})
	if len(decision) == 0 {
		_, _ = w.Write([]byte("{}"))
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"hookSpecificOutput": map[string]any{"hookEventName": "PermissionRequest", "decision": decision}})
}

// question holds a request until the page has answered it. Without a page, or once the one who asked hangs up,
// the answer is empty.
func (s *Server) question(r *http.Request, tab string, sess *session, e event) json.RawMessage {
	id, err := secret()
	if err != nil {
		return nil
	}
	answer := make(chan json.RawMessage, 1)
	sess.ask.Lock()
	if sess.questions == nil {
		sess.questions = map[string]chan json.RawMessage{}
	}
	sess.questions[id] = answer
	sess.ask.Unlock()
	e.Tab, e.ID = tab, id
	if !s.tellAgent(e) {
		sess.take(id)
		return nil
	}
	select {
	case decision := <-answer:
		return decision
	case <-r.Context().Done():
	case <-s.live.Done():
	}
	if sess.take(id) != nil {
		s.tellAgent(event{Tab: tab, Gone: id})
	}
	return nil
}

func (s *session) take(id string) chan json.RawMessage {
	s.ask.Lock()
	defer s.ask.Unlock()
	c := s.questions[id]
	delete(s.questions, id)
	return c
}

// Answer gives the user's decision on a question Claude Code asked. An empty one leaves it to Claude
// Code's own screen.
func (s *Server) Answer(tab, id string, decision json.RawMessage) error {
	sess, err := s.tab(tab)
	if err != nil {
		return err
	}
	c := sess.take(id)
	if c == nil {
		return errors.New("the agent is no longer waiting for that answer")
	}
	c <- decision
	return nil
}

// tellAgent keeps the events in order, and gives a busy page longer than Tell does: a lost event would
// leave a hole in the conversation.
func (s *Server) tellAgent(e event) bool {
	value, err := json.Marshal(e)
	if err != nil {
		return false
	}
	s.agentMu.Lock()
	defer s.agentMu.Unlock()
	return s.tell(context.Background(), "agent", string(value), 8*time.Second)
}
