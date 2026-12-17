package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"

	"github.com/poppyszn/relay-ssh/internal/sshconfig"
	"github.com/poppyszn/relay-ssh/internal/term"
	"github.com/poppyszn/relay-ssh/internal/vault"
)

// terminals is what the vault needs of the running terminals; *term.Server is the real one.
type terminals interface {
	Front(tab string) (term.Front, error)
	Fill(tab string, f term.Front, secret string) error
	Hold(tab string, prompt int)
	Held(tab string, prompt int) (string, error)
	Drop(tab string)
	Give(tab, name string, programs []string, value string) error
	TakeBack(tab string)
	Answer(tab, id string, decision json.RawMessage) error
	OpenLine(tab, id string) error
	SendLine(tab string, text json.RawMessage) error
	CloseLine(tab string)
}

// seen is the prompt a tab's card is about. Filling goes by this, not by what the page says.
type seen struct {
	front term.Front
	question
}

// offer is an entry as the card shows it.
type offer struct {
	vault.Entry
	vault.Fit
}

// openVault sets up the vault beside the saved connections. Nothing is read until it is unlocked.
func (c *core) openVault(locked func(), opts ...vault.Option) {
	c.vault = vault.New(filepath.Join(filepath.Dir(c.book.Paths.StoreFile), "vault.age"), append(opts, vault.WithOnLock(locked))...)
	c.vault.Describe = func(id string) (string, string) {
		c.mu.Lock()
		defer c.mu.Unlock()
		s, err := c.book.Load()
		if err != nil {
			return "", ""
		}
		for _, p := range s.Profiles {
			if p.ID != id && p.Name != id { // the oldest vaults went by name
				continue
			}
			if !p.IsSSH() {
				return p.Name, ""
			}
			return sshconfig.Alias(s, p), vault.Target{User: p.User, Host: p.Host, Port: p.Port}.Short("ssh").String()
		}
		return "", ""
	}
}

// oldVault is the installed app's, if this app has none yet.
func (c *core) oldVault() string {
	if c.book.From == "" || c.vault.Status().Exists {
		return ""
	}
	path := filepath.Join(filepath.Dir(c.book.From), "vault.age")
	if _, err := os.Stat(path); err != nil {
		return ""
	}
	return path
}

// secrets answers everything about the vault. No answer holds a secret, except the one to vault-reveal.
func (c *core) secrets(kind string, body json.RawMessage) (any, error) {
	var in struct {
		Master string      `json:"master"`
		Old    string      `json:"old"`
		Text   string      `json:"text"`
		ID     string      `json:"id"`
		Entry  vault.Entry `json:"entry"`
		Secret string      `json:"secret"`
	}
	if err := json.Unmarshal(body, &in); err != nil {
		return nil, err
	}
	switch kind {
	case "vault":
		entries, _ := c.vault.List() // none while locked
		_, none := os.Stat(c.waiting())
		return struct {
			vault.Status
			Old     bool          `json:"old"`     // the installed app has one to start from
			Waiting bool          `json:"waiting"` // one from a backup hasn't been merged
			Entries []vault.Entry `json:"entries"`
		}{c.vault.Status(), c.oldVault() != "", none == nil, append([]vault.Entry{}, entries...)}, nil
	case "vault-create":
		return nil, c.vault.Create(in.Master)
	case "vault-adopt":
		return nil, c.vault.Adopt(c.oldVault())
	case "vault-unlock":
		return nil, c.vault.Unlock(in.Master)
	case "vault-lock":
		c.vault.Lock()
		return nil, nil
	case "vault-change":
		return nil, c.vault.ChangeMaster(in.Old, in.Master)
	case "vault-reset":
		if in.Text != "reset vault" {
			return nil, errors.New("type “reset vault” to confirm")
		}
		return nil, c.vault.Reset()
	case "vault-save":
		return c.vault.Save(in.Entry, in.Secret)
	case "vault-delete":
		return nil, c.vault.Delete(in.ID)
	case "vault-reveal":
		return c.vault.Reveal(in.ID, in.Master)
	}
	return nil, errors.New("unknown vault request")
}

