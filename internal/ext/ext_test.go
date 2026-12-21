package ext

import (
	"strings"
	"testing"
)

func TestBuiltinsLoad(t *testing.T) {
	list, err := Builtins()
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, e := range list {
		ids = append(ids, e.ID)
		if len(e.Actions) == 0 || len(e.Tables) == 0 {
			t.Errorf("%s is empty", e.ID)
		}
	}
	if got, want := strings.Join(ids, ","), "docker,git,pm2,ports"; got != want {
		t.Fatalf("built-ins: %s, want %s", got, want)
	}
}

func TestGitReadsHeaderlessBranches(t *testing.T) {
	list, err := Builtins()
	if err != nil {
		t.Fatal(err)
	}
	var git Extension
	for _, e := range list {
		if e.ID == "git" {
			git = e
		}
	}
	r := git.Tables[0].Reader
	if r == nil {
		t.Fatal("git has no reader")
	}
	if got, want := r.Columns, []string{"Current", "Branch", "Commit", "Upstream", "Subject"}; strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("columns: %v", got)
	}
	if got, want := r.Groups, []int{1, 2, 4, 6, 8}; !slicesEqual(got, want) {
		t.Errorf("groups: %v", got)
	}
}

func slicesEqual(a, b []int) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestPortsPullThePortAndPid(t *testing.T) {
	data, err := builtinFS.ReadFile("builtin/ports.toml")
	if err != nil {
		t.Fatal(err)
	}
	e, err := Parse("ports.toml", data)
	if err != nil {
		t.Fatal(err)
	}
	fields := map[string]Field{}
	for _, tb := range e.Tables {
		for k, f := range tb.Fields {
			fields[k] = f
		}
	}
	if got := strings.Join(fields["pid"].Column, ","); got != "PID" && got != "Process" {
		t.Errorf("pid column: %s", got)
	}
	if fields["port"].Pattern == "" {
		t.Error("port has no pattern")
	}
}

func TestFieldForm(t *testing.T) {
	data := []byte(`
id = "x"
name = "X"
[[tables]]
commands = ["x list"]
[tables.fields]
one = "ID"
two = ["NAME", "ID"]
three = { column = "NAME", pattern = 'id=([0-9]+)' }
[[actions]]
name = "Show"
command = "x show {one} {two} {three}"
`)
	e, err := Parse("x.toml", data)
	if err != nil {
		t.Fatal(err)
	}
	f := e.Tables[0].Fields
	if len(f["one"].Column) != 1 || len(f["two"].Column) != 2 || f["three"].Pattern != "id=([0-9]+)" {
		t.Fatalf("fields: %+v", f)
	}
}

func TestRejectsBrokenExtensions(t *testing.T) {
	base := `
id = "x"
name = "X"
[[tables]]
commands = ["x list"]
[tables.fields]
item = ["NAME"]
[[actions]]
name = "Open"
command = "x open {item}"
`
	if _, err := Parse("ok.toml", []byte(base)); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(string) string{
		"bad id":         func(s string) string { return strings.Replace(s, `id = "x"`, `id = "Bad Id"`, 1) },
		"no name":        func(s string) string { return strings.Replace(s, `name = "X"`, `name = ""`, 1) },
		"no actions":     func(s string) string { return strings.Split(s, "[[actions]]")[0] },
		"unknown field":  func(s string) string { return strings.Replace(s, "{item}", "{missing}", 1) },
		"unclosed brace": func(s string) string { return strings.Replace(s, "{item}", "{item", 1) },
		"two lines":      func(s string) string { return strings.Replace(s, `"x open {item}"`, `"x open\n{item}"`, 1) },
		"no columns":     func(s string) string { return strings.Replace(s, `item = ["NAME"]`, `item = []`, 1) },
		"bad pattern": func(s string) string {
			return strings.Replace(s, `item = ["NAME"]`, `item = { column = "NAME", pattern = "(" }`, 1)
		},
		"pattern group": func(s string) string {
			return strings.Replace(s, `item = ["NAME"]`, `item = { column = "NAME", pattern = "x" }`, 1)
		},
		"unknown unless": func(s string) string {
			return strings.Replace(s, `command = "x open {item}"`, "command = \"x open {item}\"\nunless = \"nope\"", 1)
		},
		"duplicate name": func(s string) string { return s + "\n[[actions]]\nname = \"Open\"\ncommand = \"x y\"\n" },
		"bad commands":   func(s string) string { return strings.Replace(s, `commands = ["x list"]`, `commands = [""]`, 1) },
		"no fields":      func(s string) string { return strings.Replace(s, "[tables.fields]\nitem = [\"NAME\"]\n", "", 1) },
	} {
		if _, err := Parse("bad.toml", []byte(change(base))); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestRejectsBadReaders(t *testing.T) {
	check := func(reader string, ok bool) {
		t.Helper()
		data := `
id = "r"
name = "R"
[[tables]]
commands = ["r list"]
[tables.reader]
` + reader + `
[tables.fields]
name = ["Name"]
[[actions]]
name = "Show"
command = "r show {name}"
`
		_, err := Parse("r.toml", []byte(data))
		if (err == nil) != ok {
			t.Errorf("reader %q: err=%v, want ok=%v", reader, err, ok)
		}
	}
	check(`pattern = '^(\S+)\s+(\S+)$'
columns = ["Name", "Age"]`, true)
	check(`pattern = '^(\S+)\s+(\S+)$'
columns = ["Name", "Age"]
groups = [1, 2]`, true)
	check(`pattern = '^x(\S+)(\S+)$'
columns = ["Name"]
groups = [2]`, true)
	check(`pattern = '^(\S+)$'
columns = ["Name", "Age"]`, false)
	check(`pattern = '^(\S+)(\S+)$'
columns = ["Name"]
groups = [1, 2]`, false)
	check(`pattern = '^(\S+)$'
columns = ["Name"]
groups = [2]`, false)
	// A field naming a column the reader does not have is caught.
	data := `
id = "r"
name = "R"
[[tables]]
commands = ["r list"]
[tables.reader]
pattern = '^(\S+)$'
columns = ["Name"]
[tables.fields]
name = ["Wrong"]
[[actions]]
name = "Show"
command = "r show {name}"
`
	if _, err := Parse("r.toml", []byte(data)); err == nil {
		t.Error("accepted a field with an unknown reader column")
	}
}
