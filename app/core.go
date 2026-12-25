package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/url"
	"os"
	"os/user"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"

	"github.com/poppyszn/relay-ssh/internal/assist"
	"github.com/poppyszn/relay-ssh/internal/backup"
	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/connections"
	"github.com/poppyszn/relay-ssh/internal/ext"
	"github.com/poppyszn/relay-ssh/internal/paths"
	"github.com/poppyszn/relay-ssh/internal/sshconfig"
	"github.com/poppyszn/relay-ssh/internal/term"
	"github.com/poppyszn/relay-ssh/internal/vault"
)

// loginMark makes ssh itself say when it has logged in: it runs this on this machine, before the
// remote shell starts. The page's terminal swallows the sequence. It is passed to this one ssh, so a
// jump host's ssh, whose output is the tunnel, never runs it.
const loginMark = `printf '\033]7771;auth\007'`

// core answers the page. Everything that reaches outside goes through its fields, so tests replace them.
type core struct {
	mu       sync.Mutex // one change to the saved connections at a time
	book     connections.Book
	home     string // where ssh reads ~/.ssh/config from
	user     string // where the user's own ssh and aws files are looked up
	shell    string // the login shell, for local tabs
	tools    string // the same one, for programs it has to find; the checks put a stand-in here
	shellDir string // receives the shell startup files
	copy     func(string)
	open     func(string) error                                    // a web page or mail address, in its own program
	edit     func(env []string, path string, args ...string) error // a file, in the user's editor
	pickKey  func(dir string) (string, error)

	pickSave   func(dir, name string) (string, error) // where to put a backup
	pickBackup func(dir string) (string, error)
	backupTo   string  // where the next one goes
	backupOver bool    // the user agreed to replace what is there
	backupWork int     // the passphrase's cost; tests lower it
	restoring  *opened // the backup being restored
	tell       func(event, value string)

	setKeys   func(map[string]string) // the menu's shortcuts, by action
	stayOpen  atomic.Bool             // the vault stays open when the Mac sleeps or its screen locks
	shellList string                  // the system's list of login shells

	vault       *vault.Vault
	terms       terminals
	cards       map[string]seen // by tab
	me          string          // the user's login name
	sshSettings func(path string, args []string) string
	standIn     func(term.Proc) term.Proc // the checks' own programs, read as what they stand in for
	later       func(func())              // saving that nobody waits for

	assistant *assist.Assistant
	shellEnv  func() []string // what a program started from a terminal would have
	found     struct {
		sync.Mutex
		agents map[string]foundAgent
		env    []string
	}

	menubar  *menubar        // nil until the app runs
	hide     func(bool)      // puts the window away, or brings it back
	quitting func()          // the page is alive and deciding
	quit     func(keep bool) // keep leaves the programs running
}

// bareLocal is this Mac's own address as servers print it, without the http.
var bareLocal = regexp.MustCompile(`^(localhost|127\.0\.0\.1|0\.0\.0\.0):\d+(/|$)`)

