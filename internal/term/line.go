package term

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"

	"golang.org/x/sys/unix"
)

// An agent that speaks the Agent Client Protocol has no screen: it reads and writes lines of JSON. agent.sh starts
// the installed program in the tab, in front as any command, with a pair of pipes instead of the keyboard and
// the screen. Relay carries the lines between them and the page unread.

type line struct {
	dir     string
	in, out *os.File
	write   sync.Mutex
	once    sync.Once
	done    chan struct{}
}

func openLine(heard func(json.RawMessage)) (*line, error) {
	dir, err := os.MkdirTemp("", "relay-") // private to the user
	if err != nil {
		return nil, err
	}
	l := &line{dir: dir, done: make(chan struct{})}
	open := func(name string) (*os.File, error) {
		path := filepath.Join(dir, name)
		if err := unix.Mkfifo(path, 0o600); err != nil {
			return nil, err
		}
		return os.OpenFile(path, os.O_RDWR, 0) // both ways, so that neither side waits for the other to open it
	}
	if l.in, err = open("in"); err == nil {
		l.out, err = open("out")
	}
	if err != nil {
		if l.in != nil {
			_ = l.in.Close()
		}
		_ = os.RemoveAll(dir)
		return nil, err
	}
	go func() {
		defer l.out.Close()
		r := bufio.NewReaderSize(l.out, 64<<10)
		for {
			text, err := readLine(r)
			select {
			case <-l.done:
				return
			default:
			}
			if err != nil {
				return
			}
			if len(text) > 0 && json.Valid(text) {
				heard(text)
			}
		}
	}()
	return l, nil
}

// readLine reads one line without its end. Of one that is too long to be meant, nothing is kept.
func readLine(r *bufio.Reader) ([]byte, error) {
	var out []byte
	long := false
	for {
		part, err := r.ReadSlice('\n')
		if len(out)+len(part) > agentMax {
			long, out = true, nil
		}
		if !long {
			out = append(out, part...)
		}
		if errors.Is(err, bufio.ErrBufferFull) {
			continue
		}
		return out, err
	}
}

func (l *line) send(text []byte) error {
	l.write.Lock()
	defer l.write.Unlock()
	select {
	case <-l.done:
		return errors.New("the agent has ended")
	default:
	}
	_, err := l.in.Write(append(text, '\n'))
	return err
}

// close ends the agent's input, which is how it is told to go.
func (l *line) close() {
	l.once.Do(func() {
		close(l.done)
		_, _ = l.out.Write([]byte("\n")) // wakes the reader
		_ = l.in.Close()
		_ = os.RemoveAll(l.dir)
	})
}

// begin answers agent.sh, which asks how to start the agent: with the folder of the pipes, or with nothing for the
// agent's own screen. The page decides, and may ask the user first.
func (s *Server) begin(w http.ResponseWriter, r *http.Request) {
	tab, sess := s.agentTab(r)
	if sess == nil {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	cwd, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
	if err != nil {
		return
	}
	var dir string
	if answer := s.question(r, tab, sess, event{Start: string(cwd)}); json.Unmarshal(answer, &dir) == nil {
		_, _ = io.WriteString(w, dir)
	}
}

// OpenLine lets the agent that waits under id start without a screen.
func (s *Server) OpenLine(tab, id string) error {
	sess, err := s.tab(tab)
	if err != nil {
		return err
	}
	answer := sess.take(id)
	if answer == nil {
		return errors.New("the agent is no longer waiting to start")
	}
	l, err := openLine(func(text json.RawMessage) { s.tellAgent(event{Tab: tab, Line: text}) })
	if err != nil {
		answer <- nil
		return err
	}
	sess.setLine(l)
	dir, _ := json.Marshal(l.dir)
	answer <- dir
	return nil
}

// SendLine gives the agent a message from the page.
func (s *Server) SendLine(tab string, text json.RawMessage) error {
	sess, err := s.tab(tab)
	if err != nil {
		return err
	}
	sess.ask.Lock()
	l := sess.line
	sess.ask.Unlock()
	if l == nil {
		return errors.New("the agent has ended")
	}
	return l.send(text)
}

func (s *Server) CloseLine(tab string) {
	if sess, err := s.tab(tab); err == nil {
		sess.setLine(nil)
	}
}

func (s *session) setLine(l *line) {
	s.ask.Lock()
	was := s.line
	s.line = l
	s.ask.Unlock()
	if was != nil {
		was.close()
	}
}
