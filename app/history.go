package main

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const (
	historyRead = 4 << 20 // only the file's end: nobody is reminded of what is further back
	historyKeep = 10_000
)

var (
	zshTime  = regexp.MustCompile(`^: \d+:\d+;`)
	bashTime = regexp.MustCompile(`^#\d+$`)
)

// history gives the commands the user's shell remembers, newest first and each once, for the suggestions at the
// prompt. They stay in the page's memory: nothing is written, and the assistant isn't told.
func (c *core) history(shell string) []string {
	if shell == "" {
		shell = c.shell
	}
	zsh := filepath.Base(shell) == "zsh"
	var files []string
	if f := os.Getenv("HISTFILE"); f != "" {
		files = append(files, f)
	}
	if zsh {
		if dir := os.Getenv("ZDOTDIR"); dir != "" {
			files = append(files, filepath.Join(dir, ".zsh_history"))
		}
		files = append(files, filepath.Join(c.user, ".zsh_history"), filepath.Join(c.user, ".zhistory"))
	} else {
		files = append(files, filepath.Join(c.user, ".bash_history"))
	}
	for _, f := range files {
		if data, err := readEnd(f, historyRead); err == nil {
			return commands(data, zsh)
		}
	}
	return []string{}
}

// readEnd reads the last n bytes of a file, from the start of a line.
func readEnd(path string, n int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, os.ErrInvalid
	}
	cut := info.Size() > n
	if cut {
		if _, err := f.Seek(-n, io.SeekEnd); err != nil {
			return nil, err
		}
	}
	data, err := io.ReadAll(io.LimitReader(f, n))
	if cut {
		_, data, _ = bytes.Cut(data, []byte("\n"))
	}
	return data, err
}

// commands reads a history file. Commands of several lines are left out: one line is all that can be suggested.
func commands(data []byte, zsh bool) []string {
	if zsh {
		data = unmeta(data)
	}
	lines := strings.Split(string(data), "\n")
	out, seen := []string{}, map[string]bool{}
	for i, l := range slices.Backward(lines) {
		if zsh {
			if strings.HasSuffix(l, `\`) || (i > 0 && strings.HasSuffix(lines[i-1], `\`)) {
				continue
			}
			l = l[len(zshTime.FindString(l)):]
		} else if bashTime.MatchString(l) {
			continue
		}
		l = strings.TrimRight(l, " ")
		if l == "" || l[0] == ' ' || seen[l] || len(l) > 1000 || strings.ContainsFunc(l, func(r rune) bool { return r < ' ' || r == 0x7f || r == '\uFFFD' }) {
			continue
		}
		seen[l] = true
		if out = append(out, l); len(out) == historyKeep {
			break
		}
	}
	return out
}

// unmeta undoes how zsh writes bytes it uses itself: 0x83, then the byte with one bit flipped.
func unmeta(data []byte) []byte {
	out := make([]byte, 0, len(data))
	for i := 0; i < len(data); i++ {
		if data[i] == 0x83 && i+1 < len(data) {
			i++
			out = append(out, data[i]^32)
		} else {
			out = append(out, data[i])
		}
	}
	return out
}
