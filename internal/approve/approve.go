// Package approve decides which commands the assistant may run without asking: one program that only reads,
// with arguments no shell would change. Everything it doesn't recognise asks. It reads the command that was
// proposed, never what a terminal printed.
package approve

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Where a command would run. Dir and Home are only known on this machine.
type Where struct {
	Dir, Home string
	Local     bool
}

// Verdict says whether a command only reads. Line is what to type: the same words, quoted anew, past any
// alias or function. For a command that asks it is the command as it came, and Why says what to look at.
type Verdict struct {
	Reads bool   `json:"reads"`
	Why   string `json:"why"`
	Line  string `json:"line"`
}

const (
	unknown = "Not recognised as read-only"
	shelly  = "Not one plain command"
	secret  = "May read secrets"
	unclear = "Relay can't check what it reads"
	gitRuns = "This repository's settings could run a program"
)

// rule lists the options a program may have. Anything else asks, so a new option of a program can't slip in.
type rule struct {
	short  string   // letters without a value, which can be joined
	value  string   // letters with one
	long   []string // whole options without a value; find's and ps's words too
	longer []string // whole options with one
	digits bool     // head -50
	files  bool     // what else it is given are paths
	open   bool     // and it shows what is in them
	names  bool     // what else it is given are just names
	skip   int      // of the first ones, which are no paths
	least  int      // how many it needs, so it doesn't wait for typing
}

var rules = map[string]rule{
	"pwd": {}, "whoami": {}, "uptime": {}, "sw_vers": {}, "vm_stat": {}, "hostname": {}, "ifconfig": {}, "id": {},
	"uname":   {short: "asnrmpv"},
	"date":    {short: "u"},
	"df":      {short: "hHkPiTl", files: true},
	"du":      {short: "hsakmcx", value: "d", files: true},
	"ls":      {short: "laAhtrSRF1dGinpTsukc", files: true},
	"file":    {short: "bhiI", files: true, least: 1},
	"stat":    {short: "xlLnqrs", value: "f", files: true, least: 1},
	"wc":      {short: "lwcmL", files: true, open: true, least: 1},
	"cat":     {short: "nbsetuvA", files: true, open: true, least: 1},
	"head":    {value: "nc", digits: true, files: true, open: true, least: 1},
	"tail":    {value: "nc", short: "r", digits: true, files: true, open: true, least: 1},
	"grep":    {short: "inchlvwxEFoHsq", value: "ABCm", files: true, open: true, skip: 1, least: 2},
	"which":   {short: "a", names: true, least: 1},
	"ps":      {short: "AaefjlmrvxT", value: "opuU", long: []string{"aux", "ax", "axu"}},
	"lsof":    {short: "nPltU", value: "ipucs"},
	"netstat": {short: "anrvW", value: "pfI"},
	"find": {files: true, least: 1, long: []string{"-empty", "-not", "-print"},
		longer: []string{"-name", "-iname", "-path", "-type", "-maxdepth", "-mindepth", "-size", "-mtime", "-mmin"}},
	"docker ps":     {short: "aqls", value: "nf", long: []string{"--all", "--no-trunc", "--quiet", "--size", "--latest"}, longer: []string{"--filter", "--format", "--last"}},
	"docker images": {short: "aq", value: "f", long: []string{"--all", "--no-trunc", "--quiet", "--digests"}, longer: []string{"--filter", "--format"}, names: true},
	"docker logs":   {short: "t", value: "n", long: []string{"--timestamps"}, longer: []string{"--tail", "--since", "--until"}, names: true, least: 1},
	"git status":    {short: "sbuv", long: []string{"--short", "--branch", "--porcelain", "--long"}},
	"git log": {value: "n", digits: true, long: []string{"--oneline", "--graph", "--decorate", "--all", "--stat", "--name-only", "--name-status", "--shortstat", "--no-merges", "--merges", "--first-parent", "--reverse"},
		longer: []string{"--since", "--until", "--author", "--grep", "--max-count", "--date"}},
	"git branch": {short: "avr", long: []string{"--all", "--show-current", "--list"}},
	"node":       {long: []string{"--version"}}, "python3": {long: []string{"--version"}},
}

