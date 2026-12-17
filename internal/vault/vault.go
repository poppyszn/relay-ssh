// Package vault keeps passwords and other secrets in one age-encrypted file, opened with a master
// password. It knows what each one may be used for, and releases one at a time.
//
// Secrets and the master password are held as []byte and zeroed on lock. Copies made for encryption and
// for the final write are Go strings that can't be wiped, so this limits exposure; it doesn't remove it.
package vault

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	"filippo.io/age"

	"github.com/poppyszn/relay-ssh/internal/fsutil"
)

var (
	ErrLocked    = errors.New("the vault is locked")
	ErrExists    = errors.New("there is already a vault")
	ErrNotFound  = errors.New("there is no vault yet")
	ErrIncorrect = errors.New("that isn't the master password")
	ErrWait      = errors.New("too many wrong tries")
	ErrCorrupt   = errors.New("the vault file is damaged")
	ErrTooShort  = errors.New("a master password needs at least 12 characters")
	ErrBadSecret = errors.New("a saved password can't be empty or contain line breaks or control characters")
	ErrNoEntry   = errors.New("that entry is no longer in the vault")
)

const (
	minMaster = 12
	maxTries  = 5
	waitAfter = 30 * time.Second
)

// Entry is one saved secret, without the secret.
type Entry struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Purpose  string    `json:"purpose"`
	Uses     []Use     `json:"uses"`
	Remote   bool      `json:"remote"` // may be offered at prompts inside a remote session, which can't be checked
	LastUsed time.Time `json:"lastUsed"`
}

type stored struct {
	Entry
	secret []byte
}

// Vault is the file at path and, while unlocked, what is in it.
type Vault struct {
	// Describe names the connection an old vault saved a password for, when that vault is converted.
	Describe func(connection string) (name, target string)

	path string

	mu      sync.Mutex
	master  []byte
	entries []*stored
	idle    time.Duration
	timer   Timer
	rev     int // counts saves and closings, so a slow write can tell it is out of date
	gen     int // bumped on every restart of the idle countdown; a stale timer does nothing
	wrong   int
	until   time.Time // no further try before this
	work    int
	clock   Clock
	onLock  func()
}

func New(path string, opts ...Option) *Vault {
	v := &Vault{path: path, idle: 15 * time.Minute, work: work, clock: realClock{}}
	for _, opt := range opts {
		opt(v)
	}
	return v
}

type Status struct {
	Exists   bool `json:"exists"`
	Unlocked bool `json:"unlocked"`
	Wait     int  `json:"wait"` // seconds until the master password may be tried again
}

func (v *Vault) Status() Status {
	v.mu.Lock()
	defer v.mu.Unlock()
	_, err := os.Stat(v.path)
	wait := max(0, v.until.Sub(v.clock.Now()))
	return Status{Exists: err == nil, Unlocked: v.master != nil, Wait: int((wait + time.Second - 1) / time.Second)}
}

func (v *Vault) Create(master string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if len([]rune(master)) < minMaster {
		return ErrTooShort
	}
	if _, err := os.Stat(v.path); err == nil {
		return ErrExists
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	v.master, v.entries = []byte(master), nil
	if err := v.save(); err != nil {
		v.wipe()
		return err
	}
	v.touch()
	return nil
}

// Adopt starts this vault as a copy of another one, which is only read. Its master password opens it.
func (v *Vault) Adopt(from string) error {
	data, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	return v.AdoptFile(data)
}

// AdoptFile is Adopt for a vault that came in a backup.
func (v *Vault) AdoptFile(data []byte) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if _, err := os.Stat(v.path); err == nil {
		return ErrExists
	}
	if err := os.MkdirAll(filepath.Dir(v.path), 0o700); err != nil {
		return err
	}
	return fsutil.WriteFile(v.path, data, 0o600)
}

