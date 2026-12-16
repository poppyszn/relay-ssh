// Package sshconfig knows how saved connections appear in OpenSSH's configuration. It only
// reads: writing the generated config returns with the connection editor.
package sshconfig

import (
	"os"
	"strings"
	"unicode"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/paths"
)

const (
	beginMarker = "# >>> relay-ssh managed block >>>"
	endMarker   = "# <<< relay-ssh managed block <<<"
)

// Alias is the Host name `ssh <alias>` uses for a profile: its name while no other ssh
// profile shares it, otherwise "Folder/name" (whitespace becomes '_'). A shared name
// at the top level keeps the bare name.
func Alias(s config.Store, p config.Profile) string {
	if p.Folder == "" {
		return p.Name
	}
	for _, o := range s.Profiles {
		if o.ID != p.ID && o.Name == p.Name && !o.IsRDP() {
			return strings.Map(func(r rune) rune {
				if unicode.IsSpace(r) {
					return '_'
				}
				return r
			}, p.Address())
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

// ConfigArgs is what ssh needs before a saved alias. Nothing, when the user's own config already
// includes Relay's (so their settings apply too); otherwise Relay's generated file by name. home
// is the folder ssh itself will read ~/.ssh/config from.
func ConfigArgs(p paths.Paths, home string) []string {
	if p.Root == home {
		if data, err := os.ReadFile(p.SSHConfig); err == nil && blockActive(string(data)) {
			return nil
		}
	}
	return []string{"-F", p.GenConfig}
}
