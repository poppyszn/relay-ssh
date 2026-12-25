package main

// void watchLock(void);
import "C"

var whenLocked func()

//export screenLocked
func screenLocked() { whenLocked() }

// onLock calls do when the screen locks. Wails has an event for it, which never comes on a Mac, and listening to it
// writes past the end of a table in Wails 3.0.0 (events_darwin.go: MAX_EVENTS is 1268, the event is 1289).
func onLock(do func()) {
	whenLocked = do
	C.watchLock()
}