// Check judges one command.
func Check(command string, at Where) Verdict {
	ask := func(why string) Verdict { return Verdict{Why: why, Line: command} }
	words, ok := split(command)
	if !ok {
		return ask(shelly)
	}
	if len(words) == 0 {
		return ask(unknown)
	}
	name, args, line := words[0], words[1:], []string{"command", words[0]}
	r, known := rules[name]
	if name == "docker" || name == "git" {
		if len(args) == 0 {
			return ask(unknown)
		}
		r, known = rules[name+" "+args[0]]
		if name == "git" {
			line = append(line, "--no-pager")
		}
		line, args = append(line, args[0]), args[1:]
	}
	if !known {
		return ask(unknown)
	}
	rest, ok := r.options(args)
	if name == "date" {
		rest = slices.DeleteFunc(rest, func(a string) bool { return a[0] == '+' })
	}
	if !ok || len(rest) < r.least || len(rest) > 0 && !r.files && !r.names {
		return ask(unknown)
	}
	if r.files {
		walks := name == "find" || name == "ls" && slices.ContainsFunc(args, func(a string) bool { return a[0] == '-' && strings.Contains(a, "R") })
		for _, path := range rest[r.skip:] {
			if why := at.check(path, r.open); why != "" {
				return ask(why)
			}
			// From / or the home folder, a walk through every folder lists ~/.ssh, ~/Library and the rest.
			if walks && at.walksPrivate(path) {
				return ask(secret)
			}
		}
		if walks && len(rest) == 0 && at.walksPrivate(".") {
			return ask(secret)
		}
	}
	if name == "git" && (!at.Local || !at.calm()) {
		return ask(gitRuns)
	}
	for _, a := range args {
		if a == "~" || strings.HasPrefix(a, "~/") {
			if at.Home == "" {
				return ask(unclear)
			}
			a = at.Home + a[1:]
		}
		line = append(line, quote(a))
	}
	return Verdict{Reads: true, Line: strings.Join(line, " ")}
}

// options takes out what the rule allows, and reports false if there is anything else with a dash.
func (r rule) options(args []string) (rest []string, ok bool) {
	for i := 0; i < len(args); i++ {
		a := args[i]
		name, _, joined := strings.Cut(a, "=")
		switch {
		case a == "":
			return nil, false
		case slices.Contains(r.long, a) || joined && slices.Contains(r.longer, name):
		case slices.Contains(r.longer, a):
			if i++; i == len(args) {
				return nil, false
			}
		case a[0] != '-':
			rest = append(rest, a)
		case len(a) == 1 || a[1] == '-':
			return nil, false
		case r.digits && strings.Trim(a[1:], "0123456789") == "":
		default:
			for k := 1; k < len(a); k++ {
				if strings.IndexByte(r.value, a[k]) >= 0 {
					if k == len(a)-1 && i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
						i++
					}
					break
				}
				if strings.IndexByte(r.short, a[k]) < 0 {
					return nil, false
				}
			}
		}
	}
	return rest, true
}

var bare = regexp.MustCompile(`^[A-Za-z0-9_./:@%+,-]+$`)

func quote(a string) string {
	if bare.MatchString(a) {
		return a
	}
	return "'" + strings.ReplaceAll(a, "'", `'\''`) + "'"
}

// split reads words as a shell would, as long as there is nothing in them that a shell would act on.
func split(command string) (words []string, ok bool) {
	var word strings.Builder
	in, quoted := false, byte(0)
	for i := 0; i < len(command); i++ {
		c := command[i]
		switch {
		case c < ' ' || c == 0x7f:
			return nil, false
		case quoted != 0: // fish reads \' and \\ even between single quotes
			if c == quoted {
				quoted = 0
			} else if c == '!' || quoted == '"' && strings.IndexByte("$`\\", c) >= 0 || c == '\\' && i+1 < len(command) && (command[i+1] == '\'' || command[i+1] == '\\') {
				return nil, false
			} else {
				word.WriteByte(c)
			}
		case c == '\'' || c == '"':
			in, quoted = true, c
		case c == ' ':
			if in {
				words = append(words, word.String())
				word.Reset()
				in = false
			}
		case c == '~' && !in && (i+1 == len(command) || command[i+1] == '/' || command[i+1] == ' '):
			in = true
			word.WriteByte(c)
		case c == '=' && in || strings.IndexByte("_./:@%+,-", c) >= 0 || c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z':
			in = true
			word.WriteByte(c)
		default:
			return nil, false
		}
	}
	if in {
		words = append(words, word.String())
	}
	return words, quoted == 0
}

