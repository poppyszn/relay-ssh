package main

import (
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/poppyszn/relay-ssh/internal/paths"
	"github.com/poppyszn/relay-ssh/internal/vault"
)

const passphrase = "a long backup passphrase"

// another is an app on another Mac, which restores the file at path.
func another(t *testing.T, path string) *core {
	t.Helper()
	root := t.TempDir()
	c := &core{home: root, user: root, shell: "/bin/sh", tools: "/bin/sh", backupWork: 8}
	c.book.Paths = paths.New(root)
	c.later = func(f func()) { f() }
	c.openVault(func() {}, vault.WithWork(8))
	c.pickBackup = func(string) (string, error) { return path, nil }
	return c
}

func TestABackupMovesEverythingToAnotherMac(t *testing.T) {
	c, _ := vaultCore(t)
	c.backupWork = 8
	write(t, filepath.Join(c.managed(), "deploy"), "PRIVATE KEY 1")
	write(t, filepath.Join(c.user, ".ssh", "mine"), "PRIVATE KEY 2")
	ask[any](t, c, "save", connection{Name: "web", Host: "web", User: "me", Port: 22, Auth: "key", Key: "deploy"})
	ask[any](t, c, "save", connection{Name: "far", Host: "far", User: "me", Port: 22, Auth: "key", Key: "~/.ssh/mine"})
	ask[any](t, c, "save", connection{Name: "tool", Protocol: "command", Command: "tsh ssh x"})
	ask[any](t, c, "vault-create", map[string]string{"master": master})
	ask[any](t, c, "vault-save", map[string]any{"entry": vault.Entry{Name: "e", Uses: []vault.Use{{Program: "ssh", Targets: []string{"me@web"}}}}, "secret": "hunter2"})

	ask[any](t, c, "runbook-save", map[string]any{"name": "Deploy", "steps": []any{map[string]string{"command": "git pull"}}})
	ask[any](t, c, "settings-keep", map[string]any{"theme": "dark"})

	has := ask[map[string]any](t, c, "backup", nil)
	if has["runbooks"] != 1.0 || has["settings"] != true {
		t.Errorf("contents %v", has)
	}
	if has["connections"] != 6.0 || has["folders"] != 2.0 || has["entries"] != 1.0 || len(has["keys"].([]any)) != 1 {
		t.Errorf("contents %v", has)
	}
	if l := has["linked"].([]any); len(l) != 1 || l[0].(map[string]any)["key"] != "~/.ssh/mine" {
		t.Errorf("linked %v", l)
	}
	if _, err := try[any](t, c, "backup-make", map[string]any{"passphrase": "short"}); err == nil {
		t.Error("a short passphrase was accepted")
	}
	ask[any](t, c, "backup-make", map[string]any{"passphrase": passphrase})
	if _, err := try[any](t, c, "backup-make", map[string]any{"passphrase": passphrase}); err == nil {
		t.Error("the backup just made was written over without a question")
	}
	path := c.backupTo
	data, err := os.ReadFile(path)
	if err != nil || strings.Contains(string(data), "hunter2") || strings.Contains(string(data), "PRIVATE") {
		t.Fatalf("the file: %v", err)
	}
	if next := ask[map[string]any](t, c, "backup", nil); strings.HasSuffix(path, filepath.Base(next["path"].(string))) {
		t.Error("the next backup would have the same name")
	}

	d := another(t, path)
	if got := ask[map[string]any](t, d, "restore-choose", nil); got["encrypted"] != true || got["damaged"] != false {
		t.Errorf("chosen %v", got)
	}
	if got := ask[map[string]any](t, d, "restore-open", map[string]string{"passphrase": master}); got["wrong"] != true {
		t.Errorf("a wrong passphrase: %v", got)
	}
	if _, err := try[any](t, d, "restore-do", nil); err == nil {
		t.Error("restored without the passphrase")
	}
	if got := ask[map[string]any](t, d, "restore-open", map[string]string{"passphrase": passphrase}); got["connections"] != 6.0 || len(got["clashes"].([]any)) != 0 {
		t.Errorf("opened %v", got)
	}
	if _, err := os.Stat(d.book.Paths.StoreFile); err == nil {
		t.Error("looking at a backup wrote something")
	}
	got := ask[map[string]any](t, d, "restore-do", map[string]any{"vault": true, "settings": true})
	if s, _ := got["settings"].(map[string]any); got["runbooks"] != 1.0 || s["theme"] != "dark" {
		t.Errorf("runbooks and settings: %v", got)
	}
	if list := ask[[]map[string]any](t, d, "runbooks", nil); len(list) != 1 || list[0]["name"] != "Deploy" {
		t.Errorf("runbooks %v", list)
	}
	if len(got["added"].([]any)) != 6 || got["vault"] != "placed" || got["commands"] != 1.0 {
		t.Errorf("restored %v", got)
	}
	if key, _ := os.ReadFile(filepath.Join(d.managed(), "deploy")); string(key) != "PRIVATE KEY 1" {
		t.Errorf("the key is %q", key)
	}
	ask[any](t, d, "vault-unlock", map[string]string{"master": master})

	// The command waits until it was looked at.
	s, _ := d.book.Load()
	tool, _ := s.Find("tool")
	run := url.Values{"kind": {"saved"}, "id": {tool.ID}}
	if _, err := d.resolve(run); err == nil {
		t.Error("a restored command ran unseen")
	}
	if _, err := try[any](t, d, "trust", map[string]string{"id": tool.ID, "command": "other"}); err == nil {
		t.Error("trusted a command that wasn't shown")
	}
	ask[any](t, d, "trust", map[string]string{"id": tool.ID, "command": "tsh ssh x"})
	if _, err := d.resolve(run); err != nil {
		t.Error(err)
	}
}

