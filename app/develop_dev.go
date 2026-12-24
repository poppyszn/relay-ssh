//go:build dev

package main

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/poppyszn/relay-ssh/internal/term"
)

// develop adds what only a developer build has: RELAY_CHECKS=all runs the checks in the real window
// and prints their results; RELAY_SERVE=1 serves the page to a browser instead of opening a window.
func develop(s *term.Server, c *core, dist fs.FS, page string) string {
	done := make(chan struct{})
	handle := s.Handle
	s.Handle = func(kind string, body json.RawMessage) (any, error) {
		if kind == "window" { // the checks put it away and bring it back
			c.hide(string(body) == `"hide"`)
			return nil, nil
		}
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
	// The stand-ins are scripts, so what runs is bash with the script's name as its argument.
	c.standIn = func(p term.Proc) term.Proc {
		if len(p.Args) > 1 && strings.HasSuffix(filepath.Dir(p.Args[1]), "testdata/bin") {
			p.Path, p.Args = p.Args[1], p.Args[1:]
		} else if len(p.Args) > 0 && strings.HasPrefix(p.Args[0], "stand-in ssh ") { // its shell, once logged in
			p.Path, p.Args = "/usr/bin/ssh", strings.Fields(p.Args[0])[1:]
		}
		return p
	}
	if strings.Contains(os.Getenv("RELAY_TOOLS_SHELL"), "testdata") {
		c.open = func(u string) error { return c.edit(os.Environ(), "app/testdata/bin/code", u) } // no real browser
		c.sshSettings = func(_ string, args []string) string {
			return "hostname " + args[len(args)-1] + "\nuser me\nport 22\n"
		}
	}
	// The checks can't answer a file dialog, so it is as if the user took what is suggested.
	c.pickSave = func(dir, name string) (string, error) { return filepath.Join(dir, "chosen-"+name), nil }
	c.pickBackup = func(string) (string, error) {
		if made, _ := filepath.Glob(filepath.Join(c.user, "chosen-*.relay")); len(made) > 0 {
			return made[len(made)-1], nil
		}
		return "", nil
	}
	if v := os.Getenv("RELAY_CHECKS"); v != "" {
		page += "&checks=" + url.QueryEscape(v)
	}
	if os.Getenv("RELAY_SERVE") == "" {
		return page
	}
	c.copy, c.quitting, c.quit = func(string) {}, func() {}, func(bool) {}
	c.pickKey = func(string) (string, error) { return "", nil }
	s.AllowOrigin("http://" + s.Addr())
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServerFS(dist))
	mux.Handle("/pty", s.Handler())
	mux.Handle("/control", s.Handler())
	mux.Handle("/agent", s.Handler())
	mux.Handle("/agent/", s.Handler())
	mux.Handle("/assist", s.Handler())
	fmt.Println("http://" + s.Addr() + page)
	go func() { _ = s.Serve(mux) }()
	<-done
	return ""
}
