package sshconfig

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/poppyszn/relay-ssh/internal/paths"
)

func TestEnsureIncludeCreatesNewFile(t *testing.T) {
	p := paths.New(t.TempDir())
	if err := paths.EnsureDirs(p); err != nil {
		t.Fatal(err)
	}
	if err := EnsureInclude(p); err != nil {
		t.Fatalf("EnsureInclude: %v", err)
	}
	data, err := os.ReadFile(p.SSHConfig)
	if err != nil {
		t.Fatalf("reading config: %v", err)
	}
	if string(data) != block {
		t.Errorf("created config = %q, want %q", string(data), block)
	}
	info, err := os.Stat(p.SSHConfig)
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Errorf("mode = %o, want 600", perm)
	}
}

func TestEnsureIncludeIsIdempotent(t *testing.T) {
	p := paths.New(t.TempDir())
	if err := paths.EnsureDirs(p); err != nil {
		t.Fatal(err)
	}
	if err := EnsureInclude(p); err != nil {
		t.Fatalf("first EnsureInclude: %v", err)
	}
	data1, _ := os.ReadFile(p.SSHConfig)
	if err := EnsureInclude(p); err != nil {
		t.Fatalf("second EnsureInclude: %v", err)
	}
	data2, _ := os.ReadFile(p.SSHConfig)
	if string(data1) != string(data2) {
		t.Errorf("EnsureInclude not idempotent")
	}
}

func TestEnsureIncludePreservesPermissions(t *testing.T) {
	p := paths.New(t.TempDir())
	if err := paths.EnsureDirs(p); err != nil {
		t.Fatal(err)
	}
	existingConfig := "Host legacy\n    HostName legacy.example.com\n"
	if err := os.WriteFile(p.SSHConfig, []byte(existingConfig), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := EnsureInclude(p); err != nil {
		t.Fatalf("EnsureInclude: %v", err)
	}
	info, err := os.Stat(p.SSHConfig)
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm != 0o644 {
		t.Errorf("mode = %o, want 644 (preserved)", perm)
	}
}

func TestEnsureIncludePrependsToExistingConfig(t *testing.T) {
	p := paths.New(t.TempDir())
	if err := paths.EnsureDirs(p); err != nil {
		t.Fatal(err)
	}
	existingConfig := "Host legacy\n    HostName legacy.example.com\n"
	if err := os.WriteFile(p.SSHConfig, []byte(existingConfig), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := EnsureInclude(p); err != nil {
		t.Fatalf("EnsureInclude: %v", err)
	}
	data, _ := os.ReadFile(p.SSHConfig)
	content := string(data)
	if !blockActive(content) {
		t.Error("block not at top after EnsureInclude")
	}
	if !contains(content, "Host legacy") {
		t.Error("existing config was deleted")
	}
}

func contains(s, substr string) bool {
	// Just a helper since we only import testing
	for i := 0; i <= len(s)-len(substr); i++ {
		if s[i:i+len(substr)] == substr {
			return true
		}
	}
	return false
}

func TestEnsureIncludeFollowsALink(t *testing.T) {
	p := paths.New(t.TempDir())
	if err := paths.EnsureDirs(p); err != nil {
		t.Fatal(err)
	}
	real := filepath.Join(p.Root, "dotfiles-ssh-config")
	if err := os.WriteFile(real, []byte("Host x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(real, p.SSHConfig); err != nil {
		t.Fatal(err)
	}
	if err := EnsureInclude(p); err != nil {
		t.Fatal(err)
	}
	if info, _ := os.Lstat(p.SSHConfig); info.Mode()&os.ModeSymlink == 0 {
		t.Error("the link was replaced by a file")
	}
	if data, _ := os.ReadFile(real); string(data) != block+"\nHost x\n" {
		t.Errorf("the file holds %q", data)
	}
}