// prompts answers the cards at a password prompt, and the secrets given to one command.
func (c *core) prompts(kind string, body json.RawMessage) (any, error) {
	var in struct {
		Tab    string `json:"tab"`
		Prompt int    `json:"prompt"` // 0: one inside a remote session, found by its words
		ID     string `json:"id"`
		Sure   bool   `json:"sure"`  // ⌘⇧↵ rather than ↵
		Allow  bool   `json:"allow"` // use the entry here from now on
		Name   string `json:"name"`
		// For a prompt in a remote session: the program, as the page guesses, and what the session is called.
		Program string   `json:"program"`
		Hosts   []string `json:"hosts"`
		Nested  bool     `json:"nested"` // the session went on from there to Hosts with another ssh
	}
	if err := json.Unmarshal(body, &in); err != nil {
		return nil, err
	}
	switch kind {
	case "prompt":
		return c.look(in.Tab, in.Prompt, in.Program, in.Hosts, in.Nested)
	case "prompt-fill":
		return nil, c.fill(in.Tab, in.Prompt, in.ID, in.Sure, in.Allow)
	case "prompt-typed":
		return c.typed(in.Tab, in.Prompt)
	case "prompt-save":
		return nil, c.keep(in.Tab, in.Prompt, in.ID, in.Name)
	case "prompt-drop":
		c.terms.Drop(in.Tab)
		return nil, nil
	case "give":
		return c.give(in.Tab, in.ID)
	case "give-back":
		c.terms.TakeBack(in.Tab)
		return nil, nil
	}
	return nil, errors.New("unknown request")
}

// card is what the page shows at a prompt.
type card struct {
	Program string  `json:"program"`
	Target  string  `json:"target"`
	Checked bool    `json:"checked"`
	Why     string  `json:"why"`
	Locked  bool    `json:"locked"`
	Fits    []offer `json:"fits"`   // entries for exactly this, the last used first
	Others  []offer `json:"others"` // the rest, for “Choose another”
}

func (c *core) look(tab string, prompt int, program string, hosts []string, nested bool) (any, error) {
	f, err := c.terms.Front(tab)
	if err != nil || f.Prompt != prompt {
		return nil, err
	}
	var q question
	if prompt != 0 {
		var ok bool
		if q, ok = c.whoAsks(f); !ok {
			return nil, nil
		}
	} else {
		q = question{Prompt: vault.Prompt{Program: program, Remote: true}, why: "it comes from inside a remote session, where Relay can't see who is asking"}
		if front := c.known(f.Procs); !nested && len(front) == 1 && nameOf(front[0]) == "ssh" {
			if t, ok := c.target(front[0]); ok {
				t.Port = 0
				q.Targets = append(q.Targets, t)
			}
		}
		for _, h := range hosts {
			if t, err := vault.ParseTarget(h); err == nil {
				q.Targets = append(q.Targets, t)
			}
		}
	}
	if prompt != 0 && q.checked {
		c.terms.Hold(tab, prompt)
	}
	c.mu.Lock()
	if c.cards == nil {
		c.cards = map[string]seen{}
	}
	c.cards[tab] = seen{f, q}
	c.mu.Unlock()

	out := card{Program: q.Program, Checked: q.checked, Why: q.why, Fits: []offer{}, Others: []offer{}}
	if len(q.Targets) > 0 {
		out.Target = q.Targets[0].Short(q.Program).String()
	}
	s := c.vault.Status()
	out.Locked = s.Exists && !s.Unlocked
	entries, _ := c.vault.List()
	for _, e := range entries {
		if !slices.ContainsFunc(e.Uses, func(u vault.Use) bool { return u.Env == "" }) && len(e.Uses) > 0 {
			continue // a secret for commands
		}
		if o := (offer{e, e.Match(q.Prompt)}); o.Program && o.Host {
			out.Fits = append(out.Fits, o)
		} else {
			out.Others = append(out.Others, o)
		}
	}
	slices.SortStableFunc(out.Fits, func(a, b offer) int { return b.LastUsed.Compare(a.LastUsed) })
	return out, nil
}

