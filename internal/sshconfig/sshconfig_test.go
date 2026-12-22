package sshconfig

import (
	"os"
	"slices"
	"testing"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/paths"
)

func TestAliasUsesTheFolderOnlyWhenANameIsShared(t *testing.T) {
	s := config.Store{Profiles: []config.Profile{
		{ID: "@1", Name: "db", Folder: "Prod env"}, {ID: "@2", Name: "db", Folder: "Stage"},
		{ID: "@3", Name: "web", Folder: "Prod env"}, {ID: "@4", Name: "web", Folder: "Win", Protocol: config.ProtocolRDP},
		{ID: "@5", Name: "db", Folder: "C#"}, {ID: "@6", Name: "db", Folder: "-web*,!a@b:%h\""}, {ID: "@7", Name: "db", Folder: "Zürich/ẹ"},
	}}
	for i, want := range []string{"Prod_env/db", "Stage/db", "web", "Win/web", "C_/db", "_web___a_b__h_/db", "Zürich/ẹ/db"} {
		if got := Alias(s, s.Profiles[i]); got != want {
			t.Errorf("Alias(%s) = %q, want %q", s.Profiles[i].Address(), got, want)
		}
	}
}

func TestConfigArgs(t *testing.T) {
	block := beginMarker + "\nInclude ~/.ssh/relay-ssh.d/config\n" + endMarker + "\n"
	for name, c := range map[string]struct {
		content   string
		otherHome bool
		include   bool
	}{
		"no config file":       {"", false, false},
		"block first":          {block + "\nHost *\n  User me\n", false, true},
		"block after comments": {"# mine\nUser me\n" + block, false, true},
		"block inside a Host":  {"Host *\n  User me\n" + block, false, false},
		"another home folder":  {block, true, false},
	} {
		t.Run(name, func(t *testing.T) {
			p := paths.New(t.TempDir())
			if err := paths.EnsureDirs(p); err != nil {
				t.Fatal(err)
			}
			if c.content != "" {
				if err := os.WriteFile(p.SSHConfig, []byte(c.content), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			home := p.Root
			if c.otherHome {
				home = t.TempDir()
			}
			want := []string{"-F", p.GenConfig}
			if c.include {
				want = nil
			}
			if got := ConfigArgs(p, home); !slices.Equal(got, want) {
				t.Errorf("ConfigArgs = %q, want %q", got, want)
			}
		})
	}
}
