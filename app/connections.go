package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/connections"
	"github.com/poppyszn/relay-ssh/internal/sshconfig"
)

// connection is a saved one as the page sees it. The page sends the same shape back to save it.
type connection struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Alias        string   `json:"alias"` // what ssh calls it
	Run          string   `json:"run"`   // what Relay runs, as a line to read
	Folder       string   `json:"folder"`
	Protocol     string   `json:"protocol"` // never empty
	Host         string   `json:"host"`
	User         string   `json:"user"`
	Port         int      `json:"port"`
	Auth         string   `json:"auth"`
	Key          string   `json:"key"`
	Jump         string   `json:"jump"`
	ForwardAgent bool     `json:"forwardAgent"`
	Tunnels      []tunnel `json:"tunnels"`
	Instance     string   `json:"instance"`
	Region       string   `json:"region"`
	AWSProfile   string   `json:"awsProfile"`
	Command      string   `json:"command"`
	Target       string   `json:"target"`
	Database     string   `json:"database"`
	Writes       bool     `json:"writes"`
	Blocks       string   `json:"blocks"`
	Production   bool     `json:"production"`
	Approvals    string   `json:"approvals"`
	Restored     string   `json:"restored"` // the backup a command came from, until it was checked
}

type tunnel struct {
	Type   string `json:"type"`
	Listen string `json:"listen"`
	Target string `json:"target"`
}

func toPage(s config.Store, p config.Profile) connection {
	c := connection{ID: p.ID, Name: p.Name, Alias: sshconfig.Alias(s, p), Run: runLine(s, p), Folder: p.Folder, Protocol: p.Protocol,
		Host: p.Host, User: p.User, Port: p.Port, Auth: string(p.Auth), Key: p.Key, Jump: p.Jump, ForwardAgent: p.ForwardAgent, Tunnels: []tunnel{},
		Instance: p.Instance, Region: p.Region, AWSProfile: p.AWSProfile, Command: p.Command, Target: p.Target, Database: p.Database, Writes: p.Writes, Blocks: p.Blocks, Production: p.Production, Approvals: p.Approvals, Restored: p.Restored}
	if c.Protocol == "" {
		c.Protocol = config.ProtocolSSH
	}
	for _, t := range p.Tunnels {
		c.Tunnels = append(c.Tunnels, tunnel{string(t.Type), t.Listen, t.Target})
	}
	return c
}

// fromPage keeps only the fields that belong to the kind, so switching the form between kinds leaves
// nothing behind.
func fromPage(c connection) config.Profile {
	p := config.Profile{Name: strings.TrimSpace(c.Name), Folder: strings.TrimSpace(c.Folder), Blocks: c.Blocks, Production: c.Production, Approvals: c.Approvals}
	if p.Production {
		p.Approvals = ""
	}
	switch c.Protocol {
	case config.ProtocolSSM:
		p.Protocol, p.Instance, p.Region, p.AWSProfile = c.Protocol, strings.TrimSpace(c.Instance), strings.TrimSpace(c.Region), strings.TrimSpace(c.AWSProfile)
	case config.ProtocolCommand:
		p.Protocol, p.Command = c.Protocol, strings.TrimSpace(c.Command)
	case config.ProtocolTunnel:
		p.Protocol, p.Port, p.Blocks, p.Approvals = c.Protocol, c.Port, "", ""
		p.Jump, p.Instance, p.Command = c.Jump, strings.TrimSpace(c.Instance), strings.TrimSpace(c.Command)
		if p.Command == "" {
			p.Target = strings.TrimSpace(c.Target)
		}
		if p.Instance != "" {
			p.Region, p.AWSProfile = strings.TrimSpace(c.Region), strings.TrimSpace(c.AWSProfile)
		}
	case config.ProtocolPostgres:
		p.Protocol, p.Jump, p.User, p.Database, p.Writes = c.Protocol, c.Jump, strings.TrimSpace(c.User), strings.TrimSpace(c.Database), c.Writes
		if p.Jump == "" {
			p.Host, p.Port = strings.TrimSpace(c.Host), c.Port
		}
	default:
		if c.Protocol != config.ProtocolSSH {
			p.Protocol = c.Protocol
		}
		p.Host, p.User, p.Port, p.Auth, p.Jump, p.ForwardAgent = strings.TrimSpace(c.Host), strings.TrimSpace(c.User), c.Port, config.AuthType(c.Auth), c.Jump, c.ForwardAgent
		if p.Auth == config.AuthKey {
			p.Key = strings.TrimSpace(c.Key)
		}
		for _, t := range c.Tunnels {
			p.Tunnels = append(p.Tunnels, config.Tunnel{Type: config.TunnelType(t.Type), Listen: strings.TrimSpace(t.Listen), Target: strings.TrimSpace(t.Target)})
		}
	}
	return p
}

