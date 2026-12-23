package connections

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/paths"
)

func TestASecondRelayStartsWithACopy(t *testing.T) {
	root := t.TempDir()
	old := Book{Paths: paths.New(root)}
	if _, err := old.Save("", config.Profile{Name: "web", Protocol: config.ProtocolSSH, Host: "10.0.0.1", User: "me", Port: 22, Auth: "key", Key: "deploy"}); err != nil {
		t.Fatal(err)
	}
	put := func(path, text string) {
		if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	put(filepath.Join(old.Paths.KeysDir, "deploy"), "KEY")
	put(filepath.Join(old.Paths.ConfigDir, "vault.age"), "LOCKED")
	put(filepath.Join(old.Paths.Sandbox, "runbooks.toml"), "# books\n")
	mine, _ := os.ReadFile(filepath.Join(old.Paths.SSHDir, "config"))

	defer func(was string) { paths.Name = was }(paths.Name)
	paths.Name = "relay-next"
	b := Book{Paths: paths.New(root)}
	if did, err := b.Adopt(old.Paths); !did || err != nil {
		t.Fatalf("%v, %v", did, err)
	}
	for path, want := range map[string]string{b.Paths.KeysDir + "/deploy": "KEY", b.Paths.ConfigDir + "/vault.age": "LOCKED", b.Paths.Sandbox + "/runbooks.toml": "# books\n"} {
		if got, _ := os.ReadFile(path); string(got) != want {
			t.Errorf("%s: %q", path, got)
		}
	}
	made, _ := os.ReadFile(b.Paths.GenConfig)
	if !strings.Contains(string(made), "~/.ssh/relay-next.d/keys/deploy") || strings.Contains(string(made), "relay-ssh.d") {
		t.Errorf("its ssh config uses the other one's keys:\n%s", made)
	}
	if s, err := b.Load(); err != nil || len(s.Profiles) != 1 {
		t.Errorf("%+v, %v", s, err)
	}
	if now, _ := os.ReadFile(filepath.Join(old.Paths.SSHDir, "config")); string(now) != string(mine) {
		t.Error("the user's ssh config was changed")
	}
	if did, err := b.Adopt(old.Paths); did || err != nil {
		t.Errorf("a second time: %v, %v", did, err)
	}
}
