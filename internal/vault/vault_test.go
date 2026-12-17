package vault

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"filippo.io/age"
)

const master = "correct horse battery"

type fakeTimer struct {
	at      time.Time
	run     func()
	stopped bool
}

func (t *fakeTimer) Stop() bool                 { was := !t.stopped; t.stopped = true; return was }
func (t *fakeTimer) Reset(d time.Duration) bool { panic("not used") }

type fakeClock struct {
	now    time.Time
	timers []*fakeTimer
}

func (c *fakeClock) Now() time.Time { return c.now }
func (c *fakeClock) AfterFunc(d time.Duration, f func()) Timer {
	t := &fakeTimer{at: c.now.Add(d), run: f}
	c.timers = append(c.timers, t)
	return t
}
func (c *fakeClock) pass(d time.Duration) {
	c.now = c.now.Add(d)
	for _, t := range c.timers {
		if !t.stopped && !t.at.After(c.now) {
			t.stopped = true
			t.run()
		}
	}
}

func open(t *testing.T, opts ...Option) (*Vault, *fakeClock) {
	t.Helper()
	clock := &fakeClock{now: time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)}
	v := New(filepath.Join(t.TempDir(), "deep", "vault.age"), append([]Option{WithClock(clock), WithWork(8)}, opts...)...)
	if err := v.Create(master); err != nil {
		t.Fatal(err)
	}
	return v, clock
}

func sshEntry(name string, targets ...string) Entry {
	return Entry{Name: name, Uses: []Use{{Program: "ssh", Targets: targets}}}
}

func TestSecretsSurviveLockingAndOnlyInsideTheFile(t *testing.T) {
	v, clock := open(t)
	id, err := v.Save(sshEntry("Ops", "admin@10.0.0.1"), "s3cret-value")
	if err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(v.path)
	if bytes.Contains(data, []byte("s3cret")) || bytes.Contains(data, []byte("Ops")) {
		t.Error("the file shows what is in it")
	}
	if info, _ := os.Stat(v.path); info.Mode().Perm() != 0o600 {
		t.Errorf("mode %v", info.Mode())
	}
	v.Lock()
	if _, err := v.List(); !errors.Is(err, ErrLocked) {
		t.Errorf("listing a locked vault: %v", err)
	}
	if _, _, err := v.Take(id); !errors.Is(err, ErrLocked) {
		t.Errorf("taking from a locked vault: %v", err)
	}
	if err := v.Unlock(master); err != nil {
		t.Fatal(err)
	}
	if _, secret, err := v.Take(id); err != nil || secret != "s3cret-value" {
		t.Errorf("got %q, %v", secret, err)
	}
	v.Flush()
	v.Lock()
	_ = v.Unlock(master)
	if list, _ := v.List(); len(list) != 1 || !list[0].LastUsed.Equal(clock.now) {
		t.Errorf("last use wasn't kept: %+v", list)
	}
}

