package connections

import (
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/paths"
)

func book(t *testing.T) Book { return Book{Paths: paths.New(t.TempDir())} }
func ssh(name string) config.Profile {
	return config.Profile{Name: name, Host: name + ".example", User: "me", Port: 22, Auth: config.AuthAgent}
}
func read(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestSaveEditAndRemove(t *testing.T) {
	b := book(t)
	bastion, err := b.Save("", ssh("bastion"))
	if err != nil {
		t.Fatal(err)
	}
	p := ssh("db")
	p.Jump, p.Folder = bastion.ID, "Prod"
	db, err := b.Save("", p)
	if err != nil {
		t.Fatal(err)
	}
	if got := read(t, b.Paths.GenConfig); !strings.Contains(got, "Host db\n") || !strings.Contains(got, "ProxyJump bastion") {
		t.Errorf("the ssh config doesn't follow:\n%s", got)
	}
	if _, err := os.Stat(b.Paths.SSHConfig); err == nil {
		t.Error("the user's ssh config was touched without Include")
	}

	bastion.Name = "gate"
	if _, err := b.Save(bastion.ID, bastion); err != nil {
		t.Fatal(err)
	}
	if got := read(t, b.Paths.GenConfig); !strings.Contains(got, "ProxyJump gate") {
		t.Error("a renamed jump host was lost")
	}
	if err := b.Remove(bastion.ID); err == nil || !strings.Contains(err.Error(), "db connects through it") {
		t.Errorf("removing a jump host in use: %v", err)
	}
	if err := b.Remove(db.ID); err != nil {
		t.Fatal(err)
	}
	s, err := b.Load()
	if err != nil || len(s.Profiles) != 1 || len(s.Folders) != 1 || s.Folders[0] != "Prod" {
		t.Errorf("after removing: %+v, %v", s, err)
	}
}

func TestARefusedSaveChangesNothing(t *testing.T) {
	b := book(t)
	a, err := b.Save("", ssh("a"))
	if err != nil {
		t.Fatal(err)
	}
	store, gen := read(t, b.Paths.StoreFile), read(t, b.Paths.GenConfig)
	bad := a
	bad.Host = "x\n  ProxyCommand touch /tmp/x"
	for name, err := range map[string]error{
		"bad host":  second(b.Save(a.ID, bad)),
		"same name": second(b.Save("", ssh("a"))),
		"own jump":  second(b.Save(a.ID, func() config.Profile { p := a; p.Jump = a.ID; return p }())),
		"unknown":   second(b.Save("@ffffffffffff", ssh("z"))),
	} {
		if err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	if read(t, b.Paths.StoreFile) != store || read(t, b.Paths.GenConfig) != gen {
		t.Error("a refused change was written")
	}
}
func second(_ config.Profile, err error) error { return err }

func TestStartingFromAnotherFile(t *testing.T) {
	old, b := book(t), book(t)
	if _, err := old.Save("", ssh("a")); err != nil {
		t.Fatal(err)
	}
	before := read(t, old.Paths.StoreFile)
	b.From = old.Paths.StoreFile
	s, err := b.Load()
	if err != nil || len(s.Profiles) != 1 {
		t.Fatalf("started with %+v, %v", s, err)
	}
	if err := b.Remove(s.Profiles[0].ID); err != nil {
		t.Fatal(err)
	}
	if s, err = b.Load(); err != nil || len(s.Profiles) != 0 {
		t.Errorf("a deleted connection came back: %+v, %v", s, err)
	}
	if read(t, old.Paths.StoreFile) != before {
		t.Error("the file it started from was changed")
	}
}

const sample = `# >>> relay-ssh managed block >>>
Include ~/.ssh/relay-ssh.d/config
# <<< relay-ssh managed block <<<
Host bastion
  HostName b.example
  User ops
Host db "db-old"
  HostName=10.0.0.2
  Port 2222
  IdentityFile "~/.ssh/my key"
  ProxyJump bastion
  LocalForward 5433 localhost:5432
Host *.corp
  User corp
Host one.corp
Host github.com
  User git
Host ssm
  ProxyCommand aws ssm start-session
Host lost
  ProxyJump nowhere.example
Host strands
  ProxyJump lost
Match host x
  User nobody
Include other
Host *
  User fallback
  Port 2200
`

func TestReadingAnSSHConfig(t *testing.T) {
	hosts, skipped := ReadSSHConfig(sample, config.Store{Profiles: []config.Profile{ssh("db-old")}})
	var got []string
	for _, h := range hosts {
		got = append(got, fmt.Sprintf("%s %s@%s:%d %s %s %d %v", h.Name, h.User, h.Host, h.Port, h.Key, h.Jump, len(h.Tunnels), h.Saved))
	}
	want := []string{
		"bastion ops@b.example:2200   0 false",
		"db fallback@10.0.0.2:2222 ~/.ssh/my key bastion 1 false",
		"db-old fallback@10.0.0.2:2222 ~/.ssh/my key bastion 1 true",
		"one.corp corp@one.corp:2200   0 false",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("hosts:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	got = nil
	for _, s := range skipped {
		got = append(got, s.Name)
	}
	if strings.Join(got, "|") != "Host *.corp|Match host x|Include other|Host *|github.com|ssm|lost|strands" {
		t.Errorf("skipped %q", got)
	}
}

func TestImportBringsTheJumpHost(t *testing.T) {
	b := book(t)
	if n, err := b.Import(sample, []string{"db", "github.com"}); n != 2 || err != nil {
		t.Fatalf("imported %d, %v", n, err)
	}
	s, err := b.Load()
	if err != nil {
		t.Fatal(err)
	}
	db, _ := s.Find("db")
	if j, ok := s.Find(db.Jump); !ok || j.Name != "bastion" {
		t.Errorf("db jumps through %q", db.Jump)
	}
	if got := read(t, b.Paths.GenConfig); !strings.Contains(got, `IdentityFile "~/.ssh/my key"`) {
		t.Errorf("a key path with a space isn't quoted:\n%s", got)
	}
	if n, err := b.Import(sample, []string{"db"}); n != 0 || err != nil {
		t.Errorf("a second import added %d, %v", n, err)
	}
}
