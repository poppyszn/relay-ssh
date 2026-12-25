package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestKeepingACopyOfAKey(t *testing.T) {
	c := testCore(t)
	mine := filepath.Join(c.user, ".ssh", "deploy")
	write(t, mine, "-----BEGIN OPENSSH PRIVATE KEY-----\n1")
	write(t, mine+".pub", "ssh-ed25519 AAAA\n")
	for _, p := range []connection{{Name: "short", Key: "~/.ssh/deploy"}, {Name: "long", Key: mine}, {Name: "other", Key: "~/.ssh/other"}} {
		if p.Name == "other" {
			write(t, filepath.Join(c.user, ".ssh", "other"), "-----BEGIN OPENSSH PRIVATE KEY-----\n2")
		}
		p.Host, p.User, p.Port, p.Auth = p.Name, "me", 22, "key"
		ask[any](t, c, "save", p)
	}
	keep := func(key string, look bool) keptKey {
		t.Helper()
		return ask[keptKey](t, c, "keep-key", map[string]any{"key": key, "look": look})
	}
	keyOf := func(name string) string {
		t.Helper()
		for _, p := range ask[[]connection](t, c, "connections", nil) {
			if p.Name == name {
				return p.Key
			}
		}
		t.Fatalf("no %s", name)
		return ""
	}
	at := filepath.Join(c.managed(), "deploy")

	// Looking writes nothing.
	if got := keep("~/.ssh/deploy", true); got.Key != "deploy" || strings.Join(got.Used, " ") != "long short" {
		t.Errorf("it would be %+v", got)
	}
	if _, err := os.Stat(at); err == nil || keyOf("short") != "~/.ssh/deploy" {
		t.Error("looking changed something")
	}

	// Both ways to write the path are the same key. The file it came from stays.
	keep("~/.ssh/deploy", false)
	if keyOf("short") != "deploy" || keyOf("long") != "deploy" || keyOf("other") != "~/.ssh/other" {
		t.Errorf("keys %q %q %q", keyOf("short"), keyOf("long"), keyOf("other"))
	}
	for _, path := range []string{at, at + ".pub"} {
		if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0o600 {
			t.Errorf("%s: %v, %v", path, info, err)
		}
	}
	if data, _ := os.ReadFile(mine); !strings.HasSuffix(string(data), "\n1") {
		t.Error("the original changed")
	}
	if data, _ := os.ReadFile(c.book.Paths.GenConfig); !strings.Contains(string(data), "relay-ssh.d/keys/deploy") {
		t.Errorf("ssh isn't told:\n%s", data)
	}

	// Again is the same copy; another key of that name gets a name of its own.
	if got := keep("~/.ssh/deploy", false); got.Key != "deploy" {
		t.Errorf("again it is %q", got.Key)
	}
	if got := keep("deploy", false); got.Key != "deploy" {
		t.Errorf("one Relay has became %q", got.Key)
	}
	write(t, filepath.Join(c.user, "Downloads", "Deploy"), "-----BEGIN RSA PRIVATE KEY-----\n3")
	if got := keep("~/Downloads/Deploy", false); got.Key != "Deploy-2" {
		t.Errorf("another one is %q", got.Key)
	}
	if data, _ := os.ReadFile(at); !strings.HasSuffix(string(data), "\n1") {
		t.Error("another key was written over the first")
	}

	write(t, filepath.Join(c.user, "notes"), "nothing secret")
	for key, want := range map[string]string{"~/.ssh/deploy.pub": "public half", "~/notes": "isn't a private key", "~/nope": "no key file", "a/b": "whole path", "": "whole path", "~/.ssh": "no key file"} {
		if _, err := try[any](t, c, "keep-key", map[string]any{"key": key}); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%q: %v", key, err)
		}
	}
}

func TestACopyStaysWhenTheConnectionsCantFollow(t *testing.T) {
	c := testCore(t)
	write(t, filepath.Join(c.user, ".ssh", "k"), "-----BEGIN OPENSSH PRIVATE KEY-----\n")
	ask[any](t, c, "save", connection{Name: "a", Host: "a", User: "me", Port: 22, Auth: "key", Key: "~/.ssh/k"})
	// The ssh config can't be written: a folder is in its place.
	if err := os.Remove(c.book.Paths.GenConfig); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(c.book.Paths.GenConfig, "x"), "")
	if _, err := try[any](t, c, "keep-key", map[string]any{"key": "~/.ssh/k"}); err == nil {
		t.Fatal("it says that it worked")
	}
	if _, err := os.Stat(filepath.Join(c.managed(), "k")); err != nil {
		t.Error("a connection may name a key that isn't there")
	}
}
