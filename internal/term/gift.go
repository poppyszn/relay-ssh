package term

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/unix"
)

// gifts hands a local shell a variable for one command. The pipe exists only while something is offered,
// in a folder only this user can open, and is read once. See gift.zsh for the other end.
type gifts struct {
	mu   sync.Mutex
	dir  string
	path string
	stop chan struct{} // closes when the offer is withdrawn
}

const giftFor = 10 * time.Minute

func (g *gifts) open() error {
	dir, err := os.MkdirTemp("", "relay-") // private to the user
	if err != nil {
		return err
	}
	g.dir, g.path = dir, filepath.Join(dir, "next")
	return nil
}

// at goes back to a folder from before.
func (g *gifts) at(dir string) {
	if info, err := os.Lstat(dir); dir != "" && err == nil && info.IsDir() {
		g.dir, g.path = dir, filepath.Join(dir, "next")
	}
}

func (g *gifts) close() {
	g.takeBack()
	if g.dir != "" {
		_ = os.RemoveAll(g.dir)
	}
}

func (g *gifts) takeBack() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.stop != nil {
		close(g.stop)
		g.stop = nil
		_ = os.Remove(g.path)
	}
}

func (g *gifts) give(name string, programs []string, value string, taken func()) error {
	if g.path == "" {
		return errors.New("this shell can't take a secret for one command. It works in zsh on this Mac")
	}
	g.takeBack()
	g.mu.Lock()
	defer g.mu.Unlock()
	if err := unix.Mkfifo(g.path, 0o600); err != nil {
		return err
	}
	stop := make(chan struct{})
	g.stop = stop
	line := []byte(name + "\n" + strings.Join(programs, " ") + "\n" + value + "\n")
	go func() {
		defer clear(line)
		defer taken()
		end := time.After(giftFor)
		ticker := time.NewTicker(20 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-end:
				g.takeBack()
				return
			case <-ticker.C:
			}
			// Opening without waiting fails until the shell has opened the other end.
			fd, err := unix.Open(g.path, unix.O_WRONLY|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
			if err != nil {
				continue
			}
			g.mu.Lock()
			mine := g.stop == stop
			if mine {
				g.stop = nil
				_ = os.Remove(g.path)
				_, _ = unix.Write(fd, line)
			}
			g.mu.Unlock()
			_ = unix.Close(fd)
			return
		}
	}()
	return nil
}
