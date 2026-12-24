// Relay: a terminal that shows command output in a readable form.
package main

import (
	"embed"
	"io/fs"
	"log"
	"net/url"
	"os"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"

	"github.com/poppyszn/relay-ssh/internal/term"
)

//go:embed all:web/dist
var assets embed.FS

func main() {
	c, err := newCore()
	if err != nil {
		log.Fatal(err)
	}
	server, err := term.NewServer("wails://localhost", "http://wails.localhost")
	if err != nil {
		log.Fatal(err)
	}
	server.Resolve, server.Handle, c.terms = c.resolve, c.handle, server
	c.tell = func(event, value string) { server.Tell(event, value) }
	c.openAssistant("http://"+server.Addr()+"/assist", server.Tell)
	server.Assist = c.assistant
	c.openVault(func() { server.Tell("vault", "locked") })
	dist, err := fs.Sub(assets, "web/dist")
	if err != nil {
		log.Fatal(err)
	}
	if err := server.UseEngine(c.engine()); err != nil {
		log.Print("terminals will end with the window: ", err)
	}
	page := "/?" + url.Values{"socket": {"ws://" + server.Addr()}, "token": {server.Token()}}.Encode()
	if page = develop(server, c, dist, page); page == "" {
		return
	}
	go func() { log.Print(server.Serve(server.Handler())) }()

	// The page decides about quitting, because it knows what is still running. If it doesn't answer, Relay
	// quits anyway: a broken page must not make the app impossible to close.
	var app *application.App
	var sure, answered atomic.Bool
	c.quitting = func() { answered.Store(true) }
	c.quit = func(keep bool) { server.Keep.Store(keep); sure.Store(true); go app.Quit() } // not from the page's own request, which shutting down ends
	ask := func() bool {
		if sure.Load() {
			return true
		}
		answered.Store(false)
		if !server.Tell("menu", "quit") {
			return true
		}
		time.AfterFunc(2*time.Second, func() {
			if !answered.Load() {
				c.quit(true) // nobody said that anything should stop
			}
		})
		return false
	}

	bar := &menubar{tell: c.tell}
	var services []application.Service
	if self, err := os.Executable(); err == nil && strings.Contains(self, ".app/Contents/") {
		bar.notes = notifications.New()
		bar.notes.OnNotificationResponse(bar.heard)
		services = append(services, application.NewService(bar.notes))
	}
	app = application.New(application.Options{
		Services:    services,
		Name:        name,
		Description: "A readable terminal",
		Assets:      application.AssetOptions{Handler: application.AssetFileServerFS(dist)},
		Mac:         application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: false},
		ShouldQuit:  ask,
		OnShutdown:  func() { c.assistant.Close(); server.Close() },
	})
	bar.app = app
	c.copy = func(text string) { app.Clipboard.SetText(text) }
	if c.open == nil { // the checks have their own
		c.open = app.Browser.OpenURL
	}
	c.pickKey = func(dir string) (string, error) {
		return app.Dialog.OpenFile().SetTitle("Choose a private key").SetDirectory(dir).CanChooseFiles(true).ShowHiddenFiles(true).PromptForSingleSelection()
	}
	if c.pickSave == nil { // the checks bring their own
		c.pickSave = func(dir, name string) (string, error) {
			return app.Dialog.SaveFile().SetMessage("Save the backup as").SetDirectory(dir).SetFilename(name).CanCreateDirectories(true).PromptForSingleSelection()
		}
		c.pickBackup = func(dir string) (string, error) {
			return app.Dialog.OpenFile().SetTitle("Choose a backup").SetDirectory(dir).CanChooseFiles(true).PromptForSingleSelection()
		}
	}
	for _, away := range []events.ApplicationEventType{events.Common.SystemWillSleep, events.Common.ScreenLocked} {
		app.Event.OnApplicationEvent(away, func(*application.ApplicationEvent) {
			if !c.stayOpen.Load() {
				go c.vault.Lock()
			}
		})
	}
	var w *application.WebviewWindow
	front := func() { w.Show(); w.Focus() }
	c.hide = func(away bool) {
		if away {
			w.Hide()
		} else {
			front()
		}
	}
	bar.front = front
	c.menubar = bar
	do := func(id string) { front(); server.Tell("menu", id) }
	app.Menu.Set(menu(app, do, nil))
	c.setKeys = func(keys map[string]string) {
		application.InvokeSync(func() { app.Menu.Set(menu(app, do, keys)) })
	}
	w = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: name, URL: page,
		Width: 1200, Height: 800, MinWidth: 560, MinHeight: 360,
		BackgroundColour: application.NewRGB(0x18, 0x18, 0x18),
		Mac:              application.MacWindow{TitleBar: application.MacTitleBarHiddenInset},
	})
	w.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		// Closing the window puts it away. What runs in it goes on, and quitting is what ends things.
		if !sure.Load() {
			e.Cancel()
			c.hide(true)
		}
	})
	app.Event.OnApplicationEvent(events.Mac.ApplicationShouldHandleReopen, func(*application.ApplicationEvent) { front() })
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) { stayAwake(w.NativeWindow()) })
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

