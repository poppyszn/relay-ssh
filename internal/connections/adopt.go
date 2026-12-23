package connections

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/fsutil"
	"github.com/poppyszn/relay-ssh/internal/paths"
)

// Adopt fills an empty book with a copy of another Relay's connections, keys, vault, runbooks and settings, and says
// whether it did. The other one is only read. The vault is copied as it is, locked.
func (b Book) Adopt(from paths.Paths) (bool, error) {
	if _, err := os.Stat(b.Paths.ConfigDir); !errors.Is(err, fs.ErrNotExist) {
		return false, err
	}
	s, err := config.Load(from.StoreFile)
	if err != nil {
		return false, err
	}
	if err := paths.EnsureDirs(b.Paths); err != nil {
		return false, err
	}
	files := map[string]string{
		filepath.Join(from.ConfigDir, "vault.age"):     filepath.Join(b.Paths.ConfigDir, "vault.age"),
		filepath.Join(from.ConfigDir, "settings.json"): filepath.Join(b.Paths.ConfigDir, "settings.json"),
		filepath.Join(from.Sandbox, "runbooks.toml"):   filepath.Join(b.Paths.Sandbox, "runbooks.toml"),
	}
	keys, err := os.ReadDir(from.KeysDir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return false, err
	}
	for _, k := range keys {
		if k.Type().IsRegular() {
			files[filepath.Join(from.KeysDir, k.Name())] = filepath.Join(b.Paths.KeysDir, k.Name())
		}
	}
	for old, to := range files {
		data, err := os.ReadFile(old)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err == nil {
			err = fsutil.WriteFile(to, data, 0o600)
		}
		if err != nil {
			return false, err
		}
	}
	return true, b.write(s)
}
