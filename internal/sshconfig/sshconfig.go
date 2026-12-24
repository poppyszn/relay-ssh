// Package sshconfig knows how saved connections appear in OpenSSH's configuration. Everything
// else about connecting is left to ssh.
package sshconfig

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/fsutil"
	"github.com/poppyszn/relay-ssh/internal/paths"
)

const (
	beginMarker = "# >>> relay-ssh managed block >>>"
	endMarker   = "# <<< relay-ssh managed block <<<"
	block       = beginMarker + "\nInclude ~/.ssh/relay-ssh.d/config\n" + endMarker + "\n"
)

// Alias is the Host name `ssh <alias>` uses for a profile: its name while no other ssh
// profile shares it, otherwise "Folder/name". A folder may have any name, so whatever ssh
// could read as a pattern, a comment, an option or a user becomes '_'. A shared name at the
// top level keeps the bare name.
func Alias(s config.Store, p config.Profile) string {
	if p.Folder == "" {
		return p.Name
	}
	for _, o := range s.Profiles {
		if o.ID != p.ID && o.Name == p.Name && o.InSSHConfig() {
			alias := strings.Map(func(r rune) rune {
				if unicode.IsLetter(r) || unicode.IsMark(r) || unicode.IsDigit(r) || strings.ContainsRune("._-/", r) {
					return r
				}
				return '_'
			}, p.Address())
			if alias[0] == '-' {
				alias = "_" + alias[1:]
			}
			return alias
		}
	}
	return p.Name
}

// blockActive reports whether the managed Include block is in the config and comes before any
// Host or Match line. Further down it would only apply inside that section.
func blockActive(content string) bool {
	if !strings.Contains(content, endMarker) {
		return false
	}
	for _, line := range strings.Split(content, "\n") {
		line = strings.ToLower(strings.TrimSpace(line))
		if line == beginMarker {
			return true
		}
		if strings.HasPrefix(line, "host ") || strings.HasPrefix(line, "match ") {
			return false
		}
	}
	return false
}

// EnsureInclude puts the managed block at the top of the user's ssh config unless it is already there,
// creating the file if there is none. The top, because ssh uses the first value it sees. An existing file
// keeps its permissions, and a link (dotfiles are often linked) keeps pointing where it did.
func EnsureInclude(p paths.Paths) error {
	path, mode := p.SSHConfig, os.FileMode(0o600)
	if real, err := filepath.EvalSymlinks(path); err == nil {
		path = real
	}
	data, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if strings.Contains(string(data), beginMarker) && strings.Contains(string(data), endMarker) {
		return nil
	}
	if info, err := os.Stat(path); err == nil {
		mode = info.Mode().Perm()
	}
	text := block
	if len(data) > 0 {
		text += "\n" + string(data)
	}
	if err := fsutil.WriteFile(path, []byte(text), mode); err != nil {
		return fmt.Errorf("updating %s: %w", path, err)
	}
	return nil
}

// ConfigArgs is what ssh needs before a saved alias. Nothing, when the user's own config already
// includes Relay's (so their settings apply too); otherwise Relay's generated file by name. home
// is the folder ssh itself will read ~/.ssh/config from.
func ConfigArgs(p paths.Paths, home string) []string {
	if p.Root == home && paths.Name == paths.Usual {
		if data, err := os.ReadFile(p.SSHConfig); err == nil && blockActive(string(data)) {
			return nil
		}
	}
	return []string{"-F", p.GenConfig}
}
