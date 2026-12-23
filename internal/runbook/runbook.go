// Package runbook stores saved multi-step commands in Relay's own folder. A runbook is a
// readable TOML file: a name and steps with a title and a command template, where {name}
// marks a blank to fill in before running (app/web/src/runbooks.ts reads them).
package runbook

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/BurntSushi/toml"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/fsutil"
)

type Step struct {
	ID      string `json:"id" toml:"id"`
	Title   string `json:"title" toml:"title"`
	Command string `json:"command" toml:"command"`
}

type Runbook struct {
	ID    string `json:"id" toml:"id"`
	Name  string `json:"name" toml:"name"`
	Steps []Step `json:"steps" toml:"step"`
}

type file struct {
	Version  int       `toml:"version"`
	Runbooks []Runbook `toml:"runbook"`
}

const Version = 1

type Store struct{ Path string }

var (
	ident = regexp.MustCompile(`^[A-Za-z0-9_@-]+$`)
	ctrl  = regexp.MustCompile(`[\x00-\x1f\x7f]`)
)

// Check cleans and validates a runbook, giving empty ids to it and its steps.
func Check(r Runbook, others []Runbook) (Runbook, error) {
	r.Name = strings.TrimSpace(r.Name)
	if r.Name == "" {
		return Runbook{}, errors.New("a runbook needs a name")
	}
	if ctrl.MatchString(r.Name) {
		return Runbook{}, errors.New("the name has control characters")
	}
	for _, o := range others {
		if o.ID != r.ID && strings.EqualFold(o.Name, r.Name) {
			return Runbook{}, fmt.Errorf("a runbook called %q already exists", o.Name)
		}
	}
	if r.ID == "" {
		r.ID = config.NewID()
	} else if !ident.MatchString(r.ID) {
		return Runbook{}, fmt.Errorf("invalid runbook id %q", r.ID)
	}
	if len(r.Steps) == 0 {
		return Runbook{}, errors.New("a runbook needs at least one step")
	}
	seen := map[string]bool{}
	for i := range r.Steps {
		s := &r.Steps[i]
		s.Title = strings.TrimSpace(s.Title)
		s.Command = strings.TrimSpace(s.Command)
		if s.Command == "" {
			return Runbook{}, fmt.Errorf("step %d needs a command", i+1)
		}
		if ctrl.MatchString(s.Command) {
			return Runbook{}, fmt.Errorf("step %d has control characters", i+1)
		}
		if s.Title == "" {
			s.Title = s.Command
		}
		if s.ID == "" {
			s.ID = config.NewID()
		} else if !ident.MatchString(s.ID) || seen[s.ID] {
			return Runbook{}, fmt.Errorf("invalid or repeated step id %q", s.ID)
		}
		seen[s.ID] = true
	}
	return r, nil
}

// Load reads every runbook. A missing file is an empty list.
func (s Store) Load() ([]Runbook, error) {
	data, err := os.ReadFile(s.Path)
	if errors.Is(err, os.ErrNotExist) {
		return []Runbook{}, nil
	}
	if err != nil {
		return nil, err
	}
	return Parse(data)
}

// Parse reads the text of a runbooks file.
func Parse(data []byte) ([]Runbook, error) {
	var f file
	if err := toml.Unmarshal(data, &f); err != nil {
		return nil, fmt.Errorf("reading runbooks: %w", err)
	}
	if f.Version != 0 && f.Version != Version {
		return nil, fmt.Errorf("runbooks file has version %d; this Relay reads %d", f.Version, Version)
	}
	if f.Runbooks == nil {
		f.Runbooks = []Runbook{}
	}
	return f.Runbooks, nil
}

func (s Store) saveAll(list []Runbook) error {
	if err := os.MkdirAll(filepath.Dir(s.Path), 0o700); err != nil {
		return err
	}
	var buf bytes.Buffer
	if err := toml.NewEncoder(&buf).Encode(file{Version: Version, Runbooks: list}); err != nil {
		return err
	}
	return fsutil.WriteFile(s.Path, buf.Bytes(), 0o600)
}

// Put adds or replaces one runbook and returns it as saved.
func (s Store) Put(r Runbook) (Runbook, error) {
	list, err := s.Load()
	if err != nil {
		return Runbook{}, err
	}
	r, err = Check(r, list)
	if err != nil {
		return Runbook{}, err
	}
	at := -1
	for i := range list {
		if list[i].ID == r.ID {
			at = i
			break
		}
	}
	if at >= 0 {
		list[at] = r
	} else {
		list = append(list, r)
	}
	return r, s.saveAll(list)
}

// Merge adds the runbooks of a backup and says how many. Mine stay as they are: another one with the same name
// comes in beside it, and one that is here already isn't added again.
func (s Store) Merge(theirs []Runbook) (int, error) {
	list, err := s.Load()
	if err != nil {
		return 0, err
	}
	n := 0
	for _, r := range theirs {
		same := func(o Runbook) bool {
			return (o.Name == r.Name || o.Name == r.Name+restored) && slices.EqualFunc(o.Steps, r.Steps, func(a, b Step) bool {
				return a.Command == b.Command && (a.Title == b.Title || a.Title == "" || b.Title == "")
			})
		}
		if slices.ContainsFunc(list, same) {
			continue
		}
		if slices.ContainsFunc(list, func(o Runbook) bool { return o.ID == r.ID }) {
			r.ID = ""
		}
		r.Steps = slices.Clone(r.Steps)
		name := r.Name
		for i := 0; slices.ContainsFunc(list, func(o Runbook) bool { return strings.EqualFold(o.Name, r.Name) }); i++ {
			if r.Name = name + restored; i > 0 {
				r.Name = fmt.Sprintf("%s (restored %d)", name, i+1)
			}
		}
		if r, err = Check(r, list); err != nil {
			return 0, err
		}
		list = append(list, r)
		n++
	}
	if n == 0 {
		return 0, nil
	}
	return n, s.saveAll(list)
}

const restored = " (restored)"

// Remove deletes a runbook by id.
func (s Store) Remove(id string) error {
	list, err := s.Load()
	if err != nil {
		return err
	}
	out := list[:0]
	for _, r := range list {
		if r.ID != id {
			out = append(out, r)
		}
	}
	return s.saveAll(out)
}
