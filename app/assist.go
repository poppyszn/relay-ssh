package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"github.com/poppyszn/relay-ssh/internal/config"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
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
		Find: func(agent string) (string, []string, error) {
			found, env := c.findAgents(false)
			switch f := found[agent]; {
			case f.Path == "":
				return "", nil, errors.New(assist.Names[agent] + " isn't installed, or your shell doesn't find it")
			case f.Old != "":
				return "", nil, errors.New(assist.Names[agent] + " " + f.Old + " is too old for the sidebar. Update it first")
			default:
				return f.Path, env, nil
			}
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

// foundAgent is where an agent is. Old is its version, if that can't be held to Relay's tools.
type foundAgent struct {
	Path string `json:"path"`
	Old  string `json:"old,omitempty"`
}

func (c *core) findAgents(again bool) (map[string]foundAgent, []string) {
	c.found.Lock()
	defer c.found.Unlock()
	if again || len(c.found.agents) == 0 {
		c.found.env, c.found.agents = c.shellEnv(), map[string]foundAgent{}
		for id, name := range assist.Programs {
			path := assist.Look(name, c.found.env)
			if path == "" {
				continue
			}
			f := foundAgent{Path: path}
			if id == assist.Antigravity {
				if v := c.agentSays(path, c.found.env, "--version"); !assist.AgyKnows(v) {
					f.Old = cmp.Or(strings.TrimSpace(v), "of an unknown version")
				}
			}
			c.found.agents[id] = f
		}
	}
	return c.found.agents, c.found.env
}

// agentSays runs one of an agent's own commands that ask no model.
func (c *core) agentSays(path string, env []string, args ...string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Dir, cmd.Env = c.home, env
	out, _ := cmd.Output()
	return string(out)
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
		found, _ := c.findAgents(again)
		out := map[string]foundAgent{}
		for id, f := range found {
			out[id] = foundAgent{c.short(f.Path), f.Old}
		}
		return out, nil
	case "assist-models": // Antigravity's, a line for each: its name for the model, a tab, and ours
		found, env := c.findAgents(false)
		f := found[assist.Antigravity]
		if f.Path == "" || f.Old != "" {
			return [][2]string{}, nil
		}
		out := [][2]string{}
		for line := range strings.Lines(c.agentSays(f.Path, env, "models")) {
			if id, name, ok := strings.Cut(strings.TrimSpace(line), "\t"); ok {
				out = append(out, [2]string{id, name})
			}
		}
		return out, nil
	}
	if kind == "assist-count" {
		var command string
		if err := json.Unmarshal(body, &command); err != nil {
			return nil, err
		}
		return c.count(command)
	}
	if kind == "assist-effect" { // what a command will do, in words, for someone who decides about it
		var in struct {
			Command string `json:"command"`
			Folder  string `json:"folder"` // where an agent works; empty: where the tab is
			Tab     string `json:"tab"`
			Remote  bool   `json:"remote"`
			Conn    string `json:"conn"`
		}
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		if in.Conn != "" && in.Folder == "" {
			if front, err := c.terms.Front(in.Tab); err == nil {
				if p, ok := c.inDatabase(in.Conn, front); ok {
					out := approve.SQLEffects(in.Command)
					if !p.Writes && !approve.SQL(in.Command).Reads {
						out = append(out, approve.Effect{Text: "The database refuses changes from this connection"})
					}
					return out, nil
				}
			}
		}
		at := approve.Where{Home: c.home, Local: !in.Remote, Dir: in.Folder}
		if at.Local && at.Dir == "" {
			front, err := c.terms.Front(in.Tab)
			if err != nil {
				return nil, err
			}
			front.Procs = c.known(front.Procs)
			where, _ := place(front, false)
			at.Local, at.Dir = where == "mac", term.Folder(front.Group)
		}
		return approve.Effects(in.Command, at), nil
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
	if p, ok := c.inDatabase(in.Conn, front); ok {
		out.Verdict = approve.SQL(in.Command)
		out.Loose = out.Loose && !p.Writes // then the database itself stands behind the reading of it
	}
	return out, nil
}

// inDatabase says whether psql itself takes what is typed in a tab, and for which connection.
func (c *core) inDatabase(conn string, f term.Front) (config.Profile, bool) {
	if conn == "" || len(f.Procs) == 0 || slices.ContainsFunc(c.known(f.Procs), func(p term.Proc) bool { return nameOf(p) != "psql" }) {
		return config.Profile{}, false
	}
	_, p, err := c.find(conn)
	return p, err == nil && p.Protocol == config.ProtocolPostgres
}

// count asks the database how many rows a psql command is about. The user pressed a key for it, and psql may only read.
func (c *core) count(command string) (string, error) {
	args, query, ok := approve.Counter(command)
	if !ok {
		return "", errors.New("Relay can't count these rows")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	argv := append([]string{"env", readOnly + " -c statement_timeout=5000", "PGCONNECT_TIMEOUT=5", "psql", "-X", "-w", "-A", "-t"}, args...)
	run := c.inShell(append(argv, "-c", query))
	cmd := exec.CommandContext(ctx, run.Argv[0], run.Argv[1:]...)
	cmd.Dir = run.Dir
	var said strings.Builder
	cmd.Stderr = &said
	out, err := cmd.Output()
	rows := strings.Fields(string(out))
	if err != nil || len(rows) == 0 {
		lines := strings.Split(strings.TrimSpace(said.String()), "\n")
		return "", errors.New(strings.TrimSpace(strings.TrimPrefix(lines[len(lines)-1], "psql: ")))
	}
	return rows[len(rows)-1], nil
}
