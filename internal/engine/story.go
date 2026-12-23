package engine

import (
	"encoding/binary"
	"slices"
	"time"
)

// story is what a terminal has printed, as far back as there is room for, with what happened in between.
type story struct {
	max   int
	base  int64 // how much was let go of
	end   int64 // how much was ever printed
	parts []part
	head  *event // the last mark before base
	event []event
}

type part struct {
	at   int64 // milliseconds
	from int64
	data []byte
}

type event struct {
	kind Kind
	pos  int64
	at   int64
	data []byte
}

const (
	together = 20       // milliseconds within which what is printed counts as printed at once
	partMax  = 64 << 10 // of one part
	notesMax = 64 << 10 // of one note
)

func (s *story) print(data []byte) {
	now := time.Now().UnixMilli()
	if n := len(s.parts); n > 0 && now-s.parts[n-1].at < together && len(s.parts[n-1].data)+len(data) <= partMax {
		s.parts[n-1].data = append(s.parts[n-1].data, data...)
	} else {
		s.parts = append(s.parts, part{now, s.end, slices.Clone(data)})
	}
	s.end += int64(len(data))
	if s.end-s.base > int64(s.max) {
		s.trim()
	}
}

// trim lets go of the oldest quarter, up to a place the story can begin at if there is one.
func (s *story) trim() {
	from := s.end - int64(s.max)*3/4
	for _, e := range s.event {
		if e.kind == Mark && e.pos >= from {
			from = e.pos
			break
		}
	}
	for len(s.parts) > 0 && s.parts[0].from+int64(len(s.parts[0].data)) <= from {
		s.parts = s.parts[1:]
	}
	if len(s.parts) > 0 && s.parts[0].from < from {
		p := &s.parts[0]
		p.data = slices.Clone(p.data[from-p.from:])
		p.from = from
	}
	s.parts = slices.Clone(s.parts) // the array would keep what was let go of
	n := 0
	for ; n < len(s.event) && s.event[n].pos <= from; n++ {
		if e := s.event[n]; e.kind == Mark {
			s.head = &e
		} else if e.pos == from && e.kind != Size {
			break
		}
	}
	s.event, s.base = slices.Clone(s.event[n:]), from
}

// add puts an event at a place, which may have been passed already.
func (s *story) add(k Kind, pos int64, data []byte) {
	if len(data) > notesMax {
		return
	}
	pos = max(s.base, min(pos, s.end))
	i := len(s.event)
	for i > 0 && s.event[i-1].pos > pos {
		i--
	}
	s.event = slices.Insert(s.event, i, event{k, pos, time.Now().UnixMilli(), slices.Clone(data)})
}

// copy is the story as it is now. What is printed later doesn't change it.
func (s *story) copy() story {
	c := *s
	c.parts, c.event = slices.Clone(s.parts), slices.Clone(s.event)
	return c
}

// tell gives everything in order.
func (s *story) tell(out func(Kind, []byte) error) (err error) {
	say := func(k Kind, data []byte) {
		if err == nil {
			err = out(k, data)
		}
	}
	stamp := func(at int64) { say(Time, binary.BigEndian.AppendUint64(nil, uint64(at))) }
	if s.head != nil {
		stamp(s.head.at)
		say(Mark, s.head.data)
	}
	next := s.event
	events := func(to int64) { // those up to a place
		for ; len(next) > 0 && next[0].pos <= to; next = next[1:] {
			say(next[0].kind, next[0].data)
		}
	}
	for _, p := range s.parts {
		events(p.from)
		stamp(p.at)
		for at, end := p.from, p.from+int64(len(p.data)); at < end && err == nil; {
			to := end
			if len(next) > 0 {
				to = min(to, next[0].pos)
			}
			say(Output, p.data[at-p.from:to-p.from])
			if at = to; at < end {
				events(at)
			}
		}
	}
	events(s.end)
	return err
}
