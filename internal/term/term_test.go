package term

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

const origin = "wails://localhost"

func serve(t *testing.T, resolve func(url.Values) (Command, error)) (*Server, string) {
	t.Helper()
	s, err := NewServer(origin)
	if err != nil {
		t.Fatal(err)
	}
	s.Resolve = resolve
	if os.Getenv("RELAY_TEST_ENGINE") != "" { // make test runs these a second time with the engine
		if err := s.UseEngine(testEngine(t)); err != nil {
			t.Fatal(err)
		}
	}
	h := httptest.NewServer(s.Handler())
	t.Cleanup(func() { s.Close(); h.CloseClientConnections(); h.Close() })
	return s, "ws" + strings.TrimPrefix(h.URL, "http")
}

func dial(t *testing.T, base, path, from string) (*websocket.Conn, int) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	c, res, err := websocket.Dial(ctx, base+path, &websocket.DialOptions{HTTPHeader: http.Header{"Origin": {from}}})
	if err != nil {
		if res == nil {
			t.Fatal(err)
		}
		return nil, res.StatusCode
	}
	c.SetReadLimit(-1)
	t.Cleanup(func() { c.CloseNow() })
	return c, res.StatusCode
}

// page is a stand-in for the terminal page: it gathers output and, unless told not to, acknowledges it.
type page struct {
	t    *testing.T
	c    *websocket.Conn
	out  strings.Builder
	exit *message
	ack  bool
}

func (p *page) read(within time.Duration) bool {
	ctx, cancel := context.WithTimeout(p.t.Context(), within)
	defer cancel()
	typ, data, err := p.c.Read(ctx)
	if err != nil {
		return false
	}
	if typ == websocket.MessageBinary {
		p.out.Write(data)
		if p.ack {
			_ = write(ctx, p.c, message{T: "ack", N: len(data)})
		}
		return true
	}
	var m message
	_ = json.Unmarshal(data, &m)
	if m.T == "exit" || m.T == "failed" {
		p.exit = &m
	}
	return true
}

func (p *page) until(want string) {
	p.t.Helper()
	for !strings.Contains(p.out.String(), want) {
		if !p.read(10 * time.Second) {
			p.t.Fatalf("waiting for %q, got %q", want, p.out.String())
		}
	}
}

func (p *page) finish() message {
	p.t.Helper()
	for p.exit == nil {
		if !p.read(10 * time.Second) {
			p.t.Fatalf("no exit message; output %q", p.out.String())
		}
	}
	return *p.exit
}

func run(t *testing.T, ack bool, c Command) *page {
	t.Helper()
	s, base := serve(t, func(url.Values) (Command, error) { return c, nil })
	conn, _ := dial(t, base, "/pty?cols=100&rows=30&token="+s.Token(), origin)
	return &page{t: t, c: conn, ack: ack}
}

func (p *page) send(keys string) {
	p.t.Helper()
	if err := p.c.Write(p.t.Context(), websocket.MessageBinary, []byte(keys)); err != nil {
		p.t.Fatal(err)
	}
}

func TestSocketsRefuseAWrongTokenOrOrigin(t *testing.T) {
	s, base := serve(t, func(url.Values) (Command, error) { t.Error("a command was resolved"); return Command{}, nil })
	for _, path := range []string{"/pty", "/control"} {
		for name, c := range map[string][2]string{
			"no token":     {"", origin},
			"wrong token":  {strings.Repeat("0", len(s.Token())), origin},
			"other origin": {s.Token(), "http://evil.example"},
			"no origin":    {s.Token(), ""},
		} {
			if _, code := dial(t, base, path+"?token="+c[0], c[1]); code != http.StatusForbidden {
				t.Errorf("%s with %s: status %d, want 403", path, name, code)
			}
		}
	}
}

func TestOutputArrivesWholeThenTheExitCode(t *testing.T) {
	p := run(t, true, Command{Argv: []string{"/bin/sh", "-c", "stty size; seq 1 100000; exit 7"}})
	if m := p.finish(); m.T != "exit" || m.Code != 7 {
		t.Errorf("finished with %+v, want exit 7", m)
	}
	lines := strings.Split(strings.TrimSpace(p.out.String()), "\r\n")
	if lines[0] != "30 100" {
		t.Errorf("window size %q, want 30 100", lines[0])
	}
	if len(lines) != 100001 || lines[100000] != "100000" {
		t.Errorf("got %d lines ending %q", len(lines), lines[len(lines)-1])
	}
}

