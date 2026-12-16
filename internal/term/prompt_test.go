//go:build darwin

package term

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// desk is one running terminal with everything the page was told about it.
type desk struct {
	*page
	s *Server
}

func sit(t *testing.T, c Command) *desk {
	t.Helper()
	s, base := serve(t, func(url.Values) (Command, error) { return c, nil })
	conn, _ := dial(t, base, "/pty?tab=1&cols=100&rows=30&token="+s.Token(), origin)
	return &desk{page: &page{t: t, c: conn, ack: true}, s: s}
}

// news waits for the next message that isn't output.
func (d *desk) news() message {
	d.t.Helper()
	for {
		typ, data, err := d.c.Read(d.t.Context())
		if err != nil {
			d.t.Fatalf("no news: %v; output %q", err, d.out.String())
		}
		if typ == websocket.MessageBinary {
			d.out.Write(data)
			continue
		}
		var m message
		_ = json.Unmarshal(data, &m)
		if m.T != "hello" {
			return m
		}
	}
}

func (d *desk) want(t string, n int) message {
	d.t.Helper()
	m := d.news()
	if m.T != t || m.N != n {
		d.t.Fatalf("got %+v, want %s %d; output %q", m, t, n, d.out.String())
	}
	return m
}

// asks prints a password prompt the way programs do.
const asks = `ask() { stty -echo; printf 'Password:'; IFS= read -r x; stty echo; echo; }; `

func script(body string) Command {
	return Command{Argv: []string{"/bin/sh", "-c", asks + body, "asker"}}
}

func TestAPromptIsFilledOnceAndOnlyWhileItIsOpen(t *testing.T) {
	d := sit(t, script(`ask; echo "got $x"; sleep 0.3; ask; echo "then $x"`))
	d.want("prompt", 1)
	f, err := d.s.Front("1")
	if err != nil || f.Prompt != 1 || len(f.Procs) != 1 || f.Procs[0].Args[len(f.Procs[0].Args)-1] != "asker" {
		t.Fatalf("%+v %v", f, err)
	}
	if p := f.Procs[0].Path; p != "/bin/sh" && p != "/bin/bash" && p != "/bin/dash" {
		t.Errorf("path %q", p)
	}
	if err := d.s.Fill("1", f, "pa ss"); err != nil {
		t.Fatal(err)
	}
	if err := d.s.Fill("1", f, "pa ss"); err != ErrGone {
		t.Errorf("filled twice: %v", err)
	}
	d.want("prompt", 0)
	d.want("prompt", 2)
	if err := d.s.Fill("1", f, "late"); err != ErrGone {
		t.Errorf("an old card filled a new prompt: %v", err)
	}
	now, _ := d.s.Front("1")
	d.send("my")
	time.Sleep(150 * time.Millisecond)
	err = d.s.Fill("1", now, "own")
	if err != ErrTyped {
		t.Errorf("filled over what was typed: %v", err)
	}
	d.send("self\r")
	d.until("then myself")
	if !strings.Contains(d.out.String(), "got pa ss") {
		t.Errorf("%q", d.out.String())
	}
}

func TestAnotherProgramInFrontGetsNothing(t *testing.T) {
	d := sit(t, Command{Argv: []string{"/bin/sh", "-c", `sleep 0.4 & ` + asks + `ask; echo "got $x"`}})
	d.want("prompt", 1)
	f, _ := d.s.Front("1")
	time.Sleep(600 * time.Millisecond) // the other process of the group has gone
	if err := d.s.Fill("1", f, "secret"); err != ErrGone {
		t.Errorf("filled although the processes changed: %v", err)
	}
	d.send("\r")
	d.until("got ")
}

func TestOrdinaryInputIsNotAPrompt(t *testing.T) {
	d := sit(t, script(`printf 'Name:'; read -r n; stty raw -echo; printf ready; sleep 0.3; stty sane; exit 3`))
	d.until("Name:")
	d.send("x\r")
	if m := d.news(); m.T != "exit" || m.Code != 3 {
		t.Errorf("told %+v", m)
	}
}

func TestATypedPasswordIsHeldUntilItIsKnownToWork(t *testing.T) {
	d := sit(t, script(`ask; stty -echo raw; printf in; sleep 1; stty sane`))
	d.want("prompt", 1)
	d.s.Hold("1", 1)
	d.send("wrom\x7f\x7fng\x15péx\x7fss\r")
	d.want("held", 1)
	if _, err := d.s.Held("1", 2); err == nil {
		t.Error("handed out for another prompt")
	}
	d.want("prompt", 0)
	if m := d.want("held", 1); !m.Worked {
		t.Errorf("%+v", m)
	}
	if s, err := d.s.Held("1", 1); s != "péss" || err != nil {
		t.Errorf("%q %v", s, err)
	}
	d.s.Drop("1")
	if _, err := d.s.Held("1", 1); err == nil {
		t.Error("still held")
	}
}

