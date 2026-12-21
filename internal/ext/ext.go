// Package ext describes tools Relay knows how to act on: what a table from a tool looks like,
// which values a row carries, and the commands that can be run with those values.
//
// An extension is a description, not a program. It cannot run code, read files or reach the
// network. Its actions are command templates whose blanks are filled with values from the row,
// quoted as a single argument, and typed into the terminal under the same approval rules as any
// other command.
package ext

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"regexp"
	"slices"
	"sort"
	"strings"

	"github.com/BurntSushi/toml"
)

// Extension is one tool's description. Tables say which output it reads and how to pull values
// from a row; Actions say what can be done with those values.
type Extension struct {
	ID      string   `json:"id" toml:"id"`
	Name    string   `json:"name" toml:"name"`
	Tables  []Table  `json:"tables" toml:"tables"`
	Actions []Action `json:"actions" toml:"actions"`
}

// Table is one output shape the tool prints. Most tables are already read as aligned columns;
// a Reader handles headerless output such as `git branch`, where a pattern names the columns.
type Table struct {
	Commands []string         `json:"commands" toml:"commands"`
	Reader   *Reader          `json:"reader,omitempty" toml:"reader"`
	Fields   map[string]Field `json:"fields" toml:"fields"`
}

// Reader reads a headerless table by matching each row against a pattern. Groups lists which
// capture groups of Pattern become the Columns, in order.
type Reader struct {
	Pattern string   `json:"pattern" toml:"pattern"`
	Columns []string `json:"columns" toml:"columns"`
	Groups  []int    `json:"groups" toml:"groups"`
}

// Field says how one value is taken from a row. Column is the printed header (or one of several,
// tried in order). When Pattern is set, its first capture group is taken from that cell instead.
type Field struct {
	Column  []string `json:"column" toml:"column"`
	Pattern string   `json:"pattern,omitempty" toml:"pattern"`
}

// UnmarshalTOML accepts a column name, a list of column names, or a table with column/pattern.
func (f *Field) UnmarshalTOML(v any) error {
	switch x := v.(type) {
	case string:
		f.Column = []string{x}
	case []any:
		f.Column = nil
		for _, e := range x {
			s, ok := e.(string)
			if !ok {
				return fmt.Errorf("field column must be a string")
			}
			f.Column = append(f.Column, s)
		}
	case map[string]any:
		col, ok := x["column"]
		if !ok {
			return errors.New("field needs a column")
		}
		switch c := col.(type) {
		case string:
			f.Column = []string{c}
		case []any:
			for _, e := range c {
				s, ok := e.(string)
				if !ok {
					return errors.New("field column must be a string")
				}
				f.Column = append(f.Column, s)
			}
		default:
			return errors.New("field column must be a string or a list of strings")
		}
		if p, ok := x["pattern"]; ok {
			s, ok := p.(string)
			if !ok {
				return errors.New("field pattern must be a string")
			}
			f.Pattern = s
		}
	default:
		return errors.New("field must be a column name, a list of column names, or a table")
	}
	if len(f.Column) == 0 {
		return errors.New("field has no column")
	}
	return nil
}

// Action is one thing a row can do, as a command template with {field} blanks.
type Action struct {
	Name    string `json:"name" toml:"name"`
	Why     string `json:"why,omitempty" toml:"why"`
	Command string `json:"command" toml:"command"`
	// Unless names a field that hides the action while it has a value, such as the current branch.
	Unless string `json:"unless,omitempty" toml:"unless"`
}

var (
	ident    = regexp.MustCompile(`^[a-z][a-z0-9_-]*$`)
	fieldKey = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)
	place    = regexp.MustCompile(`\{([a-z][a-z0-9_]*)\}`)
	ctrl     = regexp.MustCompile(`[\x00-\x1f\x7f]`)
)

// Parse loads one extension from TOML and checks it.
func Parse(name string, data []byte) (Extension, error) {
	var e Extension
	if err := toml.Unmarshal(data, &e); err != nil {
		return Extension{}, fmt.Errorf("%s: %w", name, err)
	}
	for i := range e.Tables {
		for j, c := range e.Tables[i].Commands {
			e.Tables[i].Commands[j] = strings.Join(strings.Fields(c), " ")
		}
	}
	if err := e.Validate(); err != nil {
		return Extension{}, fmt.Errorf("%s: %w", name, err)
	}
	return e, nil
}

