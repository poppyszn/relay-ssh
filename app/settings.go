package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/poppyszn/relay-ssh/internal/engine"
	"github.com/poppyszn/relay-ssh/internal/fsutil"
)

// What this build is. A release sets both; see the Makefile.
var version, commit = "dev", ""

// name is what the app calls itself; Relay Next is linked with its own.
var name = "Relay"

var shortcut = regexp.MustCompile(`^(Ctrl\+)?(Alt\+)?(Shift\+)?Cmd\+([A-Z0-9,./;'\\\[\]=` + "`" + `-]|Plus|Up|Down|Left|Right)$`)

// prefs takes over the settings that Go has to act on. The page keeps them, and sends them all when it
// starts and after each change.
func (c *core) prefs(body json.RawMessage) error {
	var in struct {
		Lock     int               `json:"lock"` // minutes; 0 is never
		StayOpen bool              `json:"stayOpen"`
		Keys     map[string]string `json:"keys"`
	}
	if err := json.Unmarshal(body, &in); err != nil {
		return err
	}
	for _, k := range in.Keys {
		if k != "" && !shortcut.MatchString(k) {
			return errors.New("that shortcut can't be used")
		}
	}
	c.vault.SetIdle(time.Duration(min(max(in.Lock, 0), 24*60)) * time.Minute)
	c.stayOpen.Store(in.StayOpen)
	if c.setKeys != nil {
		c.setKeys(in.Keys)
	}
	return nil
}

// settingsFile holds the settings that can move to another Mac. The page keeps its own copy and writes this one, so
// that a backup can take it along.
func (c *core) settingsFile() string { return filepath.Join(c.book.Paths.ConfigDir, "settings.json") }

func (c *core) keepSettings(body json.RawMessage) error { return c.writeDown(c.settingsFile(), body) }

// writeDown writes something of the page's own to a file, if it changed.
func (c *core) writeDown(path string, body json.RawMessage) error {
	var in map[string]json.RawMessage
	if err := json.Unmarshal(body, &in); err != nil || in == nil || len(body) > 1<<20 {
		return errors.New("that can't be kept")
	}
	text, err := json.MarshalIndent(in, "", "  ")
	if err != nil {
		return err
	}
	text = append(text, '\n')
	if was, err := os.ReadFile(path); err == nil && bytes.Equal(was, text) {
		return nil
	}
	if err := os.MkdirAll(c.book.Paths.ConfigDir, 0o700); err != nil {
		return err
	}
	return fsutil.WriteFile(path, text, 0o600)
}

// engine is the program that keeps terminals running. It is beside Relay's own.
func (c *core) engine() *engine.Client {
	self, _ := os.Executable()
	return &engine.Client{Dir: filepath.Join(c.book.Paths.ConfigDir, "engine"), Program: filepath.Join(filepath.Dir(self), "relay-engine"), Build: commit}
}

// shells are the ones the system lists as login shells, and the user's own.
func (c *core) shells() []string {
	out := []string{c.shell}
	data, _ := os.ReadFile(c.shellList)
	for _, line := range strings.Split(string(data), "\n") {
		if line = strings.TrimSpace(line); filepath.IsAbs(line) && !slices.Contains(out, line) {
			if info, err := os.Stat(line); err == nil && info.Mode().IsRegular() && info.Mode()&0o111 != 0 {
				out = append(out, line)
			}
		}
	}
	return out
}

// --- backups ---------------------------------------------------------------------------------------------------

var parts = []string{"connections", "keys", "vault", "settings"}

func checkSkip(skip []string) error {
	for _, p := range skip {
		if !slices.Contains(parts, p) {
			return errors.New("unknown part of a backup")
		}
	}
	if !slices.ContainsFunc(parts, func(p string) bool { return !slices.Contains(skip, p) }) {
		return errors.New("choose at least one thing to back up")
	}
	return nil
}