var private = regexp.MustCompile(`(?i)^(\.env.*|\.ssh|\.aws|\.azure|\.gnupg|\.kube|\.docker|\.config|\.claude.*|\.codex|\.netrc|\.npmrc|\.yarnrc.*|\.pypirc|\.pgpass|\.my\.cnf|\.git|\.git-credentials|\.vault-token|\.password-store|\.terraform.*|\..*_history|\..*history|id_.*|keychains|cookies|environ|shadow.*|.*\.(pem|key|p8|p12|pfx|jks|keystore|kdbx?|ppk|ovpn|tfstate.*|tfvars.*|age|gpg|asc|keychain.*)|.*(secret|credential|passw|token|private.?key|api.?key).*)$`)

// library is where macOS and apps keep what is theirs: mail, messages, browser data.
var library = regexp.MustCompile(`(?i)^/Users/[^/]+/Library(/|$)`)

// walksPrivate reports whether a recursive walk from path would descend into $HOME or /.
func (at Where) walksPrivate(path string) bool {
	if path == "~" || path == "/" {
		return true
	}
	if !at.Local {
		return path == "." || path == "./"
	}
	p := path
	if strings.HasPrefix(p, "~/") && at.Home != "" {
		p = at.Home + p[1:]
	} else if !filepath.IsAbs(p) && at.Dir != "" {
		p = filepath.Join(at.Dir, p)
	}
	p = filepath.Clean(p)
	if real, err := filepath.EvalSymlinks(p); err == nil {
		p = real
	}
	home := filepath.Clean(at.Home)
	if real, err := filepath.EvalSymlinks(home); err == nil {
		home = real
	}
	return p == "/" || (home != "" && (p == home || strings.HasPrefix(home, p+string(filepath.Separator))))
}

// check says why a path shouldn't be read without asking.
func (at Where) check(path string, open bool) string {
	if path == "~" || strings.HasPrefix(path, "~/") {
		if !at.Local || at.Home == "" {
			return unclear
		}
		path = at.Home + path[1:]
	}
	if named(path) {
		return secret
	}
	if !at.Local {
		return ""
	}
	if !filepath.IsAbs(path) {
		if at.Dir == "" {
			return unclear
		}
		path = filepath.Join(at.Dir, path)
	}
	real, err := filepath.EvalSymlinks(path)
	if err != nil { // the program will say that it isn't there; unless something on the way is a link
		if named(path) {
			return secret
		}
		if parent, err := filepath.EvalSymlinks(filepath.Dir(path)); err == nil && named(parent) {
			return secret
		}
		return ""
	}
	if named(real) {
		return secret
	}
	if info, err := os.Stat(real); open && (err != nil || !info.Mode().IsRegular()) {
		return unclear
	}
	return ""
}

func named(path string) bool {
	return library.MatchString(path) || slices.ContainsFunc(strings.Split(path, "/"), private.MatchString)
}

// runs are settings with which git starts a program, or reads more settings from elsewhere.
var runs = regexp.MustCompile(`(?i)filter|include|textconv|external|program|command|fsmonitor|hookspath|pager|editor|worktree|bare\s*=\s*t|alias|helper|proxy`)

// calm says that git can look at the repository here without its own settings starting anything. The user's
// settings are theirs; a repository's may have come with a download.
func (at Where) calm() bool {
	if at.Dir == "" {
		return false
	}
	there := func(dir, name string) (fs.FileInfo, bool) {
		info, err := os.Stat(filepath.Join(dir, name))
		return info, err == nil
	}
	for dir := at.Dir; ; dir = filepath.Dir(dir) {
		if info, ok := there(dir, ".git"); ok {
			settings, err := os.ReadFile(filepath.Join(dir, ".git", "config"))
			_, modules := there(dir, ".gitmodules")
			return info.IsDir() && err == nil && !modules && !runs.Match(settings)
		}
		_, head := there(dir, "HEAD")
		if _, objects := there(dir, "objects"); head && objects {
			return false
		}
		if dir == filepath.Dir(dir) {
			return false
		}
	}
}
