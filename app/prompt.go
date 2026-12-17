package main

import (
	"context"
	"net/url"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/poppyszn/relay-ssh/internal/term"
	"github.com/poppyszn/relay-ssh/internal/vault"
)

// question is a password prompt as far as the processes behind it tell. The words on the screen are never
// used here: a server can choose those.
type question struct {
	vault.Prompt
	checked bool
	why     string // why it can't be checked
}

// carriers start ssh and leave asking to it.
var carriers = []string{"scp", "sftp", "rsync", "git"}

func nameOf(p term.Proc) string {
	name := filepath.Base(p.Path)
	if name == "mariadb" {
		return "mysql"
	}
	return name
}

// whoAsks finds the program behind a prompt and what it wants a password for. ok is false when nothing in
// front is a program Relay has words for.
func (c *core) whoAsks(f term.Front) (q question, ok bool) {
	if len(f.Procs) == 0 || f.Procs[0].Path == "" && len(f.Procs) == 1 {
		return q, false
	}
	f.Procs = c.known(f.Procs)
	parent := map[int]bool{}
	for _, p := range f.Procs {
		parent[p.Parent] = true
	}
	var last, known []term.Proc // those with nothing below them, and those Relay knows
	for _, p := range f.Procs {
		if !parent[p.PID] {
			last = append(last, p)
		}
		if slices.Contains([]string{"ssh", "sudo", "psql", "mysql"}, nameOf(p)) {
			known = append(known, p)
		}
	}
	switch {
	case len(f.Procs) == 1:
		q.Program, q.Path = nameOf(f.Procs[0]), f.Procs[0].Path
		if len(known) == 0 {
			q.why = "Relay doesn't know this program, so it can't tell what the password is for"
			q.Targets = []vault.Target{{Host: vault.Local}}
			return q, true
		}
	case len(known) == 0:
		return q, false
	default:
		p := known[0]
		q.Program, q.Path = nameOf(p), p.Path
		alone := len(last) == 1 && len(known) == 1 && last[0].PID == p.PID
		for _, other := range f.Procs {
			alone = alone && (other.PID == p.PID || slices.Contains(carriers, nameOf(other)))
		}
		if alone {
			break
		}
		q.why = "other programs are running beside it, and one of them may be asking"
		for _, p := range known {
			if nameOf(p) == q.Program {
				if t, ok := c.target(p); ok {
					q.Targets = append(q.Targets, t)
				}
			}
		}
		if q.Program == "ssh" && len(q.Targets) > 1 {
			q.why = "this login goes through another server, and either of the two may be asking"
		}
		return q, true
	}
	t, found := c.target(known[0])
	if !found {
		q.why = "its settings don't say which server it is for"
		return q, true
	}
	q.Targets, q.checked = []vault.Target{t}, true
	return q, true
}

func (c *core) known(procs []term.Proc) []term.Proc {
	if c.standIn == nil {
		return procs
	}
	out := make([]term.Proc, len(procs))
	for i, p := range procs {
		out[i] = c.standIn(p)
	}
	return out
}

// target reads from a program's own arguments what it connects to.
func (c *core) target(p term.Proc) (vault.Target, bool) {
	if len(p.Args) == 0 && nameOf(p) != "sudo" { // sudo runs as root, which hides them
		return vault.Target{}, false
	}
	switch nameOf(p) {
	case "sudo":
		return vault.Target{Host: vault.Local}, true
	case "ssh":
		return sshTarget(c.sshSettings(p.Path, p.Args[1:]))
	case "psql":
		return psqlTarget(p, c.me)
	case "mysql":
		return mysqlTarget(p, c.me)
	}
	return vault.Target{}, false
}

// askSSH has ssh itself work out its settings: -G prints them and connects to nothing.
func askSSH(dir string) func(path string, args []string) string {
	return func(path string, args []string) string {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, path, append([]string{"-G"}, args...)...)
		cmd.Dir = dir
		out, err := cmd.Output()
		if err != nil {
			return ""
		}
		return string(out)
	}
}

func sshTarget(settings string) (t vault.Target, ok bool) {
	for line := range strings.Lines(settings) {
		key, value, _ := strings.Cut(strings.TrimSpace(line), " ")
		switch key {
		case "hostname":
			t.Host = strings.ToLower(value)
		case "user":
			t.User = value
		case "port":
			t.Port, _ = strconv.Atoi(value)
		}
	}
	return t, t.Host != "" && t.User != "" && t.Port != 0
}

