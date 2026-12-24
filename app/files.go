package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/poppyszn/relay-ssh/internal/assist"
)

// spot is a line of a file, as a program printed it.
type spot struct {
	Path string `json:"path"`
	Line int    `json:"line"`
	Col  int    `json:"col"`
	Cwd  string `json:"cwd"`
}

// editors that open a file at a line, the first one found wins. Each is given the file and never runs it.
var editors = []struct {
	name string
	args func(path string, line, col int) []string
}{
	{"code", vscode}, {"cursor", vscode}, {"windsurf", vscode}, {"codium", vscode},
	{"zed", colons}, {"subl", colons},
}

func colons(path string, line, col int) []string {
	return []string{fmt.Sprintf("%s:%d:%d", path, line, col)}
}
func vscode(path string, line, col int) []string {
	return append([]string{"-g"}, colons(path, line, col)...)
}

// openFile shows a place in the user's editor. The path comes from whatever was printed, so it only ever goes to a
// text editor: opening it the way the Finder does could start a program.
func (c *core) openFile(p spot) error {
	path := p.Path
	if !filepath.IsAbs(path) && !strings.HasPrefix(path, "~/") {
		path = filepath.Join(p.Cwd, path)
	}
	if rest, ok := strings.CutPrefix(path, "~/"); ok {
		path = filepath.Join(c.home, rest)
	}
	if info, err := os.Stat(path); !filepath.IsAbs(path) || err != nil || !info.Mode().IsRegular() {
		return errors.New(p.Path + " isn't there any more, or was printed from another folder")
	}
	line, col := max(p.Line, 1), max(p.Col, 1)
	_, env := c.findAgents(false)
	var first, any string
	var args []string
	for _, key := range []string{"VISUAL", "EDITOR"} {
		for _, v := range env {
			if value, ok := strings.CutPrefix(v, key+"="); ok && first == "" && value != "" {
				first = filepath.Base(strings.Fields(value + " .")[0])
			}
		}
	}
	for _, e := range editors {
		found := assist.Look(e.name, env)
		if found != "" && (any == "" || e.name == first) {
			any, args = found, e.args(path, line, col)
		}
	}
	if any == "" {
		any, args = "/usr/bin/open", []string{"-t", path}
	}
	return c.edit(env, any, args...)
}

// runEditor doesn't wait for the editor: some stay until their window is closed.
func runEditor(env []string, path string, args ...string) error {
	cmd := exec.Command(path, args...)
	cmd.Env = env
	if err := cmd.Start(); err != nil {
		return errors.New("the editor didn't start: " + err.Error())
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