// Validate checks every part of an extension: names, columns, patterns and command templates.
func (e Extension) Validate() error {
	if !ident.MatchString(e.ID) {
		return fmt.Errorf("id %q must be lowercase letters, numbers and dashes", e.ID)
	}
	if strings.TrimSpace(e.Name) == "" {
		return errors.New("name is empty")
	}
	if len(e.Tables) == 0 {
		return errors.New("no tables")
	}
	// Every field any table defines, so an action can name one.
	fields := map[string]bool{}
	for ti, t := range e.Tables {
		if len(t.Commands) == 0 {
			return fmt.Errorf("table %d has no commands", ti+1)
		}
		for _, c := range t.Commands {
			if c == "" || strings.TrimSpace(c) != c || ctrl.MatchString(c) {
				return fmt.Errorf("table %d has an invalid command %q", ti+1, c)
			}
		}
		if t.Reader != nil {
			if err := t.Reader.validate(); err != nil {
				return fmt.Errorf("table %d reader: %w", ti+1, err)
			}
		}
		if len(t.Fields) == 0 {
			return fmt.Errorf("table %d has no fields", ti+1)
		}
		for name, f := range t.Fields {
			if !fieldKey.MatchString(name) {
				return fmt.Errorf("field name %q is invalid", name)
			}
			if len(f.Column) == 0 {
				return fmt.Errorf("field %q has no column", name)
			}
			for _, c := range f.Column {
				if strings.TrimSpace(c) == "" || c != strings.TrimSpace(c) || ctrl.MatchString(c) {
					return fmt.Errorf("field %q has an invalid column %q", name, c)
				}
				if t.Reader != nil && !slices.ContainsFunc(t.Reader.Columns, func(x string) bool { return strings.EqualFold(x, c) }) {
					return fmt.Errorf("field %q names column %q, which the reader does not have", name, c)
				}
			}
			if f.Pattern != "" {
				re, err := regexp.Compile(f.Pattern)
				if err != nil {
					return fmt.Errorf("field %q pattern: %w", name, err)
				}
				if re.NumSubexp() < 1 {
					return fmt.Errorf("field %q pattern needs a capture group", name)
				}
			}
			fields[name] = true
		}
	}
	if len(e.Actions) == 0 {
		return errors.New("no actions")
	}
	names := map[string]bool{}
	for ai, a := range e.Actions {
		if strings.TrimSpace(a.Name) == "" || ctrl.MatchString(a.Name) {
			return fmt.Errorf("action %d needs a name", ai+1)
		}
		if names[a.Name] {
			return fmt.Errorf("two actions are called %q", a.Name)
		}
		names[a.Name] = true
		if strings.TrimSpace(a.Command) == "" || ctrl.MatchString(a.Command) {
			return fmt.Errorf("action %q needs a one-line command", a.Name)
		}
		if a.Unless != "" && !fieldKey.MatchString(a.Unless) {
			return fmt.Errorf("action %q has an invalid unless %q", a.Name, a.Unless)
		}
		if a.Unless != "" && !fields[a.Unless] {
			return fmt.Errorf("action %q uses unknown field %q", a.Name, a.Unless)
		}
		used, err := templateFields(a.Command)
		if err != nil {
			return fmt.Errorf("action %q: %w", a.Name, err)
		}
		for _, f := range used {
			if !fields[f] {
				return fmt.Errorf("action %q uses unknown field {%s}", a.Name, f)
			}
		}
	}
	return nil
}

func (r Reader) validate() error {
	if r.Pattern == "" || ctrl.MatchString(r.Pattern) {
		return errors.New("pattern is empty")
	}
	re, err := regexp.Compile(r.Pattern)
	if err != nil {
		return err
	}
	if len(r.Columns) == 0 {
		return errors.New("no columns")
	}
	seen := map[string]bool{}
	for _, c := range r.Columns {
		if strings.TrimSpace(c) == "" || ctrl.MatchString(c) {
			return errors.New("a column has no name")
		}
		if seen[strings.ToLower(c)] {
			return fmt.Errorf("two columns are called %q", c)
		}
		seen[strings.ToLower(c)] = true
	}
	if len(r.Groups) == 0 {
		if re.NumSubexp() != len(r.Columns) {
			return fmt.Errorf("pattern has %d groups but %d columns", re.NumSubexp(), len(r.Columns))
		}
		return nil
	}
	if len(r.Groups) != len(r.Columns) {
		return fmt.Errorf("%d groups for %d columns", len(r.Groups), len(r.Columns))
	}
	used := map[int]bool{}
	for _, g := range r.Groups {
		if g < 1 || g > re.NumSubexp() {
			return fmt.Errorf("group %d is not in the pattern", g)
		}
		if used[g] {
			return fmt.Errorf("group %d is used twice", g)
		}
		used[g] = true
	}
	return nil
}

// templateFields lists the {field} blanks in a command template, rejecting malformed braces.
func templateFields(t string) ([]string, error) {
	var out []string
	for i := 0; i < len(t); i++ {
		switch t[i] {
		case '{':
			end := strings.IndexByte(t[i+1:], '}')
			if end < 0 {
				return nil, errors.New("unclosed {")
			}
			name := t[i+1 : i+1+end]
			if !fieldKey.MatchString(name) {
				return nil, fmt.Errorf("invalid field {%s}", name)
			}
			out = append(out, name)
			i += end + 1
		case '}':
			return nil, errors.New("unmatched }")
		}
	}
	return out, nil
}

//go:embed builtin/*.toml
var builtinFS embed.FS

// Builtins returns the extensions Relay ships with, in filename order.
func Builtins() ([]Extension, error) {
	entries, err := fs.ReadDir(builtinFS, "builtin")
	if err != nil {
		return nil, err
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	out := make([]Extension, 0, len(entries))
	seen := map[string]bool{}
	for _, ent := range entries {
		if ent.IsDir() || !strings.HasSuffix(ent.Name(), ".toml") {
			continue
		}
		data, err := builtinFS.ReadFile("builtin/" + ent.Name())
		if err != nil {
			return nil, err
		}
		e, err := Parse(ent.Name(), data)
		if err != nil {
			return nil, err
		}
		if seen[e.ID] {
			return nil, fmt.Errorf("%s: extension id %q is used twice", ent.Name(), e.ID)
		}
		seen[e.ID] = true
		out = append(out, e)
	}
	return out, nil
}