func TestAWrongPasswordIsForgotten(t *testing.T) {
	d := sit(t, script(`ask; sleep 0.2; ask`))
	d.want("prompt", 1)
	d.s.Hold("1", 1)
	d.send("wrong\r")
	d.want("held", 1)
	d.want("prompt", 0)
	d.want("held", 0)
	d.want("prompt", 2)
	if _, err := d.s.Held("1", 1); err == nil {
		t.Error("a wrong password was kept")
	}
	d.send("a")
	time.Sleep(100 * time.Millisecond)
	d.s.Hold("1", 2) // too late: part of it was typed already
	d.send("b\r")
	if m := d.news(); m.T == "held" {
		t.Error("held half a password")
	}
}

func TestNothingIsHeldUnlessAskedFor(t *testing.T) {
	d := sit(t, script(`ask; echo done`))
	d.want("prompt", 1)
	d.send("secret\r")
	if m := d.news(); m.T == "held" {
		t.Error("held without being asked")
	}
	if _, err := d.s.Held("1", 1); err == nil {
		t.Error("kept")
	}
}

func zsh(t *testing.T) *desk {
	t.Helper()
	if _, err := os.Stat("/bin/zsh"); err != nil {
		t.Skip("no zsh")
	}
	home := t.TempDir()
	if err := os.WriteFile(filepath.Join(home, ".zshrc"), []byte("PS1='> '\nexport KEPT=mine\nHISTFILE=$HOME/h; HISTSIZE=9; SAVEHIST=9; setopt INC_APPEND_HISTORY\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	t.Setenv("ZDOTDIR", "")
	c := Shell("/bin/zsh", filepath.Join(home, "relay"), false)
	c.Dir = home
	d := sit(t, c)
	d.until("133;B")
	return d
}

func TestAGiftGoesToOneCommand(t *testing.T) {
	d := zsh(t)
	if err := d.s.Give("1", "TOKEN", []string{"env", "psql"}, `a "b" $c \d%`); err != nil {
		t.Fatal(err)
	}
	d.send("/usr/bin/env | grep -c '^TOKEN=a \"b\" $c .d%$'; echo \"[$RELAY_PIPE]\"; echo one-$((1+1))\r")
	d.until("one-2")
	if !strings.Contains(d.out.String(), "1\r\n[]\r\n") {
		t.Errorf("%q", d.out.String())
	}
	d.send("echo \"two-$((1+1))[$TOKEN]\"\r")
	d.until("two-2[]")

	if err := d.s.Give("1", "KEPT", []string{"printenv"}, "theirs"); err != nil {
		t.Fatal(err)
	}
	d.send("set -x\r")
	d.until("It is for printenv")
	if err := d.s.Give("1", "KEPT", []string{"printenv"}, "thei\\rs"); err != nil {
		t.Fatal(err)
	}
	d.send("printenv KEPT | wc -c\r")
	d.until("       8\r\n")
	d.send("echo \"three-$((1+1))[$KEPT]\"\r")
	d.until("three-2[mine]")
	if strings.Contains(d.out.String(), "thei") {
		t.Errorf("tracing showed the value: %q", d.out.String())
	}
	if h, _ := os.ReadFile(filepath.Join(os.Getenv("HOME"), "h")); strings.Contains(string(h), "thei") || !strings.Contains(string(h), "printenv") {
		t.Errorf("history %q", h)
	}

	_ = d.s.Give("1", "TOKEN", []string{"printenv"}, "withdrawn-value")
	d.s.TakeBack("1")
	d.send("printenv TOKEN; echo four-$((1+1))\r")
	d.until("four-2")
	if strings.Contains(d.out.String(), "withdrawn-value") {
		t.Error("a withdrawn secret was passed on")
	}
}

func TestOtherTerminalsTakeNoGifts(t *testing.T) {
	d := sit(t, Command{Argv: []string{"/bin/cat"}})
	d.read(5 * time.Second) // the greeting: it has started
	if err := d.s.Give("1", "A", []string{"b"}, "c"); err == nil {
		t.Error("offered to a program that can't take it")
	}
	if _, err := d.s.Front("2"); err == nil {
		t.Error("a terminal that isn't there")
	}
}