func startSession(p config.Profile) []string {
	argv := []string{"aws", "ssm", "start-session", "--target", p.Instance}
	if p.Protocol == config.ProtocolTunnel {
		at := strings.LastIndex(p.Target, ":")
		host, port := p.Target[:at], p.Target[at+1:]
		if host == "localhost" || host == "127.0.0.1" {
			argv = append(argv, "--document-name", "AWS-StartPortForwardingSession", "--parameters", fmt.Sprintf("portNumber=%s,localPortNumber=%d", port, p.Port))
		} else {
			argv = append(argv, "--document-name", "AWS-StartPortForwardingSessionToRemoteHost", "--parameters", fmt.Sprintf("host=%s,portNumber=%s,localPortNumber=%d", host, port, p.Port))
		}
	}
	if p.Region != "" {
		argv = append(argv, "--region", p.Region)
	}
	if p.AWSProfile != "" {
		argv = append(argv, "--profile", p.AWSProfile)
	}
	return argv
}

// marked is psql's prompt with Relay's marks in it, so each statement is a block. It carries whether the last one
// failed, whether a transaction is open, and the database.
const marked = `%[%033]133;D;%:ERROR:;psql%007%033]133;A;%x;%/;psql%007%]%/%x=> %[%033]133;B%007%]`
const readOnly = "PGOPTIONS=-c default_transaction_read_only=on"

// psql opens a database. Unless the connection may write, the database itself refuses every change.
func psql(s config.Store, p config.Profile) []string {
	host, port := p.Host, p.Port
	if t, ok := s.Find(p.Jump); ok {
		host, port = "127.0.0.1", t.Port
	}
	argv := []string{"psql", "-h", host, "-p", strconv.Itoa(port), "-U", p.User, "-d", p.Database}
	if !p.Writes {
		argv = append([]string{"env", readOnly}, argv...)
	}
	return argv
}

func signin(p config.Profile) []string {
	argv := []string{"aws", "sso", "login"}
	if p.AWSProfile != "" {
		argv = append(argv, "--profile", p.AWSProfile)
	}
	return argv
}

func runLine(s config.Store, p config.Profile) string {
	var argv []string
	switch {
	case p.Command != "":
		return p.Command
	case p.Instance != "":
		argv = startSession(p)
	case p.Protocol == config.ProtocolPostgres:
		argv = psql(s, p)
	}
	if argv != nil {
		for i, a := range argv {
			if strings.ContainsAny(a, " '\"\\$`") {
				argv[i] = "'" + strings.ReplaceAll(a, "'", `'\''`) + "'"
			}
		}
		return strings.Join(argv, " ")
	}
	return "ssh " + sshconfig.Alias(s, p)
}

