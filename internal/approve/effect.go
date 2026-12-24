package approve

import (
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Effect says in words what a part of a command will do. It helps the person who decides and decides nothing: Check
// alone says what may run without asking. It is read from the command, so it is only said where the command leaves no
// doubt, and what isn't known is said to be unknown.
type Effect struct {
	Text    string `json:"text"`
	Danger  bool   `json:"danger"`          // something is lost, stopped or replaced
	Unknown bool   `json:"unknown"`         // Relay can't tell
	Count   string `json:"count,omitempty"` // a query for how many rows it is about
}

const reads = "Only reads"

var (
	blind  = Effect{Text: "Runs something Relay can't read ahead", Unknown: true}
	sqlish = Effect{Text: "Runs SQL that Relay can't read ahead", Unknown: true}
)

// Effects reads a whole command line. What only reads is left out if anything else is there.
func Effects(command string, at Where) []Effect {
	out := effects(command, at, 0)
	if _, _, ok := Counter(command); !ok || !at.Local {
		for i := range out {
			out[i].Count = ""
		}
	}
	return out
}

func effects(command string, at Where, deep int) []Effect {
	parts, ok := lines(command)
	if !ok || deep > 3 {
		return []Effect{blind}
	}
	var out []Effect
	for i, p := range parts {
		if len(p.words) == 0 && len(p.files) == 0 {
			continue
		}
		var got []Effect
		if len(p.words) > 0 {
			name := filepath.Base(p.words[0])
			if p.piped && slices.Contains([]string{"sh", "bash", "zsh", "python", "python3", "node", "perl", "ruby"}, name) && len(p.words) == 1 || p.piped && name == "sudo" && len(p.words) == 2 && strings.HasSuffix(p.words[1], "sh") {
				if from := parts[i-1].words; len(from) > 0 && (from[0] == "curl" || from[0] == "wget") {
					out = out[:max(0, len(out)-1)]
					got = []Effect{{Text: "Runs a script from the internet, which can do anything", Danger: true}}
				} else {
					got = []Effect{blind}
				}
			} else {
				got = at.does(p.words, deep)
			}
		}
		for _, f := range p.files {
			e := Effect{Text: "Writes " + f.name}
			if f.more {
				e.Text = "Adds to " + f.name
			} else if info, err := os.Stat(at.full(f.name)); at.Local && err == nil && info.Mode().IsRegular() || !at.Local || !plain(f.name) {
				e = Effect{Text: "Replaces what is in " + f.name, Danger: true}
			}
			got = append(got, e)
		}
		out = append(out, got...)
		if slices.ContainsFunc(got, func(e Effect) bool { return e.Text != reads }) || len(p.words) > 0 && p.words[0] == "cd" {
			at.Local = false // what is on the disk by then isn't known now, nor in which folder
		}
	}
	if real := slices.DeleteFunc(slices.Clone(out), func(e Effect) bool { return e.Text == reads }); len(real) > 0 {
		out = real
	}
	var once []Effect
	for _, e := range out {
		if !slices.Contains(once, e) {
			once = append(once, e)
		}
	}
	return once
}

// --- reading the line -------------------------------------------------------------------------------------

type part struct {
	words []string
	files []target // > and >>
	piped bool     // it reads what the one before it prints
}

type target struct {
	name string
	more bool
}

// lines splits what a shell would run one after the other. It gives up on anything that runs more than is written.
func lines(command string) (all []part, ok bool) {
	var cur part
	var word strings.Builder
	in, quoted, redirect := false, byte(0), ""
	end := func() bool {
		if !in {
			return true
		}
		w := word.String()
		word.Reset()
		in = false
		if redirect != "" {
			if w != "/dev/null" {
				cur.files = append(cur.files, target{w, redirect == ">>"})
			}
			redirect = ""
			return true
		}
		cur.words = append(cur.words, w)
		return true
	}
	next := func(piped bool) bool {
		end()
		if redirect != "" {
			return false
		}
		all = append(all, cur)
		cur = part{piped: piped}
		return true
	}
	for i := 0; i < len(command); i++ {
		c := command[i]
		more := i+1 < len(command)
		switch {
		case quoted == '\'':
			if c == '\'' {
				quoted = 0
			} else {
				word.WriteByte(c)
			}
		case c == '`' || c == '$' && more && command[i+1] == '(':
			return nil, false
		case c == '\\' && more:
			i++
			if command[i] != '\n' {
				in = true
				word.WriteByte(command[i])
			}
		case quoted == '"':
			if c == '"' {
				quoted = 0
			} else {
				word.WriteByte(c)
			}
		case c == '\'' || c == '"':
			in, quoted = true, c
		case c == ' ' || c == '\t':
			end()
		case c == '\n' || c == ';':
			if !next(false) {
				return nil, false
			}
		case c == '&' && more && command[i+1] == '&', c == '|' && more && command[i+1] == '|':
			i++
			if !next(false) {
				return nil, false
			}
		case c == '&' && more && command[i+1] == '>': // &> file
		case c == '|' || c == '&':
			if !next(c == '|') {
				return nil, false
			}
		case c == '>':
			if w := word.String(); in && (w == "1" || w == "2") {
				word.Reset()
				in = false
			}
			end()
			if more && command[i+1] == '&' { // 2>&1
				for i++; i+1 < len(command) && command[i+1] >= '0' && command[i+1] <= '9'; i++ {
				}
				continue
			}
			if redirect = ">"; more && command[i+1] == '>' {
				redirect = ">>"
				i++
			}
		case c == '<':
			if more && (command[i+1] == '<' || command[i+1] == '(') {
				return nil, false
			}
			end()
			for i+1 < len(command) && command[i+1] == ' ' {
				i++
			}
			for i+1 < len(command) && !strings.ContainsRune(" ;|&\n", rune(command[i+1])) {
				i++
			}
		case c == '(' || c == ')' || c == '{' && !in || c == '#' && !in:
			return nil, false
		default:
			in = true
			word.WriteByte(c)
		}
	}
	if quoted != 0 || !next(false) {
		return nil, false
	}
	for _, p := range all {
		if len(p.words) > 0 && slices.Contains([]string{"for", "while", "until", "if", "case", "do", "then", "else", "function", "select", "eval", "source", ".", "!", "[["}, p.words[0]) {
			return nil, false
		}
	}
	return all, true
}

// plain says that a shell takes a word as it is.
func plain(w string) bool { return !strings.ContainsAny(w, "$*?[{~") }

func (at Where) full(path string) string {
	if path == "~" || strings.HasPrefix(path, "~/") {
		return filepath.Join(at.Home, path[1:])
	}
	if filepath.IsAbs(path) {
		return path
	}
	return filepath.Join(at.Dir, path)
}

// --- what programs do ---------------------------------------------------------------------------------------

var (
	given  = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)
	loaded = regexp.MustCompile(`^(PATH|LD_|DYLD_|GIT_|BASH_ENV|ENV|\w*PAGER|\w*EDITOR|NODE_OPTIONS|PYTHON|PERL|RUBY)`) // these choose what runs
)

