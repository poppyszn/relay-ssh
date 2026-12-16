//go:build !dev

package main

import (
	"io/fs"

	"github.com/poppyszn/relay-ssh/internal/term"
)

// develop does nothing in the app people run; see develop_dev.go.
func develop(_ *term.Server, _ *core, _ fs.FS, page string) string { return page }
