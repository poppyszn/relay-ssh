package connections

import (
	"os"
	"os/user"
	"path"
	"slices"
	"strconv"
	"strings"

	"github.com/poppyszn/relay-ssh/internal/config"
)

// Host is an entry of an ssh config that can become a connection. Jump holds a name, not an id.
type Host struct {
	config.Profile
	Saved bool // a connection with this name exists already
}

// Skipped is an entry that can't, and why.
type Skipped struct{ Name, Why string }

type section struct {
	patterns []string
	options  map[string][]string // by lower-case keyword, in order
}

// ReadSSHConfig finds the hosts in ssh_config text. Settings from every section that applies to a host are
// used, the first one first, as ssh does. Hosts that rely on something a connection can't hold are
// skipped rather than changed into something that behaves differently.
func ReadSSHConfig(text string, saved config.Store) (hosts []Host, skipped []Skipped) {
	skip := func(name, why string) { skipped = append(skipped, Skipped{name, why}) }
	sections := []section{{[]string{"*"}, map[string][]string{}}}
	ours := false
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "#") {
			ours = strings.Contains(line, ">>> relay-ssh managed block") || ours && !strings.Contains(line, "<<< relay-ssh managed block")
			continue
		}
		key, value := option(line)
		if value == "" || ours {
			continue
		}
		switch key {
		case "host":
			patterns := strings.Fields(strings.ReplaceAll(value, `"`, ""))
			sections = append(sections, section{patterns, map[string][]string{}})
			if !slices.ContainsFunc(patterns, concrete) {
				skip("Host "+value, "A pattern for many hosts, not one host")
			}
		case "match":
			sections = append(sections, section{nil, map[string][]string{}})
			skip("Match "+value, "Match sections can't be turned into one connection")
		case "include":
			skip("Include "+value, "Hosts in other files aren't read")
		default:
			o := sections[len(sections)-1].options
			o[key] = append(o[key], value)
		}
	}

	seen := map[string]bool{}
	for _, s := range sections {
		for _, name := range s.patterns {
			if !concrete(name) || seen[name] {
				continue
			}
			seen[name] = true
			h, why := host(name, sections)
			if why == "" {
				check := h.Profile
				check.Jump = ""
				if err := check.Validate(); err != nil {
					why = strings.TrimPrefix(err.Error(), "profile "+strconv.Quote(name)+": ")
				}
			}
			if why != "" {
				skip(name, why)
				continue
			}
			_, h.Saved = saved.Find(name)
			hosts = append(hosts, h)
		}
	}

	// A jump host has to be a connection too. Leaving one out can strand another, so look until none is.
	for again := true; again; {
		again = false
		for i, h := range hosts {
			_, known := saved.Find(h.Jump)
			if h.Jump == "" || known || slices.ContainsFunc(hosts, func(o Host) bool { return o.Name == h.Jump }) {
				continue
			}
			skip(h.Name, "Its jump host, "+h.Jump+", isn't a host in this file")
			hosts, again = slices.Delete(hosts, i, i+1), true
			break
		}
	}
	return hosts, skipped
}

// option splits `Key value`, `Key=value` and `Key "value"`.
func option(line string) (key, value string) {
	i := strings.IndexAny(line, " \t=")
	if i < 0 {
		return strings.ToLower(line), ""
	}
	value = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line[i:]), "="))
	if len(value) > 1 && value[0] == '"' && strings.Count(value, `"`) == 2 && value[len(value)-1] == '"' {
		value = value[1 : len(value)-1]
	}
	return strings.ToLower(line[:i]), value
}

func concrete(name string) bool { return !strings.ContainsAny(name, "*?!") }

func (s section) applies(name string) bool {
	yes := false
	for _, p := range s.patterns {
		not := strings.HasPrefix(p, "!")
		// The pattern language is * and ?; the rest of what path.Match knows can't be in a host name.
		if ok, _ := path.Match(strings.TrimPrefix(p, "!"), name); ok {
			if not {
				return false
			}
			yes = true
		}
	}
	return yes
}

func host(name string, sections []section) (Host, string) {
	first := func(key string) string {
		for _, s := range sections {
			if v := s.options[key]; s.applies(name) && len(v) > 0 {
				return v[0]
			}
		}
		return ""
	}
	p := config.Profile{Name: name, Host: strings.ReplaceAll(first("hostname"), "%h", name), User: first("user"), Port: 22, Auth: config.AuthAgent, Key: first("identityfile"), ForwardAgent: strings.EqualFold(first("forwardagent"), "yes")}
	if p.Host == "" {
		p.Host = name
	}
	if p.User == "git" {
		return Host{}, "Used for Git, not for a shell"
	}
	if p.User == "" {
		p.User = currentUser()
	}
	if v := first("port"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			return Host{}, "Its port isn't a number"
		}
		p.Port = n
	}
	if strings.EqualFold(p.Key, "none") {
		p.Key = ""
	}
	if p.Key != "" {
		p.Auth = config.AuthKey
		p.Key = strings.Replace(strings.Replace(p.Key, "%d", "~", 1), "${HOME}", "~", 1)
		if !strings.HasPrefix(p.Key, "/") && !strings.HasPrefix(p.Key, "~") || strings.Contains(p.Key, "%") {
			return Host{}, "Its key path can't be used as it is: " + p.Key
		}
	}
	if v := first("proxycommand"); v != "" && !strings.EqualFold(v, "none") {
		return Host{}, "It uses ProxyCommand, which only your own file can hold. Typing ssh " + name + " still works"
	}
	if v := first("proxyjump"); v != "" && !strings.EqualFold(v, "none") {
		if strings.Contains(v, ",") {
			return Host{}, "It goes through several jump hosts in one setting"
		}
		p.Jump = v
	}
	for _, f := range []struct {
		key string
		t   config.TunnelType
	}{{"localforward", config.TunnelLocal}, {"remoteforward", config.TunnelRemote}, {"dynamicforward", config.TunnelDynamic}} {
		for _, s := range sections {
			if !s.applies(name) {
				continue
			}
			for _, v := range s.options[f.key] {
				listen, target, _ := strings.Cut(v, " ")
				p.Tunnels = append(p.Tunnels, config.Tunnel{Type: f.t, Listen: listen, Target: strings.TrimSpace(target)})
			}
		}
	}
	return Host{Profile: p}, ""
}

// currentUser is who ssh logs in as when nothing names a user.
func currentUser() string {
	if u, err := user.Current(); err == nil && u.Username != "" {
		return u.Username
	}
	return os.Getenv("USER")
}

// Import saves the named hosts, with the jump hosts they need, and returns how many it added.
func (b Book) Import(text string, names []string) (int, error) {
	s, err := b.Load()
	if err != nil {
		return 0, err
	}
	hosts, _ := ReadSSHConfig(text, s)
	want := map[string]bool{}
	var need func(name string)
	need = func(name string) {
		for _, h := range hosts {
			if h.Name == name && !h.Saved && !want[name] {
				want[name] = true
				need(h.Jump)
			}
		}
	}
	for _, n := range names {
		need(n)
	}
	n := 0
	for _, h := range hosts {
		if want[h.Name] {
			s.Profiles = append(s.Profiles, h.Profile)
			n++
		}
	}
	if n == 0 {
		return 0, nil
	}
	return n, b.write(s)
}
