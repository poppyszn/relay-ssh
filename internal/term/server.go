package term

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"maps"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/poppyszn/relay-ssh/internal/engine"
)

// Server is the only way the page reaches Go: /pty carries one terminal, /control everything else.
// It listens on this machine only, and every request needs a token made at launch and a known Origin.
type Server struct {
	// Resolve turns what the page asked for into a command. It runs for every new terminal.
	Resolve func(q url.Values) (Command, error)
	// Handle answers a control message; the returned value is sent back with the same id.
	Handle func(kind string, body json.RawMessage) (any, error)
	// Assist answers the sidebar's assistant. It checks a secret of its own.
	Assist http.Handler
	// Engine keeps terminals running without the page. Without it they end with the page.
	Engine *engine.Client
	// Keep says that quitting leaves the engine's terminals running.
	Keep atomic.Bool

	hooks net.Listener // where agents post, if the engine lends its address

	ln      net.Listener
	token   string
	origins map[string]bool

	mu    sync.Mutex
	pages map[*websocket.Conn]bool
	tabs  map[string]*session // the running terminals, by the name the page gave them

	agentMu sync.Mutex // keeps an agent's events in order

	live context.Context // ends when the app quits
	quit context.CancelFunc
	open sync.WaitGroup // terminals
}

func NewServer(origins ...string) (*Server, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		return nil, err
	}
	s := &Server{ln: ln, token: hex.EncodeToString(raw), origins: map[string]bool{}, pages: map[*websocket.Conn]bool{}, tabs: map[string]*session{}}
	s.live, s.quit = context.WithCancel(context.Background())
	for _, o := range origins {
		s.origins[o] = true
	}
	return s, nil
}

func (s *Server) Addr() string  { return s.ln.Addr().String() }
func (s *Server) Token() string { return s.token }

// Handler serves the two sockets. Serve uses it; tests and the developer build mount it themselves.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/pty", s.guard(s.terminal))
	mux.HandleFunc("/control", s.guard(s.control))
	mux.HandleFunc("/agent", s.agent) // checks a secret of its own
	mux.HandleFunc("/agent/line", s.begin)
	if s.Assist != nil {
		mux.Handle("/assist", s.Assist)
	}
	return mux
}

func (s *Server) Serve(h http.Handler) error { return http.Serve(s.ln, h) }

// Close hangs up every program and gives them a moment to go, so quitting leaves nothing running. It
// waits only for terminals, since a page's request may be what called it, and never without end: the
// app must always be able to quit.
func (s *Server) Close() {
	s.ln.Close()
	s.quit()
	gone := make(chan struct{})
	go func() { s.open.Wait(); close(gone) }()
	select {
	case <-gone:
	case <-time.After(3 * time.Second):
	}
	if s.Engine == nil {
		return
	}
	if !s.Keep.Load() { // those no tab was showing
		all, _ := s.Engine.List()
		for _, i := range all {
			if !i.Attached {
				_ = s.Engine.Kill(i.ID)
			}
		}
	}
	s.hooks.Close()
}

// AllowOrigin is for the developer build, whose page comes from this server.
func (s *Server) AllowOrigin(o string) { s.origins[o] = true }

func (s *Server) guard(next func(context.Context, *websocket.Conn, url.Values)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if subtle.ConstantTimeCompare([]byte(q.Get("token")), []byte(s.token)) != 1 || !s.origins[r.Header.Get("Origin")] {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		// The library compares Origin with Host, which can't match the app's own scheme. The exact list
		// above has already decided.
		c, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
		if err != nil {
			return
		}
		defer c.CloseNow()
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		defer context.AfterFunc(s.live, cancel)()
		next(ctx, c, q)
	}
}

func (s *Server) terminal(ctx context.Context, c *websocket.Conn, q url.Values) {
	fail := func(err error) {
		_ = write(ctx, c, message{T: "failed", Error: err.Error()})
		_ = c.Close(websocket.StatusNormalClosure, "")
	}
	s.open.Add(1)
	defer s.open.Done()
	var sess *session
	var err error
	hello := message{T: "hello"}
	if id := q.Get("attach"); id != "" && s.Engine != nil {
		var m meta
		if sess, m, err = attach(s.Engine, id); err != nil {
			fail(err)
			return
		}
		hello.Integrated = m.Integrated
	} else if sess, err = s.launch(q, &hello); err != nil {
		fail(err)
		return
	}
	if sess.far != nil {
		hello.ID, hello.At = sess.far.Info.ID, sess.far.Info.Base
	}
	_ = write(ctx, c, hello)
	tab := q.Get("tab")
	s.mu.Lock()
	s.tabs[tab] = sess
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		if s.tabs[tab] == sess {
			delete(s.tabs, tab)
		}
		s.mu.Unlock()
	}()
	sess.quit = func() bool { return s.live.Err() != nil && !s.Keep.Load() }
	sess.run(ctx, c)
}

// launch starts what the page asked for.
func (s *Server) launch(q url.Values, hello *message) (*session, error) {
	cmd, err := s.Resolve(q)
	if err != nil {
		return nil, err
	}
	if cmd.Agent {
		cmd.agentURL = "http://" + s.Addr() + "/agent"
		if s.Engine != nil && s.hooks != nil {
			cmd.agentURL = "http://" + s.hooks.Addr().String() + "/agent"
		}
	}
	hello.Integrated = cmd.Integrated
	if about := q.Get("about"); json.Valid([]byte(about)) {
		cmd.Tab = json.RawMessage(about)
	}
	var id string
	if s.Engine != nil {
		if id, err = secret(); err != nil {
			return nil, err
		}
	}
	return start(cmd, size(q.Get("cols"), 80, 20), size(q.Get("rows"), 24, 5), s.Engine, id)
}