func TestRestoringBesideWhatIsThere(t *testing.T) {
	c, _ := vaultCore(t)
	c.backupWork = 8
	write(t, filepath.Join(c.managed(), "deploy"), "PRIVATE KEY theirs")
	ask[any](t, c, "save", connection{Name: "web", Host: "web", User: "me", Port: 22, Auth: "key", Key: "deploy"})
	ask[any](t, c, "vault-create", map[string]string{"master": "the other master"})
	ask[any](t, c, "vault-save", map[string]any{"entry": vault.Entry{Name: "e"}, "secret": "hunter2"})
	ask[any](t, c, "backup", nil)
	ask[any](t, c, "backup-make", map[string]any{"passphrase": passphrase})

	d := another(t, c.backupTo)
	write(t, filepath.Join(d.managed(), "deploy"), "PRIVATE KEY mine")
	ask[any](t, d, "save", connection{Name: "web", Host: "web", User: "me", Port: 22, Auth: "key", Key: "deploy"})
	ask[any](t, d, "vault-create", map[string]string{"master": master})
	ask[any](t, d, "vault-lock", map[string]string{})
	ask[any](t, d, "restore-choose", nil)
	got := ask[map[string]any](t, d, "restore-open", map[string]string{"passphrase": passphrase})
	clashes := got["clashes"].([]any)
	if len(clashes) != 1 {
		t.Fatalf("clashes %v", clashes)
	}
	got = ask[map[string]any](t, d, "restore-do", map[string]any{"vault": true, "choices": map[string]string{clashes[0].(map[string]any)["id"].(string): "replace"}})
	if got["vault"] != "waiting" || len(got["replaced"].([]any)) != 1 || !slices.Equal(got["keys"].([]any), []any{"deploy-restored"}) {
		t.Errorf("restored %v", got)
	}
	if mine, _ := os.ReadFile(filepath.Join(d.managed(), "deploy")); string(mine) != "PRIVATE KEY mine" {
		t.Errorf("my key is %q now", mine)
	}
	if conf, _ := os.ReadFile(d.book.Paths.GenConfig); !strings.Contains(string(conf), "deploy-restored") {
		t.Error("ssh isn't told about the restored key")
	}

	if v := ask[map[string]any](t, d, "vault", map[string]any{}); v["waiting"] != true {
		t.Error("the vault doesn't say one is waiting")
	}
	for _, in := range []map[string]string{{"master": "the other master"}, {"master": "wrong", "mine": master}} {
		if _, err := try[any](t, d, "vault-merge", in); err == nil {
			t.Errorf("merged with %v", in)
		}
	}
	if got := ask[map[string]any](t, d, "vault-merge", map[string]string{"master": "the other master", "mine": master}); got["added"] != 1.0 {
		t.Errorf("merged %v", got)
	}
	if v := ask[map[string]any](t, d, "vault", map[string]any{}); v["waiting"] != false || len(v["entries"].([]any)) != 1 {
		t.Errorf("after merging %v", v)
	}
}

func TestAFileThatIsNoBackup(t *testing.T) {
	path := filepath.Join(t.TempDir(), "x.relay")
	write(t, path, "hello")
	c := another(t, path)
	if got := ask[map[string]any](t, c, "restore-choose", nil); got["damaged"] != true {
		t.Errorf("chosen %v", got)
	}
	if _, err := try[any](t, c, "restore-open", nil); err == nil {
		t.Error("it was opened")
	}
	c.pickBackup = func(string) (string, error) { return "", nil }
	if got := ask[any](t, c, "restore-choose", nil); got != nil {
		t.Errorf("cancelling the dialog answered %v", got)
	}
}