// File is the vault as it is on disk, encrypted; nil if there is none.
func (v *Vault) File() ([]byte, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	data, err := os.ReadFile(v.path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return data, err
}

// Merge adds the entries of another vault's file, opened with its own master password. Nothing that is
// here changes: an entry that is here with another secret comes in beside it, under its own name.
func (v *Vault) Merge(data []byte, master string) (added, same int, err error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.master == nil {
		return 0, 0, ErrLocked
	}
	plain, err := decrypt(master, data)
	if err != nil {
		return 0, 0, err
	}
	theirs, _, err := v.parse(plain)
	if err != nil {
		return 0, 0, err
	}
	had, next := v.entries, slices.Clone(v.entries)
	for _, t := range theirs {
		is := func(x *stored) bool {
			return bytes.Equal(x.secret, t.secret) && (x.ID == t.ID || x.Name == t.Name && reflect.DeepEqual(x.Uses, t.Uses))
		}
		e, bad := t.Entry.clean()
		if slices.ContainsFunc(had, is) {
			same++
			wipe(t.secret)
			continue
		}
		if bad != nil { // an old form can hold a host Relay wouldn't take today; the secret still counts
			e.Uses = []Use{}
			e, bad = e.clean()
		}
		if bad != nil || !validSecret(string(t.secret)) {
			err = fmt.Errorf("%w: %q can't be used", ErrCorrupt, t.Name)
			break
		}
		if slices.ContainsFunc(next, func(x *stored) bool { return x.ID == e.ID }) || e.ID == "" {
			e.ID = newID()
		}
		if slices.ContainsFunc(had, func(x *stored) bool { return x.Name == e.Name }) {
			e.Name += " (restored)"
		}
		next = append(next, &stored{e, t.secret})
		added++
	}
	if err == nil && added > 0 {
		v.entries = next
		if err = v.save(); err != nil {
			v.entries = had
		}
	}
	if err != nil {
		for _, t := range theirs {
			wipe(t.secret)
		}
		return 0, 0, err
	}
	v.touch()
	return added, same, nil
}

func (v *Vault) Unlock(master string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	entries, old, err := v.open(master)
	if err != nil {
		return err
	}
	v.wipe()
	v.master, v.entries = []byte(master), entries
	if old != nil { // keep the file as it was, then write the new form
		if err := v.convert(old); err != nil {
			v.wipe()
			return err
		}
	}
	v.touch()
	return nil
}

func (v *Vault) convert(old []byte) error {
	if err := fsutil.WriteFile(v.path+".before-relay-2", old, 0o600); err != nil {
		return err
	}
	return v.save()
}

func (v *Vault) Lock() {
	v.mu.Lock()
	was, tell := v.master != nil, v.onLock
	v.wipe()
	v.mu.Unlock()
	if was && tell != nil {
		tell()
	}
}

// ChangeMaster encrypts the vault again under a new master password. The old one is needed even while
// the vault is unlocked.
func (v *Vault) ChangeMaster(old, master string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if len([]rune(master)) < minMaster {
		return ErrTooShort
	}
	entries, before, err := v.open(old)
	if err != nil {
		return err
	}
	was, had := v.master, v.entries
	v.master, v.entries = []byte(master), entries
	if before != nil {
		err = v.convert(before)
	} else {
		err = v.save()
	}
	if err != nil {
		v.master, v.entries = was, had
		return err
	}
	wipe(was)
	for _, e := range had {
		wipe(e.secret)
	}
	v.touch()
	return nil
}

// Reset deletes the vault and everything in it.
func (v *Vault) Reset() error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := os.Remove(v.path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	v.wipe()
	v.wrong, v.until = 0, time.Time{}
	return nil
}

// SetIdle sets how long after its last use the vault locks itself; 0 is never.
func (v *Vault) SetIdle(d time.Duration) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if d = max(0, d); d != v.idle {
		v.idle = d
		v.touch()
	}
}

// List returns the entries by name. Looking at them doesn't count as use.
func (v *Vault) List() ([]Entry, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.master == nil {
		return nil, ErrLocked
	}
	out := make([]Entry, 0, len(v.entries))
	for _, e := range v.entries {
		c := e.Entry
		c.Uses = slices.Clone(e.Uses)
		out = append(out, c)
	}
	slices.SortStableFunc(out, func(a, b Entry) int { return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)) })
	return out, nil
}

