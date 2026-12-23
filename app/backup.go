package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/poppyszn/relay-ssh/internal/backup"
	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/connections"
	"github.com/poppyszn/relay-ssh/internal/fsutil"
	"github.com/poppyszn/relay-ssh/internal/runbook"
	"github.com/poppyszn/relay-ssh/internal/vault"
)

// opened is the backup on screen. The page never names a file: the user chose it in the system's dialog.
type opened struct {
	name string
	data []byte
	set  *backup.Set // once the passphrase was right
}

// maxFile is more than any backup Pack makes.
const maxFile = 80 << 20

const minPassphrase = 12

type linkedKey struct {
	Key     string   `json:"key"`
	Used    []string `json:"used"`
	Missing bool     `json:"missing"` // managed by Relay, but the file isn't there
}

// backups answers everything about making and restoring a backup.
func (c *core) backups(kind string, body json.RawMessage) (any, error) {
	var in struct {
		Passphrase string                        `json:"passphrase"`
		Vault      bool                          `json:"vault"`
		Settings   bool                          `json:"settings"`
		Skip       []string                      `json:"skip"`
		Choices    map[string]connections.Choice `json:"choices"`
		Master     string                        `json:"master"`
		Mine       string                        `json:"mine"`
		ID         string                        `json:"id"`
		Command    string                        `json:"command"`
	}
	if err := json.Unmarshal(body, &in); err != nil {
		return nil, err
	}
	switch kind {
	case "backup":
		return c.backupContents()
	case "backup-choose":
		c.mu.Lock()
		to := c.backupTo
		c.mu.Unlock()
		path, err := c.pickSave(filepath.Dir(to), filepath.Base(to))
		if err != nil || path == "" {
			return c.short(to), err
		}
		if filepath.Ext(path) == "" {
			path += ".relay"
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		c.backupTo, c.backupOver = path, true // the dialog has asked about replacing a file
		return c.short(path), nil
	case "backup-make":
		return c.backupMake(in.Passphrase, in.Skip)
	case "schedule", "schedule-set", "schedule-dir", "schedule-on", "schedule-off":
		return c.scheduled(kind, body)
	case "restore-choose":
		return c.restoreChoose()
	case "restore-open":
		return c.restoreOpen(in.Passphrase)
	case "restore-do":
		return c.restoreDo(in.Choices, in.Vault, in.Settings)
	case "restore-close":
		c.mu.Lock()
		defer c.mu.Unlock()
		c.restoring = nil
		return nil, nil
	case "vault-merge":
		return c.vaultMerge(in.Master, in.Mine)
	case "vault-merge-drop":
		return nil, os.Remove(c.waiting())
	case "trust":
		c.mu.Lock()
		defer c.mu.Unlock()
		return nil, c.book.Trust(in.ID, in.Command)
	}
	return nil, errors.New("unknown request")
}

// waiting is a vault from a backup that hasn't been merged yet, still locked.
func (c *core) waiting() string {
	return filepath.Join(filepath.Dir(c.book.Paths.StoreFile), "vault-from-backup.age")
}

func isLinked(key string) bool { return strings.HasPrefix(key, "/") || strings.HasPrefix(key, "~") }

func privateNames(keys map[string][]byte) []string {
	return slices.DeleteFunc(slices.AppendSeq([]string{}, maps.Keys(keys)), backup.IsPublic)
}

func folders(s config.Store) int {
	seen := map[string]bool{}
	for _, p := range s.Profiles {
		if p.Folder != "" {
			seen[p.Folder] = true
		}
	}
	for _, f := range s.Folders {
		seen[f] = true
	}
	return len(seen)
}

// freeName is where a backup made that day can go without replacing another.
func freeName(dir, start string, day time.Time) string {
	for n := 1; ; n++ {
		name := start + day.Format(time.DateOnly)
		if n > 1 {
			name += fmt.Sprintf("-%d", n)
		}
		path := filepath.Join(dir, name+".relay")
		if _, err := os.Lstat(path); err != nil {
			return path
		}
	}
}

// backupContents says what a backup made now would hold and what not, and suggests where to put it.
func (c *core) backupContents() (any, error) {
	v := c.vault.Status()
	entries, _ := c.vault.List()
	skip := []string{}
	if s, err := c.schedule(); err == nil { // the dialog starts with the same choice
		skip = append(skip, s.Skip...)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	s, err := c.book.Load()
	if err != nil {
		return nil, err
	}
	keys, err := backup.ReadKeys(c.managed())
	if err != nil {
		return nil, err
	}
	linked := []linkedKey{}
	for _, p := range s.Profiles {
		if p.Key == "" || !isLinked(p.Key) && keys[p.Key] != nil {
			continue
		}
		at := slices.IndexFunc(linked, func(l linkedKey) bool { return l.Key == p.Key })
		if at < 0 {
			at, linked = len(linked), append(linked, linkedKey{Key: p.Key, Missing: !isLinked(p.Key)})
		}
		linked[at].Used = append(linked[at].Used, p.Name)
	}
	dir := filepath.Join(c.user, "Documents")
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		dir = c.user
	}
	c.backupOver = false
	c.backupTo = freeName(dir, "relay-backup-", time.Now())
	names := privateNames(keys)
	slices.Sort(names)
	books, _ := c.runbookStore().Load()
	_, noSettings := os.Stat(c.settingsFile())
	return map[string]any{
		"connections": len(s.Profiles), "folders": folders(s), "keys": names, "linked": linked,
		"vault": v.Exists, "locked": !v.Unlocked, "entries": len(entries), "path": c.short(c.backupTo), "skip": skip,
		"runbooks": len(books), "settings": noSettings == nil,
	}, nil
}

func (c *core) gather(skip []string) (set backup.Set, err error) {
	if err := checkSkip(skip); err != nil {
		return set, err
	}
	set.Created, set.Without = time.Now().Truncate(time.Second), skip
	if !slices.Contains(skip, "vault") {
		entries, _ := c.vault.List()
		if set.Vault, err = c.vault.File(); err != nil {
			return set, err
		}
		set.VaultEntries = len(entries)
	}
	for part, to := range map[string]*[]byte{"runbooks": &set.Runbooks, "settings": &set.Settings} {
		if slices.Contains(skip, part) {
			continue
		}
		path := map[string]string{"runbooks": c.runbookStore().Path, "settings": c.settingsFile()}[part]
		if *to, err = os.ReadFile(path); errors.Is(err, fs.ErrNotExist) {
			*to, err = nil, nil
		} else if err != nil {
			return set, err
		}
		if part == "settings" && !json.Valid(*to) {
			*to = nil // changed by hand and broken; the page writes it again
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if !slices.Contains(skip, "connections") {
		if set.Store, err = c.book.Load(); err != nil {
			return set, err
		}
	}
	if !slices.Contains(skip, "keys") {
		set.Keys, err = backup.ReadKeys(c.managed())
	}
	return set, err
}

func (c *core) backupMake(passphrase string, skip []string) (any, error) {
	if len([]rune(passphrase)) < minPassphrase {
		return nil, fmt.Errorf("a backup passphrase needs at least %d characters", minPassphrase)
	}
	set, err := c.gather(skip)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	to, over := c.backupTo, c.backupOver
	c.mu.Unlock()
	if to == "" {
		return nil, errors.New("choose where to save it first")
	}
	if _, err := os.Lstat(to); err == nil && !over {
		return nil, fmt.Errorf("there is already a file at %s. Choose another name", c.short(to))
	}
	data, err := backup.Pack(set, passphrase, c.backupWork)
	if err != nil {
		return nil, err
	}
	if err := fsutil.WriteFile(to, data, 0o600); err != nil {
		return nil, fmt.Errorf("the backup wasn't saved: %w", err)
	}
	return map[string]any{"path": c.short(to), "size": len(data)}, nil
}

func (c *core) restoreChoose() (any, error) {
	path, err := c.pickBackup(filepath.Join(c.user, "Documents"))
	if err != nil || path == "" {
		return nil, err
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxFile+1))
	if err != nil {
		return nil, err
	}
	encrypted, err := backup.Encrypted(data)
	damaged := err != nil || len(data) > maxFile
	c.mu.Lock()
	defer c.mu.Unlock()
	c.restoring = &opened{name: filepath.Base(path), data: data}
	if damaged {
		c.restoring.data = nil
	}
	return map[string]any{"name": c.restoring.name, "size": len(data), "encrypted": encrypted, "damaged": damaged}, nil
}

// restoreOpen decrypts the chosen file and says what is in it and what to decide. It changes nothing.
func (c *core) restoreOpen(passphrase string) (any, error) {
	c.mu.Lock()
	r := c.restoring
	c.mu.Unlock()
	if r == nil || r.data == nil {
		return nil, errors.New("choose a backup first")
	}
	set, err := backup.Open(r.data, passphrase)
	if errors.Is(err, backup.ErrPassphrase) {
		return map[string]any{"wrong": true}, nil
	} else if errors.Is(err, backup.ErrDamaged) {
		return map[string]any{"damaged": true}, nil
	} else if err != nil {
		return nil, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.restoring != r {
		return nil, errors.New("another backup was chosen meanwhile")
	}
	s, err := c.book.Load()
	if err != nil {
		return nil, err
	}
	names, _, err := c.placeKeys(set)
	if err != nil {
		return nil, err
	}
	r.set = &set
	type clash struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Mine string `json:"mine"`
	}
	plan, clashes := connections.Compare(s, set.Store, names), []clash{}
	for _, k := range plan.Clashes {
		clashes = append(clashes, clash(k))
	}
	keys := privateNames(set.Keys)
	slices.Sort(keys)
	books, _ := runbook.Parse(set.Runbooks)
	return map[string]any{
		"runbooks": len(books), "settings": set.Settings != nil,
		"created": set.Created, "connections": len(set.Store.Profiles), "folders": folders(set.Store), "keys": keys,
		"vault": set.Vault != nil, "entries": set.VaultEntries, "same": len(plan.Same), "clashes": clashes,
		"without": append([]string{}, set.Without...),
	}, nil
}

func (c *core) placeKeys(set backup.Set) (names map[string]string, files map[string][]byte, err error) {
	mine, err := backup.ReadKeys(c.managed())
	if err != nil {
		return nil, nil, err
	}
	names, files = backup.PlaceKeys(mine, set.Keys)
	return names, files, nil
}

// restoreDo writes it all, or nothing: the connections are checked first and written last, in one step,
// and keys are only ever added.
func (c *core) restoreDo(choices map[string]connections.Choice, withVault, withSettings bool) (any, error) {
	c.mu.Lock()
	if c.restoring == nil || c.restoring.set == nil {
		c.mu.Unlock()
		return nil, errors.New("choose a backup first")
	}
	set, from := *c.restoring.set, strings.TrimSuffix(c.restoring.name, filepath.Ext(c.restoring.name))
	res, keys, err := c.restoreBook(set, choices, from)
	if err == nil {
		c.restoring = nil
	}
	c.mu.Unlock() // the vault asks for the names of connections itself
	if err != nil {
		return nil, err
	}
	out := struct {
		connections.Result
		Keys    []string `json:"keys"`
		Vault   string   `json:"vault"` // "", skipped, placed (there was none), waiting (to be merged), or failed
		Entries int      `json:"entries"`
		Problem string   `json:"problem"`

		Runbooks int             `json:"runbooks"`           // how many were added
		Trouble  string          `json:"trouble"`            // why the runbooks weren't
		Settings json.RawMessage `json:"settings,omitempty"` // for the page, which checks and takes them
	}{Result: res, Keys: keys, Entries: set.VaultEntries}
	if set.Runbooks != nil {
		books, err := runbook.Parse(set.Runbooks)
		if err == nil {
			out.Runbooks, err = c.runbookStore().Merge(books)
		}
		if err != nil {
			out.Trouble = err.Error()
		}
	}
	if withSettings {
		out.Settings = set.Settings
	}
	if set.Vault == nil {
		return out, nil
	}
	if !withVault {
		out.Vault = "skipped"
		return out, nil
	}
	out.Vault = "placed"
	if err = c.vault.Adopt(set.Vault); errors.Is(err, vault.ErrExists) {
		out.Vault, err = "waiting", fsutil.WriteFile(c.waiting(), set.Vault, 0o600)
	}
	if err != nil {
		out.Vault, out.Problem = "failed", err.Error()
	}
	return out, nil
}

func (c *core) restoreBook(set backup.Set, choices map[string]connections.Choice, from string) (res connections.Result, keys []string, err error) {
	s, err := c.book.Load()
	if err != nil {
		return res, nil, err
	}
	names, files, err := c.placeKeys(set)
	if err != nil {
		return res, nil, err
	}
	if _, _, err := connections.Compare(s, set.Store, names).Apply(choices, from); err != nil {
		return res, nil, err
	}
	if len(files) > 0 {
		if err := os.MkdirAll(c.managed(), 0o700); err != nil {
			return res, nil, err
		}
	}
	var wrote []string
	defer func() {
		if err != nil {
			for _, path := range wrote {
				_ = os.Remove(path)
			}
		}
	}()
	for name, data := range files {
		path := filepath.Join(c.managed(), name)
		if err := fsutil.WriteFile(path, data, 0o600); err != nil {
			return res, nil, err
		}
		wrote = append(wrote, path)
	}
	keys = []string{}
	for name, here := range names {
		if !backup.IsPublic(name) {
			keys = append(keys, here)
		}
	}
	slices.Sort(keys)
	res, err = c.book.Restore(set.Store, names, choices, from)
	return res, keys, err
}

// vaultMerge takes in the waiting vault. Mine is this vault's own master password, if it is locked and
// differs from the other one's.
func (c *core) vaultMerge(master, mine string) (any, error) {
	data, err := os.ReadFile(c.waiting())
	if errors.Is(err, fs.ErrNotExist) {
		return nil, errors.New("there is no vault waiting to be merged")
	} else if err != nil {
		return nil, err
	}
	if !c.vault.Status().Unlocked {
		if mine == "" {
			mine = master
		}
		if err := c.vault.Unlock(mine); err != nil {
			return nil, fmt.Errorf("your own vault stayed locked: %w", err)
		}
	}
	added, same, err := c.vault.Merge(data, master)
	if errors.Is(err, vault.ErrIncorrect) {
		return nil, errors.New("that isn't the master password of the vault in the backup")
	} else if err != nil {
		return nil, err
	}
	return map[string]int{"added": added, "same": same}, os.Remove(c.waiting())
}