// menu gives every action a place and, on macOS, its shortcut, which the user may have changed. Elsewhere the Control key belongs to
// the shell, so shortcuts wait until those versions are designed.
func menu(app *application.App, do func(id string), changed map[string]string) *application.Menu {
	m := application.NewMenu()
	add := func(to *application.Menu, label, id, keys string) {
		item := to.Add(label).OnClick(func(*application.Context) { do(id) })
		if own, ok := changed[id]; ok {
			keys = own
		}
		if keys != "" && runtime.GOOS == "darwin" {
			item.SetAccelerator(keys)
		}
	}
	if runtime.GOOS == "darwin" {
		relay := m.AddSubmenu("Relay")
		add(relay, "About Relay", "about", "")
		relay.AddSeparator()
		add(relay, "Settings…", "settings", "Cmd+,")
		relay.AddSeparator()
		relay.AddRole(application.ServicesMenu)
		relay.AddSeparator()
		relay.AddRole(application.Hide)
		relay.AddRole(application.HideOthers)
		relay.AddRole(application.UnHide)
		relay.AddSeparator()
		relay.AddRole(application.Quit)
	}
	shell := m.AddSubmenu("Shell")
	add(shell, "New Tab", "new-tab", "Cmd+T")
	add(shell, "Quick Open…", "quick-open", "Cmd+K")
	add(shell, "New Connection…", "new-connection", "Cmd+N")
	add(shell, "Import from ~/.ssh/config…", "import", "")
	add(shell, "Back Up…", "backup", "")
	add(shell, "Restore from Backup…", "restore", "")
	shell.AddSeparator()
	add(shell, "Copy Command", "copy-command", "Cmd+Shift+C")
	add(shell, "Copy Output", "copy-output", "Cmd+Alt+C")
	add(shell, "Run Again", "run-again", "")
	add(shell, "Explain Why It Failed", "explain", "Cmd+E")
	add(shell, "Password from the Vault…", "fill", "Cmd+Shift+L")
	add(shell, "Clear Session", "clear", "Cmd+Shift+K")
	shell.AddSeparator()
	add(shell, "Close Tab", "close-tab", "Cmd+W")

	m.AddRole(application.EditMenu)
	find := m.AddSubmenu("Find")
	add(find, "Find in Session…", "find", "Cmd+F")
	add(find, "Find Next", "find-next", "Cmd+G")
	add(find, "Find Previous", "find-prev", "Cmd+Shift+G")

	view := m.AddSubmenu("View")
	add(view, "Command Palette…", "palette", "Cmd+Shift+P")
	add(view, "Keyboard Shortcuts", "shortcuts", "Cmd+/")
	add(view, "Show or Hide Sidebar", "sidebar", "Cmd+J")
	add(view, "Assistant", "assistant", "Cmd+Alt+1")
	add(view, "Connections", "connections", "Cmd+Alt+2")
	add(view, "Vault", "vault", "Cmd+Alt+3")
	add(view, "Mission Control", "missions", "Cmd+Alt+M")
	add(view, "Lock Vault", "vault-lock", "Cmd+L")
	view.AddSeparator()
	add(view, "Stop the Assistant", "assist-stop", "Cmd+.")
	add(view, "Take Over from the Assistant", "assist-over", "Cmd+Shift+J")
	view.AddSeparator()
	add(view, "Switch View and Original", "view", "Cmd+R")
	add(view, "Tables of a Postgres Tab", "tables", "Cmd+Alt+R")
	add(view, "Previous Command", "prev-command", "Cmd+Up")
	add(view, "Next Command", "next-command", "Cmd+Down")
	add(view, "Latest Output", "latest", "Cmd+Shift+Down")
	view.AddSeparator()
	add(view, "Larger Text", "zoom-in", "Cmd+Plus")
	add(view, "Smaller Text", "zoom-out", "Cmd+-")
	add(view, "Normal Text Size", "zoom-reset", "Cmd+0")

	tabs := m.AddSubmenu("Tabs")
	add(tabs, "Next Tab", "next-tab", "Cmd+Shift+]")
	add(tabs, "Previous Tab", "prev-tab", "Cmd+Shift+[")
	add(tabs, "Rename Tab…", "rename-tab", "")
	tabs.AddSeparator()
	add(tabs, "Split Side by Side", "split-beside", "Cmd+D")
	add(tabs, "Split Above and Below", "split-below", "Cmd+Shift+D")
	add(tabs, "Pane on the Left", "pane-left", "Cmd+Alt+Left")
	add(tabs, "Pane on the Right", "pane-right", "Cmd+Alt+Right")
	add(tabs, "Pane Above", "pane-up", "Cmd+Alt+Up")
	add(tabs, "Pane Below", "pane-down", "Cmd+Alt+Down")
	add(tabs, "Move Pane to Its Own Tab", "pane-out", "")
	tabs.AddSeparator()
	for i, name := range []string{"First Tab", "Tab 2", "Tab 3", "Tab 4", "Tab 5", "Tab 6", "Tab 7", "Tab 8", "Last Tab"} {
		n := string(rune('1' + i))
		add(tabs, name, "tab-"+n, "Cmd+"+n)
	}
	m.AddRole(application.WindowMenu)
	return m
}