func TestAProgramThatCannotStartIsReported(t *testing.T) {
	p := run(t, true, Command{Argv: []string{filepath.Join(t.TempDir(), "missing")}})
	if m := p.finish(); m.T != "failed" || m.Error == "" {
		t.Errorf("got %+v, want a failure with a reason", m)
	}
}

func TestAPageThatStopsDrawingPausesTheProgram(t *testing.T) {
	p := run(t, false, Command{Argv: []string{"/usr/bin/yes"}})
	for p.read(500 * time.Millisecond) {
		if p.out.Len() > 2*highWater {
			t.Fatalf("%d bytes were sent without an acknowledgement", p.out.Len())
		}
	}
	if p.out.Len() < highWater {
		t.Errorf("only %d bytes before pausing, want at least %d", p.out.Len(), highWater)
	}
}

func TestClosingThePageHangsUpTheProgram(t *testing.T) {
	gone := filepath.Join(t.TempDir(), "gone")
	p := run(t, true, Command{Argv: []string{"/bin/sh", "-c", `trap 'echo > "` + gone + `"; exit' HUP; echo ready; while :; do sleep 0.05; done`}})
	p.until("ready")
	_ = write(t.Context(), p.c, message{T: "close"})
	p.c.CloseNow()
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		if _, err := os.Stat(gone); err == nil {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the program never heard the hang-up")
		}
	}
}

func TestControlAnswersWithTheSameID(t *testing.T) {
	s, base := serve(t, nil)
	s.Handle = func(kind string, body json.RawMessage) (any, error) {
		if kind == "bad" {
			return nil, fmt.Errorf("no such thing")
		}
		return kind + string(body), nil
	}
	c, _ := dial(t, base, "/control?token="+s.Token(), origin)
	for _, x := range [][2]string{{`{"id":4,"t":"hi","body":5}`, `{"body":"hi5","id":4}`}, {`{"id":5,"t":"bad"}`, `{"error":"no such thing","id":5}`}} {
		_ = c.Write(t.Context(), websocket.MessageText, []byte(x[0]))
		if _, got, err := c.Read(t.Context()); err != nil || string(got) != x[1] {
			t.Errorf("%s answered %s (%v), want %s", x[0], got, err, x[1])
		}
	}
	if !s.Tell("menu", "new-tab") {
		t.Error("Tell found no page")
	}
	if _, got, _ := c.Read(t.Context()); string(got) != `{"event":"menu","value":"new-tab"}` {
		t.Errorf("event arrived as %s", got)
	}
}

// --- shell markers, in real shells with an empty home -----------------------------------------

func shells(t *testing.T) []string {
	var found []string
	for _, s := range []string{"/bin/zsh", "/bin/bash", "/opt/homebrew/bin/bash", "/usr/bin/zsh", "/usr/bin/bash"} {
		if _, err := os.Stat(s); err == nil {
			found = append(found, s)
		}
	}
	if len(found) == 0 {
		t.Skip("no zsh or bash here")
	}
	return found
}

// inOrder fails unless each part is found after the one before it.
func inOrder(t *testing.T, out string, parts ...string) {
	t.Helper()
	rest := out
	for _, p := range parts {
		i := strings.Index(rest, p)
		if i < 0 {
			t.Fatalf("missing %q, in order, in %q", p, out)
		}
		rest = rest[i+len(p):]
	}
}

