package backup

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"filippo.io/age"

	"github.com/poppyszn/relay-ssh/internal/config"
)

const pass = "a long backup passphrase"

var conns = []byte(`version = 1
[[profile]]
  name = "web"
  host = "web.example.com"
  user = "me"
  port = 22
  auth = "key"
  key = "deploy"
`)

func store(t *testing.T) config.Store {
	t.Helper()
	s, err := config.Parse(conns)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

type file struct {
	name, text string
	kind       byte
}

func archive(t *testing.T, files ...file) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for _, f := range files {
		h := &tar.Header{Name: f.name, Size: int64(len(f.text)), Mode: 0o600, Typeflag: f.kind, ModTime: time.Date(2025, 3, 4, 5, 6, 7, 0, time.UTC)}
		if f.kind == tar.TypeSymlink {
			h.Size, h.Linkname = 0, f.text
		}
		if err := tw.WriteHeader(h); err != nil {
			t.Fatal(err)
		}
		if f.kind != tar.TypeSymlink {
			_, _ = tw.Write([]byte(f.text))
		}
	}
	_ = tw.Close()
	_ = gz.Close()
	return buf.Bytes()
}

func seal(t *testing.T, data []byte) []byte {
	t.Helper()
	to, err := age.NewScryptRecipient(pass)
	if err != nil {
		t.Fatal(err)
	}
	to.SetWorkFactor(8)
	var buf bytes.Buffer
	w, err := age.Encrypt(&buf, to)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write(data)
	_ = w.Close()
	return buf.Bytes()
}

// lock lets backups be made without asking for the passphrase, and without keeping it: what is encrypted
// to Recipient only opens with the key in Sealed, and that only opens with the passphrase.
type lock struct {
	Recipient string `json:"recipient"`
	Sealed    string `json:"sealed"`
}

func newLock(passphrase string, work int) (lock, error) {
	key, err := age.GenerateX25519Identity()
	if err != nil {
		return lock{}, err
	}
	to, err := age.NewScryptRecipient(passphrase)
	if err != nil {
		return lock{}, err
	}
	to.SetWorkFactor(work)
	var sealed bytes.Buffer
	w, err := age.Encrypt(&sealed, to)
	if err != nil {
		return lock{}, err
	}
	_, err = io.WriteString(w, key.String())
	if err := errors.Join(err, w.Close()); err != nil {
		return lock{}, err
	}
	return lock{key.Recipient().String(), base64.StdEncoding.EncodeToString(sealed.Bytes())}, nil
}

// packLocked is Pack with a lock. The same passphrase opens it.
func packLocked(s Set, l lock) ([]byte, error) {
	to, err := age.ParseX25519Recipient(l.Recipient)
	if err != nil {
		return nil, err
	}
	return pack(s, to, lockMark+l.Sealed+"\n")
}

func TestWhatIsPackedComesBack(t *testing.T) {
	in := Set{Created: time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC), Store: store(t), Keys: map[string][]byte{"deploy": []byte("PRIVATE KEY"), "deploy.pub": []byte("ssh-ed25519 A")}, Vault: []byte(ageMark + "\nsealed"), VaultEntries: 4, Settings: []byte(`{"theme":"dark"}`)}
	data, err := Pack(in, pass, 8)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(data, []byte("PRIVATE")) || bytes.Contains(data, []byte("example.com")) {
		t.Error("it isn't encrypted")
	}
	if enc, err := Encrypted(data); !enc || err != nil {
		t.Errorf("Encrypted = %v, %v", enc, err)
	}
	out, err := Open(data, pass)
	if err != nil {
		t.Fatal(err)
	}
	if !out.Created.Equal(in.Created) || out.Store.Names()[0] != "web" || !maps.EqualFunc(out.Keys, in.Keys, bytes.Equal) || !bytes.Equal(out.Vault, in.Vault) || out.VaultEntries != 4 || !bytes.Equal(out.Settings, in.Settings) {
		t.Errorf("got %+v", out)
	}
}

func TestAWrongPassphraseAndADamagedFileAreToldApart(t *testing.T) {
	data, err := Pack(Set{Store: store(t)}, pass, 8)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Open(data, "something else"); !errors.Is(err, ErrPassphrase) {
		t.Errorf("wrong passphrase: %v", err)
	}
	if _, err := Open(data, ""); !errors.Is(err, ErrPassphrase) {
		t.Errorf("no passphrase: %v", err)
	}
	flipped := bytes.Clone(data)
	flipped[len(flipped)-3] ^= 1
	for name, bad := range map[string][]byte{"cut short": data[:len(data)-20], "changed": flipped, "only a header": data[:60]} {
		if _, err := Open(bad, pass); !errors.Is(err, ErrDamaged) {
			t.Errorf("%s: %v", name, err)
		}
	}
	for _, bad := range []string{"", "hello", "\x1f\x8bnot really"} {
		if _, err := Open([]byte(bad), ""); !errors.Is(err, ErrDamaged) {
			t.Errorf("%q: %v", bad, err)
		}
	}
	if _, err := Encrypted([]byte("PK\x03\x04")); !errors.Is(err, ErrDamaged) {
		t.Errorf("a zip: %v", err)
	}
}

