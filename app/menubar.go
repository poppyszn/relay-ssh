package main

import (
	"encoding/json"
	"errors"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

// menubar is Reid in the Mac's menu bar, with what is still running. The page knows that and sends it; clicking a row
// brings its tab to the front.
type menubar struct {
	app   *application.App
	front func()
	tell  func(event, value string)

	mu    sync.Mutex
	tray  *application.SystemTray
	notes *notifications.NotificationService // nil where macOS has none, as outside an app bundle
}

type running struct {
	Shown bool   `json:"shown"`
	Icon  []byte `json:"icon"`
	Label string `json:"label"`
	Rows  []struct {
		Tab  string `json:"tab"`
		Text string `json:"text"`
	} `json:"rows"`
}

func (m *menubar) set(body json.RawMessage) error {
	var in running
	if err := json.Unmarshal(body, &in); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if !in.Shown {
		if m.tray != nil {
			m.tray.Destroy()
			m.tray = nil
		}
		return nil
	}
	menu := application.NewMenu()
	menu.Add("Open " + name).OnClick(func(*application.Context) { m.front() })
	menu.AddSeparator()
	if len(in.Rows) == 0 {
		menu.Add("Nothing is running").SetEnabled(false)
	}
	for _, r := range in.Rows {
		menu.Add(r.Text).OnClick(func(*application.Context) { m.front(); m.tell("tab", r.Tab) })
	}
	menu.AddSeparator()
	menu.Add("Quit " + name + "…").OnClick(func(*application.Context) { m.app.Quit() })
	if m.tray == nil {
		m.tray = m.app.SystemTray.New() // it starts by itself: Run as well puts a second one in the bar
	}
	if len(in.Icon) > 0 {
		m.tray.SetTemplateIcon(in.Icon)
	}
	m.tray.SetLabel(in.Label)
	m.tray.SetMenu(menu)
	return nil
}

type notice struct {
	Title string `json:"title"`
	Where string `json:"where"`
	Body  string `json:"body"`
	Tab   string `json:"tab"`
	Sound bool   `json:"sound"`
}

// notify shows a notification of macOS's own. Permission is asked for the first time there is something to say.
func (m *menubar) notify(body json.RawMessage) error {
	var in notice
	if err := json.Unmarshal(body, &in); err != nil {
		return err
	}
	if m.notes == nil {
		return errors.New("macOS shows no notifications for this app")
	}
	if ok, err := m.notes.CheckNotificationAuthorization(); err != nil || !ok {
		if ok, err = m.notes.RequestNotificationAuthorization(); err != nil || !ok {
			return errors.New("notifications are off for Relay in System Settings")
		}
	}
	id := in.Tab // a newer one from the same tab takes its place
	return m.notes.SendNotification(notifications.NotificationOptions{ID: id, Title: in.Title, Subtitle: in.Where, Body: in.Body,
		Sound: &notifications.NotificationSound{Silent: !in.Sound}, Data: map[string]any{"tab": in.Tab}})
}

func (m *menubar) heard(r notifications.NotificationResult) {
	if tab, ok := r.Response.UserInfo["tab"].(string); ok && r.Error == nil {
		m.front()
		m.tell("tab", tab)
	}
}
