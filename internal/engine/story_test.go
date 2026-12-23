package engine

import (
	"fmt"
	"strings"
	"testing"
)

func told(t *testing.T, s *story) string {
	t.Helper()
	var out strings.Builder
	if err := s.tell(func(k Kind, data []byte) error {
		switch k {
		case Time:
		case Output:
			out.Write(data)
		default:
			fmt.Fprintf(&out, "<%c%s>", k, data)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return out.String()
}

func TestAStoryIsToldInOrder(t *testing.T) {
	s := story{max: 1000}
	s.add(Size, 0, []byte("a"))
	s.print([]byte("hello "))
	s.print([]byte("world"))
	s.add(Note, 6, []byte("b"))
	s.add(Note, 3, []byte("c"))
	s.add(Mark, 11, []byte("d"))
	s.add(Note, 99, []byte("e"))
	then := s.copy()
	s.print([]byte("!"))
	if got := told(t, &then); got != "<sa>hel<nc>lo <nb>world<pd><ne>" {
		t.Error(got)
	}
	if got := told(t, &s); got != "<sa>hel<nc>lo <nb>world<pd><ne>!" {
		t.Error(got)
	}
}

func TestAStoryThatIsTooLongBeginsAtAMark(t *testing.T) {
	s := story{max: 100}
	for i := range 40 {
		s.add(Mark, s.end, fmt.Appendf(nil, "%d", i))
		s.print(fmt.Appendf(nil, "line %04d\n", i))
	}
	got := told(t, &s)
	if len(got) > 200 || s.end-s.base > 100 || !strings.HasSuffix(got, "line 0039\n") {
		t.Errorf("%d kept: %q", s.end-s.base, got)
	}
	var mark, line int
	if n, _ := fmt.Sscanf(got, "<p%d>line %d", &mark, &line); n != 2 || mark != line {
		t.Errorf("it begins with %.30q", got)
	}
	// Without a mark in what is left, the last one from before still comes first.
	s = story{max: 100}
	s.add(Mark, 0, []byte("start"))
	for range 50 {
		s.print([]byte("0123456789"))
	}
	if got := told(t, &s); !strings.HasPrefix(got, "<pstart>0") && !strings.HasPrefix(got, "<pstart>") {
		t.Errorf("%.40q", got)
	}
	total := 0
	for _, p := range s.parts {
		total += cap(p.data)
	}
	if total > 400 {
		t.Errorf("holds %d bytes for 100", total)
	}
}
