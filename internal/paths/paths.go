// Package paths derives every filesystem location Relay touches from a single
// root directory. Nothing else in the codebase spells out a path, which is what
// lets tests run against t.TempDir() and never see the real home directory.
package paths

import (
	"fmt"
	"os"
	"path/filepath"
)

// Paths is the complete set of locations Relay reads or writes.
//
// Everything from Sandbox down is owned by Relay and may be rewritten freely.
// SSHConfig is shared with the user: only the marked Include block inside it
// belongs to Relay. KnownHosts is shared too, and is only ever merged.
type Paths struct {
	Root       string // the home directory this tree hangs off
	ConfigDir  string // <root>/.config/relay-ssh
	StoreFile  string // <root>/.config/relay-ssh/connections.toml -- the source of truth
	SSHDir     string // <root>/.ssh
	SSHConfig  string // <root>/.ssh/config       -- shared; only the marked block is ours
	Sandbox    string // <root>/.ssh/relay-ssh.d       -- entirely ours
	GenConfig  string // <root>/.ssh/relay-ssh.d/config
	KeysDir    string // <root>/.ssh/relay-ssh.d/keys
	KnownHosts string // <root>/.ssh/known_hosts  -- shared; merged, never overwritten
}

// Name is what Relay's folders are called. Relay Next, the app that is built beside Relay until it takes its place, is
// linked with another one, so neither touches what the other keeps.
var Name = Usual

const Usual = "relay-ssh"

// New builds the path set for a given home directory.
//
// The config directory is $HOME/.config/relay-ssh on every platform. This
// deliberately does not use os.UserConfigDir, which on macOS returns
// ~/Library/Application Support -- a location that is awkward to back up by
// hand and surprising to anyone who expects dotfile conventions.
func New(root string) Paths { return Of(root, Name) }

// Of is New for the Relay of a given name.
func Of(root, name string) Paths {
	cfg := filepath.Join(root, ".config", name)
	ssh := filepath.Join(root, ".ssh")
	sandbox := filepath.Join(ssh, name+".d")
	return Paths{
		Root:       root,
		ConfigDir:  cfg,
		StoreFile:  filepath.Join(cfg, "connections.toml"),
		SSHDir:     ssh,
		SSHConfig:  filepath.Join(ssh, "config"),
		Sandbox:    sandbox,
		GenConfig:  filepath.Join(sandbox, "config"),
		KeysDir:    filepath.Join(sandbox, "keys"),
		KnownHosts: filepath.Join(ssh, "known_hosts"),
	}
}

// EnsureDirs creates every directory Relay writes into, at 0700. It is safe to
// call repeatedly.
func EnsureDirs(p Paths) error {
	for _, dir := range []string{p.ConfigDir, p.SSHDir, p.Sandbox, p.KeysDir} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return fmt.Errorf("creating %s: %w", dir, err)
		}
		if err := os.Chmod(dir, 0o700); err != nil {
			return fmt.Errorf("setting permissions on %s: %w", dir, err)
		}
	}
	return nil
}
