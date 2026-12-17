package vault

import (
	"errors"
	"fmt"
	"net/netip"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Use is something a secret may be used for: answering a program's password prompt for some targets, or,
// when Env is set, becoming that variable for one run of some programs.
type Use struct {
	Program string   `json:"program,omitempty"`
	Path    string   `json:"path,omitempty"` // the program's file when it was first used
	Targets []string `json:"targets,omitempty"`

	Env      string   `json:"env,omitempty"`
	Programs []string `json:"programs,omitempty"`
}

// Local is the target of programs that ask about this machine, such as sudo.
const Local = "localhost"

// Target is `user@host:port`. Without a user it is any user; without a port, the program's usual one.
// The host may also be a range of addresses, such as 10.20.9.0/24.
type Target struct {
	User string
	Host string
	Port int
}

func (t Target) String() string {
	s := t.Host
	if t.Port != 0 {
		if strings.Contains(s, ":") {
			s = "[" + s + "]"
		}
		s += ":" + strconv.Itoa(t.Port)
	}
	if t.User != "" {
		s = t.User + "@" + s
	}
	return s
}

var ports = map[string]int{"ssh": 22, "psql": 5432, "mysql": 3306}

// Short leaves out the port when it is the usual one.
func (t Target) Short(program string) Target {
	if t.Port == ports[program] {
		t.Port = 0
	}
	return t
}

func number(s string) int { n, _ := strconv.Atoi(s); return n }

var hostName = regexp.MustCompile(`^[\w.-]+$`)

func ParseTarget(s string) (Target, error) {
	bad := fmt.Errorf("%q isn't a host, user@host:port or a range like 10.20.9.0/24", s)
	var t Target
	rest := strings.TrimSpace(s)
	if i := strings.LastIndex(rest, "@"); i >= 0 {
		if t.User, rest = rest[:i], rest[i+1:]; t.User == "" {
			return t, bad
		}
	}
	if _, err := netip.ParsePrefix(rest); err == nil {
		t.Host = rest
		return t, nil
	}
	if a, err := netip.ParseAddr(strings.Trim(rest, "[]")); err == nil {
		t.Host = a.String()
		return t, nil
	}
	if host, port, ok := cutLast(rest, ":"); ok {
		if t.Port = number(port); t.Port < 1 || t.Port > 65535 {
			return t, bad
		}
		rest = strings.Trim(host, "[]")
	}
	if a, err := netip.ParseAddr(rest); err == nil {
		rest = a.String()
	} else if !hostName.MatchString(rest) {
		return t, bad
	}
	t.Host = strings.ToLower(rest)
	return t, nil
}

func cutLast(s, sep string) (string, string, bool) {
	i := strings.LastIndex(s, sep)
	if i < 0 {
		return s, "", false
	}
	return s[:i], s[i+1:], true
}

// Prompt is a program asking for a password. Where what it is for isn't known, Targets is empty.
type Prompt struct {
	Program string
	Path    string
	Targets []Target // more than one when the session goes by several names
	Remote  bool     // it runs on another machine, so nothing about it can be checked
}

// Fit says how well an entry suits a prompt.
type Fit struct {
	Program bool `json:"program"`
	Host    bool `json:"host"`
	// Moved says the program isn't the file it was when the entry was first used.
	Moved bool `json:"moved"`
}

// Match finds the best use an entry has for a prompt.
func (e Entry) Match(p Prompt) (best Fit) {
	for _, u := range e.Uses {
		if u.Env != "" {
			continue
		}
		// On a server an entry is only for what it says once it is allowed there. Being for the host still counts.
		f := Fit{Program: u.Program == p.Program && (!p.Remote || e.Remote), Host: u.covers(p)}
		f.Moved = f.Program && !p.Remote && u.Path != "" && u.Path != p.Path
		if f.Program && f.Host {
			return f
		}
		if f.Host || f.Program && !best.Host {
			best = f
		}
	}
	return
}

func (u Use) covers(p Prompt) bool {
	for _, s := range u.Targets {
		t, err := ParseTarget(s)
		if err != nil {
			continue
		}
		if slices.ContainsFunc(p.Targets, func(x Target) bool { return t.covers(x, p.Program) }) {
			return true
		}
	}
	return false
}

func (t Target) covers(x Target, program string) bool {
	if t.User != "" && t.User != x.User {
		return false
	}
	usual := func(n int) int {
		if n == 0 {
			return ports[program]
		}
		return n
	}
	// A program without ports, such as sudo, is on the host whichever port ssh used to get there.
	if (x.Port != 0 || ports[program] != 0) && usual(t.Port) != usual(x.Port) {
		return false
	}
	if r, err := netip.ParsePrefix(t.Host); err == nil {
		a, err := netip.ParseAddr(x.Host)
		return err == nil && r.Contains(a)
	}
	return strings.EqualFold(t.Host, x.Host)
}

var (
	programName = regexp.MustCompile(`^[\w.+-]+$`)
	envName     = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
)

// clean checks an entry from the form and tidies it.
func (e Entry) clean() (Entry, error) {
	tidy := func(list []string) []string {
		out := []string{}
		for _, s := range list {
			if s = strings.TrimSpace(s); s != "" && !slices.Contains(out, s) {
				out = append(out, s)
			}
		}
		return out
	}
	if e.Name, e.Purpose = strings.TrimSpace(e.Name), strings.TrimSpace(e.Purpose); e.Name == "" {
		return e, errors.New("give the entry a name")
	}
	e.Uses = slices.Clone(e.Uses)
	for i, u := range e.Uses {
		if u.Env != "" {
			if !envName.MatchString(u.Env) {
				return e, fmt.Errorf("%q can't be a variable name", u.Env)
			}
			u = Use{Env: u.Env, Programs: tidy(u.Programs)}
			if len(u.Programs) == 0 {
				return e, errors.New("name at least one program it may be used with")
			}
			for _, p := range u.Programs {
				if !programName.MatchString(p) {
					return e, fmt.Errorf("%q isn't a program name", p)
				}
			}
		} else {
			if !programName.MatchString(u.Program) {
				return e, errors.New("name the program that asks for it")
			}
			u = Use{Program: u.Program, Path: u.Path, Targets: tidy(u.Targets)}
			if len(u.Targets) == 0 {
				return e, errors.New("name at least one host")
			}
			for j, s := range u.Targets {
				t, err := ParseTarget(s)
				if err != nil {
					return e, err
				}
				u.Targets[j] = t.String()
			}
		}
		e.Uses[i] = u
	}
	return e, nil
}

// Allow adds a program and target to an entry's uses, or notes where the program was found.
func (e Entry) Allow(p Prompt) Entry {
	e.Uses = slices.Clone(e.Uses)
	e.Remote = e.Remote || p.Remote
	for i, u := range e.Uses {
		if u.Env == "" && u.Program == p.Program && u.covers(p) {
			if !p.Remote {
				e.Uses[i].Path = p.Path
			}
			return e
		}
	}
	if len(p.Targets) > 0 {
		e.Uses = append(e.Uses, Use{Program: p.Program, Path: p.Path, Targets: []string{p.Targets[0].Short(p.Program).String()}})
	}
	return e
}
