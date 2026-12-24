package main

import (
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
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
