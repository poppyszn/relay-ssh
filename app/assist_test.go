package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/poppyszn/relay-ssh/internal/approve"
	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/term"
	"github.com/poppyszn/relay-ssh/internal/vault"
)

type checked struct {
	approve.Verdict
	Place, Doing      string
	Production, Loose bool
}

func checkFor(t *testing.T, c *core, front term.Front, body string) checked {
	t.Helper()
	c.terms = &fakeTerms{front: front}
	got, err := c.handle("assist-check", json.RawMessage(body))
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(got)
	var out checked
	if err := json.Unmarshal(data, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestWhereACommandWouldRun(t *testing.T) {
	c := testCore(t)
	shell := term.Front{Shell: true, Group: os.Getpid(), Procs: []term.Proc{{Path: "/bin/zsh"}}}
	runs := func(path ...string) (f term.Front) {
		for _, p := range path {
			f.Procs = append(f.Procs, term.Proc{Path: p})
		}
		return f
	}
	for name, x := range map[string]struct {
		front term.Front
		body  string
		place string
		doing string
		loose bool
	}{
		"its own shell":         {shell, `{"command":"ls"}`, "mac", "", true},
		"another program":       {runs("/usr/bin/vim"), `{}`, "unknown", "vim", false},
		"a shell in a shell":    {runs("/bin/bash"), `{}`, "unknown", "bash", false},
		"ssh":                   {runs("/usr/bin/ssh"), `{}`, "remote", "ssh", false},
		"a container":           {runs("/usr/local/bin/com.x", "/usr/local/bin/docker"), `{}`, "unknown", "docker", false},
		"nothing to see":        {term.Front{}, `{}`, "unknown", "", false},
		"a shell, page says no": {shell, `{"remote":true}`, "remote", "", false},
	} {
		got := checkFor(t, c, x.front, x.body)
		if got.Place != x.place || got.Doing != x.doing || got.Loose != x.loose {
			t.Errorf("%s: %+v", name, got)
		}
	}
	if got := checkFor(t, c, shell, `{"command":"cat assist.go"}`); !got.Reads || got.Line != "command cat assist.go" {
		t.Errorf("%+v", got) // this process runs in app/
	}
	if got := checkFor(t, c, shell, `{"command":"cat assist.go","remote":true}`); got.Place != "remote" || got.Loose {
		t.Errorf("%+v", got)
	}
}

func TestAConnectionDecidesWhatAsks(t *testing.T) {
	c := testCore(t)
	save := func(p config.Profile) string {
		p, err := c.book.Save("", p)
		if err != nil {
			t.Fatal(err)
		}
		return p.ID
	}
	strict := save(config.Profile{Name: "a", Protocol: config.ProtocolCommand, Command: "x"})
	loose := save(config.Profile{Name: "b", Protocol: config.ProtocolCommand, Command: "x", Approvals: "reads"})
	prod := save(config.Profile{Name: "c", Protocol: config.ProtocolCommand, Command: "x", Approvals: "reads", Production: true})
	for id, want := range map[string][2]bool{strict: {false, false}, loose: {false, true}, prod: {true, false}, "@gone": {true, false}} {
		got := checkFor(t, c, term.Front{Shell: true, Procs: []term.Proc{{Path: "/bin/zsh"}}}, `{"command":"ls","conn":"`+id+`"}`)
		if got.Place != "remote" || [2]bool{got.Production, got.Loose} != want {
			t.Errorf("%s: %+v", id, got)
		}
	}
	if _, err := c.book.Save("", config.Profile{Name: "d", Protocol: config.ProtocolCommand, Command: "x", Approvals: "all"}); err == nil {
		t.Error("saved approvals that don't exist")
	}
}

func TestNothingFromTheVaultIsSent(t *testing.T) {
	c := testCore(t)
	c.vault = vault.New(filepath.Join(t.TempDir(), "vault.age"), vault.WithWork(8))
	if err := c.vault.Create("a master password"); err != nil {
		t.Fatal(err)
	}
	if _, err := c.vault.Save(vault.Entry{Name: "db"}, "hunter2hunter2"); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "claude"), []byte("#!/bin/sh\nprintf '{\"got\":\"%s\"}\\n' \"$(cat)\"\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	c.shellEnv = func() []string { return []string{"PATH=" + dir + ":/usr/bin:/bin"} }
	heard := make(chan string, 10)
	c.openAssistant("http://127.0.0.1:1", func(_, value string) bool { heard <- value; return true })
	c.assistant.Dir = dir
	t.Cleanup(c.assistant.Close)
	if _, err := c.handle("assist-send", json.RawMessage(`{"chat":"1","session":"0b7a6f0e-0000-4000-8000-000000000001","text":"PGPASSWORD=hunter2hunter2 psql"}`)); err != nil {
		t.Fatal(err)
	}
	if got := <-heard; strings.Contains(got, "hunter2") || !strings.Contains(got, "in the vault: db") {
		t.Error(got)
	}
	if got, _ := c.handle("assist-found", json.RawMessage(`true`)); !strings.HasSuffix(got.(map[string]foundAgent)["claude"].Path, "/claude") {
		t.Error(got)
	}
}

func TestAntigravityIsFoundWithItsModels(t *testing.T) {
	c := testCore(t)
	dir := t.TempDir()
	c.shellEnv = func() []string { return []string{"PATH=" + dir + ":/usr/bin:/bin"} }
	for version, old := range map[string]string{"1.5.32": "", "1.2.0": "1.2.0"} {
		script := "#!/bin/sh\n[ \"$1\" = --version ] && echo " + version + " || printf 'Fetching…\\nfast\\tFast (Low)\\n'\n"
		if err := os.WriteFile(filepath.Join(dir, "agy"), []byte(script), 0o700); err != nil {
			t.Fatal(err)
		}
		got, _ := c.handle("assist-found", json.RawMessage(`true`))
		if f := got.(map[string]foundAgent)["antigravity"]; f.Path == "" || f.Old != old {
			t.Errorf("%+v", f)
		}
		models, _ := c.handle("assist-models", nil)
		if want := old == ""; (len(models.([][2]string)) == 1) != want || want && models.([][2]string)[0] != [2]string{"fast", "Fast (Low)"} {
			t.Errorf("%v", models)
		}
	}
}

func TestTheShellSaysWhatItGivesPrograms(t *testing.T) {
	c := testCore(t)
	if env := c.askShell(); !slices.ContainsFunc(env, func(v string) bool { return strings.HasPrefix(v, "PATH=") }) {
		t.Errorf("%q", env)
	}
}

func TestWhatACommandWouldDo(t *testing.T) {
	c := testCore(t)
	c.terms = &fakeTerms{front: term.Front{Procs: []term.Proc{{Path: "/usr/bin/ssh"}}}}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "a"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	for body, want := range map[string]string{
		`{"command":"rm b","folder":"` + dir + `"}`:               `[{"text":"Deletes b, which isn't there","danger":false,"unknown":false}]`,
		`{"command":"rm b","folder":"` + dir + `","remote":true}`: `[{"text":"Deletes b","danger":true,"unknown":false}]`,
		`{"command":"rm b"}`: `[{"text":"Deletes b","danger":true,"unknown":false}]`, // the tab is in ssh: this disk says nothing
	} {
		got, err := c.handle("assist-effect", json.RawMessage(body))
		if err != nil {
			t.Fatal(err)
		}
		if data, _ := json.Marshal(got); string(data) != want {
			t.Errorf("%s\n got %s\nwant %s", body, data, want)
		}
	}
}