func (c *core) card(tab string, prompt int) (seen, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	s, ok := c.cards[tab]
	if !ok || s.front.Prompt != prompt {
		return s, term.ErrGone
	}
	return s, nil
}

func (c *core) fill(tab string, prompt int, id string, sure, allow bool) error {
	s, err := c.card(tab, prompt)
	if err != nil {
		return err
	}
	entries, err := c.vault.List()
	if err != nil {
		return err
	}
	at := slices.IndexFunc(entries, func(e vault.Entry) bool { return e.ID == id })
	if at < 0 {
		return vault.ErrNoEntry
	}
	if fit := entries[at].Match(s.Prompt); !sure && (!s.checked || !fit.Program || !fit.Host || fit.Moved) {
		return errors.New("Relay can't be sure this password belongs here. ⌘⇧↵ fills it anyway")
	}
	e, secret, err := c.vault.Take(id)
	if err != nil {
		return err
	}
	if err := c.terms.Fill(tab, s.front, secret); err != nil {
		return err
	}
	// Saving takes half a second, and the prompt has its answer already.
	fit := e.Match(s.Prompt)
	learn := allow || s.checked && fit.Program && fit.Host && !fit.Moved && !slices.ContainsFunc(e.Uses, func(u vault.Use) bool { return u.Path == s.Path && u.Program == s.Program })
	c.later(func() {
		if learn {
			if _, err := c.vault.Save(e.Allow(s.Prompt), ""); err == nil {
				return
			}
		}
		c.vault.Flush()
	})
	return nil
}

// typed says what to offer about a password that was typed and worked.
func (c *core) typed(tab string, prompt int) (any, error) {
	s, err := c.card(tab, prompt)
	if err != nil {
		return nil, err
	}
	secret, err := c.terms.Held(tab, prompt)
	if err != nil || !s.checked {
		return nil, err
	}
	out := struct {
		Exists  bool   `json:"exists"` // there is a vault to save it in
		Program string `json:"program"`
		Target  string `json:"target"`
		ID      string `json:"id"` // the entry whose password this would replace
		Name    string `json:"name"`
	}{Program: s.Program, Target: s.Targets[0].Short(s.Program).String()}
	status := c.vault.Status()
	if out.Exists = status.Exists; status.Exists && !status.Unlocked {
		c.terms.Drop(tab) // it may well be in there already
		return nil, nil
	}
	entries, _ := c.vault.List()
	for _, e := range entries {
		if f := e.Match(s.Prompt); !f.Program || !f.Host {
			continue
		}
		if c.vault.Holds(e.ID, secret) {
			c.terms.Drop(tab)
			return nil, nil
		}
		if len(e.Uses) == 1 && len(e.Uses[0].Targets) == 1 { // never one that is for other hosts too
			out.ID, out.Name = e.ID, e.Name
		}
	}
	return out, nil
}

func (c *core) keep(tab string, prompt int, id, name string) error {
	s, err := c.card(tab, prompt)
	if err != nil {
		return err
	}
	secret, err := c.terms.Held(tab, prompt)
	if err != nil {
		return err
	}
	e := vault.Entry{Name: name}.Allow(s.Prompt)
	if id != "" {
		entries, err := c.vault.List()
		if err != nil {
			return err
		}
		at := slices.IndexFunc(entries, func(x vault.Entry) bool { return x.ID == id })
		if at < 0 {
			return vault.ErrNoEntry
		}
		e = entries[at]
	}
	if _, err := c.vault.Save(e, secret); err != nil {
		return err
	}
	c.terms.Drop(tab)
	return nil
}

// give offers an entry's variable to the next command of a local shell.
func (c *core) give(tab, id string) (any, error) {
	entries, err := c.vault.List()
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		for _, u := range e.Uses {
			if e.ID != id || u.Env == "" {
				continue
			}
			_, secret, err := c.vault.Take(id)
			if err != nil {
				return nil, err
			}
			if err := c.terms.Give(tab, u.Env, u.Programs, secret); err != nil {
				return nil, err
			}
			c.later(c.vault.Flush)
			return map[string]any{"name": u.Env, "programs": u.Programs}, nil
		}
	}
	return nil, vault.ErrNoEntry
}
