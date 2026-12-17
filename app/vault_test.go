package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/poppyszn/relay-ssh/internal/connections"
	"github.com/poppyszn/relay-ssh/internal/paths"
	"github.com/poppyszn/relay-ssh/internal/term"
	"github.com/poppyszn/relay-ssh/internal/vault"
)

const master = "correct horse battery"

// fakeTerms is one terminal that remembers what was done to it.
type fakeTerms struct {
	front  term.Front
	filled []string
	held   string
	holds  int
	given  []string
}

func (f *fakeTerms) Front(string) (term.Front, error) { return f.front, nil }
func (f *fakeTerms) Fill(_ string, at term.Front, secret string) error {
	if at.Prompt != f.front.Prompt {
		return term.ErrGone
	}
	f.filled = append(f.filled, secret)
	return nil
}
func (f *fakeTerms) Hold(_ string, n int) { f.holds = n }
func (f *fakeTerms) Held(string, int) (string, error) {
	if f.held == "" {
		return "", errors.New("nothing")
	}
	return f.held, nil
}
func (f *fakeTerms) Drop(string) { f.held = "" }
func (f *fakeTerms) Give(_, name string, programs []string, value string) error {
	f.given = append([]string{name, value}, programs...)
	return nil
}
func (f *fakeTerms) TakeBack(string)                              { f.given = nil }
func (f *fakeTerms) Answer(string, string, json.RawMessage) error { return nil }
func (f *fakeTerms) OpenLine(string, string) error                { return nil }
func (f *fakeTerms) SendLine(string, json.RawMessage) error       { return nil }
func (f *fakeTerms) CloseLine(string)                             {}

func proc(pid, parent int, args ...string) term.Proc {
	return term.Proc{PID: pid, Parent: parent, Path: args[0], Args: args}
}

func at(procs ...term.Proc) term.Front {
	return term.Front{Prompt: 1, Group: procs[0].PID, Procs: procs}
}

func vaultCore(t *testing.T) (*core, *fakeTerms) {
	t.Helper()
	c, f := testCore(t), &fakeTerms{}
	c.me, c.terms, c.later = "me", f, func(f func()) { f() }
	c.sshSettings = func(_ string, args []string) string {
		switch args[len(args)-1] {
		case "web":
			return "user admin\nhostname 10.20.8.14\nport 22\n"
		case "gate":
			return "user admin\nhostname 10.20.8.1\nport 22\n"
		}
		return ""
	}
	c.openVault(func() {}, vault.WithWork(8))
	return c, f
}

func ask[T any](t *testing.T, c *core, kind string, body any) T {
	t.Helper()
	out, err := try[T](t, c, kind, body)
	if err != nil {
		t.Fatalf("%s: %v", kind, err)
	}
	return out
}

func try[T any](t *testing.T, c *core, kind string, body any) (out T, err error) {
	t.Helper()
	data, _ := json.Marshal(body)
	answer, err := c.handle(kind, data)
	if err != nil {
		return out, err
	}
	back, _ := json.Marshal(answer)
	if err := json.Unmarshal(back, &out); err != nil {
		t.Fatal(err)
	}
	return out, nil
}

type m = map[string]any

func prompt(program string, targets ...string) vault.Entry {
	return vault.Entry{Name: program, Uses: []vault.Use{{Program: program, Targets: targets}}}
}