// Kept lists the terminals that are running, as the page described them. A page asks when it opens, so those that this
// Relay is attached to belong to a page that is gone; those another one is attached to are left out.
func (s *Server) Kept() ([]KeptTab, error) {
	out := []KeptTab{}
	if s.Engine == nil {
		return out, nil
	}
	all, err := s.Engine.List()
	mine := map[string]bool{}
	s.mu.Lock()
	for _, sess := range s.tabs {
		if sess.far != nil {
			mine[sess.far.Info.ID] = true
		}
	}
	s.mu.Unlock()
	for _, i := range all {
		var m meta
		if (!i.Attached || mine[i.ID]) && json.Unmarshal(i.Meta, &m) == nil {
			out = append(out, KeptTab{i.ID, m.Tab})
		}
	}
	return out, err
}

type KeptTab struct {
	ID  string          `json:"id"`
	Tab json.RawMessage `json:"tab"`
}

// UseEngine turns the engine on, if it can be reached.
func (s *Server) UseEngine(e *engine.Client) error {
	e.Renew()
	l, err := e.Hooks()
	if err != nil {
		return err
	}
	s.Engine, s.hooks = e, l
	mux := http.NewServeMux()
	mux.HandleFunc("/agent", s.agent)
	mux.HandleFunc("/agent/line", s.begin)
	go func() { _ = http.Serve(l, mux) }()
	return nil
}

func (s *Server) tab(name string) (*session, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if sess := s.tabs[name]; sess != nil {
		return sess, nil
	}
	return nil, errors.New("that terminal has ended")
}

// Front says who has a terminal now, or who had it when the open password prompt appeared.
func (s *Server) Front(tab string) (Front, error) {
	sess, err := s.tab(tab)
	if err != nil {
		return Front{}, err
	}
	return sess.inFront(), nil
}

// Fill types a secret and Return, unless anything about the terminal has changed since f.
func (s *Server) Fill(tab string, f Front, secret string) error {
	sess, err := s.tab(tab)
	if err != nil {
		return err
	}
	return sess.fill(f, secret)
}

// Hold remembers what is typed at an open prompt, in case the user wants to save it.
func (s *Server) Hold(tab string, prompt int) {
	if sess, err := s.tab(tab); err == nil {
		sess.hold(prompt)
	}
}

// Held returns what was typed at a prompt, and Drop forgets it.
func (s *Server) Held(tab string, prompt int) (string, error) {
	sess, err := s.tab(tab)
	if err != nil {
		return "", err
	}
	sess.ask.Lock()
	defer sess.ask.Unlock()
	if h := sess.asking.held; h.ready && h.prompt == prompt {
		return string(h.secret), nil
	}
	return "", errors.New("Relay no longer has that password. Add it in the vault instead")
}

func (s *Server) Drop(tab string) {
	if sess, err := s.tab(tab); err == nil {
		sess.ask.Lock()
		defer sess.ask.Unlock()
		sess.asking.held.drop()
	}
}

// Give hands a variable to the next command of a local shell, if that command runs one of the programs.
// The page hears "given" once the shell has taken it.
func (s *Server) Give(tab, name string, programs []string, value string) error {
	sess, err := s.tab(tab)
	if err != nil {
		return err
	}
	return sess.gifts.give(name, programs, value, func() { s.Tell("given", tab) })
}

// TakeBack withdraws what Give offered.
func (s *Server) TakeBack(tab string) {
	if sess, err := s.tab(tab); err == nil {
		sess.gifts.takeBack()
	}
}

func size(v string, fallback, least int) uint16 {
	n, err := strconv.ParseUint(v, 10, 16)
	if err != nil {
		return uint16(fallback)
	}
	return uint16(max(int(n), least))
}

type request struct {
	ID   int             `json:"id"`
	T    string          `json:"t"`
	Body json.RawMessage `json:"body"`
}

func (s *Server) control(ctx context.Context, c *websocket.Conn, _ url.Values) {
	c.SetReadLimit(64 << 20) // copied output goes through here
	s.mu.Lock()
	s.pages[c] = true
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.pages, c); s.mu.Unlock() }()
	for {
		_, data, err := c.Read(ctx)
		if err != nil {
			return
		}
		var r request
		if json.Unmarshal(data, &r) != nil {
			continue
		}
		go s.answer(ctx, c, r) // a file dialog or a slow shell must not hold up the next request
	}
}

func (s *Server) answer(ctx context.Context, c *websocket.Conn, r request) {
	reply := map[string]any{"id": r.ID}
	if body, err := s.Handle(r.T, r.Body); err != nil {
		reply["error"] = err.Error()
	} else {
		reply["body"] = body
	}
	_ = write(ctx, c, reply)
}

// Tell sends an event to the page. It reports whether a page was there to hear it.
func (s *Server) Tell(event, value string) bool {
	// This can run on the app's main thread, so a page that has stopped reading can't hold it.
	return s.tell(context.Background(), event, value, time.Second)
}

func (s *Server) tell(ctx context.Context, event, value string, wait time.Duration) bool {
	s.mu.Lock()
	pages := slices.Collect(maps.Keys(s.pages))
	s.mu.Unlock()
	heard := false
	for _, c := range pages {
		ctx, cancel := context.WithTimeout(ctx, wait)
		heard = write(ctx, c, map[string]string{"event": event, "value": value}) == nil || heard
		cancel()
	}
	return heard
}