func TestRefusals(t *testing.T) {
	v := New(filepath.Join(t.TempDir(), "vault.age"), WithWork(8))
	if err := v.Create("short"); !errors.Is(err, ErrTooShort) {
		t.Error(err)
	}
	if err := v.Unlock(master); !errors.Is(err, ErrNotFound) {
		t.Error(err)
	}
	if err := v.Create(master); err != nil {
		t.Fatal(err)
	}
	if err := v.Create(master); !errors.Is(err, ErrExists) {
		t.Error(err)
	}
	for _, secret := range []string{"", "a\nb", "a\x03"} {
		if _, err := v.Save(sshEntry("x", "h"), secret); !errors.Is(err, ErrBadSecret) {
			t.Errorf("%q: %v", secret, err)
		}
	}
	for name, e := range map[string]Entry{
		"no name":      sshEntry(" ", "h"),
		"no host":      sshEntry("x", " "),
		"odd host":     sshEntry("x", "a b"),
		"odd port":     sshEntry("x", "h:99999"),
		"no program":   {Name: "x", Uses: []Use{{Targets: []string{"h"}}}},
		"odd variable": {Name: "x", Uses: []Use{{Env: "A-B", Programs: []string{"psql"}}}},
		"any program":  {Name: "x", Uses: []Use{{Env: "PGPASSWORD"}}},
		"a pattern":    {Name: "x", Uses: []Use{{Env: "PGPASSWORD", Programs: []string{"*"}}}},
	} {
		if _, err := v.Save(e, "secret"); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	if _, err := v.Save(Entry{ID: "gone", Name: "x"}, "secret"); !errors.Is(err, ErrNoEntry) {
		t.Error(err)
	}
}

func TestEditingKeepsTheSecretUnlessReplaced(t *testing.T) {
	v, _ := open(t)
	id, _ := v.Save(sshEntry("a", "h"), "one")
	e := sshEntry("b", "h")
	e.ID = id
	if _, err := v.Save(e, ""); err != nil {
		t.Fatal(err)
	}
	if got, s, _ := v.Take(id); got.Name != "b" || s != "one" {
		t.Errorf("%+v %q", got, s)
	}
	if _, err := v.Save(e, "two"); err != nil {
		t.Fatal(err)
	}
	if _, s, _ := v.Take(id); s != "two" {
		t.Errorf("%q", s)
	}
	if err := v.Delete(id); err != nil {
		t.Fatal(err)
	}
	if list, _ := v.List(); len(list) != 0 {
		t.Errorf("%+v", list)
	}
}

func TestAFailedSaveChangesNothing(t *testing.T) {
	v, _ := open(t)
	id, _ := v.Save(sshEntry("a", "h"), "one")
	dir := filepath.Dir(v.path)
	_ = os.Chmod(dir, 0o500)
	defer os.Chmod(dir, 0o700)
	if _, err := v.Save(sshEntry("b", "h"), "two"); err == nil {
		t.Skip("running as a user who can write anywhere")
	}
	if err := v.Delete(id); err == nil {
		t.Error("deleted without saving")
	}
	if err := v.ChangeMaster(master, "another long one"); err == nil {
		t.Error("changed without saving")
	}
	if _, s, err := v.Take(id); s != "one" || err != nil {
		t.Errorf("%q %v", s, err)
	}
	if list, _ := v.List(); len(list) != 1 {
		t.Errorf("%+v", list)
	}
}

func TestFiveWrongTriesMeanAWait(t *testing.T) {
	v, clock := open(t)
	v.Lock()
	for range 5 {
		if err := v.Unlock("wrong wrong wrong"); !errors.Is(err, ErrIncorrect) {
			t.Fatal(err)
		}
	}
	if err := v.Unlock(master); !errors.Is(err, ErrWait) || v.Status().Wait != 30 {
		t.Errorf("%v %+v", err, v.Status())
	}
	if _, err := v.Reveal("x", master); !errors.Is(err, ErrWait) {
		t.Errorf("revealing doesn't wait: %v", err)
	}
	clock.pass(31 * time.Second)
	if err := v.Unlock(master); err != nil {
		t.Error(err)
	}
}

func TestLocksWhenIdle(t *testing.T) {
	locked := 0
	v, clock := open(t, WithOnLock(func() { locked++ }))
	id, _ := v.Save(sshEntry("a", "h"), "one")
	clock.pass(14 * time.Minute)
	_, _, _ = v.Take(id)
	clock.pass(14 * time.Minute)
	_, _ = v.List() // looking isn't using
	if !v.Status().Unlocked {
		t.Fatal("locked while in use")
	}
	clock.pass(2 * time.Minute)
	if v.Status().Unlocked || locked != 1 {
		t.Errorf("still open, told %d times", locked)
	}
	_ = v.Unlock(master)
	v.SetIdle(0)
	clock.pass(100 * time.Hour)
	if !v.Status().Unlocked {
		t.Error("locked although that is off")
	}
}

func TestMasterPassword(t *testing.T) {
	v, _ := open(t)
	id, _ := v.Save(sshEntry("a", "h"), "one")
	if _, err := v.Reveal(id, "not the master pw"); !errors.Is(err, ErrIncorrect) {
		t.Errorf("revealed with the wrong password: %v", err)
	}
	if s, err := v.Reveal(id, master); s != "one" || err != nil {
		t.Errorf("%q %v", s, err)
	}
	if err := v.ChangeMaster("not the master pw", "another long one"); !errors.Is(err, ErrIncorrect) {
		t.Error(err)
	}
	if err := v.ChangeMaster(master, "another long one"); err != nil {
		t.Fatal(err)
	}
	v.Lock()
	if err := v.Unlock(master); !errors.Is(err, ErrIncorrect) {
		t.Error("the old password still opens it")
	}
	if err := v.Unlock("another long one"); err != nil {
		t.Fatal(err)
	}
	if _, s, _ := v.Take(id); s != "one" {
		t.Errorf("%q", s)
	}
	if err := v.Reset(); err != nil || v.Status().Exists || v.Status().Unlocked {
		t.Errorf("%v %+v", err, v.Status())
	}
}

func old(t *testing.T, path, body string) []byte {
	t.Helper()
	to, _ := age.NewScryptRecipient(master)
	to.SetWorkFactor(10)
	var buf bytes.Buffer
	w, _ := age.Encrypt(&buf, to)
	_, _ = w.Write([]byte(body))
	w.Close()
	if err := os.WriteFile(path, buf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestOldVaultsAreConvertedOnceAndKept(t *testing.T) {
	dir := t.TempDir()
	from := filepath.Join(dir, "old.age")
	before := old(t, from, `{"version":2,"secrets":{"@1":{"password":"p1","binding":"10.0.0.1|me|2222|@9"},"@2":{"password":"p2","binding":"rdp|10.0.0.2|me|3389||"}}}`)
	v := New(filepath.Join(dir, "new", "vault.age"), WithWork(8))
	v.Describe = func(id string) (string, string) {
		if id == "@1" {
			return "db", "me@10.9.9.9" // edited since
		}
		return "win", ""
	}
	if err := v.Adopt(before); err != nil {
		t.Fatal(err)
	}
	if err := v.Unlock(master); err != nil {
		t.Fatal(err)
	}
	list, _ := v.List()
	if len(list) != 2 || list[0].Name != "db" || !slices.Equal(list[0].Uses[0].Targets, []string{"me@10.0.0.1:2222"}) || len(list[1].Uses) != 0 {
		t.Errorf("%+v", list)
	}
	if _, s, _ := v.Take(list[0].ID); s != "p1" {
		t.Errorf("%q", s)
	}
	for _, p := range []string{from, v.path + ".before-relay-2"} {
		if kept, _ := os.ReadFile(p); !bytes.Equal(kept, before) {
			t.Errorf("%s isn't the old vault", p)
		}
	}
	v.Lock()
	if err := v.Unlock(master); err != nil {
		t.Fatal(err)
	}
	if again, _ := v.List(); again[0].ID != list[0].ID {
		t.Error("converted twice")
	}
}

func TestVersionOneAndNewerVaults(t *testing.T) {
	v := New(filepath.Join(t.TempDir(), "vault.age"), WithWork(8))
	v.Describe = func(n string) (string, string) { return n, "me@10.0.0.1" }
	old(t, v.path, `{"version":1,"secrets":{"db":"p"}}`)
	if err := v.Unlock(master); err != nil {
		t.Fatal(err)
	}
	if list, _ := v.List(); len(list) != 1 || list[0].Uses[0].Targets[0] != "me@10.0.0.1" {
		t.Errorf("%+v", list)
	}
	v.Lock()
	was := old(t, v.path, `{"version":9}`)
	if err := v.Unlock(master); !errors.Is(err, ErrCorrupt) {
		t.Error(err)
	}
	if now, _ := os.ReadFile(v.path); !bytes.Equal(now, was) {
		t.Error("a newer vault was changed")
	}
	_ = os.WriteFile(v.path, []byte("junk"), 0o600)
	if err := v.Unlock(master); !errors.Is(err, ErrCorrupt) {
		t.Error(err)
	}
}

func TestMatch(t *testing.T) {
	at := func(program, target string) Prompt {
		x, err := ParseTarget(target)
		if err != nil {
			t.Fatal(err)
		}
		return Prompt{Program: program, Path: "/usr/bin/" + program, Targets: []Target{x}}
	}
	fits := Fit{Program: true, Host: true}
	for _, c := range []struct {
		name, use string
		p         Prompt
		want      Fit
	}{
		{"same", "me@10.0.0.1:22", at("ssh", "me@10.0.0.1:22"), fits},
		{"usual port left out", "me@10.0.0.1", at("ssh", "me@10.0.0.1:22"), fits},
		{"another port", "me@10.0.0.1", at("ssh", "me@10.0.0.1:2222"), Fit{Program: true}},
		{"another user", "me@10.0.0.1", at("ssh", "root@10.0.0.1:22"), Fit{Program: true}},
		{"any user", "10.0.0.1", at("ssh", "root@10.0.0.1:22"), fits},
		{"capitals", "DB.example.com", at("ssh", "me@db.Example.com:22"), fits},
		{"range", "10.0.0.0/24", at("ssh", "me@10.0.0.77:22"), fits},
		{"outside the range", "10.0.0.0/24", at("ssh", "me@10.0.1.1:22"), Fit{Program: true}},
		{"a name is never in a range", "0.0.0.0/0", at("ssh", "me@evil.example:22"), Fit{Program: true}},
		{"a longer name", "db", at("ssh", "me@db.evil:22"), Fit{Program: true}},
		{"v6", "[2001:db8::1]:2222", at("ssh", "[2001:DB8::1]:2222"), fits},
		{"another program", "10.0.0.1", at("sudo", "10.0.0.1"), Fit{Host: true}},
	} {
		if got := sshEntry("x", c.use).Match(c.p); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
	sudo := Entry{Name: "x", Uses: []Use{{Program: "sudo", Targets: []string{"10.0.0.1"}}}}
	if got := sudo.Match(at("mysql", "10.0.0.1:3306")); got != (Fit{Host: true}) {
		t.Errorf("host only: %+v", got)
	}
	remote := at("sudo", "10.0.0.1")
	remote.Remote = true
	if got := sudo.Match(remote); got != (Fit{Host: true}) {
		t.Errorf("offered on a remote host without leave: %+v", got)
	}
	sudo.Remote = true
	if got := sudo.Match(remote); got != fits {
		t.Errorf("%+v", got)
	}
	login := sshEntry("x", "me@10.0.0.1:2222")
	remote = at("sudo", "me@10.0.0.1")
	remote.Remote = true
	if got := login.Match(remote); got != (Fit{Host: true}) {
		t.Errorf("the login to this host isn't recognised: %+v", got)
	}
	if login = login.Allow(remote); !login.Remote || login.Match(remote) != fits {
		t.Errorf("allowing sudo there did nothing: %+v", login)
	}
	if got := sshEntry("x", "h").Match(Prompt{Program: "ssh"}); got.Host {
		t.Error("an unknown target matched")
	}
	env := Entry{Uses: []Use{{Env: "PGPASSWORD", Programs: []string{"psql"}}}}
	if got := env.Match(at("psql", "h")); got != (Fit{}) {
		t.Errorf("a variable answered a prompt: %+v", got)
	}
}

func TestAllow(t *testing.T) {
	p := Prompt{Program: "mysql", Path: "/opt/mysql", Targets: []Target{{Host: "db", User: "deploy", Port: 3306}}}
	e := Entry{Uses: []Use{{Program: "sudo", Targets: []string{"db"}}}}.Allow(p)
	if len(e.Uses) != 2 || e.Uses[1].Targets[0] != "deploy@db" || e.Uses[1].Path != "/opt/mysql" {
		t.Fatalf("%+v", e.Uses)
	}
	p.Path = "/tmp/mysql"
	if f := e.Match(p); !f.Moved {
		t.Error("a program somewhere else wasn't noticed")
	}
	if e = e.Allow(p); len(e.Uses) != 2 || e.Match(p).Moved {
		t.Errorf("%+v", e.Uses)
	}
}

func TestEntriesNeverCarryTheirSecret(t *testing.T) {
	v, _ := open(t)
	_, _ = v.Save(sshEntry("a", "h"), "hush-hush")
	list, _ := v.List()
	if out, _ := json.Marshal(list); strings.Contains(string(out), "hush") {
		t.Errorf("%s", out)
	}
}

func TestMergingAddsWhatIsMissingAndChangesNothing(t *testing.T) {
	v, _ := open(t)
	other := New(filepath.Join(t.TempDir(), "vault.age"), WithWork(8))
	if err := other.Create("another master password"); err != nil {
		t.Fatal(err)
	}
	mustSave := func(v *Vault, e Entry, secret string) string {
		id, err := v.Save(e, secret)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	mine := mustSave(v, sshEntry("db", "me@db"), "mine")
	mustSave(v, sshEntry("web", "me@web"), "shared")
	mustSave(other, sshEntry("db", "me@db"), "theirs")
	mustSave(other, sshEntry("web", "me@web"), "shared")
	mustSave(other, sshEntry("new", "me@new"), "fresh")
	data, err := other.File()
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := v.Merge(data, master); !errors.Is(err, ErrIncorrect) {
		t.Errorf("the wrong master password: %v", err)
	}
	if _, _, err := v.Merge([]byte("nonsense"), master); !errors.Is(err, ErrCorrupt) {
		t.Errorf("nonsense: %v", err)
	}
	added, same, err := v.Merge(data, "another master password")
	if err != nil || added != 2 || same != 1 {
		t.Fatalf("Merge = %d, %d, %v", added, same, err)
	}
	if added, same, err = v.Merge(data, "another master password"); err != nil || added != 0 || same != 3 {
		t.Errorf("merging again = %d, %d, %v", added, same, err)
	}
	v.Lock()
	if _, _, err := v.Merge(data, "another master password"); !errors.Is(err, ErrLocked) {
		t.Errorf("while locked: %v", err)
	}
	if err := v.Unlock(master); err != nil {
		t.Fatal(err)
	}
	list, _ := v.List()
	names := []string{}
	for _, e := range list {
		names = append(names, e.Name)
	}
	if !slices.Equal(names, []string{"db", "db (restored)", "new", "web"}) {
		t.Errorf("entries %q", names)
	}
	if !v.Holds(mine, "mine") || !v.Holds(list[1].ID, "theirs") {
		t.Error("a secret ended up in the wrong place")
	}
}