func one(text string) []Effect { return []Effect{{Text: text}} }
func bad(text string) []Effect { return []Effect{{Text: text, Danger: true}} }

// options parts the words with a dash from the others. An option in takes has a value after it.
func options(args []string, takes ...string) (opts, rest []string) {
	for i := 0; i < len(args); i++ {
		switch a := args[i]; {
		case a == "--":
			return opts, append(rest, args[i+1:]...)
		case slices.Contains(takes, a):
			opts = append(opts, a)
			i++
		case len(a) > 1 && a[0] == '-':
			opts = append(opts, a)
		default:
			rest = append(rest, a)
		}
	}
	return
}

// has finds a letter among joined short options, or a whole long one.
func has(opts []string, letters string, long ...string) bool {
	return slices.ContainsFunc(opts, func(o string) bool {
		if strings.HasPrefix(o, "--") {
			name, _, _ := strings.Cut(o, "=")
			return slices.Contains(long, name)
		}
		return letters != "" && strings.ContainsAny(o[1:], letters)
	})
}

func (at Where) does(words []string, deep int) []Effect {
	strange := false
	for len(words) > 0 && given.MatchString(words[0]) {
		strange = strange || loaded.MatchString(words[0])
		words = words[1:]
	}
	if len(words) == 0 {
		return one(reads)
	}
	if strange {
		return []Effect{blind}
	}
	name, args := filepath.Base(words[0]), words[1:]
	line := make([]string, len(words))
	for i, w := range words {
		line[i] = quote(w)
	}
	if Check(strings.Join(line, " "), Where{Home: at.Home}).Reads {
		return one(reads)
	}
	opts, rest := options(args)
	list := strings.Join(rest, ", ")
	switch name {
	case "sudo", "doas":
		for len(args) > 0 && strings.HasPrefix(args[0], "-") {
			if slices.Contains([]string{"-u", "-g", "-h", "-p"}, args[0]) && len(args) > 1 {
				args = args[1:]
			}
			args = args[1:]
		}
		if len(args) == 0 {
			return []Effect{{Text: "Opens a shell as administrator", Unknown: true}}
		}
		out := at.does(args, deep)
		for i := range out {
			out[i].Text += ", as administrator"
		}
		return out
	case "command", "nohup", "time", "env", "exec":
		if len(args) > 0 && args[0][0] != '-' {
			return at.does(args, deep)
		}
	case "sh", "bash", "zsh":
		if len(args) == 2 && strings.HasSuffix(args[0], "c") && args[0][0] == '-' {
			return effects(args[1], at, deep+1)
		}
	case "ssh":
		_, rest = options(args, "-p", "-i", "-l", "-o", "-J", "-F", "-L", "-R", "-D")
		if len(rest) > 1 {
			return within("On "+rest[0], effects(strings.Join(rest[1:], " "), Where{}, deep+1))
		}
	case "echo", "printf", "true", "false", "test", "[", "cd", "sleep", "less", "more", "man", "diff", "sort", "uniq", "cut", "tr", "jq", "nl", "env ", "dig", "ping", "cat", "ls", "grep", "head", "tail", "find", "pwd", "wc", "ps", "df", "du":
		if name == "find" {
			if slices.Contains(args, "-delete") || slices.Contains(args, "-exec") && slices.Contains(args, "rm") {
				where := "."
				if len(args) > 0 && args[0][0] != '-' {
					where = args[0]
				}
				return bad("Deletes every file that find matches in " + where)
			}
			if slices.ContainsFunc(args, func(a string) bool {
				return strings.HasPrefix(a, "-exec") || strings.HasPrefix(a, "-ok") || strings.HasPrefix(a, "-f")
			}) {
				return []Effect{blind}
			}
		}
		if name == "sort" && has(opts, "o", "--output") {
			break
		}
		return one(reads)
	case "export", "unset", "alias":
		return one("Changes the settings of this shell")
	case "xargs":
		if slices.Contains(args, "rm") {
			return bad("Deletes every file it is given")
		}
		return []Effect{blind}
	case "sed":
		if slices.ContainsFunc(opts, func(o string) bool { return strings.HasPrefix(o, "-i") || strings.HasPrefix(o, "--in-place") }) {
			return bad("Changes files in place")
		}
	case "dd":
		for _, a := range args {
			if to, ok := strings.CutPrefix(a, "of="); ok {
				return bad("Overwrites " + to)
			}
		}
	case "rm", "unlink", "rmdir", "trash", "shred":
		if len(rest) > 0 {
			rest = slices.DeleteFunc(rest, func(p string) bool { return p == "" })
			return at.removes(rest, has(opts, "rR", "--recursive"))
		}
	case "mv", "cp":
		if len(rest) == 2 && plain(rest[1]) && !has(opts, "t", "--target-directory") {
			verb := map[string]string{"mv": "Moves ", "cp": "Copies "}[name]
			text := verb + rest[0] + " to " + rest[1]
			to := at.full(rest[1])
			if info, err := os.Stat(to); err == nil && info.IsDir() {
				to = filepath.Join(to, filepath.Base(rest[0]))
			}
			if info, err := os.Stat(to); at.Local && err == nil && info.Mode().IsRegular() && !has(opts, "n", "--no-clobber") {
				return bad(text + ", replacing what is there")
			} else if !at.Local {
				return one(text + ", replacing any file that is there")
			}
			return one(text)
		}
		if len(rest) > 2 {
			return one(map[string]string{"mv": "Moves ", "cp": "Copies "}[name] + strings.Join(rest[:len(rest)-1], ", ") + " to " + rest[len(rest)-1])
		}
	case "mkdir":
		return one("Creates the folder " + list)
	case "touch":
		return one("Creates " + list + ", or marks it as changed now")
	case "tee":
		if has(opts, "a", "--append") {
			return one("Adds to " + list)
		}
		return bad("Replaces what is in " + list)
	case "chmod", "chown", "chgrp":
		if len(rest) > 1 {
			text := "Changes who can use " + strings.Join(rest[1:], ", ")
			if has(opts, "R", "--recursive") {
				return bad(text + " and everything in it")
			}
			return one(text)
		}
	case "kill":
		_, rest = options(args, "-s")
		return bad("Stops process " + strings.Join(rest, ", "))
	case "pkill", "killall":
		return bad("Stops every process that matches " + list)
	case "reboot":
		return bad("Restarts the machine")
	case "shutdown", "halt", "poweroff":
		if has(opts, "r") {
			return bad("Restarts the machine")
		}
		return bad("Turns the machine off")
	case "systemctl", "service":
		if name == "service" && len(rest) == 2 {
			rest[0], rest[1] = rest[1], rest[0]
		}
		if len(rest) > 0 {
			what := strings.Join(rest[1:], ", ")
			switch rest[0] {
			case "stop", "kill", "disable", "mask":
				if rest[0] == "disable" {
					return bad("Keeps " + what + " from starting by itself")
				}
				return bad("Stops " + what)
			case "start", "restart", "reload":
				return one(strings.ToUpper(rest[0][:1]) + rest[0][1:] + "s " + what)
			case "enable":
				return one("Makes " + what + " start by itself")
			case "status", "list-units", "show", "is-active", "cat":
				return one(reads)
			}
		}
	case "git":
		return gits(args)
	case "docker", "podman":
		return at.dockers(args, deep)
	case "kubectl":
		return kube(args)
	case "terraform", "tofu":
		if len(rest) > 0 {
			switch auto := has(opts, "") || slices.Contains(opts, "-auto-approve"); rest[0] {
			case "destroy":
				return bad("Deletes everything this Terraform project made")
			case "apply":
				if slices.Contains(opts, "-destroy") {
					return bad("Deletes everything this Terraform project made")
				}
				if auto {
					return bad("Changes real infrastructure, without showing the plan first")
				}
				return one("Changes real infrastructure, after it shows the plan and asks")
			case "plan", "show", "output", "validate", "version":
				return one(reads)
			}
		}
	case "aws":
		return awses(args)
	case "psql", "mysql", "mariadb", "sqlite3":
		return sqls(name, args, database(name, args))
	case "npm", "pnpm", "yarn", "brew", "pip", "pip3", "apt", "apt-get", "dnf", "yum", "apk", "cargo", "gem":
		if len(rest) > 0 {
			what := strings.Join(rest[1:], ", ")
			switch rest[0] {
			case "install", "i", "add", "ci":
				if what == "" {
					what = "what this project needs"
				}
				return one("Installs " + what + ", whose own scripts can run")
			case "uninstall", "remove", "rm", "purge", "autoremove":
				if what == "" {
					what = "packages nothing needs"
				}
				return bad("Removes " + what)
			case "publish":
				return bad("Publishes this package for everyone")
			case "run", "test", "start", "build", "exec":
				return own(strings.Join(append([]string{name}, rest...), " "))
			}
		}
	case "make", "just", "task", "npx", "bunx":
		return own(strings.Join(append([]string{name}, rest...), " "))
	case "curl":
		opts, _ = options(args)
		if !has(opts, "XdFTo", "--request", "--data", "--data-raw", "--data-binary", "--json", "--form", "--upload-file", "--output") && !has(opts, "OK", "--remote-name", "--config") {
			return one("Reads from the internet")
		}
		if slices.Contains(args, "DELETE") {
			return bad("Asks a server to delete something")
		}
		return []Effect{{Text: "Sends or saves something with curl", Unknown: true}}
	}
	return []Effect{{Text: "Runs " + name + ", which Relay doesn't know", Unknown: true}}
}

