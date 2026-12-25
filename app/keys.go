package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/poppyszn/relay-ssh/internal/backup"
	"github.com/poppyszn/relay-ssh/internal/fsutil"
)

// keptKey is a key Relay has a copy of: what it is called here, and the connections that sign in with the copy now.
type keptKey struct {
	Key  string   `json:"key"`
	Used []string `json:"used"`
}

const largestKey = 1 << 20

// keyPath is where a connection's key is: a bare name is one Relay manages. Empty: that can't be known.
func (c *core) keyPath(key string) string {
	if rest, ok := strings.CutPrefix(key, "~/"); ok {
		return filepath.Join(c.user, rest)
	} else if filepath.IsAbs(key) {
		return filepath.Clean(key)
	} else if key == "" || strings.ContainsAny(key, "/~") {
		return ""
	}
	return filepath.Join(c.managed(), key)
}

// keepKey copies a private key, with its public half, to the keys Relay manages, which backups include. The saved
// connections that use the file use the copy from then on. The file itself stays as it is. With look, nothing is
// written: it only says what would happen. What is in the key is never told to the page.
func (c *core) keepKey(key string, look bool) (out keptKey, err error) {
	from := c.keyPath(strings.TrimSpace(key))
	if from == "" {
		return out, errors.New("Give the key's whole path, starting with / or ~/")
	}
	info, err := os.Stat(from)
	switch {
	case err != nil || info.IsDir():
		return out, errors.New("There is no key file at " + c.short(from))
	case strings.HasSuffix(from, ".pub"):
		return out, errors.New("That is the public half. Choose the private key, without .pub")
	case info.Size() > largestKey || !isPrivateKey(from):
		return out, errors.New(c.short(from) + " isn't a private key that ssh can read")
	}
	files := map[string][]byte{}
	for _, end := range []string{"", ".pub", "-cert.pub"} {
		if at, err := os.Stat(from + end); end != "" && (err != nil || !at.Mode().IsRegular() || at.Size() > largestKey) {
			continue
		}
		if files[end], err = os.ReadFile(from + end); err != nil {
			return out, err
		}
	}
	mine, err := backup.ReadKeys(c.managed())
	if err != nil {
		return out, err
	}
	out.Key = freeKey(mine, strings.TrimLeft(filepath.Base(from), "."), files)
	if filepath.Dir(from) == filepath.Clean(c.managed()) {
		out.Key, files = filepath.Base(from), nil // it is one already
	}

	s, err := c.book.Load()
	if err != nil {
		return out, err
	}
	out.Used = []string{}
	uses := func(k string) bool { return k != "" && c.keyPath(k) == from }
	for _, p := range s.Profiles {
		if uses(p.Key) {
			out.Used = append(out.Used, p.Name)
		}
	}
	if look {
		return out, nil
	}
	if err := os.MkdirAll(c.managed(), 0o700); err != nil {
		return out, err
	}
	for end, data := range files {
		if _, there := mine[out.Key+end]; there {
			continue // the same one
		}
		if err := fsutil.WriteFile(filepath.Join(c.managed(), out.Key+end), data, 0o600); err != nil {
			return out, err
		}
	}
	// If this fails the copy stays: a connection may name it already, and trying again finds the same one.
	return out, c.book.UseKey(uses, out.Key)
}

// freeKey is the name a key gets here: its own, unless another key has it.
func freeKey(mine map[string][]byte, name string, files map[string][]byte) string {
	for n := 1; ; n++ {
		as := name
		if n > 1 {
			as = fmt.Sprintf("%s-%d", name, n)
		}
		taken := func(have string) bool {
			return slices.ContainsFunc([]string{"", ".pub", "-cert.pub"}, func(end string) bool {
				// The Mac's disk takes "Deploy" and "deploy" for one file.
				data, ours := files[end]
				return strings.EqualFold(have, as+end) && !(have == as+end && ours && bytes.Equal(data, mine[have]))
			})
		}
		free := as != ""
		for have := range mine {
			free = free && !taken(have)
		}
		if free {
			return as
		}
		if name == "" {
			name = "key"
		}
	}
}
