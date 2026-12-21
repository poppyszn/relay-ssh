package main

import (
	"encoding/json"
	"path/filepath"

	"github.com/poppyszn/relay-ssh/internal/runbook"
)

// runbookStore keeps the readable runbooks.toml in Relay's own folder.
func (c *core) runbookStore() runbook.Store {
	return runbook.Store{Path: filepath.Join(c.book.Paths.Sandbox, "runbooks.toml")}
}

func (c *core) runbooks(kind string, body json.RawMessage) (any, error) {
	store := c.runbookStore()
	switch kind {
	case "runbooks":
		return store.Load()
	case "runbook-save":
		var in runbook.Runbook
		if err := json.Unmarshal(body, &in); err != nil {
			return nil, err
		}
		return store.Put(in)
	case "runbook-remove":
		var id string
		if err := json.Unmarshal(body, &id); err != nil {
			return nil, err
		}
		return nil, store.Remove(id)
	}
	return nil, nil
}