func openShell(t *testing.T, sh string, keep bool, files map[string]string) (*page, string) {
	t.Helper()
	home, _ := filepath.EvalSymlinks(t.TempDir())
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(home, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("ZDOTDIR", "")
	os.Unsetenv("ZDOTDIR")
	c := Shell(sh, filepath.Join(t.TempDir(), "shell"), keep)
	c.Dir = home
	c.Env = append(c.Env, "HOME="+home, "USER=me", "HISTFILE=", "GIT_CONFIG_NOSYSTEM=1")
	if !c.Integrated {
		t.Fatalf("%s was not integrated", sh)
	}
	return run(t, true, c), home
}

func TestShellsMarkPromptsAndCommands(t *testing.T) {
	for _, sh := range shells(t) {
		t.Run(sh, func(t *testing.T) {
			p, home := openShell(t, sh, false, map[string]string{".zshrc": "MINE=yes\n", ".bashrc": "MINE=yes\n"})
			dir := filepath.Join(home, "bad\x1b]0;name")
			if err := os.Mkdir(dir, 0o700); err != nil {
				t.Fatal(err)
			}
			p.until("\x1b]133;B\a")
			p.send("echo mine=$MINE; false\r")
			p.until("133;D;1;")
			p.until("\x1b]133;A;;~;")
			p.send("cd bad*\r")
			p.until("~/bad]0name;")
			p.send("exit 3\r")
			if m := p.finish(); m.Code != 3 {
				t.Errorf("exit code %d, want 3", m.Code)
			}
			inOrder(t, p.out.String(), "133;A;;~;", "133;B\a", "133;C;echo mine=$MINE; false\a", "mine=yes", "133;D;1;", "133;A;;~;", "133;B\a", "133;C", "133;D;0;")
			if n := strings.Count(p.out.String(), "133;C"); n != 3 {
				t.Errorf("%d commands marked, want 3: %q", n, p.out.String())
			}
		})
	}
}

func TestTheUsersPromptCanStay(t *testing.T) {
	for _, sh := range shells(t) {
		p, _ := openShell(t, sh, true, map[string]string{".zshrc": "PS1='mine> '\n", ".bashrc": "PS1='mine> '\n"})
		p.until("133;B\a")
		inOrder(t, p.out.String(), "133;A;", "mine> ", "133;B\a")
	}
}

func TestZshStartupFilesMayMoveTheirFolder(t *testing.T) {
	if _, err := os.Stat("/bin/zsh"); err != nil {
		t.Skip("no /bin/zsh")
	}
	p, home := openShell(t, "/bin/zsh", false, map[string]string{".zshenv": "ZDOTDIR=$HOME/conf\n"})
	_ = os.Mkdir(filepath.Join(home, "conf"), 0o700)
	p.until("133;B\a")
	p.send("echo \"[$ZDOTDIR][$HISTFILE]\"\r")
	p.until("133;D;0;")
	p.until("[" + home + "/conf]")
	if strings.Contains(p.out.String(), "/shell/.zsh_history") {
		t.Error("history would be written to Relay's own folder")
	}
}

func TestTheRemoteLineTurnsMarksOn(t *testing.T) {
	for _, sh := range shells(t) {
		p := run(t, true, Command{Argv: []string{sh, "-i"}, Env: []string{"HOME=" + t.TempDir(), "PS1=old> ", "ZDOTDIR=/nowhere"}})
		if strings.HasSuffix(sh, "zsh") {
			p.until("\x1b[?2004h") // /etc/zshrc sets its own prompt
		} else {
			p.until("old> ")
		}
		p.send(RemoteLine(false) + "\r")
		p.until("133;B\a")
		p.send("echo $((40+2))x\r")
		p.until("42x")
		inOrder(t, p.out.String(), "133;A;", "133;B\a", "133;C")
	}
}

// Between the marks for a prompt nothing but the shell prints, which is how the page knows it is the shell's.
func TestARemoteShellTellsItsHistoryOnce(t *testing.T) {
	for _, sh := range shells(t) {
		home := t.TempDir()
		for _, f := range []string{".zsh_history", ".bash_history"} {
			if err := os.WriteFile(filepath.Join(home, f), []byte("uptime -p\necho 'caf\u00e9 100%'\n"), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		file := filepath.Join(home, map[bool]string{true: ".zsh_history", false: ".bash_history"}[strings.HasSuffix(sh, "zsh")])
		p := run(t, true, Command{Argv: []string{sh, "-i"}, Env: []string{"HOME=" + home, "PS1=old> ", "ZDOTDIR=/nowhere", "HISTFILE=" + file}})
		if strings.HasSuffix(sh, "zsh") {
			p.until("\x1b[?2004h")
			p.send("fc -R " + file + "; echo $((20+1))r\r") // /etc/zshrc names another file
			p.until("21r")
		} else {
			p.until("old> ")
		}
		p.send(RemoteLine(true) + "\r")
		p.until("133;B\a")
		p.send("echo $((40+2))x\r")
		p.until("42x")
		p.until("133;B\a")
		out := p.out.String()
		inOrder(t, out, "133;A;", "7771;past;", "133;B\a")
		_, told, _ := strings.Cut(out, "\x1b]7771;past;")
		told, _, _ = strings.Cut(told, "\a")
		got, err := base64.StdEncoding.DecodeString(told)
		if err != nil || !strings.Contains(string(got), "uptime -p\necho 'caf\u00e9 100%'\n") {
			t.Errorf("%s: %q %v", sh, got, err)
		}
		if n := strings.Count(out, "7771;past;"); n != 1 {
			t.Errorf("%s: told %d times", sh, n)
		}
	}
}

func TestOtherShellsStartPlain(t *testing.T) {
	c := Shell("/usr/local/bin/fish", t.TempDir(), false)
	if c.Integrated || len(c.Env) != 0 || c.Argv[0] != "/usr/local/bin/fish" {
		t.Errorf("got %+v", c)
	}
}

func TestMarksScriptParses(t *testing.T) {
	for _, sh := range shells(t) {
		cmd := exec.Command(sh, "-n")
		cmd.Stdin = strings.NewReader(string(RemoteScript(true)))
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Errorf("%s: %v %s", sh, err, out)
		}
	}
}

func closes(t *testing.T, s *Server, within time.Duration) {
	t.Helper()
	done := make(chan struct{})
	go func() { s.Close(); close(done) }()
	select {
	case <-done:
	case <-time.After(within):
		t.Fatal("Close is still waiting")
	}
}

// Quitting starts with a message from the page, so the code that closes the server can be running on
// behalf of one of its own sockets.
func TestCloseDoesNotWaitForTheRequestThatAskedForIt(t *testing.T) {
	s, base := serve(t, nil)
	closed := make(chan struct{})
	s.Handle = func(string, json.RawMessage) (any, error) { s.Close(); close(closed); return nil, nil }
	c, _ := dial(t, base, "/control?token="+s.Token(), origin)
	if err := c.Write(t.Context(), websocket.MessageText, []byte(`{"id":1,"t":"quit"}`)); err != nil {
		t.Fatal(err)
	}
	select {
	case <-closed:
	case <-time.After(5 * time.Second):
		t.Fatal("Close waits for the handler that called it")
	}
}

func TestCloseIsPromptWhateverProgramsDo(t *testing.T) {
	for name, script := range map[string]string{
		"ignores the hangup":                    `trap '' HUP TERM; echo up; while :; do sleep 1; done`,
		"a program in front ignores it":         `set -m; sh -c "trap '' HUP TERM; echo up; while :; do sleep 1; done"`,
		"something left behind holds the tty":   `set -m; (trap '' HUP; echo up; sleep 8) & sleep 0.3; exit 0`,
		"is printing more than anyone can take": `trap '' HUP; echo up; yes`,
	} {
		t.Run(name, func(t *testing.T) {
			s, base := serve(t, func(url.Values) (Command, error) { return Command{Argv: []string{"sh", "-c", script}}, nil })
			conn, _ := dial(t, base, "/pty?token="+s.Token(), origin)
			(&page{t: t, c: conn}).until("up")
			closes(t, s, 4*time.Second)
		})
	}
}

func TestTheBranchIsReadWithoutRunningGit(t *testing.T) {
	root := t.TempDir()
	put := func(path, text string) {
		t.Helper()
		path = filepath.Join(root, path)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	put("repo/.git/HEAD", "ref: refs/heads/feat/one\n")
	put("repo/deep/er/x", "")
	put("detached/.git/HEAD", "0123456789abcdef0123456789abcdef01234567\n")
	put("tree/.git", "gitdir: ../repo/.git/worktrees/tree\n")
	put("repo/.git/worktrees/tree/HEAD", "ref: refs/heads/two\n")
	put("new/.git/HEAD", "ref: refs/heads/.invalid\n")
	put("plain/x", "")
	put("bin/git", "#!/bin/sh\necho asked\n")
	if err := os.Chmod(filepath.Join(root, "bin/git"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"zsh", "bash"} {
		sh, err := exec.LookPath(name)
		if err != nil {
			continue
		}
		for dir, want := range map[string]string{"repo": "feat/one", "repo/deep/er": "feat/one", "detached": "0123456", "tree": "two", "new": "asked", "plain": ""} {
			cmd := exec.Command(sh, "-c", string(marks)+"\nprintf '\n'; __relay_branch; printf '[%s]' \"$b\"")
			cmd.Dir = filepath.Join(root, dir)
			cmd.Env = []string{"PATH=" + filepath.Join(root, "bin") + ":/usr/bin:/bin", "HOME=" + root}
			out, err := cmd.Output()
			if err != nil || !strings.HasSuffix(string(out), "["+want+"]") {
				t.Errorf("%s in %s: got %q (%v), want %q", name, dir, out, err, want)
			}
		}
	}
}