// saved answers everything about the saved connections.
func (c *core) saved(kind string, body json.RawMessage) (any, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	switch kind {
	case "connections":
		s, err := c.book.Load()
		if err != nil {
			return nil, err
		}
		list := make([]connection, 0, len(s.Profiles))
		for _, p := range s.Profiles {
			list = append(list, toPage(s, p))
		}
		return list, nil
	case "save", "preview":
		var in connection
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		p := fromPage(in)
		if kind == "preview" {
			return c.preview(in.ID, p)
		}
		s, err := c.book.Load()
		if err != nil {
			return nil, err
		}
		if why := c.keyProblem(s, in.ID, p); why != "" {
			return nil, errors.New(why)
		}
		if p, err = c.book.Save(in.ID, p); err != nil {
			return nil, plain(err)
		}
		return p.ID, nil
	case "remove":
		var id string
		if err := json.Unmarshal(body, &id); err != nil {
			return nil, err
		}
		return nil, c.book.Remove(id)
	case "keep-key":
		var in struct {
			Key  string `json:"key"`
			Look bool   `json:"look"` // only say what would happen
		}
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		return c.keepKey(in.Key, in.Look)
	case "choices":
		return map[string]any{"keys": c.keys(), "profiles": c.awsProfiles()}, nil
	}

	data, err := os.ReadFile(filepath.Join(c.user, ".ssh", "config"))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if kind == "import" {
		var names []string
		if err := json.Unmarshal(body, &names); err != nil {
			return nil, err
		}
		return c.book.Import(string(data), names)
	}
	s, err := c.book.Load()
	if err != nil {
		return nil, err
	}
	hosts, skipped := connections.ReadSSHConfig(string(data), s)
	type host struct {
		Name  string `json:"name"`
		Host  string `json:"host"`
		User  string `json:"user"`
		Port  int    `json:"port"`
		Jump  string `json:"jump"`
		Saved bool   `json:"saved"`
	}
	type skip struct {
		Name string `json:"name"`
		Why  string `json:"why"`
	}
	out := struct {
		Hosts   []host `json:"hosts"`
		Skipped []skip `json:"skipped"`
	}{[]host{}, []skip{}}
	for _, h := range hosts {
		out.Hosts = append(out.Hosts, host{h.Name, h.Host, h.User, h.Port, h.Jump, h.Saved})
	}
	for _, k := range skipped {
		out.Skipped = append(out.Skipped, skip(k))
	}
	return out, nil
}

func (c *core) find(id string) (config.Store, config.Profile, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	s, err := c.book.Load()
	if err != nil {
		return s, config.Profile{}, err
	}
	for _, p := range s.Profiles {
		if p.ID == id {
			return s, p, nil
		}
	}
	return s, config.Profile{}, errors.New("that connection is no longer saved")
}

// preview says what a connection would run, the ssh settings behind it, and why it can't be saved yet.
func (c *core) preview(id string, p config.Profile) (any, error) {
	s, err := c.book.Load()
	if err != nil {
		return nil, err
	}
	s, p, err = connections.With(s, id, p)
	if err != nil {
		return nil, err
	}
	out := struct {
		Run      string `json:"run"`
		Settings string `json:"settings"`
		Problem  string `json:"problem"`
	}{Run: runLine(s, p)}
	if err := s.Validate(); err != nil {
		out.Problem = plain(err).Error()
	} else if out.Problem = c.keyProblem(s, id, p); out.Problem == "" && p.InSSHConfig() {
		_, rest, _ := strings.Cut(sshconfig.Generate(s), "\nHost "+sshconfig.Alias(s, p)+"\n")
		settings, _, _ := strings.Cut(rest, "\nHost ")
		out.Settings = strings.TrimSpace(strings.ReplaceAll(settings, "    ", ""))
	}
	return out, nil
}

var named = regexp.MustCompile(`^profile "[^"]*": `)

// plain drops the name from an error about the one connection on screen.
func plain(err error) error { return errors.New(named.ReplaceAllString(err.Error(), "")) }

// --- what the form offers --------------------------------------------------------------------------

// keys lists private keys to choose from: those Relay manages, by name, and those in ~/.ssh, by path.
func (c *core) keys() []string {
	out := []string{}
	for _, in := range []struct{ dir, prefix string }{{c.managed(), ""}, {filepath.Join(c.user, ".ssh"), "~/.ssh/"}} {
		entries, _ := os.ReadDir(in.dir)
		for _, e := range entries {
			if !e.IsDir() && isPrivateKey(filepath.Join(in.dir, e.Name())) {
				out = append(out, in.prefix+e.Name())
			}
		}
	}
	return out
}

func (c *core) managed() string { return c.book.Paths.KeysDir }

func isPrivateKey(path string) bool {
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		return false // opening a pipe or socket would wait
	}
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	line := make([]byte, 64)
	n, _ := f.Read(line)
	return strings.Contains(string(line[:n]), "PRIVATE KEY")
}

