// relay-engine keeps Relay's terminals running while its window or Relay itself is gone. Relay starts it.
package main

import (
	"errors"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/poppyszn/relay-ssh/internal/engine"
)

var build = "dev"

func main() {
	if len(os.Args) != 2 {
		log.Fatal("Relay starts this by itself: relay-engine <folder>")
	}
	// Caught and dropped, not ignored: what it starts would ignore them too.
	signal.Notify(make(chan os.Signal, 1), syscall.SIGHUP, syscall.SIGINT)
	if err := engine.Serve(os.Args[1], engine.Options{Build: build}); err != nil && !errors.Is(err, engine.ErrRunning) {
		log.Fatal(err)
	}
}
