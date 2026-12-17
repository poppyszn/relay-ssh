package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/poppyszn/relay-ssh/internal/backup"
	"github.com/poppyszn/relay-ssh/internal/fsutil"
)

// What this build is. A release sets both; see the Makefile.
var version, commit = "dev", ""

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

// --- a backup every week ---------------------------------------------------------------------------------

// schedule is kept in a file beside the connections. It holds no passphrase and nothing that opens a backup
// without it.
type schedule struct {
	backup.Lock
	Last time.Time `json:"last"`
}

const week = 7 * 24 * time.Hour

func (c *core) weeklyFile() string {
	return filepath.Join(filepath.Dir(c.book.Paths.StoreFile), "weekly-backup.json")
}

func (c *core) weeklyDir() string { return filepath.Join(c.user, "Documents", "Relay Backups") }

// weekly is the schedule, or nil when it is off.
func (c *core) weekly() (*schedule, error) {
	data, err := os.ReadFile(c.weeklyFile())
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	var s schedule
	if err := json.Unmarshal(data, &s); err != nil || s.Recipient == "" {
		return nil, errors.New("the weekly backup's settings can't be read. Turn it off and on again")
	}
	return &s, nil
}

func (c *core) weeklyShown(s *schedule) any {
	out := map[string]any{"on": s != nil, "dir": c.short(c.weeklyDir())}
	if s != nil && !s.Last.IsZero() {
		out["last"] = s.Last
	}
	return out
}

// weeklyOn makes the first backup straight away, so a problem shows while someone is looking.
func (c *core) weeklyOn(passphrase string) (any, error) {
	if len([]rune(passphrase)) < minPassphrase {
		return nil, errors.New("a backup passphrase needs at least 12 characters")
	}
	l, err := backup.NewLock(passphrase, c.backupWork)
	if err != nil {
		return nil, err
	}
	c.weeklyMu.Lock()
	defer c.weeklyMu.Unlock()
	s := &schedule{Lock: l}
	if err := c.weeklyMake(s, time.Now()); err != nil {
		return nil, err
	}
	return c.weeklyShown(s), nil
}

func (c *core) weeklyOff() error {
	c.weeklyMu.Lock()
	defer c.weeklyMu.Unlock()
	if err := os.Remove(c.weeklyFile()); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// weeklyDue makes a backup if the last one is a week old.
func (c *core) weeklyDue(now time.Time) error {
	c.weeklyMu.Lock()
	defer c.weeklyMu.Unlock()
	s, err := c.weekly()
	if err != nil || s == nil || now.Sub(s.Last) < week && !s.Last.After(now) {
		return err
	}
	return c.weeklyMake(s, now)
}

func (c *core) weeklyMake(s *schedule, now time.Time) error {
	set, err := c.gather(true)
	if err != nil {
		return err
	}
	data, err := backup.PackLocked(set, s.Lock)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(c.weeklyDir(), 0o700); err != nil {
		return err
	}
	if err := fsutil.WriteFile(freeName(c.weeklyDir(), now), data, 0o600); err != nil {
		return err
	}
	s.Last = now.Truncate(time.Second)
	note, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(c.weeklyFile()), 0o700); err != nil {
		return err
	}
	return fsutil.WriteFile(c.weeklyFile(), append(note, '\n'), 0o600)
}

// everyWeek looks once an hour while the app runs. A failure is told once, not every hour.
func (c *core) everyWeek() {
	told := ""
	for time.Sleep(time.Minute); ; time.Sleep(time.Hour) {
		err := c.weeklyDue(time.Now())
		if err == nil {
			told = ""
			continue
		}
		if err.Error() != told {
			told = err.Error()
			log.Print("weekly backup: ", err)
			c.tell("notice", "The weekly backup didn't work: "+told)
		}
	}
}