func TestOldBackupsStillOpen(t *testing.T) {
	old := archive(t, file{name: "connections.toml", text: string(conns)}, file{name: "keys/deploy", text: "PRIVATE KEY"}, file{name: "keys/.DS_Store", text: "x"})
	for name, data := range map[string][]byte{"encrypted": seal(t, old), "plain": old} {
		got, err := Open(data, pass)
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if len(got.Store.Profiles) != 1 || string(got.Keys["deploy"]) != "PRIVATE KEY" || len(got.Keys) != 1 || got.Vault != nil || got.Created.Year() != 2025 {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestAnArchiveThatCouldDoHarmIsRefused(t *testing.T) {
	good := file{name: "connections.toml", text: string(conns)}
	for name, files := range map[string][]file{
		"no connections":         {{name: "keys/deploy", text: "x"}},
		"twice":                  {good, good},
		"bad connections":        {{name: "connections.toml", text: "version = 1\n[[profile]]\nname = \"a b\""}},
		"a way out":              {good, {name: "keys/../../../authorized_keys", text: "x"}},
		"an absolute path":       {good, {name: "/keys/deploy", text: "x"}},
		"a hidden way out":       {good, {name: "keys/..\\x", text: "x"}},
		"a link":                 {good, {name: "keys/deploy", text: "/etc/passwd", kind: tar.TypeSymlink}},
		"a vault that isn't one": {good, {name: "vault.age", text: "plain text"}},
		"names that meet":        {good, {name: "keys/deploy", text: "x"}, {name: "keys/Deploy", text: "y"}},
		"a newer version":        {good, {name: "backup.json", text: `{"version":9}`}},
	} {
		if _, err := Open(archive(t, files...), ""); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	was := limit
	defer func() { limit = was }()
	limit = 1000
	if _, err := Open(archive(t, good, file{name: "keys/big", text: strings.Repeat("0", 5000)}), ""); err == nil {
		t.Error("an archive that unpacks to more than the limit was accepted")
	}
}

func TestKeysNeverReplaceOthers(t *testing.T) {
	dir := t.TempDir()
	for name, text := range map[string]string{"same": "1", "other": "mine", "other.pub": "mine pub", ".DS_Store": "x"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	mine, err := ReadKeys(dir)
	if err != nil || len(mine) != 3 {
		t.Fatalf("ReadKeys = %v, %v", mine, err)
	}
	names, write := PlaceKeys(mine, map[string][]byte{"same": []byte("1"), "other": []byte("theirs"), "other.pub": []byte("their pub"), "new": []byte("3")})
	if want := map[string]string{"same": "same", "other": "other-restored", "other.pub": "other-restored.pub", "new": "new"}; !maps.Equal(names, want) {
		t.Errorf("names = %v", names)
	}
	if len(write) != 3 || string(write["other-restored"]) != "theirs" || string(write["new"]) != "3" {
		t.Errorf("writes %v", write)
	}
	if got, err := ReadKeys(filepath.Join(dir, "absent")); err != nil || len(got) != 0 {
		t.Errorf("no folder: %v, %v", got, err)
	}
}

func TestALockMakesBackupsWithoutThePassphrase(t *testing.T) {
	l, err := newLock(pass, 8)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(l.Recipient+l.Sealed, "AGE-SECRET") {
		t.Error("the lock gives its key away")
	}
	data, err := packLocked(Set{Store: store(t), Keys: map[string][]byte{"deploy": []byte("PRIVATE KEY")}}, l)
	if err != nil {
		t.Fatal(err)
	}
	if enc, err := Encrypted(data); !enc || err != nil || bytes.Contains(data, []byte("PRIVATE")) {
		t.Errorf("Encrypted = %v, %v", enc, err)
	}
	if got, err := Open(data, pass); err != nil || string(got.Keys["deploy"]) != "PRIVATE KEY" {
		t.Errorf("%+v, %v", got, err)
	}
	if _, err := Open(data, "something else"); !errors.Is(err, ErrPassphrase) {
		t.Errorf("wrong passphrase: %v", err)
	}
	other, _ := newLock(pass, 8)
	_, body, _ := bytes.Cut(data, []byte("\n"))
	for name, bad := range map[string][]byte{"cut short": data[:len(data)-9], "only the first line": data[:40], "another key": append([]byte(lockMark+other.Sealed+"\n"), body...)} {
		if _, err := Open(bad, pass); !errors.Is(err, ErrDamaged) {
			t.Errorf("%s: %v", name, err)
		}
	}
}