// options reads short (-h x, -hx) and long (--host x, --host=x) options. short maps the letters that take
// a value to the long name, "" for those that don't matter.
func options(args []string, short map[byte]string, long []string) (found map[string]string, rest []string) {
	found = map[string]string{}
	for i := 0; i < len(args); i++ {
		a := args[i]
		next := func() string {
			if i++; i < len(args) {
				return args[i]
			}
			return ""
		}
		switch {
		case a == "--":
			return found, append(rest, args[i+1:]...)
		case strings.HasPrefix(a, "--"):
			name, value, has := strings.Cut(a[2:], "=")
			if slices.Contains(long, name) {
				if !has {
					value = next()
				}
				found[name] = value
			}
		case len(a) > 1 && a[0] == '-':
			for k := 1; k < len(a); k++ {
				name, takes := short[a[k]]
				if !takes {
					continue
				}
				value := a[k+1:]
				if value == "" {
					value = next()
				}
				found[name] = value
				break
			}
		default:
			rest = append(rest, a)
		}
	}
	return found, rest
}

func env(p term.Proc, name string) string {
	for _, e := range p.Env {
		if v, ok := strings.CutPrefix(e, name+"="); ok {
			return v
		}
	}
	return ""
}

func psqlTarget(p term.Proc, me string) (vault.Target, bool) {
	short := map[byte]string{'h': "host", 'p': "port", 'U': "username", 'd': "dbname"}
	for _, c := range "cfvLoFPRT" {
		short[byte(c)] = ""
	}
	got, rest := options(p.Args[1:], short, []string{"host", "port", "username", "dbname", "command", "file", "set", "variable", "log-file", "output", "field-separator", "pset", "record-separator", "table-attr"})
	or := func(values ...string) string {
		for _, v := range values {
			if v != "" {
				return v
			}
		}
		return ""
	}
	db := got["dbname"]
	if db == "" && len(rest) > 0 {
		db, rest = rest[0], rest[1:]
	}
	user := got["username"]
	if user == "" && len(rest) > 0 {
		user = rest[0]
	}
	host, port := or(got["host"], env(p, "PGHOST")), or(got["port"], env(p, "PGPORT"))
	user = or(user, env(p, "PGUSER"), me)
	if env(p, "PGSERVICE") != "" || env(p, "PGHOSTADDR") != "" {
		return vault.Target{}, false
	}
	if strings.HasPrefix(db, "postgres://") || strings.HasPrefix(db, "postgresql://") {
		u, err := url.Parse(db)
		if err != nil || u.Query().Has("service") || u.Query().Has("host") || u.Query().Has("hostaddr") || u.Query().Has("port") || u.Query().Has("user") {
			return vault.Target{}, false
		}
		host, port, user = or(u.Hostname(), host), or(u.Port(), port), or(u.User.Username(), user)
	} else if strings.Contains(db, "=") {
		for _, part := range strings.Fields(db) {
			key, value, ok := strings.Cut(part, "=")
			if !ok || strings.ContainsAny(value, `'\`) || key == "service" || key == "hostaddr" {
				return vault.Target{}, false
			}
			switch key {
			case "host":
				host = value
			case "port":
				port = value
			case "user":
				user = value
			}
		}
	}
	if host == "" || host[0] == '/' {
		host = vault.Local
	}
	return server(user, host, or(port, "5432"))
}

func mysqlTarget(p term.Proc, me string) (vault.Target, bool) {
	short := map[byte]string{'h': "host", 'P': "port", 'u': "user"}
	for _, c := range "SDe" {
		short[byte(c)] = ""
	}
	got, _ := options(p.Args[1:], short, []string{"host", "port", "user", "socket", "database", "execute", "defaults-file", "defaults-extra-file", "defaults-group-suffix", "login-path"})
	if got["host"] == "" || got["login-path"] != "" { // ~/.my.cnf may name any server
		return vault.Target{}, false
	}
	if got["user"] == "" {
		got["user"] = me
	}
	if got["port"] == "" {
		got["port"] = "3306"
	}
	return server(got["user"], got["host"], got["port"])
}

func server(user, host, port string) (vault.Target, bool) {
	if n, err := strconv.Atoi(port); err == nil && !strings.ContainsAny(host, "@,") {
		t, err := vault.ParseTarget(host)
		t.User, t.Port = user, n
		return t, err == nil
	}
	return vault.Target{}, false
}