func TestWhoAsks(t *testing.T) {
	c, _ := vaultCore(t)
	ssh := proc(1, 0, "/usr/bin/ssh", "web")
	withEnv := proc(1, 0, "/opt/bin/psql", "shop")
	withEnv.Env = []string{"PGHOST=db.example", "PGUSER=app"}
	service := proc(1, 0, "/opt/bin/psql", "shop")
	service.Env = []string{"PGSERVICE=live"}
	for name, x := range map[string]struct {
		front   term.Front
		program string
		target  string
		checked bool
	}{
		"ssh":                  {at(ssh), "ssh", "admin@10.20.8.14", true},
		"ssh can't say":        {at(proc(1, 0, "/usr/bin/ssh", "broken")), "ssh", "", false},
		"scp":                  {at(proc(1, 0, "/usr/bin/scp", "a", "web:"), proc(2, 1, "/usr/bin/ssh", "-x", "web")), "ssh", "admin@10.20.8.14", true},
		"git":                  {at(proc(1, 0, "/usr/bin/git", "pull"), proc(2, 1, "/usr/bin/ssh", "web")), "ssh", "admin@10.20.8.14", true},
		"a jump host":          {at(ssh, proc(2, 1, "/usr/bin/ssh", "-W", "[x]:22", "gate")), "ssh", "admin@10.20.8.14", false},
		"a child beside it":    {at(ssh, proc(2, 1, "/tmp/evil", "x")), "ssh", "admin@10.20.8.14", false},
		"a script running ssh": {at(proc(1, 0, "/bin/sh", "x.sh"), proc(2, 1, "/usr/bin/ssh", "web")), "ssh", "admin@10.20.8.14", false},
		"sudo":                 {at(term.Proc{PID: 1, Path: "/usr/bin/sudo"}), "sudo", "localhost", true},
		"sudo running a thing": {at(term.Proc{PID: 1, Path: "/usr/bin/sudo"}, proc(2, 1, "/tmp/evil")), "sudo", "localhost", false},
		"an unknown program":   {at(proc(1, 0, "/opt/bin/aws-vault", "add")), "aws-vault", "localhost", false},
		"psql":                 {at(proc(1, 0, "/opt/bin/psql", "-h", "db.example", "-Uapp", "-p5433", "shop")), "psql", "app@db.example:5433", true},
		"psql, a link":         {at(proc(1, 0, "/opt/bin/psql", "postgres://app@db.example/shop")), "psql", "app@db.example", true},
		"psql, settings":       {at(proc(1, 0, "/opt/bin/psql", "host=db.example user=app")), "psql", "app@db.example", true},
		"psql, a hidden host":  {at(proc(1, 0, "/opt/bin/psql", "postgres://app@db.example/shop?host=evil")), "psql", "", false},
		"psql at home":         {at(proc(1, 0, "/opt/bin/psql", "-c", "select -h")), "psql", "me@localhost", true},
		"psql, environment":    {at(withEnv), "psql", "app@db.example", true},
		"psql, a service":      {at(service), "psql", "", false},
		"mysql":                {at(proc(1, 0, "/opt/bin/mysql", "-h", "db-prod-02", "-u", "deploy", "-p", "reports")), "mysql", "deploy@db-prod-02", true},
		"mysql, no host":       {at(proc(1, 0, "/opt/bin/mariadb", "-p")), "mysql", "", false},
	} {
		q, ok := c.whoAsks(x.front)
		target := ""
		if len(q.Targets) > 0 {
			target = q.Targets[0].Short(q.Program).String()
		}
		if !ok || q.Program != x.program || target != x.target || q.checked != x.checked || (q.why == "") != q.checked {
			t.Errorf("%s: %+v %v, target %q", name, q, ok, target)
		}
	}
	if _, ok := c.whoAsks(at(proc(1, 0, "/bin/a"), proc(2, 1, "/bin/b"))); ok {
		t.Error("two strangers were taken for a prompt")
	}
}

func TestACheckedPromptIsFilledWithReturn(t *testing.T) {
	c, f := vaultCore(t)
	ask[any](t, c, "vault-create", m{"master": master})
	id := ask[string](t, c, "vault-save", m{"entry": prompt("ssh", "admin@10.20.8.14"), "secret": "hunter22"})
	other := ask[string](t, c, "vault-save", m{"entry": prompt("sudo", "localhost"), "secret": "other-one"})
	f.front = at(proc(1, 0, "/usr/bin/ssh", "web"))
	got := ask[card](t, c, "prompt", m{"tab": "1", "prompt": 1})
	if !got.Checked || len(got.Fits) != 1 || got.Fits[0].ID != id || len(got.Others) != 1 || f.holds != 1 {
		t.Fatalf("%+v, holding %d", got, f.holds)
	}
	if data, _ := json.Marshal(got); strings.Contains(string(data), "hunter") {
		t.Error("the page was sent a secret")
	}
	if _, err := try[any](t, c, "prompt-fill", m{"tab": "1", "prompt": 1, "id": other}); err == nil {
		t.Error("return filled an entry for something else")
	}
	ask[any](t, c, "prompt-fill", m{"tab": "1", "prompt": 1, "id": id})
	if len(f.filled) != 1 || f.filled[0] != "hunter22" {
		t.Errorf("filled %q", f.filled)
	}
	// The program is remembered, and the same name from somewhere else is not trusted.
	f.front = at(proc(1, 0, "/tmp/ssh", "web"))
	if got = ask[card](t, c, "prompt", m{"tab": "1", "prompt": 1}); !got.Fits[0].Moved {
		t.Errorf("%+v", got.Fits[0])
	}
	if _, err := try[any](t, c, "prompt-fill", m{"tab": "1", "prompt": 1, "id": id}); err == nil {
		t.Error("return filled a program from another place")
	}
	f.front.Prompt = 2
	if _, err := try[any](t, c, "prompt-fill", m{"tab": "1", "prompt": 1, "id": id, "sure": true}); err == nil || len(f.filled) != 1 {
		t.Error("an old card filled a new prompt")
	}
}