func own(what string) []Effect {
	return []Effect{{Text: "Runs this project's own “" + what + "”, which can do anything", Unknown: true}}
}

func within(place string, all []Effect) []Effect {
	for i := range all {
		if all[i].Text != reads {
			all[i].Text = place + ": " + all[i].Text
		}
	}
	return all
}

// removes counts what will be gone, for as long as that takes no time.
func (at Where) removes(paths []string, deep bool) []Effect {
	text := "Deletes " + strings.Join(paths, ", ")
	for _, p := range paths {
		if i := strings.IndexByte(p, '$'); i >= 0 {
			name := regexp.MustCompile(`^\$\{?\w*\}?`).FindString(p[i:])
			return bad(text + with(deep, len(paths)) + ", whatever " + name + " stands for")
		}
	}
	if len(paths) == 1 && !plain(paths[0]) && paths[0][0] != '~' {
		return bad("Deletes everything that matches " + paths[0])
	}
	if !at.Local || at.Dir == "" || slices.ContainsFunc(paths, func(p string) bool {
		return strings.ContainsAny(p, "*?[{") || p[0] == '~' && p != "~" && !strings.HasPrefix(p, "~/")
	}) {
		return bad(text + with(deep, len(paths)))
	}
	files, size, folders, there := 0, int64(0), false, 0
	end := time.Now().Add(150 * time.Millisecond)
	for _, p := range paths {
		info, err := os.Lstat(at.full(p))
		if err != nil {
			continue
		}
		there++
		if !info.IsDir() {
			files, size = files+1, size+info.Size()
			continue
		}
		folders = true
		if filepath.Clean(at.full(p)) == "/" || time.Now().After(end) {
			return bad(text + with(deep, len(paths)))
		}
		late := filepath.WalkDir(at.full(p), func(_ string, d fs.DirEntry, err error) error {
			if time.Now().After(end) {
				return fs.SkipAll
			}
			if err != nil || d.IsDir() {
				return nil
			}
			files++
			if i, err := d.Info(); err == nil {
				size += i.Size()
			}
			return nil
		})
		if late != nil || time.Now().After(end) { // half a count would mislead
			return bad(text + with(deep, len(paths)) + ": too many files to count quickly")
		}
	}
	if there == 0 {
		if len(paths) > 1 {
			return one(text + ", which aren't there")
		}
		return one(text + ", which isn't there")
	}
	if !folders {
		return bad(text)
	}
	return bad(fmt.Sprintf("%s%s: %s, %s", text, with(deep, len(paths)), number(files, "file"), bytes(size)))
}

