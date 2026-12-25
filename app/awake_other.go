//go:build !darwin

package main

import "unsafe"

func stayAwake(unsafe.Pointer) {}

func onLock(func()) {}
