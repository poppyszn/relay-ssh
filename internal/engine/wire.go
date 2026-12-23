// Package engine keeps terminals running when Relay's window or Relay itself is gone. A small program of its own,
// relay-engine, starts the programs, reads what they print and remembers the last of it, in memory only. Relay
// attaches to a terminal, gets what it missed, and then carries on live. The engine never looks at what the bytes
// say, and knows nothing of tabs, passwords or agents: Relay is given a copy of the terminal itself for that.
//
// It should change as little as possible, because it goes on running while Relay is updated.
package engine

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"sync"

	"golang.org/x/sys/unix"
)

// Version is of what the two say to each other.
const Version = 1

const frameMax = 4 << 20

// Kind is what a frame holds. Requests and answers are JSON; the rest is a terminal's story, in order.
type Kind byte

const (
	request Kind = 'q'
	answer  Kind = 'r'

	Output Kind = 'o'
	Time   Kind = 't' // when what follows was printed, in milliseconds
	Size   Kind = 's' // columns and rows
	Note   Kind = 'n' // something Relay asked to be told again at this place
	Mark   Kind = 'p' // the same, and a place that a story can begin at
	Away   Kind = 'g' // nobody was attached from here
	Live   Kind = 'l' // that was the past
	Exit   Kind = 'x' // the exit code
)

// Start is a program to run in a terminal.
type Start struct {
	Argv []string `json:"argv"`
	Env  []string `json:"env"`
	Dir  string   `json:"dir"`
	Cols uint16   `json:"cols"`
	Rows uint16   `json:"rows"`
	// Meta is Relay's own, given back unread to whoever attaches.
	Meta json.RawMessage `json:"meta,omitempty"`
}

// Info is a terminal the engine has.
type Info struct {
	ID       string          `json:"id"`
	PID      int             `json:"pid"`
	Meta     json.RawMessage `json:"meta,omitempty"`
	Attached bool            `json:"attached"`
	Ended    bool            `json:"ended"`
	Base     int64           `json:"base"` // where the story it still has begins
}

type ask struct {
	Op    string `json:"op"`
	ID    string `json:"id,omitempty"`
	Start *Start `json:"start,omitempty"`
}

type reply struct {
	Error   string `json:"error,omitempty"`
	Version int    `json:"version,omitempty"`
	Build   string `json:"build,omitempty"`
	Info    *Info  `json:"info,omitempty"`
	All     []Info `json:"all,omitempty"`
}

type wire struct {
	c  *net.UnixConn
	mu sync.Mutex // one frame at a time
}

func (w *wire) send(k Kind, data []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	head := make([]byte, 5, 5+len(data))
	head[0] = byte(k)
	binary.BigEndian.PutUint32(head[1:], uint32(len(data)))
	_, err := w.c.Write(append(head, data...))
	return err
}

func (w *wire) read() (Kind, []byte, error) {
	var head [5]byte
	if _, err := io.ReadFull(w.c, head[:]); err != nil {
		return 0, nil, err
	}
	n := binary.BigEndian.Uint32(head[1:])
	if n > frameMax {
		return 0, nil, errors.New("too long a message")
	}
	data := make([]byte, n)
	_, err := io.ReadFull(w.c, data)
	return Kind(head[0]), data, err
}

// give sends an answer, with a copy of an open file when there is one. One byte carries the file.
func (w *wire) give(r reply, fd int) error {
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if err := w.send(answer, data); err != nil || fd < 0 {
		return err
	}
	_, _, err = w.c.WriteMsgUnix([]byte{0}, unix.UnixRights(fd), nil)
	return err
}

func (w *wire) answer() (r reply, err error) {
	k, data, err := w.read()
	if err != nil {
		return r, err
	}
	if k != answer {
		return r, errors.New("the engine said something unexpected")
	}
	if err := json.Unmarshal(data, &r); err != nil {
		return r, err
	}
	if r.Error != "" {
		return r, errors.New(r.Error)
	}
	return r, nil
}

func (w *wire) file(name string) (*os.File, error) {
	one, extra := make([]byte, 1), make([]byte, unix.CmsgSpace(4))
	_, n, _, _, err := w.c.ReadMsgUnix(one, extra)
	if err != nil {
		return nil, err
	}
	msgs, err := unix.ParseSocketControlMessage(extra[:n])
	if err != nil || len(msgs) != 1 {
		return nil, errors.New("the engine sent no terminal")
	}
	fds, err := unix.ParseUnixRights(&msgs[0])
	if err != nil || len(fds) != 1 {
		return nil, errors.New("the engine sent no terminal")
	}
	unix.CloseOnExec(fds[0])
	return os.NewFile(uintptr(fds[0]), name), nil
}
