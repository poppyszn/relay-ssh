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

func TestWhenABackupIsPlanned(t *testing.T) {
	at := func(s string) time.Time {
		got, err := time.ParseInLocation("Mon 2006-01-02 15:04", s, time.Local)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	for _, k := range []struct {
		s               schedule
		now, last, next string
	}{
		{schedule{Every: "day", At: "09:00"}, "Thu 2026-12-17 08:59", "Wed 2026-12-16 09:00", "Thu 2026-12-17 09:00"},
		{schedule{Every: "day", At: "09:00"}, "Thu 2026-12-17 09:00", "Thu 2026-12-17 09:00", "Fri 2026-12-18 09:00"},
		{schedule{Every: "week", Day: 1, At: "18:30"}, "Thu 2026-12-17 10:00", "Mon 2026-12-14 18:30", "Mon 2026-12-21 18:30"},
		{schedule{Every: "week", Day: 4, At: "18:30"}, "Thu 2026-12-17 10:00", "Thu 2026-12-10 18:30", "Thu 2026-12-17 18:30"},
		{schedule{Every: "week", Day: 0, At: "00:00"}, "Sat 2026-01-03 10:00", "Sun 2025-12-28 00:00", "Sun 2026-01-04 00:00"},
		{schedule{Every: "month", Day: 28, At: "09:00"}, "Sun 2026-03-01 10:00", "Sat 2026-02-28 09:00", "Sat 2026-03-28 09:00"},
		{schedule{Every: "month", Day: 1, At: "09:00"}, "Thu 2026-12-17 10:00", "Tue 2026-12-01 09:00", "Fri 2027-01-01 09:00"},
	} {
		if last, next := k.s.slots(at(k.now)); !last.Equal(at(k.last)) || !next.Equal(at(k.next)) {
			t.Errorf("%+v at %s: %v and %v", k.s, k.now, last, next)
		}
	}
}

func TestAScheduledBackupNeedsNoPassphraseUntilItIsOpened(t *testing.T) {
	c, _ := vaultCore(t)
	c.backupWork = 8
	write(t, filepath.Join(c.managed(), "deploy"), "PRIVATE KEY 1")
	dir := filepath.Join(c.user, "Documents", "Relay Backups")
	made := func() []string { got, _ := filepath.Glob(filepath.Join(dir, "*.relay")); return got }
	if err := c.scheduleDue(time.Now()); err != nil || len(made()) != 0 {
		t.Fatalf("a backup was made while it is off: %v, %v", made(), err)
	}
	if _, err := try[any](t, c, "schedule-on", map[string]string{"passphrase": "short"}); err == nil {
		t.Error("a short passphrase was accepted")
	}
	for _, bad := range []map[string]any{
		{"every": "hour", "at": "09:00"}, {"every": "week", "day": 7, "at": "09:00"}, {"every": "month", "day": 31, "at": "09:00"}, {"every": "day", "at": "9"},
		{"every": "day", "at": "09:00", "skip": []string{"connections", "keys", "vault"}}, {"every": "day", "at": "09:00", "skip": []string{"all"}},
	} {
		if _, err := try[any](t, c, "schedule-set", bad); err == nil {
			t.Errorf("accepted %v", bad)
		}
	}
	ask[any](t, c, "schedule-set", map[string]any{"every": "day", "at": "00:00", "skip": []string{"keys"}, "keep": 2})
	if got := ask[map[string]any](t, c, "schedule-on", map[string]string{"passphrase": passphrase}); got["on"] != true || got["last"] == nil || got["every"] != "day" {
		t.Errorf("on: %v", got)
	}
	if len(made()) != 1 {
		t.Fatalf("made %v", made())
	}
	note, _ := os.ReadFile(c.scheduleFile())
	if strings.Contains(string(note), passphrase) || strings.Contains(string(note), "AGE-SECRET") {
		t.Error("what opens the backups is in the file")
	}
	data, _ := os.ReadFile(made()[0])
	if set, err := backup.Open(data, passphrase); err != nil || len(set.Store.Profiles) != 3 || len(set.Keys) != 0 || len(set.Without) != 1 {
		t.Errorf("%+v, %v", set, err)
	}

	// Only what the schedule made is deleted, and only beyond how many to keep.
	first, mine := made()[0], filepath.Join(dir, "relay-backup-2020-01-01.relay")
	write(t, mine, "made by hand")
	for day, files := range []int{2, 3, 3, 3} { // with the one made by hand
		now := time.Now().AddDate(0, 0, day)
		for range 2 {
			if err := c.scheduleDue(now); err != nil || len(made()) != files {
				t.Errorf("after %d days: %v, %v", day, made(), err)
			}
		}
	}
	if _, err := os.Stat(first); err == nil {
		t.Error("the oldest is still there")
	}
	if _, err := os.Stat(mine); err != nil {
		t.Error("a backup made by hand was deleted")
	}

	// A chosen folder that has gone isn't made: it may be on a disk that isn't connected.
	gone := filepath.Join(t.TempDir(), "disk")
	c.pickDir = func(string) (string, error) { return gone, nil }
	ask[any](t, c, "schedule-dir", nil)
	if err := c.scheduleDue(time.Now().AddDate(0, 0, 9)); err == nil {
		t.Error("it went somewhere")
	}
	if got := ask[map[string]any](t, c, "schedule-off", nil); got["on"] != false || got["keep"] != 2.0 {
		t.Errorf("off: %v", got)
	}
}

func TestTheFirstWeeklyScheduleGoesOn(t *testing.T) {
	c, _ := vaultCore(t)
	old := filepath.Join(filepath.Dir(c.scheduleFile()), "weekly-backup.json")
	write(t, old, `{"recipient": "age1x", "sealed": "x", "last": "2026-12-16T10:00:00Z"}`)
	got := ask[map[string]any](t, c, "schedule", nil)
	if got["on"] != true || got["every"] != "week" || got["at"] != "09:00" || got["last"] == nil {
		t.Errorf("%v", got)
	}
	ask[any](t, c, "schedule-off", nil)
	if _, err := os.Stat(old); err == nil || ask[map[string]any](t, c, "schedule", nil)["on"] != false {
		t.Error("the old file turns it on again")
	}
}