// Save adds an entry (without an id) or changes one. An empty secret keeps the one that is there.
func (v *Vault) Save(e Entry, secret string) (string, error) {
	e, err := e.clean()
	if err != nil {
		return "", err
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.master == nil {
		return "", ErrLocked
	}
	at := slices.IndexFunc(v.entries, func(x *stored) bool { return x.ID == e.ID })
	if e.ID != "" && at < 0 {
		return "", ErrNoEntry
	}
	if (secret != "" || at < 0) && !validSecret(secret) {
		return "", ErrBadSecret
	}
	next, had := &stored{Entry: e, secret: []byte(secret)}, v.entries
	if at < 0 {
		next.ID = newID()
		v.entries = append(slices.Clone(had), next)
	} else {
		next.LastUsed = had[at].LastUsed
		if secret == "" {
			next.secret = slices.Clone(had[at].secret)
		}
		v.entries = slices.Clone(had)
		v.entries[at] = next
	}
	if err := v.save(); err != nil {
		v.entries = had
		wipe(next.secret)
		return "", err
	}
	if at >= 0 {
		wipe(had[at].secret)
	}
	v.touch()
	return next.ID, nil
}

func (v *Vault) Delete(id string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.master == nil {
		return ErrLocked
	}
	at := slices.IndexFunc(v.entries, func(x *stored) bool { return x.ID == id })
	if at < 0 {
		return ErrNoEntry
	}
	had := v.entries
	v.entries = slices.Delete(slices.Clone(had), at, at+1)
	if err := v.save(); err != nil {
		v.entries = had
		return err
	}
	wipe(had[at].secret)
	v.touch()
	return nil
}

// Take releases one secret for use and remembers when. The caller has checked that it may be used.
func (v *Vault) Take(id string) (Entry, string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.master == nil {
		return Entry{}, "", ErrLocked
	}
	at := slices.IndexFunc(v.entries, func(x *stored) bool { return x.ID == id })
	if at < 0 {
		return Entry{}, "", ErrNoEntry
	}
	e := v.entries[at]
	e.LastUsed = v.clock.Now()
	v.touch()
	return e.Entry, string(e.secret), nil
}

// Holds says whether an entry's secret is this one.
func (v *Vault) Holds(id, secret string) bool {
	v.mu.Lock()
	defer v.mu.Unlock()
	for _, e := range v.entries {
		if e.ID == id {
			return subtle.ConstantTimeCompare(e.secret, []byte(secret)) == 1
		}
	}
	return false
}

// Scrub takes the vault's secrets out of a text that is about to leave the app. While the vault is locked
// there is nothing to compare with. Very short ones would tear ordinary words apart.
func (v *Vault) Scrub(text string) string {
	v.mu.Lock()
	defer v.mu.Unlock()
	for _, e := range v.entries {
		if len(e.secret) >= 6 {
			text = strings.ReplaceAll(text, string(e.secret), "[in the vault: "+e.Name+"]")
		}
	}
	return text
}

// Flush writes what Take noted. Encrypting takes as long as for any save, so it happens without the lock:
// the next prompt must not wait for it. If the vault changed meanwhile, that change was saved with it.
func (v *Vault) Flush() {
	v.mu.Lock()
	if v.master == nil {
		v.mu.Unlock()
		return
	}
	data, master, rev := v.plain(), string(v.master), v.rev
	v.mu.Unlock()
	sealed, err := encrypt(master, data, v.work)
	v.mu.Lock()
	defer v.mu.Unlock()
	if err == nil && v.rev == rev && v.master != nil {
		_ = fsutil.WriteFile(v.path, sealed, 0o600) // only the time of last use is at stake
	}
}

// Reveal returns a secret to be read by the person. It needs the master password every time, so an open
// vault alone isn't enough.
func (v *Vault) Reveal(id, master string) (string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	entries, _, err := v.open(master)
	if err != nil {
		return "", err
	}
	defer func() {
		for _, e := range entries {
			wipe(e.secret)
		}
	}()
	for _, e := range entries {
		if e.ID == id {
			return string(e.secret), nil
		}
	}
	return "", ErrNoEntry
}

// --- inside: the lock is held --------------------------------------------------------------------

func (v *Vault) wipe() {
	wipe(v.master)
	for _, e := range v.entries {
		wipe(e.secret)
	}
	v.master, v.entries = nil, nil
	v.rev++
	v.touch()
}

// touch restarts the idle countdown, or stops it when there is nothing to lock. Each restart bumps gen,
// so a timer that fired but lost the race for the mutex leaves the vault alone.
func (v *Vault) touch() {
	if v.timer != nil {
		v.timer.Stop()
		v.timer = nil
	}
	v.gen++
	if v.idle <= 0 || v.master == nil {
		return
	}
	gen := v.gen
	v.timer = v.clock.AfterFunc(v.idle, func() {
		v.mu.Lock()
		stale := v.gen != gen
		v.mu.Unlock()
		if !stale {
			v.Lock()
		}
	})
}

// --- the file ------------------------------------------------------------------------------------

const version = 3

// work is age's own default: each guess at the master password takes about half a second.
const work = 18

// payload is what is encrypted. Version 1 held a password per connection name, version 2 a password and
// the host, user, port and jump host it was for.
type payload struct {
	Version int         `json:"version"`
	Entries []fileEntry `json:"entries"`
}

type fileEntry struct {
	Entry
	Secret string `json:"secret"`
}

func (v *Vault) plain() []byte {
	p := payload{Version: version, Entries: []fileEntry{}}
	for _, e := range v.entries {
		p.Entries = append(p.Entries, fileEntry{e.Entry, string(e.secret)})
	}
	data, _ := json.Marshal(p) // strings, lists and times: always possible
	return data
}

func (v *Vault) save() error {
	sealed, err := encrypt(string(v.master), v.plain(), v.work)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(v.path), 0o700); err != nil {
		return err
	}
	if err := fsutil.WriteFile(v.path, sealed, 0o600); err != nil {
		return err
	}
	v.rev++
	return nil
}