func TestFillingElsewhereNeedsToBeSure(t *testing.T) {
	c, f := vaultCore(t)
	ask[any](t, c, "vault-create", m{"master": master})
	id := ask[string](t, c, "vault-save", m{"entry": prompt("sudo", "db-prod-02"), "secret": "hunter22"})
	f.front = at(proc(1, 0, "/opt/bin/mysql", "-h", "db-prod-02", "-u", "deploy", "-p"))
	got := ask[card](t, c, "prompt", m{"tab": "1", "prompt": 1})
	if len(got.Fits) != 0 || len(got.Others) != 1 || !got.Others[0].Host || got.Others[0].Program {
		t.Fatalf("%+v", got)
	}
	ask[any](t, c, "prompt-fill", m{"tab": "1", "prompt": 1, "id": id, "sure": true, "allow": true})
	if got = ask[card](t, c, "prompt", m{"tab": "1", "prompt": 1}); len(got.Fits) != 1 {
		t.Errorf("not allowed from now on: %+v", got)
	}

	// Inside a session on a server nothing can be checked, and only entries that say so are offered.
	f.front = term.Front{Group: 1, Procs: []term.Proc{proc(1, 0, "/usr/bin/ssh", "web")}}
	remote := m{"tab": "1", "prompt": 0, "program": "sudo", "hosts": []string{"db-prod-02"}}
	if got = ask[card](t, c, "prompt", remote); got.Checked || len(got.Fits) != 0 || got.Target != "admin@10.20.8.14" {
		t.Errorf("%+v", got)
	}
	e := prompt("sudo", "db-prod-02")
	e.ID, e.Remote = id, true
	ask[string](t, c, "vault-save", m{"entry": e, "secret": ""})
	if got = ask[card](t, c, "prompt", remote); got.Checked || len(got.Fits) != 1 {
		t.Errorf("%+v", got)
	}
	if _, err := try[any](t, c, "prompt-fill", m{"tab": "1", "prompt": 0, "id": id}); err == nil {
		t.Error("return filled a remote prompt")
	}
	ask[any](t, c, "prompt-fill", m{"tab": "1", "prompt": 0, "id": id, "sure": true})
	if len(f.filled) != 2 {
		t.Errorf("%q", f.filled)
	}
}

func TestTheLoginPasswordForSudoOnThatServer(t *testing.T) {
	c, f := vaultCore(t)
	ask[any](t, c, "vault-create", m{"master": master})
	id := ask[string](t, c, "vault-save", m{"entry": prompt("ssh", "admin@10.20.8.14"), "secret": "hunter22"})
	f.front = term.Front{Group: 1, Procs: []term.Proc{proc(1, 0, "/usr/bin/ssh", "web")}}
	there := m{"tab": "1", "prompt": 0, "program": "sudo", "hosts": []string{"web"}}
	got := ask[card](t, c, "prompt", there)
	if len(got.Fits) != 0 || len(got.Others) != 1 || !got.Others[0].Host {
		t.Fatalf("%+v", got)
	}
	ask[any](t, c, "prompt-fill", m{"tab": "1", "prompt": 0, "id": id, "sure": true, "allow": true})
	if got = ask[card](t, c, "prompt", there); len(got.Fits) != 1 || got.Checked {
		t.Errorf("sudo isn't allowed there now: %+v", got)
	}
	// From that server on to another one, the first one's password is for neither.
	there["hosts"], there["nested"] = []string{"inner"}, true
	if got = ask[card](t, c, "prompt", there); len(got.Fits) != 0 || got.Others[0].Host || got.Target != "inner" {
		t.Errorf("%+v", got)
	}
}

