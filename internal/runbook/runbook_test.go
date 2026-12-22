package runbook

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSaveLoadAndRemove(t *testing.T) {
	path := filepath.Join(t.TempDir(), "relay-ssh.d", "runbooks.toml")
	s := Store{Path: path}
	list, err := s.Load()
	if err != nil || len(list) != 0 {
		t.Fatalf("empty: %v %v", list, err)
	}
	saved, err := s.Put(Runbook{Name: "Deploy", Steps: []Step{{Title: "Pull", Command: "git pull"}, {Command: "docker restart {container}"}}})
	if err != nil {
		t.Fatal(err)
	}
	if saved.ID == "" || saved.Steps[0].ID == "" || saved.Steps[1].Title != "docker restart {container}" {
		t.Fatalf("saved: %+v", saved)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), "[[runbook.step]]") || !strings.Contains(string(data), "version = 1") {
		t.Fatalf("file:\n%s", data)
	}
	got, err := s.Load()
	if err != nil || len(got) != 1 || got[0].Name != "Deploy" || len(got[0].Steps) != 2 {
		t.Fatalf("loaded: %+v %v", got, err)
	}
	saved.Name = "Deploy all"
	saved.Steps = saved.Steps[:1]
	if _, err := s.Put(saved); err != nil {
		t.Fatal(err)
	}
	got, _ = s.Load()
	if len(got) != 1 || got[0].Name != "Deploy all" || len(got[0].Steps) != 1 {
		t.Fatalf("updated: %+v", got)
	}
	if err := s.Remove(saved.ID); err != nil {
		t.Fatal(err)
	}
	got, _ = s.Load()
	if len(got) != 0 {
		t.Fatalf("removed: %+v", got)
	}
}

func TestCheckRejectsBadRunbooks(t *testing.T) {
	good := Runbook{Name: "Ok", Steps: []Step{{Command: "echo hi"}}}
	base, err := Check(good, nil)
	if err != nil {
		t.Fatal(err)
	}
	for name, r := range map[string]Runbook{
		"no name":     {Steps: []Step{{Command: "echo hi"}}},
		"no steps":    {Name: "Empty"},
		"empty step":  {Name: "Empty", Steps: []Step{{Title: "x"}}},
		"control":     {Name: "Bad", Steps: []Step{{Command: "echo a\nb"}}},
		"bad id":      {ID: "bad id", Name: "Bad", Steps: []Step{{Command: "echo hi"}}},
		"duplicate":   {Name: "ok", Steps: []Step{{Command: "echo hi"}}},
		"repeat step": {Name: "Two", Steps: []Step{{ID: "a", Command: "echo 1"}, {ID: "a", Command: "echo 2"}}},
	} {
		if _, err := Check(r, []Runbook{base}); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if _, err := Check(good, []Runbook{base}); err == nil {
		t.Error("duplicate name accepted")
	}
	// Updating itself with the same name is fine.
	up := base
	up.Steps = []Step{{Command: "echo again"}}
	if _, err := Check(up, []Runbook{base}); err != nil {
		t.Errorf("update of itself: %v", err)
	}
}

func TestBracesOfOtherToolsAreKept(t *testing.T) {
	for _, command := range []string{`awk '{print $1}' x`, `docker ps --format '{{.Names}}'`, "echo ${HOME}", "cp a.{txt,md} /tmp"} {
		if r, err := Check(Runbook{Name: "Ok", Steps: []Step{{Command: command}}}, nil); err != nil || r.Steps[0].Command != command {
			t.Errorf("%s: %v", command, err)
		}
	}
}

func TestWrongVersionRefused(t *testing.T) {
	path := filepath.Join(t.TempDir(), "runbooks.toml")
	_ = os.WriteFile(path, []byte("version = 9\n"), 0o600)
	if _, err := (Store{Path: path}).Load(); err == nil {
		t.Fatal("wrong version accepted")
	}
}
