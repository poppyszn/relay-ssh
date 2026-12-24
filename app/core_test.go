package main

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/connections"
	"github.com/poppyszn/relay-ssh/internal/paths"
)

func testCore(t *testing.T) *core {
	t.Helper()
	p := paths.New(t.TempDir())
	if err := paths.EnsureDirs(p); err != nil {
		t.Fatal(err)
	}
	store := config.Store{Profiles: []config.Profile{
		{ID: "@000000000001", Name: "db", Folder: "Prod", Host: "10.0.0.1", User: "me", Port: 22, Auth: config.AuthAgent},
		{ID: "@000000000002", Name: "db", Folder: "Stage", Host: "10.0.0.2", User: "me", Port: 22, Auth: config.AuthAgent},
		{ID: "@000000000003", Name: "win", Host: "10.0.0.3", User: "me", Protocol: config.ProtocolRDP},
	}}
	if err := config.Save(p.StoreFile, store); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.GenConfig, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	return &core{book: connections.Book{Paths: p}, home: p.Root, user: p.Root, shell: "/bin/sh", tools: "/bin/sh", shellDir: t.TempDir()}
}

func TestSavedConnectionsRunSSHByAlias(t *testing.T) {
	c := testCore(t)
	got, err := c.resolve(url.Values{"kind": {"saved"}, "id": {"@000000000002"}})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"ssh", "-F", c.book.Paths.GenConfig, "-o", "PermitLocalCommand=yes", "-o", "LocalCommand=" + loginMark, "--", "Stage/db"}
	if !slices.Equal(got.Argv, want) {
		t.Errorf("argv %q, want %q", got.Argv, want)
	}
	if strings.Contains(loginMark, "%") {
		t.Error("ssh expands % in LocalCommand")
	}
}

func TestRefusedTerminals(t *testing.T) {
	c := testCore(t)
	for name, q := range map[string]url.Values{
		"remote desktop":        {"kind": {"saved"}, "id": {"@000000000003"}},
		"deleted connection":    {"kind": {"saved"}, "id": {"@00000000000f"}},
		"empty host":            {"kind": {"host"}},
		"an option as a host":   {"kind": {"host"}, "host": {"-oProxyCommand=touch /tmp/x"}},
		"a host with a space":   {"kind": {"host"}, "host": {"a b"}},
		"a host with a newline": {"kind": {"host"}, "host": {"a\nb"}},
		"no kind":               {},
	} {
		if got, err := c.resolve(q); err == nil {
			t.Errorf("%s was allowed: %q", name, got.Argv)
		}
	}
}

func TestATypedHostUsesTheUsersOwnConfig(t *testing.T) {
	got, err := testCore(t).resolve(url.Values{"kind": {"host"}, "host": {"me@box"}})
	if err != nil || slices.Contains(got.Argv, "-F") || !slices.Equal(got.Argv[len(got.Argv)-2:], []string{"--", "me@box"}) {
		t.Errorf("argv %q, %v", got.Argv, err)
	}
}

func TestConnectionsListAndErrors(t *testing.T) {
	c := testCore(t)
	before, _ := os.ReadFile(c.book.Paths.StoreFile)
	list, err := c.handle("connections", nil)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(list)
	for _, want := range []string{`"alias":"Prod/db"`, `"alias":"Stage/db"`, `"protocol":"rdp"`} {
		if !strings.Contains(string(data), want) {
			t.Errorf("%s missing from %s", want, data)
		}
	}
	if after, _ := os.ReadFile(c.book.Paths.StoreFile); string(after) != string(before) {
		t.Error("listing connections changed the file")
	}
	if err := os.WriteFile(c.book.Paths.StoreFile, []byte("version = 1\n[[profile]\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := c.handle("connections", nil); err == nil || !strings.Contains(err.Error(), c.book.Paths.StoreFile) {
		t.Errorf("a broken file gave %v, want an error naming it", err)
	}
	if _, err := c.handle("nonsense", nil); err == nil {
		t.Error("an unknown request was accepted")
	}
}

func TestOnlyWebAndMailLinksAreOpened(t *testing.T) {
	c := testCore(t)
	var opened []string
	c.open = func(u string) error { opened = append(opened, u); return nil }
	for _, link := range []string{"https://example.com/a?b=1", "mailto:a@example.com", "localhost:5173/a", "localhost:1.evil.com", "file:///etc/passwd", "javascript:alert(1)", "ssh://host", "https:", "-a Calculator", "/Applications", ""} {
		body, _ := json.Marshal(link)
		_, _ = c.handle("open", body)
	}
	if want := []string{"https://example.com/a?b=1", "mailto:a@example.com", "http://localhost:5173/a"}; !slices.Equal(opened, want) {
		t.Errorf("opened %q, want %q", opened, want)
	}
}

func TestANewTabStartsWhereItIsAskedTo(t *testing.T) {
	c := &core{home: t.TempDir(), shell: "/bin/sh"}
	if err := os.Mkdir(filepath.Join(c.home, "code"), 0o700); err != nil {
		t.Fatal(err)
	}
	for at, want := range map[string]string{"": c.home, "~": c.home, "~/code": c.home + "/code", c.home + "/code": c.home + "/code", "/": "/",
		"~/gone": c.home, "code": c.home, "~root": c.home, "/etc/hosts": c.home} {
		cmd, err := c.resolve(url.Values{"kind": {"local"}, "cwd": {at}})
		if err != nil || cmd.Dir != want {
			t.Errorf("%q: %q, %v", at, cmd.Dir, err)
		}
	}
}
