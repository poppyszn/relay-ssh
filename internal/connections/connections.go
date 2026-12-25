// Package connections changes the saved connections: it adds, edits, removes and imports them, and keeps
// the ssh config generated from them in step. Nothing here connects to anything.
package connections

import (
	"errors"
	"fmt"
	"strings"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/paths"
	"github.com/poppyszn/relay-ssh/internal/sshconfig"
)

// Book is one set of saved connections.
type Book struct {
	Paths paths.Paths
	// Include says ssh reads its config from the same home, so typing `ssh name` should work too.
	Include bool
}

func (b Book) Load() (config.Store, error) { return config.Load(b.Paths.StoreFile) }

// write saves the store and the ssh config that follows from it.
func (b Book) write(s config.Store) error {
	if err := paths.EnsureDirs(b.Paths); err != nil {
		return err
	}
	if err := config.Save(b.Paths.StoreFile, s); err != nil {
		return err
	}
	saved, err := config.Load(b.Paths.StoreFile) // with the ids it was given
	if err != nil {
		return err
	}
	if err := sshconfig.Write(b.Paths, saved); err != nil {
		return err
	}
	if b.Include {
		return sshconfig.EnsureInclude(b.Paths)
	}
	return nil
}

// With returns the store as it would be with p added (id empty) or in the place of the one with that id.
// What the form doesn't show, such as tags, is kept.
func With(s config.Store, id string, p config.Profile) (config.Store, config.Profile, error) {
	out := s
	out.Profiles = append([]config.Profile{}, s.Profiles...)
	if id == "" {
		p.ID = config.NewID()
		out.Profiles = append(out.Profiles, p)
		return out, p, nil
	}
	for i, old := range out.Profiles {
		if old.ID != id {
			continue
		}
		p.ID, p.Tags, p.Domain = old.ID, old.Tags, old.Domain
		out.Profiles[i] = p
		if old.Folder != p.Folder {
			keepFolder(&out, old.Folder)
		}
		return out, p, nil
	}
	return s, p, errors.New("that connection is no longer saved")
}

// Save adds or replaces a connection and returns it. Everything is checked before anything is written.
func (b Book) Save(id string, p config.Profile) (config.Profile, error) {
	s, err := b.Load()
	if err != nil {
		return p, err
	}
	s, p, err = With(s, id, p)
	if err != nil {
		return p, err
	}
	return p, b.write(s)
}

// UseKey has the connections whose key is meant sign in with another one.
func (b Book) UseKey(meant func(key string) bool, key string) error {
	s, err := b.Load()
	if err != nil {
		return err
	}
	changed := false
	for i, p := range s.Profiles {
		if meant(p.Key) && p.Key != key {
			s.Profiles[i].Key, changed = key, true
		}
	}
	if !changed {
		return nil
	}
	return b.write(s)
}

// Remove deletes a connection, unless another one needs it as its jump host.
func (b Book) Remove(id string) error {
	s, err := b.Load()
	if err != nil {
		return err
	}
	var kept []config.Profile
	var gone *config.Profile
	for _, p := range s.Profiles {
		if p.ID == id {
			gone = &p
			continue
		}
		if p.Jump == id {
			return fmt.Errorf("%s connects through it. Change that one first", p.Name)
		}
		kept = append(kept, p)
	}
	if gone == nil {
		return errors.New("that connection is no longer saved")
	}
	s.Profiles = kept
	keepFolder(&s, gone.Folder)
	return b.write(s)
}

// keepFolder makes sure a folder a change has just emptied still exists: folders are the user's.
func keepFolder(s *config.Store, folder string) {
	within := func(path string) bool { return path == folder || strings.HasPrefix(path, folder+"/") }
	if folder == "" {
		return
	}
	for _, p := range s.Profiles {
		if within(p.Folder) {
			return
		}
	}
	for _, f := range s.Folders {
		if within(f) {
			return
		}
	}
	s.Folders = append(append([]string{}, s.Folders...), folder)
}