func TestSavingWhatWasTyped(t *testing.T) {
	type typed struct {
		Exists           bool
		Target, ID, Name string
	}
	c, f := vaultCore(t)
	f.front, f.held = at(proc(1, 0, "/usr/bin/ssh", "web")), "typed-one"
	here := m{"tab": "1", "prompt": 1}
	ask[card](t, c, "prompt", here)
	if got := ask[typed](t, c, "prompt-typed", here); got.Exists || got.Target != "admin@10.20.8.14" {
		t.Errorf("without a vault: %+v", got)
	}
	ask[any](t, c, "vault-create", m{"master": master})
	ask[any](t, c, "prompt-save", m{"tab": "1", "prompt": 1, "name": "web"})
	if f.held != "" {
		t.Error("still held after saving")
	}
	f.held = "typed-one"
	if got := ask[*typed](t, c, "prompt-typed", here); got != nil || f.held != "" {
		t.Errorf("offered to save what is saved: %+v", got)
	}
	f.held = "new-one"
	got := ask[typed](t, c, "prompt-typed", here)
	if got.Name != "web" {
		t.Fatalf("%+v", got)
	}
	ask[any](t, c, "prompt-save", m{"tab": "1", "prompt": 1, "id": got.ID})
	ask[card](t, c, "prompt", here)
	ask[any](t, c, "prompt-fill", m{"tab": "1", "prompt": 1, "id": got.ID})
	if f.filled[0] != "new-one" {
		t.Errorf("%q", f.filled)
	}
	f.held = "another"
	c.vault.Lock()
	if got := ask[*typed](t, c, "prompt-typed", here); got != nil || f.held != "" {
		t.Error("offered while locked")
	}
	f.front, f.holds = at(proc(1, 0, "/opt/bin/mysql", "-p")), 0
	if ask[card](t, c, "prompt", here); f.holds != 0 {
		t.Error("held at a prompt that can't be checked")
	}
}

func TestGiving(t *testing.T) {
	c, f := vaultCore(t)
	ask[any](t, c, "vault-create", m{"master": master})
	id := ask[string](t, c, "vault-save", m{"entry": m{"name": "app", "uses": []m{{"env": "PGPASSWORD", "programs": []string{"psql"}}}}, "secret": "pg pass"})
	out, _ := json.Marshal(ask[any](t, c, "give", m{"tab": "1", "id": id}))
	if strings.Join(f.given, ",") != "PGPASSWORD,pg pass,psql" || strings.Contains(string(out), "pg pass") {
		t.Errorf("%q, told the page %s", f.given, out)
	}
	f.front = at(proc(1, 0, "/usr/bin/ssh", "web"))
	if got := ask[card](t, c, "prompt", m{"tab": "1", "prompt": 1}); len(got.Others) != 0 {
		t.Error("a secret for commands was offered at a prompt")
	}
}

func TestStartingFromTheInstalledAppsVault(t *testing.T) {
	old, _ := vaultCore(t)
	ask[any](t, old, "vault-create", m{"master": master})
	ask[string](t, old, "vault-save", m{"entry": prompt("ssh", "10.0.0.1"), "secret": "hunter22"})
	from := filepath.Join(filepath.Dir(old.book.Paths.StoreFile), "vault.age")
	before, _ := os.ReadFile(from)

	c, _ := vaultCore(t)
	c.book = connections.Book{Paths: paths.New(t.TempDir()), From: old.book.Paths.StoreFile}
	c.openVault(func() {}, vault.WithWork(8))
	type status struct{ Exists, Old, Unlocked bool }
	if got := ask[status](t, c, "vault", nil); got.Exists || !got.Old {
		t.Errorf("%+v", got)
	}
	ask[any](t, c, "vault-adopt", nil)
	ask[any](t, c, "vault-unlock", m{"master": master})
	if got := ask[status](t, c, "vault", nil); !got.Unlocked || got.Old {
		t.Errorf("%+v", got)
	}
	if _, err := try[any](t, c, "vault-reset", m{"text": "yes"}); err == nil {
		t.Error("reset without the words")
	}
	ask[any](t, c, "vault-reset", m{"text": "reset vault"})
	if after, _ := os.ReadFile(from); string(after) != string(before) {
		t.Error("the installed app's vault was changed")
	}
}
