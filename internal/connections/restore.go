package connections

import (
	"errors"
	"fmt"
	"reflect"
	"slices"

	"github.com/poppyszn/relay-ssh/internal/config"
)

// Choice is what to do with a connection from a backup that is already here in another form.
type Choice string

const (
	KeepBoth    Choice = "both" // also what happens without a choice: nothing is lost
	ReplaceMine Choice = "replace"
	Skip        Choice = "skip"
)

// Clash is a connection that differs from the one here. ID is the one in the backup.
type Clash struct{ ID, Name, Mine string }

// Plan is a backup's connections next to the saved ones.
type Plan struct {
	Clashes []Clash
	Same    []string // already here, exactly

	mine, theirs config.Store
	keys         map[string]string // what the backup's managed keys are called here
	pair         map[string]int    // by id in the backup, the place in mine
	same         map[string]bool
}

// Result names what a restore did.
type Result struct {
	Added    []string `json:"added"`
	Kept     []string `json:"kept"` // beside mine, under these names
	Replaced []string `json:"replaced"`
	Skipped  []string `json:"skipped"`
	Same     []string `json:"same"`
	Commands int      `json:"commands"` // that will be asked about before they run
}

// Compare matches by folder and name first, and then by id, which finds what was renamed since. Each
// saved connection is matched once.
func Compare(mine, theirs config.Store, keys map[string]string) Plan {
	p := Plan{mine: mine, theirs: theirs, keys: keys, pair: map[string]int{}, same: map[string]bool{}, Same: []string{}, Clashes: []Clash{}}
	taken := map[int]bool{}
	match := func(is func(a, b config.Profile) bool) {
		for _, t := range theirs.Profiles {
			if _, done := p.pair[t.ID]; done {
				continue
			}
			if at := slices.IndexFunc(mine.Profiles, func(m config.Profile) bool { return is(m, t) }); at >= 0 && !taken[at] {
				p.pair[t.ID], taken[at] = at, true
			}
		}
	}
	match(func(a, b config.Profile) bool { return a.Address() == b.Address() })
	match(func(a, b config.Profile) bool { return a.ID == b.ID })
	for _, t := range theirs.Profiles {
		at, ok := p.pair[t.ID]
		if !ok {
			continue
		}
		if m := mine.Profiles[at]; p.equal(m, t) {
			p.same[t.ID] = true
			p.Same = append(p.Same, t.Address())
		} else {
			p.Clashes = append(p.Clashes, Clash{t.ID, t.Address(), m.Address()})
		}
	}
	return p
}

func (p Plan) key(name string) string {
	if here, ok := p.keys[name]; ok {
		return here
	}
	return name
}

func (p Plan) equal(m, t config.Profile) bool {
	via := func(s config.Store, jump string) string {
		j, ok := s.Find(jump)
		if !ok {
			return ""
		}
		return j.Address()
	}
	if via(p.mine, m.Jump) != via(p.theirs, t.Jump) {
		return false
	}
	t.Key = p.key(t.Key)
	m.ID, m.Jump, m.Restored, t.ID, t.Jump, t.Restored = "", "", "", "", "", ""
	return reflect.DeepEqual(m, t)
}

// Apply returns the connections as they would be, checked as a whole. Jump hosts follow the choices: one
// that was skipped means the saved one. Commands are marked with where they came from.
func (p Plan) Apply(choices map[string]Choice, from string) (config.Store, Result, error) {
	out := p.mine
	out.Version, out.Profiles = config.Version, slices.Clone(p.mine.Profiles)
	res := Result{Added: []string{}, Kept: []string{}, Replaced: []string{}, Skipped: []string{}, Same: append([]string{}, p.Same...)}
	ids, names := map[string]bool{}, map[string]bool{}
	for _, m := range p.mine.Profiles {
		ids[m.ID], names[m.Address()] = true, true
	}
	choice := func(t config.Profile) Choice {
		if c := choices[t.ID]; c == ReplaceMine || c == Skip {
			return c
		}
		return KeepBoth
	}

	// Who ends up with which id and name, before anything refers to them.
	here := map[string]string{}
	var add, replace []config.Profile
	for _, t := range p.theirs.Profiles {
		at, paired := p.pair[t.ID]
		switch {
		case paired && (p.same[t.ID] || choice(t) == Skip):
			here[t.ID] = p.mine.Profiles[at].ID
			if !p.same[t.ID] {
				res.Skipped = append(res.Skipped, t.Address())
			}
		case paired && choice(t) == ReplaceMine:
			here[t.ID] = p.mine.Profiles[at].ID
			replace = append(replace, t)
			names[t.Address()] = true
			res.Replaced = append(res.Replaced, t.Address())
		default:
			id := t.ID
			if ids[id] {
				id = config.NewID()
			}
			here[t.ID], ids[id] = id, true
			add = append(add, t)
		}
	}
	finish := func(t config.Profile) config.Profile {
		t.ID, t.Jump, t.Key, t.Restored = here[t.ID], here[t.Jump], p.key(t.Key), ""
		if t.Protocol == config.ProtocolCommand {
			t.Restored = from
			res.Commands++
		}
		return t
	}
	for _, t := range replace {
		at := p.pair[t.ID]
		old := out.Profiles[at].Folder
		out.Profiles[at] = finish(t)
		keepFolder(&out, old)
	}
	for _, t := range add {
		_, clashed := p.pair[t.ID]
		next := finish(t)
		for n := 1; names[next.Address()]; n++ {
			if next.Name = t.Name + "-restored"; n > 1 {
				next.Name += fmt.Sprintf("-%d", n)
			}
			if slices.ContainsFunc(p.theirs.Profiles, func(o config.Profile) bool { return o.Address() == next.Address() }) {
				names[next.Address()] = true // one that is still to come
			}
		}
		names[next.Address()] = true
		out.Profiles = append(out.Profiles, next)
		if clashed {
			res.Kept = append(res.Kept, next.Address())
		} else {
			res.Added = append(res.Added, next.Address())
		}
	}
	out.Folders = append(slices.Clone(out.Folders), p.theirs.Folders...)
	return out, res, out.Validate()
}

// Restore puts a backup's connections beside the saved ones, or changes nothing.
func (b Book) Restore(theirs config.Store, keys map[string]string, choices map[string]Choice, from string) (Result, error) {
	s, err := b.Load()
	if err != nil {
		return Result{}, err
	}
	s, res, err := Compare(s, theirs, keys).Apply(choices, from)
	if err != nil {
		return Result{}, err
	}
	return res, b.write(s)
}

// Trust lets a restored command run from now on. The command is the one that was shown.
func (b Book) Trust(id, command string) error {
	s, err := b.Load()
	if err != nil {
		return err
	}
	at := slices.IndexFunc(s.Profiles, func(p config.Profile) bool { return p.ID == id })
	if at < 0 {
		return errors.New("that connection is no longer saved")
	}
	if s.Profiles[at].Command != command {
		return errors.New("the command has changed since it was shown")
	}
	s.Profiles[at].Restored = ""
	return b.write(s)
}
