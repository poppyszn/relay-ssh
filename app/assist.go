package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"time"

	"github.com/poppyszn/relay-ssh/internal/approve"
	"github.com/poppyszn/relay-ssh/internal/assist"
	"github.com/poppyszn/relay-ssh/internal/term"
)

func (c *core) openAssistant(url string, tell func(event, value string) bool) {
	cache, err := os.UserCacheDir()
	if err != nil {
		cache = os.TempDir()
	}
	dir := filepath.Join(cache, "relay", "assistant")
	if os.Getenv("RELAY_SSH_HOME") != "" {
		dir = filepath.Join(c.user, "assistant")
	}
	c.assistant = &assist.Assistant{URL: url, Dir: dir,
		Find: func() (string, []string, error) {
			path, env := c.findClaude(false)
			if path == "" {
				return "", nil, errors.New("Claude Code isn't installed, or your shell doesn't find it")
			}
			return path, env, nil
		},
		Tell: func(e assist.Event) bool {
			value, err := json.Marshal(e)
			return err == nil && tell("assist", string(value))
		}}
}

// askShell has the login shell say what it gives to programs. An app opened from the Finder has almost none
// of it.
func (c *core) askShell() []string {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, c.tools, "-l", "-i", "-c", `printf '\001'; /usr/bin/env -0`)
	cmd.Dir = c.home
	out, _ := cmd.Output()
	return assist.Environment(out)
}

func (c *core) findClaude(again bool) (string, []string) {
	c.found.Lock()
	defer c.found.Unlock()
	if again || !c.found.looked || c.found.path == "" {
		c.found.env = c.shellEnv()
		c.found.path, c.found.looked = assist.Look("claude", c.found.env), true
	}
	return c.found.path, c.found.env
}

// place says where a command typed into a tab would run. Anything but the tab's own shell, waiting on this
// Mac, isn't known for certain.
func place(f term.Front, remote bool) (where, doing string) {
	for _, p := range f.Procs {
		if n := nameOf(p); n != "." && !f.Shell && (doing == "" || slices.Contains([]string{"ssh", "aws", "docker", "kubectl"}, n)) {
			doing = n
		}
	}
	switch {
	case remote || doing == "ssh" || doing == "aws":
		return "remote", doing
	case f.Shell && len(f.Procs) > 0:
		return "mac", ""
	}
	return "unknown", doing
}

func (c *core) assist(kind string, body json.RawMessage) (any, error) {
	switch kind {
	case "assist-send":
		var in assist.Message
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		in.Text = c.vault.Scrub(in.Text)
		return nil, c.assistant.Send(in)
	case "assist-answer":
		var in assist.Answer
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		in.Text = c.vault.Scrub(in.Text)
		return nil, c.assistant.Answer(in)
	case "assist-stop":
		var chat string
		if err := json.Unmarshal(body, &chat); err != nil {
			return nil, err
		}
		c.assistant.Stop(chat)
		return nil, nil
	case "assist-found":
		var again bool
		_ = json.Unmarshal(body, &again)
		path, _ := c.findClaude(again)
		return c.short(path), nil
	}
	var in struct {
		Tab     string `json:"tab"`
		Remote  bool   `json:"remote"` // the page knows it opened a connection, or that ssh runs in the tab
		Conn    string `json:"conn"`
		Command string `json:"command"`
	}
	if err := json.Unmarshal(body, &in); err != nil {
		return nil, err
	}
	out := struct {
		approve.Verdict
		Place      string `json:"place"` // mac, remote or unknown
		Doing      string `json:"doing"` // the program in front
		Production bool   `json:"production"`
		Loose      bool   `json:"loose"` // commands that read may run there without asking
	}{Place: "unknown"}
	front, err := c.terms.Front(in.Tab)
	if err != nil {
		return nil, err
	}
	front.Procs = c.known(front.Procs)
	out.Place, out.Doing = place(front, in.Remote || in.Conn != "")
	if in.Conn != "" {
		_, p, err := c.find(in.Conn)
		if err != nil { // deleted since: nothing says any more that it isn't production
			out.Production = true
		} else {
			out.Production, out.Loose = p.Production, p.Approvals == "reads" && !p.Production
		}
	}
	at := approve.Where{Home: c.home}
	if out.Place == "mac" {
		out.Loose, at.Local, at.Dir = true, true, term.Folder(front.Group)
	}
	out.Verdict = approve.Check(in.Command, at)
	return out, nil
}
