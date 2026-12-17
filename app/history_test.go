package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestHistory(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HISTFILE", "")
	t.Setenv("ZDOTDIR", "")
	write := func(name, text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	c := &core{user: dir, shell: "/bin/zsh"}
	if got := c.history(""); len(got) != 0 || got == nil {
		t.Fatalf("without a file: %#v", got)
	}
	// "é" is c3 a9 and "Ã" (c3 83) holds the byte zsh hides.
	write(".zsh_history", ": 1700000000:0;git status\n: 1700000001:3;for x in 1\\\ndo true\\\ndone\nplain one\n: 1700000002:0;echo é \xc3\x83\xa3\n secret\n: 1700000003:0;git status\n")
	if got, want := c.history(""), []string{"git status", "echo é Ã", "plain one"}; !slices.Equal(got, want) {
		t.Errorf("zsh: %q, want %q", got, want)
	}
	write(".bash_history", "#1700000000\nls -la\nmake\n")
	if got, want := c.history("/bin/bash"), []string{"make", "ls -la"}; !slices.Equal(got, want) {
		t.Errorf("bash: %q, want %q", got, want)
	}
	write("other", "own\n")
	t.Setenv("HISTFILE", filepath.Join(dir, "other"))
	if got := c.history(""); !slices.Equal(got, []string{"own"}) {
		t.Errorf("HISTFILE: %q", got)
	}
}

func TestHistoryReadsTheEnd(t *testing.T) {
	path := filepath.Join(t.TempDir(), "h")
	if err := os.WriteFile(path, []byte(strings.Repeat("old command\n", 10)+"new\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if got, err := readEnd(path, 20); err != nil || string(got) != "old command\nnew\n" {
		t.Errorf("%q, %v", got, err)
	}
}