func (c *core) handle(kind string, body json.RawMessage) (any, error) {
	switch kind {
	case "connections", "save", "remove", "preview", "choices", "import-list", "import", "keep-key":
		return c.saved(kind, body)
	case "vault", "vault-create", "vault-unlock", "vault-lock", "vault-change", "vault-reset", "vault-save", "vault-delete", "vault-reveal":
		return c.secrets(kind, body)
	case "prompt", "prompt-fill", "prompt-typed", "prompt-save", "prompt-drop", "give", "give-back":
		return c.prompts(kind, body)
	case "backup", "backup-choose", "backup-make", "restore-choose", "restore-open", "restore-do", "restore-close", "trust":
		return c.backups(kind, body)
	case "assist-send", "assist-stop", "assist-answer", "assist-check", "assist-effect", "assist-count", "assist-found", "assist-models":
		return c.assist(kind, body)
	case "extensions":
		return ext.Builtins()
	case "kept":
		tabs, err := c.terms.Kept()
		if err != nil {
			tabs = nil
		}
		layout, _ := os.ReadFile(c.layoutFile())
		if !json.Valid(layout) {
			layout = nil
		}
		return map[string]any{"tabs": tabs, "layout": json.RawMessage(layout)}, nil
	case "layout-keep":
		return nil, c.writeDown(c.layoutFile(), body)
	case "settings-keep":
		return nil, c.keepSettings(body)
	case "prefs":
		return nil, c.prefs(body)
	case "agent-open", "agent-line", "agent-close":
		var in struct {
			Tab  string          `json:"tab"`
			ID   string          `json:"id"`
			Line json.RawMessage `json:"line"`
		}
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		switch kind {
		case "agent-open":
			return nil, c.terms.OpenLine(in.Tab, in.ID)
		case "agent-line":
			return nil, c.terms.SendLine(in.Tab, in.Line)
		}
		c.terms.CloseLine(in.Tab)
		return nil, nil
	case "agent":
		var in struct {
			Tab      string          `json:"tab"`
			ID       string          `json:"id"`
			Decision json.RawMessage `json:"decision"`
		}
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		return nil, c.terms.Answer(in.Tab, in.ID, in.Decision)
	case "history":
		var shell string
		_ = json.Unmarshal(body, &shell)
		return c.history(shell), nil
	case "about":
		return map[string]any{"version": version, "commit": commit, "shell": c.shell, "shells": c.shells()}, nil
	case "missing":
		var programs []string
		if err := json.Unmarshal(body, &programs); err != nil {
			return nil, err
		}
		return c.missing(programs), nil
	case "answers": // is something listening on this port of the Mac
		var port int
		if err := json.Unmarshal(body, &port); err != nil {
			return nil, err
		}
		return answers(port), nil
	case "pick-key":
		path, err := c.pickKey(filepath.Join(c.user, ".ssh"))
		return c.short(path), err
	case "blocks":
		var history bool
		if len(body) > 0 {
			if err := json.Unmarshal(body, &history); err != nil {
				return nil, err
			}
		}
		return map[string]string{"line": term.RemoteLine(history), "script": string(term.RemoteScript(history))}, nil
	case "copy":
		var text string
		if err := json.Unmarshal(body, &text); err != nil {
			return nil, err
		}
		c.copy(text)
	case "open-file":
		var p spot
		if err := json.Unmarshal(body, &p); err != nil {
			return nil, err
		}
		return nil, c.openFile(p)
	case "open":
		var link string
		if err := json.Unmarshal(body, &link); err != nil {
			return nil, err
		}
		// Links come from whatever was printed, so nothing that could start a program or open a file.
		if bareLocal.MatchString(link) {
			link = "http://" + link
		}
		u, err := url.Parse(link)
		if err != nil || !((u.Scheme == "https" || u.Scheme == "http") && u.Host != "" || u.Scheme == "mailto") {
			return nil, errors.New("only web and mail links can be opened")
		}
		return nil, c.open(u.String())
	case "menubar", "notify":
		if c.menubar == nil {
			return nil, errors.New("there is no menu bar here")
		}
		if kind == "notify" {
			return nil, c.menubar.notify(body)
		}
		return nil, c.menubar.set(body)
	case "quitting":
		c.quitting()
	case "quit":
		var in struct {
			Keep bool `json:"keep"`
		}
		_ = json.Unmarshal(body, &in)
		c.quit(in.Keep)
	default:
		return nil, fmt.Errorf("unknown request %q", kind)
	}
	return nil, nil
}

// answers reports whether a program listens on this port of the Mac.
var answers = func(port int) bool {
	conn, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), time.Second)
	if err == nil {
		conn.Close()
	}
	return err == nil
}

