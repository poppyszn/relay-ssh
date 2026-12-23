// Package backup packs connections, the SSH keys Relay manages and the vault into one file encrypted with
// a passphrase, and reads such files back. Reading checks everything and writes nothing.
package backup

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"encoding/base64"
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
	"unicode"

	"filippo.io/age"

	"github.com/BurntSushi/toml"

	"github.com/poppyszn/relay-ssh/internal/config"
)

var (
	ErrPassphrase = errors.New("that passphrase doesn't open this backup")
	ErrDamaged    = errors.New("this file can't be read")
)

// Work is the passphrase's cost: age's own default, about a second for each guess.
const Work = 18

// limit is how much a backup may unpack to, so a small file can't fill the memory.
var limit int64 = 64 << 20

const ageMark = "age-encryption.org/v1"

// Set is what a backup holds.
type Set struct {
	Created time.Time
	Store   config.Store
	Keys    map[string][]byte // by file name
	Vault   []byte            // the vault's own file, still locked; nil without one
	// VaultEntries is how many entries the vault had, or 0 if it was locked at the time.
	VaultEntries int
	Without      []string // what was left out by choice: connections, keys, vault, runbooks or settings
	Runbooks     []byte   // runbooks.toml as it was; nil without one
	Settings     []byte   // the settings that can move to another Mac, as JSON; nil without any
}

// about is the part of the archive that older versions didn't write.
type about struct {
	Version      int       `json:"version"`
	Created      time.Time `json:"created"`
	VaultEntries int       `json:"vault_entries,omitempty"`
	Without      []string  `json:"without,omitempty"`
}

// Pack makes the file: a gzipped tar, encrypted with age.
func Pack(s Set, passphrase string, work int) ([]byte, error) {
	to, err := age.NewScryptRecipient(passphrase)
	if err != nil {
		return nil, err
	}
	to.SetWorkFactor(work)
	return pack(s, to, "")
}

// Lock lets backups be made without asking for the passphrase, and without keeping it: what is encrypted
// to Recipient only opens with the key in Sealed, and that only opens with the passphrase.
type Lock struct {
	Recipient string `json:"recipient"`
	Sealed    string `json:"sealed"`
}

// lockMark begins a file made with a Lock. The sealed key follows on the same line, then the archive.
const lockMark = "relay-backup-lock/1 "

func NewLock(passphrase string, work int) (Lock, error) {
	key, err := age.GenerateX25519Identity()
	if err != nil {
		return Lock{}, err
	}
	to, err := age.NewScryptRecipient(passphrase)
	if err != nil {
		return Lock{}, err
	}
	to.SetWorkFactor(work)
	var sealed bytes.Buffer
	w, err := age.Encrypt(&sealed, to)
	if err != nil {
		return Lock{}, err
	}
	_, err = io.WriteString(w, key.String())
	if err := errors.Join(err, w.Close()); err != nil {
		return Lock{}, err
	}
	return Lock{key.Recipient().String(), base64.StdEncoding.EncodeToString(sealed.Bytes())}, nil
}

// PackLocked is Pack with a Lock. The same passphrase opens it.
func PackLocked(s Set, l Lock) ([]byte, error) {
	to, err := age.ParseX25519Recipient(l.Recipient)
	if err != nil {
		return nil, err
	}
	return pack(s, to, lockMark+l.Sealed+"\n")
}

