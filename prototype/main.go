// Throwaway prototype: one local zsh tab, finished commands as page content.
package main

import (
	"crypto/rand"
	"embed"
	"encoding/hex"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"

	"github.com/coder/websocket"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:web/dist
var assets embed.FS

func main() {
	serve := flag.Bool("serve", false, "serve to a browser instead of opening a window")
	flag.Parse()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		log.Fatal(err)
	}
	token := hex.EncodeToString(raw)
	origins := map[string]bool{"wails://localhost": true}

	done := make(chan string, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("/pty", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("token") != token || !origins[r.Header.Get("Origin")] {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		c, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true}) // origin checked above
		if err != nil {
			return
		}
		cols, _ := strconv.Atoi(q.Get("cols"))
		rows, _ := strconv.Atoi(q.Get("rows"))
		s, err := startSession(uint16(max(cols, 20)), uint16(max(rows, 5)))
		if err != nil {
			_ = c.Close(websocket.StatusInternalError, err.Error())
			return
		}
		s.onReport = func(res string) {
			if strings.HasPrefix(res, "MEM") { // a point for the outside memory sampler
				fmt.Println(res)
				return
			}
			done <- res
		}
		s.run(r.Context(), c)
	})
	dist, _ := fs.Sub(assets, "web/dist")
	if *serve {
		mux.Handle("/", http.FileServerFS(dist))
		origins["http://"+ln.Addr().String()] = true
	}
	go func() { log.Fatal(http.Serve(ln, mux)) }()

	q := url.Values{"ws": {"ws://" + ln.Addr().String() + "/pty"}, "token": {token}}
	if b := os.Getenv("RELAY_BENCH"); b != "" {
		q.Set("bench", b)
	}
	page := "/?" + q.Encode()
	if *serve {
		fmt.Println("http://" + ln.Addr().String() + page)
		fmt.Println("RESULT " + <-done)
		return
	}

	app := application.New(application.Options{
		Name:   "Relay Prototype",
		Assets: application.AssetOptions{Handler: application.AssetFileServerFS(dist)},
		Mac:    application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: true},
	})
	go func() { fmt.Println("RESULT " + <-done); app.Quit() }()
	menu := application.NewMenu()
	menu.AddRole(application.AppMenu)
	menu.AddRole(application.EditMenu)
	app.Menu.Set(menu)
	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "Relay Prototype", Width: 1200, Height: 800, URL: page,
		BackgroundColour: application.NewRGB(0x18, 0x18, 0x18),
	})
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
