package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestAPrintedPlaceOpensInAnEditorOnly(t *testing.T) {
	c := testCore(t)
	bin, dir := t.TempDir(), t.TempDir()
	file := filepath.Join(dir, "a.py")
	if err := os.WriteFile(file, nil, 0o755); err != nil {
		t.Fatal(err)
	}
	var env, ran []string
	c.shellEnv = func() []string { return env }
	c.edit = func(_ []string, path string, args ...string) error { ran = append([]string{path}, args...); return nil }
	open := func(p spot) error {
		ran = nil
		c.found.agents = nil
		body, _ := json.Marshal(p)
		_, err := c.handle("open-file", body)
		return err
	}
	expect := func(what string, want ...string) {
		t.Helper()
		if !slices.Equal(ran, want) {
			t.Errorf("%s: ran %q, want %q", what, ran, want)
		}
	}
	env = []string{"PATH=" + bin}
	if err := open(spot{Path: "a.py", Line: 3, Cwd: dir}); err != nil {
		t.Fatal(err)
	}
	expect("without an editor of its own", "/usr/bin/open", "-t", file)
	for _, name := range []string{"code", "zed"} {
		if err := os.WriteFile(filepath.Join(bin, name), []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	_ = open(spot{Path: file, Line: 3, Col: 7})
	expect("the first one found", filepath.Join(bin, "code"), "-g", file+":3:7")
	env = append(env, "EDITOR=zed --wait")
	_ = open(spot{Path: "./a.py", Line: 3, Cwd: dir})
	expect("the user's own", filepath.Join(bin, "zed"), file+":3:1")
	for _, p := range []spot{{Path: "gone.py", Cwd: dir}, {Path: dir}, {Path: "a.py"}, {Path: "a.py", Cwd: "nowhere"}} {
		if err := open(p); err == nil || ran != nil {
			t.Errorf("%+v was opened: %q", p, ran)
		}
	}
}