// encrypt seals data and wipes it.
func encrypt(master string, data []byte, work int) ([]byte, error) {
	defer wipe(data)
	to, err := age.NewScryptRecipient(master)
	if err != nil {
		return nil, err
	}
	to.SetWorkFactor(work)
	var buf bytes.Buffer
	w, err := age.Encrypt(&buf, to)
	if err != nil {
		return nil, err
	}
	if _, err := w.Write(data); err != nil {
		return nil, err
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// open decrypts the file. For a file in an old form it also returns the file as it was.
func (v *Vault) open(master string) (entries []*stored, old []byte, err error) {
	if v.clock.Now().Before(v.until) {
		return nil, nil, ErrWait
	}
	data, err := os.ReadFile(v.path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil, ErrNotFound
	} else if err != nil {
		return nil, nil, err
	}
	plain, err := decrypt(master, data)
	if errors.Is(err, ErrIncorrect) {
		if v.wrong++; v.wrong%maxTries == 0 {
			v.until = v.clock.Now().Add(waitAfter)
		}
	}
	if err != nil {
		return nil, nil, err
	}
	v.wrong, v.until = 0, time.Time{}
	entries, converted, err := v.parse(plain)
	if converted {
		old = data
	}
	return entries, old, err
}

// parse reads what was decrypted, and wipes it. It says whether that was in an old form.
func (v *Vault) parse(plain []byte) (entries []*stored, old bool, err error) {
	defer wipe(plain)
	var head struct {
		Version int             `json:"version"`
		Entries []fileEntry     `json:"entries"`
		Secrets json.RawMessage `json:"secrets"`
	}
	if err := json.Unmarshal(plain, &head); err != nil {
		return nil, false, fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	switch head.Version {
	case version:
		for _, e := range head.Entries {
			entries = append(entries, &stored{e.Entry, []byte(e.Secret)})
		}
		return entries, false, nil
	case 1, 2:
		entries, err := v.fromOld(head.Version, head.Secrets)
		return entries, true, err
	}
	return nil, false, fmt.Errorf("%w: it was made by a newer version of Relay", ErrCorrupt)
}

func decrypt(master string, data []byte) ([]byte, error) {
	if master == "" {
		return nil, ErrIncorrect
	}
	id, err := age.NewScryptIdentity(master)
	if err != nil {
		return nil, err
	}
	r, err := age.Decrypt(bytes.NewReader(data), id)
	if err != nil {
		if _, ok := errors.AsType[*age.NoIdentityMatchError](err); ok {
			return nil, ErrIncorrect
		}
		return nil, ErrCorrupt
	}
	plain, err := io.ReadAll(r)
	if err != nil {
		return nil, ErrCorrupt
	}
	return plain, nil
}

// fromOld turns a password per connection into entries for ssh on that connection's host.
func (v *Vault) fromOld(version int, raw json.RawMessage) ([]*stored, error) {
	type secret struct{ Password, Binding string }
	found := map[string]secret{}
	var err error
	if version == 1 {
		var plain map[string]string
		err = json.Unmarshal(raw, &plain)
		for k, p := range plain {
			found[k] = secret{Password: p}
		}
	} else {
		err = json.Unmarshal(raw, &found)
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	var out []*stored
	for k, s := range found {
		var name, target string
		if v.Describe != nil {
			name, target = v.Describe(k)
		}
		// What the password was saved for counts, not what the connection says now.
		if part := strings.Split(s.Binding, "|"); part[0] == "rdp" {
			target = "" // kept, for nothing yet
		} else if len(part) >= 3 && part[0] != "" {
			target = Target{User: part[1], Host: part[0], Port: number(part[2])}.String()
		}
		if name == "" {
			name = target
		}
		if name == "" {
			name = k
		}
		e := Entry{ID: newID(), Name: name, Purpose: "Saved by an earlier version of Relay", Uses: []Use{}}
		if target != "" {
			e.Uses = []Use{{Program: "ssh", Targets: []string{target}}}
		}
		out = append(out, &stored{e, []byte(s.Password)})
	}
	slices.SortFunc(out, func(a, b *stored) int { return strings.Compare(a.Name, b.Name) })
	return out, nil
}

func wipe(b []byte) { clear(b) }

func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b) // never fails
	return hex.EncodeToString(b)
}

// validSecret refuses what can't be typed at a prompt: a line break would submit early, and a control
// character would interrupt the program instead of answering it.
func validSecret(s string) bool {
	return s != "" && !strings.ContainsFunc(s, func(r rune) bool { return r < 0x20 || r == 0x7f })
}