func with(deep bool, n int) string {
	if !deep {
		return ""
	}
	if n > 1 {
		return " and everything in them"
	}
	return " and everything in it"
}

func number(n int, of string) string {
	s := fmt.Sprint(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	if n != 1 {
		of += "s"
	}
	return s + " " + of
}

func bytes(n int64) string {
	switch {
	case n < 1000:
		return fmt.Sprintf("%d bytes", n)
	case n < 1e6:
		return fmt.Sprintf("%.0f KB", float64(n)/1e3)
	case n < 1e9:
		return fmt.Sprintf("%.0f MB", float64(n)/1e6)
	}
	return fmt.Sprintf("%.1f GB", float64(n)/1e9)
}

func gits(args []string) []Effect {
	for len(args) > 1 && (args[0] == "-C" || args[0] == "-c") {
		if args[0] == "-c" { // a setting can start a program
			return []Effect{blind}
		}
		args = args[2:]
	}
	if len(args) == 0 {
		return one(reads)
	}
	opts, rest := options(args[1:], "-m", "-b", "-c", "-B")
	to := strings.Join(rest, " ")
	switch args[0] {
	case "push":
		if has(opts, "f", "--force", "--force-with-lease", "--mirror") {
			if to != "" {
				to = " (" + to + ")"
			}
			return bad("Overwrites the remote's history with yours" + to)
		}
		if has(opts, "d", "--delete") || strings.Contains(" "+to, " :") {
			return bad("Deletes a branch or tag on the remote")
		}
		if strings.Contains(" "+to, " +") {
			return bad("Overwrites the remote's history with yours (" + to + ")")
		}
		return one("Sends commits to the remote")
	case "reset":
		if has(opts, "", "--hard") {
			if to == "" {
				return bad("Throws away changes that aren't committed")
			}
			return bad("Throws away changes that aren't committed, and moves to " + to)
		}
		return one("Unmarks changes, or moves the branch. Files stay as they are")
	case "clean":
		if has(opts, "n", "--dry-run") {
			return one(reads)
		}
		return bad("Deletes files Git doesn't track")
	case "restore":
		if has(opts, "S", "--staged") && !has(opts, "W", "--worktree") {
			return one("Unmarks changes. Files stay as they are")
		}
		return bad("Throws away changes in " + to)
	case "checkout", "switch":
		if has(opts, "f", "--force", "--discard-changes") || slices.Contains(args, "--") || slices.Contains(rest, ".") {
			return bad("Throws away changes that aren't committed")
		}
		return one("Goes to another branch or commit")
	case "branch", "tag":
		if has(opts, "Dd", "--delete") {
			also := ""
			if has(opts, "D") {
				also = ", also if it isn't merged"
			}
			return bad("Deletes the " + args[0] + " " + to + also)
		}
		if to == "" {
			return one(reads)
		}
		return one("Creates the " + args[0] + " " + to)
	case "stash":
		if to == "drop" || to == "clear" || strings.HasPrefix(to, "drop ") {
			return bad("Deletes stashed changes")
		}
		return one("Puts changes aside, or brings them back")
	case "add":
		return one("Marks changes for the next commit")
	case "commit":
		if has(opts, "", "--amend") {
			return bad("Replaces the last commit")
		}
		return one("Makes a commit")
	case "pull", "merge":
		return one("Brings in commits from another branch")
	case "fetch":
		return one("Gets commits from the remote. Files stay as they are")
	case "rebase", "filter-branch", "filter-repo":
		return bad("Rewrites commits")
	case "clone", "init":
		return one("Creates a repository")
	case "status", "log", "diff", "show", "blame", "remote", "rev-parse", "ls-files", "describe":
		if args[0] != "remote" || len(rest) == 0 {
			return one(reads)
		}
	}
	return []Effect{{Text: "Runs git " + args[0] + ", which Relay doesn't know", Unknown: true}}
}

func (at Where) dockers(args []string, deep int) []Effect {
	takes := []string{"-p", "--project-name", "--filter", "--name", "-e", "-v", "--network"}
	if slices.Contains(args, "compose") { // elsewhere -f is force
		takes = append(takes, "-f", "--file")
	}
	opts, rest := options(args, takes...)
	if len(rest) == 0 {
		return one(reads)
	}
	verb, what := rest[0], strings.Join(rest[1:], ", ")
	plural := func(s string) string {
		if len(rest) > 2 {
			return s + "s "
		}
		return s + " "
	}
	switch verb {
	case "ps", "images", "logs", "inspect", "stats", "top", "version", "info", "port", "events":
		return one(reads)
	case "rm":
		return bad("Deletes the " + plural("container") + what)
	case "rmi":
		return bad("Deletes the " + plural("image") + what)
	case "stop", "kill", "pause":
		return bad("Stops the " + plural("container") + what)
	case "start", "restart", "unpause":
		return one(map[string]string{"start": "Starts", "restart": "Restarts", "unpause": "Starts"}[verb] + " the " + plural("container") + what)
	case "exec":
		// Its own options end where the container's name begins.
		_, in := options(args[slices.Index(args, "exec")+1:], "-e", "-u", "--user", "-w", "--workdir", "--env")
		for i, a := range args {
			if len(in) > 0 && a == in[0] && i+1 < len(args) {
				if len(args[i+1:]) == 1 && strings.HasSuffix(args[i+1], "sh") {
					break
				}
				return within("In the container "+a, Where{}.does(args[i+1:], deep+1))
			}
		}
		return []Effect{{Text: "Opens a program in a container", Unknown: true}}
	case "system", "volume", "image", "container", "network", "builder":
		if len(rest) < 2 {
			break
		}
		switch rest[1] {
		case "ls", "list", "inspect", "df":
			return one(reads)
		case "prune":
			if verb == "system" {
				return bad("Deletes everything Docker isn't using")
			}
			return bad("Deletes every " + verb + " that isn't in use")
		case "rm":
			text := "Deletes the " + verb + " " + strings.Join(rest[2:], ", ")
			if verb == "volume" {
				text += " and the data in it"
			}
			return bad(text)
		}
	case "compose":
		if len(rest) < 2 {
			break
		}
		// options took -v for one with a value, so it is looked for by itself.
		data := slices.Contains(args, "-v") || has(opts, "", "--volumes")
		switch rest[1] {
		case "ps", "logs", "config", "images", "top", "ls":
			return one(reads)
		case "down", "stop", "kill", "rm":
			if data && rest[1] != "stop" {
				return bad("Stops this project's containers and deletes their data")
			}
			return bad("Stops this project's containers")
		case "up", "start", "restart":
			return one("Starts this project's containers, and replaces those that changed")
		case "pull", "build":
			return one("Gets or builds this project's images")
		}
	case "pull", "build":
		return one("Gets or builds an image")
	case "push":
		return one("Publishes the image " + what)
	case "run":
		return []Effect{{Text: "Starts a new container", Unknown: true}}
	}
	return []Effect{{Text: "Runs docker " + verb + ", which Relay doesn't know", Unknown: true}}
}

func kube(args []string) []Effect {
	opts, rest := options(args, "-n", "--namespace", "--context", "-f", "--filename", "-l", "--selector", "-c", "--container", "-o", "--output")
	if len(rest) == 0 {
		return one(reads)
	}
	file := ""
	for i, a := range args {
		if (a == "-f" || a == "--filename") && i+1 < len(args) {
			file = args[i+1]
		}
	}
	what, cluster := strings.Join(rest[1:], " "), "the cluster"
	for i, a := range args {
		if a == "--context" && i+1 < len(args) {
			cluster += " " + args[i+1]
		} else if to, ok := strings.CutPrefix(a, "--context="); ok {
			cluster += " " + to
		}
	}
	switch rest[0] {
	case "get", "describe", "logs", "top", "explain", "version", "cluster-info", "diff", "api-resources":
		return one(reads)
	case "delete":
		if file != "" {
			what = "what " + file + " describes"
		} else if has(opts, "", "--all") {
			what = "every " + what
		}
		return bad("Deletes " + what + " in " + cluster)
	case "apply", "replace", "create":
		if file != "" {
			return one("Changes " + cluster + " to match " + file)
		}
		return one("Creates " + what + " in " + cluster)
	case "scale":
		return bad("Changes how many copies of " + what + " run in " + cluster)
	case "drain", "cordon":
		return bad("Takes the node " + what + " out of use")
	case "rollout":
		if len(rest) > 1 && rest[1] == "restart" {
			return one("Restarts " + strings.Join(rest[2:], " ") + " in " + cluster)
		}
		if len(rest) > 1 && rest[1] == "undo" {
			return bad("Goes back to the version before of " + strings.Join(rest[2:], " "))
		}
	}
	return []Effect{{Text: "Runs kubectl " + rest[0] + ", which Relay doesn't know", Unknown: true}}
}

func awses(args []string) []Effect {
	for len(args) > 1 && strings.HasPrefix(args[0], "--") {
		args = args[2:]
	}
	if len(args) < 2 {
		return []Effect{blind}
	}
	service, verb := args[0], args[1]
	opts, rest := options(args[2:])
	what := service + " " + verb
	start := func(all ...string) bool {
		return slices.ContainsFunc(all, func(p string) bool { return strings.HasPrefix(verb, p) })
	}
	if service == "s3" {
		switch verb {
		case "ls":
			return one(reads)
		case "rm":
			return bad("Deletes " + strings.Join(rest, ", ") + with(has(opts, "", "--recursive"), 1))
		case "rb":
			return bad("Deletes the bucket " + strings.Join(rest, ", "))
		case "cp", "mv", "sync":
			if has(opts, "", "--delete") {
				return bad("Makes the target the same as the source, and deletes the rest there")
			}
			return one("Copies or moves files to or from S3")
		}
	}
	switch {
	case start("describe-", "list-", "get-", "head-", "ls", "batch-get", "filter-", "wait"):
		return one(reads)
	case start("delete", "terminate", "remove", "deregister", "purge", "revoke", "detach", "stop", "disable", "release"):
		if start("stop", "disable") {
			return bad("Stops something in AWS: " + what)
		}
		return bad("Deletes something in AWS: " + what)
	case start("create", "put", "update", "modify", "start", "run", "attach", "authorize", "tag", "reboot", "set", "register", "enable", "send"):
		return one("Changes something in AWS: " + what)
	}
	return []Effect{{Text: "Runs aws " + what + ", which Relay doesn't know", Unknown: true}}
}

// --- SQL --------------------------------------------------------------------------------------------------------

var (
	sqlName  = `("?[\w.$]+"?)`
	sqlWord  = regexp.MustCompile(`(?i)\b(insert|update|delete|drop|truncate|alter|create|grant|revoke|copy|call|do|into|merge|set|vacuum|refresh)\b`)
	deletes  = regexp.MustCompile(`(?is)^delete\s+from\s+(?:only\s+)?` + sqlName + `(?:\s+(?:as\s+)?\w+)?(?:\s+where\s+(.+))?$`)
	updates  = regexp.MustCompile(`(?is)^update\s+(?:only\s+)?` + sqlName + `\s+(?:(?:as\s+)?\w+\s+)?set\s+(.+)$`)
	drops    = regexp.MustCompile(`(?is)^drop\s+(table|database|schema|view|index|materialized\s+view|column|role|user)\s+(?:concurrently\s+)?(?:if\s+exists\s+)?([\w.$", ]+?)(?:\s+(?:cascade|restrict))?$`)
	empties  = regexp.MustCompile(`(?is)^truncate\s+(?:table\s+)?(?:only\s+)?([\w.$", ]+?)(?:\s+(?:cascade|restrict|restart\s+identity|continue\s+identity))*$`)
	inserts  = regexp.MustCompile(`(?is)^insert\s+into\s+` + sqlName)
	alters   = regexp.MustCompile(`(?is)^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?` + sqlName + `\s+(.*)$`)
	selects  = regexp.MustCompile(`(?is)^(select|show|explain|table|\\d\S*|\\l|\\conninfo)\b`)
	calls    = regexp.MustCompile(`(?i)\b([a-z_]\w*)\s*\(`)
	harmless = []string{"count", "sum", "min", "max", "avg", "now", "coalesce", "lower", "upper", "length", "round", "in", "exists", "date_trunc", "extract", "values", "and", "or", "not", "any", "all", "over", "cast", "row_number", "rank", "concat", "substring", "version", "pg_size_pretty", "pg_total_relation_size", "pg_database_size", "array_agg", "string_agg", "json_agg", "date", "from", "where", "select", "as", "on", "abs", "nullif", "greatest", "least", "varchar", "numeric", "decimal", "char"}
)

// database says where SQL goes, from the options. A password is never repeated.
func database(name string, args []string) string {
	host, base := "", ""
	takes := []string{"-c", "-p", "-U", "-v", "-P", "-F", "-R", "-o", "-L", "-T", "--username", "--port", "--command"}
	if name != "psql" {
		takes = []string{"-e", "-u", "-P", "--execute", "--user", "--port"}
	}
	for i := 0; i < len(args); i++ {
		a, value := args[i], ""
		if i+1 < len(args) {
			value = args[i+1]
		}
		long, set, joined := strings.Cut(a, "=")
		switch {
		case a == "-h" || a == "--host":
			host, i = value, i+1
		case a == "-d" && name == "psql" || a == "-D" || a == "--dbname" || a == "--database":
			base, i = value, i+1
		case joined && long == "--host":
			host = set
		case joined && (long == "--dbname" || long == "--database"):
			base = set
		case strings.HasPrefix(a, "-h") && len(a) > 2 && a[1] == 'h':
			host = a[2:]
		case slices.Contains(takes, a):
			i++
		case a != "" && a[0] != '-' && base == "":
			base = a
		}
	}
	if u, err := url.Parse(base); err == nil && u.Host != "" {
		host, base = u.Hostname(), strings.Trim(u.Path, "/")
	}
	if strings.ContainsAny(host+base, "$=@:") || host == "" && base == "" {
		return ", in the database it connects to"
	}
	out := ""
	if base != "" {
		out = ", in the database " + base
	}
	if host != "" {
		out += ", on " + host
	}
	return out
}

// sqls reads the SQL in a command's options. where is said after each effect.
func sqls(name string, args []string, where string) []Effect {
	var said []string
	for i := 0; i < len(args); i++ {
		a := args[i]
		switch {
		case (a == "-c" || a == "--command" || name != "psql" && (a == "-e" || a == "--execute")) && i+1 < len(args):
			said = append(said, args[i+1])
			i++
		case strings.HasPrefix(a, "--command="):
			said = append(said, a[len("--command="):])
		case a == "-f" || a == "--file" || strings.HasPrefix(a, "--file="):
			return []Effect{sqlish}
		case (a == "-l" || a == "--list" || a == "--version") && name == "psql":
			return one(reads)
		}
	}
	if len(said) == 0 {
		return []Effect{sqlish}
	}
	var out []Effect
	for _, text := range said {
		statements, ok := sqlSplit(text)
		if !ok {
			return []Effect{sqlish}
		}
		for _, q := range statements {
			e := sqlDoes(q)
			if e.Danger && name == "psql" && len(said) == 1 && len(statements) == 1 {
				e.Count = counting(q)
			}
			if e.Text != reads {
				e.Text += where
			}
			out = append(out, e)
		}
	}
	if real := slices.DeleteFunc(slices.Clone(out), func(e Effect) bool { return e.Text == reads }); len(real) > 0 {
		return real
	}
	return out
}

// sqlSplit parts statements at semicolons that aren't in quotes. Comments and dollar quotes make it give up.
func sqlSplit(text string) (out []string, ok bool) {
	if strings.Contains(text, "--") || strings.Contains(text, "/*") || strings.Contains(text, "$$") {
		return nil, false
	}
	from, quoted := 0, byte(0)
	for i := 0; i <= len(text); i++ {
		if i == len(text) || quoted == 0 && text[i] == ';' {
			if s := strings.Join(strings.Fields(text[from:i]), " "); s != "" {
				out = append(out, s)
			}
			from = i + 1
			continue
		}
		if c := text[i]; quoted != 0 && c == quoted {
			quoted = 0
		} else if quoted == 0 && (c == '\'' || c == '"') {
			quoted = c
		}
	}
	return out, quoted == 0 && len(out) > 0
}

var sqlText = regexp.MustCompile(`'[^']*'`)

func sqlDoes(q string) Effect {
	bare := sqlText.ReplaceAllString(q, "''") // words in a text are no commands
	if m := deletes.FindStringSubmatch(q); m != nil {
		if m[2] != "" {
			return Effect{Text: "Deletes rows from " + m[1] + " where " + m[2], Danger: true}
		}
		if !regexp.MustCompile(`(?i)\busing\b|\breturning\b`).MatchString(bare) {
			return Effect{Text: "Deletes every row in " + m[1], Danger: true}
		}
	}
	if m := updates.FindStringSubmatch(q); m != nil {
		if at := outer(q, "where"); at >= 0 {
			return Effect{Text: "Changes rows in " + m[1] + " where " + strings.TrimSpace(q[at+len("where"):]), Danger: true}
		}
		if outer(q, "from") < 0 {
			return Effect{Text: "Changes every row in " + m[1], Danger: true}
		}
	}
	if m := drops.FindStringSubmatch(q); m != nil {
		return Effect{Text: "Deletes the " + strings.ToLower(m[1]) + " " + m[2], Danger: true}
	}
	if m := empties.FindStringSubmatch(q); m != nil {
		return Effect{Text: "Deletes every row in " + m[1], Danger: true}
	}
	if m := inserts.FindStringSubmatch(q); m != nil {
		return Effect{Text: "Adds rows to " + m[1]}
	}
	if m := alters.FindStringSubmatch(q); m != nil {
		return Effect{Text: "Changes the table " + m[1] + ": " + m[2], Danger: strings.Contains(strings.ToLower(m[2]), "drop")}
	}
	if selects.MatchString(q) && !sqlWord.MatchString(bare) && !slices.ContainsFunc(calls.FindAllStringSubmatch(bare, -1), func(m []string) bool { return !slices.Contains(harmless, strings.ToLower(m[1])) }) {
		return Effect{Text: reads}
	}
	return sqlish
}
