package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/poppyszn/relay-ssh/internal/backup"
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

// --- backups by themselves ---------------------------------------------------------------------------------

// schedule is kept in a file beside the connections. It holds no passphrase and nothing that opens a backup
// without it. Without a Lock it is off, and the rest is still remembered.
type schedule struct {
	backup.Lock
	Every string    `json:"every"` // day, week or month
	Day   int       `json:"day"`   // of the week, from Sunday as 0, or of the month, from 1 to 28
	At    string    `json:"at"`    // 09:00
	Skip  []string  `json:"skip"`  // what stays out, of parts
	Dir   string    `json:"dir"`   // "" is the usual folder
	Keep  int       `json:"keep"`  // how many of Made stay; 0 is all
	Made  []string  `json:"made"`  // what the schedule made, oldest first. Nothing else is ever deleted
	Last  time.Time `json:"last"`
}

var parts = []string{"connections", "keys", "vault", "runbooks", "settings"}

func (s *schedule) on() bool { return s.Recipient != "" }

func (s *schedule) check() error {
	_, err := time.Parse("15:04", s.At)
	day := s.Every == "day" || s.Every == "week" && s.Day >= 0 && s.Day <= 6 || s.Every == "month" && s.Day >= 1 && s.Day <= 28
	if err != nil || !day || s.Keep < 0 {
		return errors.New("that schedule can't be used")
	}
	return checkSkip(s.Skip)
}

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

// slots are the latest time a backup was planned for, and the one after it.
func (s *schedule) slots(now time.Time) (last, next time.Time) {
	at, _ := time.Parse("15:04", s.At)
	y, m, d := now.Date()
	months, days := 0, 1
	switch s.Every {
	case "week":
		d, days = d-(int(now.Weekday())-s.Day+7)%7, 7
	case "month":
		d, months, days = s.Day, 1, 0
	}
	// Built anew each time, so a change to summer time moves nothing.
	slot := func(n int) time.Time {
		return time.Date(y, m+time.Month(n*months), d+n*days, at.Hour(), at.Minute(), 0, 0, now.Location())
	}
	if slot(0).After(now) {
		return slot(-1), slot(0)
	}
	return slot(0), slot(1)
}

func (c *core) scheduleFile() string {
	return filepath.Join(filepath.Dir(c.book.Paths.StoreFile), "backups.json")
}

func (c *core) scheduleDir(s *schedule) string {
	if s.Dir != "" {
		return s.Dir
	}
	return filepath.Join(c.user, "Documents", "Relay Backups")
}

func (c *core) schedule() (*schedule, error) {
	s := &schedule{Every: "week", Day: 1, At: "09:00"}
	data, err := os.ReadFile(c.scheduleFile())
	if errors.Is(err, fs.ErrNotExist) { // the first version knew only every week, under this name
		data, err = os.ReadFile(filepath.Join(filepath.Dir(c.scheduleFile()), "weekly-backup.json"))
	}
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	} else if err != nil {
		return nil, err
	}
	if json.Unmarshal(data, s) != nil || s.check() != nil {
		return nil, fmt.Errorf("the backup schedule can't be read. Delete %s to start again", c.short(c.scheduleFile()))
	}
	return s, nil
}

func (c *core) scheduleSave(s *schedule) error {
	note, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(c.scheduleFile()), 0o700); err != nil {
		return err
	}
	if err := fsutil.WriteFile(c.scheduleFile(), append(note, '\n'), 0o600); err != nil {
		return err
	}
	_ = os.Remove(filepath.Join(filepath.Dir(c.scheduleFile()), "weekly-backup.json"))
	return nil
}

func (c *core) scheduleShown(s *schedule, now time.Time) any {
	_, next := s.slots(now)
	out := map[string]any{"on": s.on(), "every": s.Every, "day": s.Day, "at": s.At, "skip": append([]string{}, s.Skip...),
		"keep": s.Keep, "dir": c.short(c.scheduleDir(s)), "next": next}
	if s.on() && !s.Last.IsZero() {
		out["last"] = s.Last
	}
	return out
}