// keyProblem explains a key that isn't there. One that was saved that way before is left alone, so the
// rest of the connection can still be edited.
func (c *core) keyProblem(s config.Store, id string, p config.Profile) string {
	if p.Auth != config.AuthKey || p.Key == "" {
		return ""
	}
	if old, ok := s.Find(id); ok && old.Key == p.Key && id != "" {
		if saved, err := c.book.Load(); err == nil {
			if was, ok := saved.Find(id); ok && was.Key == p.Key {
				return ""
			}
		}
	}
	path := c.keyPath(p.Key)
	if path == "" {
		return "Give the key's whole path, starting with / or ~/"
	}
	if info, err := os.Stat(path); err != nil || info.IsDir() {
		return "There is no key file at " + c.short(path)
	}
	return ""
}

// short writes a path under the user's home with a ~.
func (c *core) short(path string) string {
	if rest, ok := strings.CutPrefix(path, c.user+string(filepath.Separator)); ok {
		return "~/" + rest
	}
	return path
}

// awsProfile is one from ~/.aws/config. Keyless names the profile that says nothing about where its keys
// are: itself, or the one it takes them from. Regular aws then only finds keys in its credentials file.
type awsProfile struct {
	Name    string `json:"name"`
	Keyless string `json:"keyless"`
	MFA     bool   `json:"mfa"` // that profile asks for a one-time code
}

// awsProfiles reads ~/.aws/config for names and which settings are there, never their values, except for
// the name of another profile. The credentials file is never opened.
func (c *core) awsProfiles() []awsProfile {
	out := []awsProfile{}
	f, err := os.Open(filepath.Join(c.user, ".aws", "config"))
	if err != nil {
		return out
	}
	defer f.Close()
	has := map[string]map[string]string{} // by profile, then setting
	var in map[string]string
	for lines := bufio.NewScanner(f); lines.Scan(); {
		line := lines.Text()
		if name, ok := strings.CutPrefix(strings.TrimSpace(line), "["); ok {
			name, _, _ = strings.Cut(name, "]")
			rest, named := strings.CutPrefix(strings.TrimSpace(name), "profile ")
			if rest = strings.Trim(strings.TrimSpace(rest), `"'`); !named && rest != "default" {
				in = nil // an sso-session or services section
				continue
			}
			if in = has[rest]; in == nil {
				in = map[string]string{}
				has[rest] = in
				out = append(out, awsProfile{Name: rest})
			}
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if key = strings.TrimSpace(key); !ok || in == nil || strings.HasPrefix(key, "#") || strings.HasPrefix(key, ";") {
			continue
		}
		in[key] = "set"
		if key == "source_profile" {
			in[key] = strings.TrimSpace(value)
		}
	}
	for i, p := range out {
		base := p.Name
		for range 10 { // a chain of roles; a circle is for aws to complain about
			next := has[base]["source_profile"]
			if next == "" || next == base || has[next] == nil {
				break
			}
			base = next
		}
		for _, from := range []string{"credential_process", "credential_source", "web_identity_token_file", "sso_session", "sso_start_url", "login_session", "aws_access_key_id"} {
			if has[base][from] != "" {
				base = ""
				break
			}
		}
		out[i].Keyless, out[i].MFA = base, has[base]["mfa_serial"] != ""
	}
	return out
}

var programName = regexp.MustCompile(`^[\w.+-]+$`)

// missing asks the login shell which of these programs it doesn't know. That takes as long as opening a
// shell does, so the page asks once. When in doubt, nothing is missing.
func (c *core) missing(programs []string) []string {
	programs = slices.DeleteFunc(programs, func(p string) bool { return !programName.MatchString(p) })
	if len(programs) == 0 || filepath.Base(c.tools) == "fish" {
		return []string{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	const script = `for p in "$@"; do command -v -- "$p" >/dev/null 2>&1 || printf '\001%s\001' "$p"; done; printf '\001\001'`
	cmd := exec.CommandContext(ctx, c.tools, append([]string{"-l", "-i", "-c", script, "relay"}, programs...)...)
	cmd.Dir = c.home
	answer, _ := cmd.Output()
	out := []string{}
	if !strings.HasSuffix(string(answer), "\x01\x01") {
		return out
	}
	for i, part := range strings.Split(string(answer), "\x01") {
		if i%2 == 1 && slices.Contains(programs, part) {
			out = append(out, part)
		}
	}
	return out
}
