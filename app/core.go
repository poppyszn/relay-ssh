package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/paths"
	"github.com/poppyszn/relay-ssh/internal/sshconfig"
	"github.com/poppyszn/relay-ssh/internal/term"
)

// loginMark makes ssh itself say when it has logged in: it runs this on this machine, before the
// remote shell starts. The page's terminal swallows the sequence. It is passed to this one ssh, so a
// jump host's ssh, whose output is the tunnel, never runs it.
const loginMark = `printf '\033]7771;auth\007'`

// core answers the page. Everything that reaches outside goes through its fields, so tests replace them.
type core struct {
	paths    paths.Paths
	home     string // where ssh reads ~/.ssh/config from
	shellDir string // receives the shell startup files
	copy     func(string)
	open     func(string) error // a web page or mail address, in its own program
	quitting func()             // the page is alive and deciding
	quit     func()
}

// connection is what the page may know about a saved one.
type connection struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Alias    string `json:"alias"`
	Folder   string `json:"folder"`
	Host     string `json:"host"`
	User     string `json:"user"`
	Protocol string `json:"protocol"`
	Blocks   string `json:"blocks"`
}

func (c *core) handle(kind string, body json.RawMessage) (any, error) {
	switch kind {
	case "connections":
		store, err := config.Load(c.paths.StoreFile)
		if err != nil {
			return nil, err
		}
		list := make([]connection, 0, len(store.Profiles))
		for _, p := range store.Profiles {
			proto := config.ProtocolSSH
			if p.IsRDP() {
				proto = config.ProtocolRDP
			}
			list = append(list, connection{p.ID, p.Name, sshconfig.Alias(store, p), p.Folder, p.Host, p.User, proto, p.Blocks})
		}
		return list, nil
	case "blocks":
		return map[string]string{"line": term.RemoteLine(), "script": string(term.RemoteScript())}, nil
	case "copy":
		var text string
		if err := json.Unmarshal(body, &text); err != nil {
			return nil, err
		}
		c.copy(text)
	case "open":
		var link string
		if err := json.Unmarshal(body, &link); err != nil {
			return nil, err
		}
		// Links come from whatever was printed, so nothing that could start a program or open a file.
		u, err := url.Parse(link)
		if err != nil || !((u.Scheme == "https" || u.Scheme == "http") && u.Host != "" || u.Scheme == "mailto") {
			return nil, errors.New("only web and mail links can be opened")
		}
		return nil, c.open(u.String())
	case "quitting":
		c.quitting()
	case "quit":
		c.quit()
	default:
		return nil, fmt.Errorf("unknown request %q", kind)
	}
	return nil, nil
}

// resolve turns the page's request for a terminal into the program to run. ssh gets an argument
// list, never a shell line, and "--" before the name so nothing there can be read as an option.
func (c *core) resolve(q url.Values) (term.Command, error) {
	ssh := func(args ...string) term.Command {
		argv := append([]string{"ssh"}, args[:len(args)-1]...)
		argv = append(argv, "-o", "PermitLocalCommand=yes", "-o", "LocalCommand="+loginMark, "--", args[len(args)-1])
		return term.Command{Argv: argv, Dir: c.home}
	}
	switch q.Get("kind") {
	case "local":
		sh := os.Getenv("SHELL")
		if sh == "" {
			sh = "/bin/sh"
		}
		cmd := term.Shell(sh, c.shellDir, q.Get("keep") == "1")
		cmd.Dir = c.home
		return cmd, nil
	case "host":
		host := q.Get("host")
		if host == "" || strings.HasPrefix(host, "-") || strings.ContainsFunc(host, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) {
			return term.Command{}, errors.New("that isn't a host name")
		}
		return ssh(host), nil
	case "ssh":
		store, err := config.Load(c.paths.StoreFile)
		if err != nil {
			return term.Command{}, err
		}
		for _, p := range store.Profiles {
			if p.ID != q.Get("id") {
				continue
			}
			if p.IsRDP() {
				return term.Command{}, errors.New("Remote Desktop isn't available in this version")
			}
			if _, err := os.Stat(c.paths.GenConfig); err != nil {
				return term.Command{}, fmt.Errorf("the generated ssh config is missing: %w", err)
			}
			return ssh(append(sshconfig.ConfigArgs(c.paths, c.home), sshconfig.Alias(store, p))...), nil
		}
		return term.Command{}, errors.New("that connection is no longer saved")
	}
	return term.Command{}, fmt.Errorf("unknown kind of terminal %q", q.Get("kind"))
}

func newCore() (*core, error) {
	p, err := paths.Default()
	if err != nil {
		return nil, err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		cache = os.TempDir()
	}
	return &core{paths: p, home: home, shellDir: filepath.Join(cache, "relay", "shell-2")}, nil
}