// scheduled answers the settings page, and always with the schedule as it is now.
func (c *core) scheduled(kind string, body json.RawMessage) (any, error) {
	dir := ""
	if kind == "schedule-dir" { // before the lock: someone is choosing
		s, err := c.schedule()
		if err != nil {
			return nil, err
		}
		from := c.scheduleDir(s)
		if _, err := os.Stat(from); err != nil {
			from = c.user
		}
		if dir, err = c.pickDir(from); err != nil {
			return nil, err
		}
	}
	c.scheduleMu.Lock()
	defer c.scheduleMu.Unlock()
	s, err := c.schedule()
	if err != nil {
		return nil, err
	}
	switch kind {
	case "schedule-set":
		in := struct {
			Every string   `json:"every"`
			Day   int      `json:"day"`
			At    string   `json:"at"`
			Skip  []string `json:"skip"`
			Keep  int      `json:"keep"`
		}{}
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		s.Every, s.Day, s.At, s.Skip, s.Keep = in.Every, in.Day, in.At, in.Skip, in.Keep
		if err = s.check(); err == nil {
			err = c.scheduleSave(s)
		}
	case "schedule-dir":
		if dir != "" {
			s.Dir = dir
			err = c.scheduleSave(s)
		}
	case "schedule-on": // also sets another passphrase
		var in struct {
			Passphrase string `json:"passphrase"`
		}
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		if len([]rune(in.Passphrase)) < minPassphrase {
			return nil, fmt.Errorf("a backup passphrase needs at least %d characters", minPassphrase)
		}
		if s.Lock, err = backup.NewLock(in.Passphrase, c.backupWork); err != nil {
			return nil, err
		}
		// The first one is made straight away, so a problem shows while someone is looking.
		err = c.scheduleMake(s, time.Now())
	case "schedule-off":
		s.Lock = backup.Lock{}
		err = c.scheduleSave(s)
	}
	if err != nil {
		return nil, err
	}
	return c.scheduleShown(s, time.Now()), nil
}

// scheduleDue makes a backup if one was planned since the last.
func (c *core) scheduleDue(now time.Time) error {
	c.scheduleMu.Lock()
	defer c.scheduleMu.Unlock()
	s, err := c.schedule()
	if err != nil || !s.on() {
		return err
	}
	if planned, _ := s.slots(now); !s.Last.Before(planned) && !s.Last.After(now) {
		return nil
	}
	return c.scheduleMake(s, now)
}

func (c *core) scheduleMake(s *schedule, now time.Time) error {
	set, err := c.gather(s.Skip)
	if err != nil {
		return err
	}
	data, err := backup.PackLocked(set, s.Lock)
	if err != nil {
		return err
	}
	dir := c.scheduleDir(s)
	if s.Dir == "" {
		err = os.MkdirAll(dir, 0o700)
	} else if _, err = os.Stat(dir); err != nil { // a disk that isn't connected, perhaps
		err = fmt.Errorf("the folder %s isn't there", c.short(dir))
	}
	if err != nil {
		return err
	}
	path := freeName(dir, "relay-auto-", now)
	if err := fsutil.WriteFile(path, data, 0o600); err != nil {
		return err
	}
	s.Last, s.Made = now.Truncate(time.Second), append(s.Made, path)
	var old []string
	if n := len(s.Made) - s.Keep; s.Keep > 0 && n > 0 {
		old, s.Made = s.Made[:n], s.Made[n:]
	}
	if err := c.scheduleSave(s); err != nil {
		return err
	}
	for _, path := range old {
		if ok, _ := filepath.Match("relay-auto-*.relay", filepath.Base(path)); ok {
			_ = os.Remove(path)
		}
	}
	return nil
}

// keepBackingUp looks once a minute while the app runs. After a failure it waits an hour, and tells it once.
func (c *core) keepBackingUp() {
	told, wait := "", time.Minute
	for {
		time.Sleep(wait)
		err := c.scheduleDue(time.Now())
		if wait = time.Minute; err == nil {
			told = ""
			continue
		}
		wait = time.Hour
		if err.Error() != told {
			told = err.Error()
			log.Print("scheduled backup: ", err)
			c.tell("notice", "The scheduled backup didn't work: "+told)
		}
	}
}
