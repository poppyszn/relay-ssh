//go:build dev

package main

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"strings"

	"github.com/poppyszn/relay-ssh/internal/term"
)

// develop adds what only a developer build has: RELAY_CHECKS=all runs the checks in the real window
// and prints their results; RELAY_SERVE=1 serves the page to a browser instead of opening a window.
func develop(s *term.Server, c *core, dist fs.FS, page string) string {
	done := make(chan struct{})
	handle := s.Handle
	s.Handle = func(kind string, body json.RawMessage) (any, error) {
		if kind != "report" {
			return handle(kind, body)
		}
		var text string
		_ = json.Unmarshal(body, &text)
		fmt.Println(text)
		if strings.HasPrefix(text, "DONE") {
			close(done)
		}
		return nil, nil
	}
	if v := os.Getenv("RELAY_TOOLS_SHELL"); v != "" {
		c.tools = v
	}
	if v := os.Getenv("RELAY_CHECKS"); v != "" {
		page += "&checks=" + url.QueryEscape(v)
	}
	if os.Getenv("RELAY_SERVE") == "" {
		return page
	}
	c.copy, c.quitting, c.quit = func(string) {}, func() {}, func() {}
	c.pickKey = func(string) (string, error) { return "", nil }
	s.AllowOrigin("http://" + s.Addr())
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServerFS(dist))
	mux.Handle("/pty", s.Handler())
	mux.Handle("/control", s.Handler())
	fmt.Println("http://" + s.Addr() + page)
	go func() { _ = s.Serve(mux) }()
	<-done
	return ""
}
