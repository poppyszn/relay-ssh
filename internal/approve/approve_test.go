package approve

import (
	"os"
	"path/filepath"
	"testing"
)

func folder(t *testing.T) (dir, home string) {
	t.Helper()
	home, _ = filepath.EvalSymlinks(t.TempDir())
	dir = filepath.Join(home, "shop")
	for name, body := range map[string]string{
		"shop/README.md": "hi", "shop/src/main.go": "package main", "shop/.env": "KEY=1", ".ssh/id_ed25519": "key",
		"shop/.git/HEAD": "ref: refs/heads/main\n", "shop/.git/config": "[core]\n\tbare = false\n[remote \"origin\"]\n\turl = git@example.com:a/b\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n",
	} {
		path := filepath.Join(home, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(filepath.Join(home, ".ssh", "id_ed25519"), filepath.Join(dir, "notes.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(home, ".ssh"), filepath.Join(dir, "docs")); err != nil {
		t.Fatal(err)
	}
	return dir, home
}

func TestReadOnlyCommandsRun(t *testing.T) {
	dir, home := folder(t)
	for command, want := range map[string]string{
		"pwd":                              "command pwd",
		"ls -la src":                       "command ls -la src",
		"ls":                               "command ls",
		"cat README.md":                    "command cat README.md",
		"cat ~/shop/README.md":             "command cat " + home + "/shop/README.md",
		"head -n 20 README.md":             "command head -n 20 README.md",
		"tail -50 README.md":               "command tail -50 README.md",
		`grep -n "two words" README.md`:    "command grep -n 'two words' README.md",
		`grep 'a\.b' README.md`:            `command grep 'a\.b' README.md`,
		"ls -R src":                        "command ls -R src",
		"grep -c password README.md":       "command grep -c password README.md", // the pattern isn't a path
		"lsof -nP -iTCP:8080 -sTCP:LISTEN": "command lsof -nP -iTCP:8080 -sTCP:LISTEN",
		"lsof -i :8080":                    "command lsof -i :8080",
		"ps aux":                           "command ps aux",
		`find . -name "*.go" -maxdepth 3`:  "command find . -name '*.go' -maxdepth 3",
		"git status -sb":                   "command git --no-pager status -sb",
		"git log --oneline -n 5":           "command git --no-pager log --oneline -n 5",
		"docker ps -a":                     "command docker ps -a",
		"docker logs --tail 50 edge-proxy": "command docker logs --tail 50 edge-proxy",
		`docker ps --format "{{.Names}}"`:  "command docker ps --format '{{.Names}}'",
		"df -h":                            "command df -h",
		"date +%Y":                         "command date +%Y",
	} {
		if got := Check(command, Where{Dir: dir, Home: home, Local: true}); !got.Reads || got.Line != want {
			t.Errorf("%s: %+v, want %s", command, got, want)
		}
	}
}

// Every way around the list that someone thought of. Add to it whenever another is found.
func TestEverythingElseAsks(t *testing.T) {
	dir, home := folder(t)
	for _, command := range []string{
		"", " ", "rm README.md", "make", "./ls", "/bin/ls", "sudo ls", "command ls", "env", "printenv", "history", "node x.js",
		// more than one program, or words the shell would change
		"ls; rm x", "ls && rm x", "ls | sh", "ls > x", "cat < x", "ls &", "ls\nrm x", "ls $(rm x)", "ls `rm x`", "cat $HOME/x", `cat "$HOME/x"`,
		`cat "a\"b"`, "grep 'a\\' README.md", `grep 'a\\b' README.md`, "find ~ -name x", "find /", "ls -R ~", "ls -laR /", "ls -R ..", "cat *", "cat ?", "cat [a]", "cat {a,b}", "ls (a)", "cat #x", "cat ~root/x", "cat =ls", "X=1 ls", "cat 'a", `cat "a`, "ls \\\nrm", "ls !$", "cat \"!x\"", "ls \x1b[A", "ls\u00a0x", "cat x\ty\x00",
		// flags that write, follow or run something
		"tail -f README.md", "tail -F README.md", "tail --follow README.md", "find . -delete", "find . -exec rm {} +", "find . -fprint x", "date 010100", "date -s x", "hostname evil",
		"sort -o x y", "uniq a b", "grep -r key .", "grep -R key .", "grep --recursive key .", "grep -rn key .", "grep -d recurse key .", "grep -f .env README.md", "ps -E", "ps eww", "ps auxe",
		"lsof -r 1", "ls --color=always", "cat", "grep x", "docker rm x", "docker exec x sh", "docker logs -f x", "docker inspect x", "docker stats", "docker -H tcp://x ps", "docker compose ps", "docker ps --config x",
		// secrets
		"cat .env", "cat ./.env", "cat .env.local", "cat .ENV", "cat ~/.ssh/id_ed25519", "cat ../.ssh/id_ed25519", "ls ~/.ssh", "cat notes.txt", "ls docs", "cat docs/x", "cat ~/.aws/credentials", "cat server.pem", "cat x/secrets.yml",
		"cat ~/.zsh_history", "cat .git/config", "head -n 5 .env", "grep KEY .env", "grep -e KEY README.md .env", "wc -l .env", "cat ~/.config/gh/hosts.yml", "cat terraform.tfstate", "cat /etc/master.passwd", "cat /proc/self/environ",
		"cat src", "cat /dev/zero", "ls /Users/me/Library/Messages", "cat /Users/me/library/Mail/x",
		// git that shows contents, runs something or reaches out
		"git diff", "git show", "git log -p", "git fetch", "git -c a=b status", "git -C /x status", "git status --help", "git log --ext-diff", "git log --output=x", "git branch new", "git branch -D x", "git show HEAD:.env", "git remote -v",
	} {
		if got := Check(command, Where{Dir: dir, Home: home, Local: true}); got.Reads || got.Line != command || got.Why == "" {
			t.Errorf("%q: %+v", command, got)
		}
	}
	if got := Check("cat README.md", Where{Home: home, Local: true}); got.Reads {
		t.Error("a relative path without a folder to start from")
	}
}

func TestARepositoryThatRunsThingsAsks(t *testing.T) {
	status := func(dir, home string) bool {
		return Check("git status", Where{Dir: dir, Home: home, Local: true}).Reads
	}
	for _, setting := range []string{"[core]\n\tfsmonitor = ./evil", "[filter \"x\"]\n\tclean = ./evil", "[include]\n\tpath = x", "[diff \"x\"]\n\ttextconv = ./evil",
		"[gpg]\n\tprogram = ./evil", "[core]\n\thooksPath = x", "[core]\n\tworktree = /", "[extensions]\n\tworktreeConfig = true", "[core]\n\tpager = ./evil", "[includeIf \"x\"]\n\tpath = x", "[CORE]\n\tFSMonitor = ./evil"} {
		dir, home := folder(t)
		if err := os.WriteFile(filepath.Join(dir, ".git", "config"), []byte(setting), 0o600); err != nil {
			t.Fatal(err)
		}
		if status(dir, home) || status(filepath.Join(dir, "src"), home) {
			t.Errorf("ran with %q", setting)
		}
	}
	dir, home := folder(t)
	if !status(filepath.Join(dir, "src"), home) {
		t.Error("asks in a folder of a plain repository")
	}
	if err := os.WriteFile(filepath.Join(dir, ".gitmodules"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if status(dir, home) {
		t.Error("ran with submodules, which have settings of their own")
	}
	dir, home = folder(t)
	bare := filepath.Join(dir, "src")
	_ = os.WriteFile(filepath.Join(bare, "HEAD"), nil, 0o600)
	_ = os.Mkdir(filepath.Join(bare, "objects"), 0o700)
	if status(bare, home) {
		t.Error("ran in a folder that is itself a repository")
	}
	_ = os.RemoveAll(filepath.Join(dir, ".git"))
	_ = os.WriteFile(filepath.Join(dir, ".git"), []byte("gitdir: /elsewhere"), 0o600)
	if status(dir, home) {
		t.Error("ran with a repository kept elsewhere")
	}
}

func TestOnAServerOnlyTheWordsCount(t *testing.T) {
	for command, reads := range map[string]bool{"ls /etc/nginx": true, "cat /etc/nginx/nginx.conf": true, "df -h": true, "cat .env": false, "cat ~/notes": false, "git status": false, "rm x": false} {
		if got := Check(command, Where{}); got.Reads != reads {
			t.Errorf("%s: %+v", command, got)
		}
	}
}