func pack(s Set, to age.Recipient, head string) ([]byte, error) {
	var out, conns bytes.Buffer
	out.WriteString(head)
	if err := toml.NewEncoder(&conns).Encode(s.Store); err != nil {
		return nil, err
	}
	version := 1
	if s.Runbooks != nil || s.Settings != nil {
		version = 2 // a Relay that doesn't know these says that the backup is newer
	}
	note, err := json.Marshal(about{version, s.Created, s.VaultEntries, s.Without})
	if err != nil {
		return nil, err
	}
	size := conns.Len() + len(s.Vault) + len(s.Runbooks) + len(s.Settings)
	for _, data := range s.Keys {
		size += len(data)
	}
	if int64(size) > limit-(1<<20) { // Open would refuse it, and room is needed for the archive itself
		return nil, errors.New("there is too much to back up. Is there a large file among the keys Relay manages?")
	}
	sealed, err := age.Encrypt(&out, to)
	if err != nil {
		return nil, err
	}
	gz := gzip.NewWriter(sealed)
	tw := tar.NewWriter(gz)
	add := func(name string, data []byte) {
		if err == nil {
			err = tw.WriteHeader(&tar.Header{Name: name, Size: int64(len(data)), Mode: 0o600, ModTime: s.Created})
		}
		if err == nil {
			_, err = tw.Write(data)
		}
	}
	add("backup.json", note)
	add("connections.toml", conns.Bytes())
	for _, name := range slices.Sorted(maps.Keys(s.Keys)) {
		add("keys/"+name, s.Keys[name])
	}
	if s.Vault != nil {
		add("vault.age", s.Vault)
	}
	if s.Runbooks != nil {
		add("runbooks.toml", s.Runbooks)
	}
	if s.Settings != nil {
		add("settings.json", s.Settings)
	}
	if err = errors.Join(err, tw.Close(), gz.Close(), sealed.Close()); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// Encrypted says whether a backup needs a passphrase. The oldest ones were plain archives.
func Encrypted(data []byte) (bool, error) {
	if bytes.HasPrefix(data, []byte(ageMark)) || bytes.HasPrefix(data, []byte(lockMark)) {
		return true, nil
	}
	if bytes.HasPrefix(data, []byte{0x1f, 0x8b}) {
		return false, nil
	}
	return false, ErrDamaged
}

// Open reads a whole backup, or refuses all of it.
func Open(data []byte, passphrase string) (Set, error) {
	encrypted, err := Encrypted(data)
	if err != nil {
		return Set{}, err
	}
	var from io.Reader = bytes.NewReader(data)
	if encrypted {
		if from, err = unlock(data, passphrase); err != nil {
			return Set{}, err
		}
	}
	gz, err := gzip.NewReader(from)
	if err != nil {
		return Set{}, ErrDamaged
	}
	plain, err := io.ReadAll(io.LimitReader(gz, limit+1))
	if err != nil {
		return Set{}, ErrDamaged
	}
	if int64(len(plain)) > limit {
		return Set{}, fmt.Errorf("the backup holds more than %d MB, so it isn't one Relay made", limit>>20)
	}
	return read(tar.NewReader(bytes.NewReader(plain)))
}

func unlock(data []byte, passphrase string) (io.Reader, error) {
	id, err := age.NewScryptIdentity(passphrase)
	if err != nil {
		return nil, ErrPassphrase
	}
	head, body, locked := bytes.Cut(bytes.TrimPrefix(data, []byte(lockMark)), []byte("\n"))
	if !bytes.HasPrefix(data, []byte(lockMark)) {
		return decrypt(data, id)
	}
	sealed, err := base64.StdEncoding.DecodeString(string(head))
	if err != nil || !locked {
		return nil, ErrDamaged
	}
	r, err := decrypt(sealed, id)
	if err != nil {
		return nil, err
	}
	text, err := io.ReadAll(io.LimitReader(r, 1000))
	if err != nil {
		return nil, ErrDamaged
	}
	key, err := age.ParseX25519Identity(string(text))
	if err != nil {
		return nil, ErrDamaged
	}
	if r, err = decrypt(body, key); err != nil {
		return nil, ErrDamaged // the passphrase was right
	}
	return r, nil
}

func decrypt(data []byte, id age.Identity) (io.Reader, error) {
	r, err := age.Decrypt(bytes.NewReader(data), id)
	if err != nil {
		if _, ok := errors.AsType[*age.NoIdentityMatchError](err); ok {
			return nil, ErrPassphrase
		}
		return nil, ErrDamaged
	}
	return r, nil
}

func read(tr *tar.Reader) (Set, error) {
	s, seen := Set{Keys: map[string][]byte{}}, map[string]bool{}
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		} else if err != nil {
			return Set{}, ErrDamaged
		}
		// The Mac's disk doesn't tell Deploy from deploy.
		if at := strings.ToLower(h.Name); h.Typeflag != tar.TypeReg || seen[at] {
			return Set{}, fmt.Errorf("the backup holds something that doesn't belong in one: %q", h.Name)
		} else {
			seen[at] = true
		}
		data, err := io.ReadAll(tr)
		if err != nil {
			return Set{}, ErrDamaged
		}
		key, isKey := strings.CutPrefix(h.Name, "keys/")
		switch {
		case h.Name == "backup.json":
			var a about
			if err := json.Unmarshal(data, &a); err != nil {
				return Set{}, ErrDamaged
			}
			if a.Version != 1 && a.Version != 2 {
				return Set{}, errors.New("this backup was made by a newer version of Relay")
			}
			s.Created, s.VaultEntries, s.Without = a.Created, a.VaultEntries, a.Without
		case h.Name == "connections.toml":
			if s.Store, err = config.Parse(data); err != nil {
				return Set{}, fmt.Errorf("the connections in the backup aren't valid: %w", err)
			}
			if s.Created.IsZero() {
				s.Created = h.ModTime
			}
		case h.Name == "vault.age":
			if !bytes.HasPrefix(data, []byte(ageMark)) {
				return Set{}, ErrDamaged
			}
			s.Vault = data
		case h.Name == "runbooks.toml":
			s.Runbooks = data
		case h.Name == "settings.json":
			if !json.Valid(data) {
				return Set{}, ErrDamaged
			}
			s.Settings = data
		case isKey && keyName(key):
			s.Keys[key] = data
		case isKey && strings.HasPrefix(key, ".") && !strings.ContainsAny(key, `/\`):
			// Older versions packed the whole folder, with what the Finder leaves in it.
		default:
			return Set{}, fmt.Errorf("the backup holds something that doesn't belong in one: %q", h.Name)
		}
	}
	if !seen["connections.toml"] {
		return Set{}, ErrDamaged
	}
	return s, nil
}

// keyName accepts a plain file name, and no hidden one.
func keyName(name string) bool {
	return name != "" && name[0] != '.' && !strings.ContainsFunc(name, func(r rune) bool { return r == '/' || r == '\\' || unicode.IsControl(r) })
}

// ReadKeys reads the folder of managed keys, public halves included. A missing folder has none.
func ReadKeys(dir string) (map[string][]byte, error) {
	out := map[string][]byte{}
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return out, nil
	} else if err != nil {
		return nil, err
	}
	for _, e := range entries {
		path := filepath.Join(dir, e.Name())
		if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() || !keyName(e.Name()) {
			continue
		}
		if out[e.Name()], err = os.ReadFile(path); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// PlaceKeys decides what each key of a backup is called here and which files to write. A key that is
// already there under its name is used; another one with that name stays, and the restored one, with its
// public half, gets a name of its own.
func PlaceKeys(mine, theirs map[string][]byte) (names map[string]string, write map[string][]byte) {
	names, write = map[string]string{}, map[string][]byte{}
	have := map[string][]byte{}
	for name, data := range mine {
		have[strings.ToLower(name)] = data
	}
	groups := map[string][]string{}
	for name := range theirs {
		groups[private(name)] = append(groups[private(name)], name)
	}
	for _, key := range slices.Sorted(maps.Keys(groups)) {
		for n := 0; ; n++ {
			as := func(name string) string { return key + suffix(n) + strings.TrimPrefix(name, key) }
			if slices.ContainsFunc(groups[key], func(name string) bool {
				data, taken := have[strings.ToLower(as(name))]
				return taken && !bytes.Equal(data, theirs[name])
			}) {
				continue
			}
			for _, name := range groups[key] {
				names[name] = as(name)
				if _, there := have[strings.ToLower(as(name))]; !there {
					write[as(name)], have[strings.ToLower(as(name))] = theirs[name], theirs[name]
				}
			}
			break
		}
	}
	return names, write
}

// private is the name of the private key a file belongs to.
func private(name string) string {
	return strings.TrimSuffix(strings.TrimSuffix(name, ".pub"), "-cert")
}

// IsPublic says whether a file among the keys is a public half or a certificate.
func IsPublic(name string) bool { return strings.HasSuffix(name, ".pub") }

func suffix(n int) string {
	switch n {
	case 0:
		return ""
	case 1:
		return "-restored"
	}
	return fmt.Sprintf("-restored-%d", n)
}