// resolve turns the page's request for a terminal into the program to run. Programs get an argument
// list, never a line a shell would split, and ssh gets "--" before the name so it can't be an option.
func (c *core) resolve(q url.Values) (term.Command, error) {
	ssh := func(args ...string) term.Command {
		argv := append([]string{"ssh"}, args[:len(args)-1]...)
		argv = append(argv, "-o", "PermitLocalCommand=yes", "-o", "LocalCommand="+loginMark, "--", args[len(args)-1])
		return term.Command{Argv: argv, Dir: c.home}
	}
	switch q.Get("kind") {
	case "local":
		shell := c.shell
		if want := q.Get("shell"); want != "" && slices.Contains(c.shells(), want) {
			shell = want
		}
		cmd := term.Shell(shell, c.shellDir, q.Get("keep") == "1")
		cmd.Dir, cmd.Hooks = c.folder(q.Get("cwd")), q.Get("agent") == "1"
		return cmd, nil
	case "host":
		host := q.Get("host")
		if host == "" || strings.HasPrefix(host, "-") || strings.ContainsFunc(host, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) {
			return term.Command{}, errors.New("that isn't a host name")
		}
		return ssh(host), nil
	case "saved", "signin":
		store, p, err := c.find(q.Get("id"))
		if err != nil {
			return term.Command{}, err
		}
		if q.Get("kind") == "signin" {
			if p.Protocol != config.ProtocolSSM {
				return term.Command{}, errors.New("only AWS connections have a sign-in")
			}
			return c.inShell(signin(p)), nil
		}
		if p.Protocol == config.ProtocolTunnel && answers(p.Port) {
			return term.Command{}, fmt.Errorf("another program on this Mac already uses port %d. Stop it, or give the tunnel another port", p.Port)
		}
		switch {
		case p.IsRDP():
			return term.Command{}, errors.New("Remote Desktop isn't available in this version")
		case p.Instance != "":
			return c.inShell(startSession(p)), nil
		case p.Protocol == config.ProtocolPostgres:
			argv := psql(store, p)
			if p.Blocks != "off" {
				argv = append(argv, "-v", "PROMPT1="+marked, "-v", "PROMPT2=%[%033]133;K%007%]> ", "-P", "pager=off")
			}
			return c.inShell(argv), nil
		case p.Command != "":
			if p.Restored != "" {
				return term.Command{}, errors.New("this command came from a backup. Open it from the sidebar to check it first")
			}
			return term.Command{Argv: []string{c.tools, "-l", "-i", "-c", p.Command}, Dir: c.home}, nil
		}
		if _, err := os.Stat(c.book.Paths.GenConfig); err != nil {
			return term.Command{}, fmt.Errorf("the generated ssh config is missing: %w", err)
		}
		return ssh(append(sshconfig.ConfigArgs(c.book.Paths, c.home), sshconfig.Alias(store, p))...), nil
	}
	return term.Command{}, fmt.Errorf("unknown kind of terminal %q", q.Get("kind"))
}

// folder is where a new shell starts: the folder the page asks for if it is there, or else the home folder.
func (c *core) folder(at string) string {
	if rest, ok := strings.CutPrefix(at, "~"); ok && (rest == "" || rest[0] == '/') {
		at = c.home + rest
	}
	if info, err := os.Stat(at); err != nil || !info.IsDir() || !filepath.IsAbs(at) {
		return c.home
	}
	return at
}

// layoutFile says which tabs were open. It holds folders and connections, never a command or its output.
func (c *core) layoutFile() string { return filepath.Join(c.book.Paths.ConfigDir, "tabs.json") }

// inShell runs a program the way the login shell would find it. An app opened from the Finder has almost
// no PATH, so aws and its plugin would be missing. The arguments travel beside the script, never in it.
func (c *core) inShell(argv []string) term.Command {
	run := []string{c.tools, "-l", "-i", "-c", `exec "$@"`, "relay"}
	if filepath.Base(c.tools) == "fish" {
		run = []string{c.tools, "-l", "-i", "-c", "exec $argv", "--"}
	}
	return term.Command{Argv: append(run, argv...), Dir: c.home}
}

func newCore() (*core, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		cache = os.TempDir()
	}
	c := &core{home: home, user: home, shell: os.Getenv("SHELL"), shellDir: filepath.Join(cache, "relay", "shell-2"), backupWork: backup.Work, shellList: "/etc/shells"}
	if c.shell == "" {
		c.shell = "/bin/sh"
	}
	c.tools = c.shell
	if root := os.Getenv("RELAY_SSH_HOME"); root != "" { // somewhere else, for the checks
		c.user = root
	}
	c.book = connections.Book{Paths: paths.New(c.user), Include: c.user == home && paths.Name == paths.Usual}
	if paths.Name != paths.Usual {
		c.shellDir = filepath.Join(cache, paths.Name, "shell-2")
		if _, err := c.book.Adopt(paths.Of(c.user, paths.Usual)); err != nil {
			log.Print("Relay's own connections couldn't be copied: ", err)
		}
	}
	c.sshSettings = askSSH(home)
	c.shellEnv = c.askShell
	c.edit = runEditor
	c.later = func(f func()) { go f() }
	if u, err := user.Current(); err == nil {
		c.me = u.Username
	}
	return c, nil
}
