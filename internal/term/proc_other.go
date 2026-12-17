//go:build !darwin

package term

import "golang.org/x/sys/unix"

const getTermios = unix.TCGETS

// group isn't written for other systems yet, so prompts there are never recognised.
func group(int) []Proc { return nil }

// Folder isn't either, so the assistant asks before every command.
func Folder(int) string { return "" }
