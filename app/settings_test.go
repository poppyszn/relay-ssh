package main

import (
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/poppyszn/relay-ssh/internal/backup"
)

func TestPrefsReachTheMenuAndTheVault(t *testing.T) {
	c, _ := vaultCore(t)
	var got map[string]string
	c.setKeys = func(k map[string]string) { got = k }
	ask[any](t, c, "prefs", map[string]any{"lock": 5, "stayOpen": true, "keys": map[string]string{"find": "Alt+Shift+Cmd+K", "clear": ""}})
	if got["find"] != "Alt+Shift+Cmd+K" || !c.stayOpen.Load() {
		t.Errorf("keys %v, stay open %v", got, c.stayOpen.Load())
	}
	for _, bad := range []string{"K", "Ctrl+C", "Cmd+", "Cmd+Escape", "Cmd+KK"} {
		if _, err := try[any](t, c, "prefs", map[string]any{"keys": map[string]string{"find": bad}}); err == nil {
			t.Errorf("%q was accepted", bad)
		}
	}
}

func TestOnlyAListedShellIsStarted(t *testing.T) {
	c := testCore(t)
	dir := t.TempDir()
	other, not := filepath.Join(dir, "other"), filepath.Join(dir, "not")
	for _, p := range []string{other, not} {
		if err := os.WriteFile(p, []byte("#!/bin/sh\n"), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	c.shellList = filepath.Join(dir, "shells")
	write(t, c.shellList, "# shells\n"+other+"\n/no/such/shell\n/bin/sh\n")
	if got := c.shells(); strings.Join(got, " ") != "/bin/sh "+other {
		t.Errorf("shells %q", got)
	}
	for want, runs := range map[string]string{other: other, not: "/bin/sh", "": "/bin/sh"} {
		cmd, err := c.resolve(url.Values{"kind": {"local"}, "shell": {want}})
		if err != nil || cmd.Argv[0] != runs {
			t.Errorf("%q starts %q, %v", want, cmd.Argv, err)
		}
	}
}

func TestAWeeklyBackupNeedsNoPassphraseUntilItIsOpened(t *testing.T) {
	c, _ := vaultCore(t)
	c.backupWork = 8
	made := func() []string { got, _ := filepath.Glob(filepath.Join(c.weeklyDir(), "*.relay")); return got }
	if err := c.weeklyDue(time.Now()); err != nil || len(made()) != 0 {
		t.Fatalf("a backup was made while it is off: %v, %v", made(), err)
	}
	if _, err := try[any](t, c, "weekly-on", map[string]string{"passphrase": "short"}); err == nil {
		t.Error("a short passphrase was accepted")
	}
	if got := ask[map[string]any](t, c, "weekly-on", map[string]string{"passphrase": passphrase}); got["on"] != true || got["last"] == nil {
		t.Errorf("on: %v", got)
	}
	if len(made()) != 1 {
		t.Fatalf("made %v", made())
	}
	note, _ := os.ReadFile(c.weeklyFile())
	if strings.Contains(string(note), passphrase) || strings.Contains(string(note), "AGE-SECRET") {
		t.Error("what opens the backups is in the file")
	}
	for _, step := range []struct {
		after time.Duration
		files int
	}{{24 * time.Hour, 1}, {week + time.Hour, 2}, {week + 2*time.Hour, 2}} {
		if err := c.weeklyDue(time.Now().Add(step.after)); err != nil || len(made()) != step.files {
			t.Errorf("after %v: %v, %v", step.after, made(), err)
		}
	}
	data, _ := os.ReadFile(made()[1])
	if set, err := backup.Open(data, passphrase); err != nil || len(set.Store.Profiles) != 3 {
		t.Errorf("%+v, %v", set, err)
	}
	ask[any](t, c, "weekly-off", nil)
	if got := ask[map[string]any](t, c, "weekly", nil); got["on"] != false {
		t.Errorf("off: %v", got)
	}
}
