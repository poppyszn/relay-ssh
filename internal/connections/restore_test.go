package connections

import (
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/poppyszn/relay-ssh/internal/config"
	"github.com/poppyszn/relay-ssh/internal/paths"
)

func parse(t *testing.T, text string) config.Store {
	t.Helper()
	s, err := config.Parse([]byte("version = 1\n" + text))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func sshTo(id, name, host, more string) string {
	return "[[profile]]\nid = \"@" + strings.Repeat(id, 12) + "\"\nname = \"" + name + "\"\nhost = \"" + host + "\"\nuser = \"me\"\nport = 22\nauth = \"agent\"\n" + more + "\n"
}

func command(id, name, line string) string {
	return "[[profile]]\nid = \"@" + strings.Repeat(id, 12) + "\"\nname = \"" + name + "\"\nprotocol = \"command\"\ncommand = \"" + line + "\"\n"
}

func get(t *testing.T, s config.Store, name string) config.Profile {
	t.Helper()
	p, ok := s.Find(name)
	if !ok {
		t.Fatalf("%s isn't there: %v", name, s.Names())
	}
	return p
}

func TestRestoringKeepsWhatIsHereUnlessToldOtherwise(t *testing.T) {
	mine := parse(t, sshTo("a", "gate", "old-gate", "")+sshTo("b", "web", "old-web", "")+sshTo("c", "db", "old-db", "")+sshTo("d", "same", "same", ""))
	theirs := parse(t, "folders = [\"Empty\"]\n"+
		sshTo("1", "gate", "new-gate", "")+sshTo("2", "web", "new-web", "jump = \"@111111111111\"")+sshTo("3", "db", "new-db", "")+sshTo("d", "same", "same", "")+
		sshTo("5", "fresh", "fresh", "jump = \"@222222222222\"")+command("6", "tool", "tsh ssh x"))
	plan := Compare(mine, theirs, nil)
	if len(plan.Clashes) != 3 || !slices.Equal(plan.Same, []string{"same"}) {
		t.Fatalf("clashes %+v, same %v", plan.Clashes, plan.Same)
	}
	got, res, err := plan.Apply(map[string]Choice{"@111111111111": Skip, "@222222222222": KeepBoth, "@333333333333": ReplaceMine}, "my-backup")
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"fresh", "tool"}; !slices.Equal(res.Added, want) || !slices.Equal(res.Kept, []string{"web-restored"}) || !slices.Equal(res.Replaced, []string{"db"}) || !slices.Equal(res.Skipped, []string{"gate"}) || res.Commands != 1 {
		t.Errorf("result %+v", res)
	}
	if p := get(t, got, "gate"); p.Host != "old-gate" {
		t.Errorf("skipped, but gate is %s", p.Host)
	}
	if p := get(t, got, "web"); p.Host != "old-web" {
		t.Errorf("my web is %s", p.Host)
	}
	both := get(t, got, "web-restored")
	if both.Host != "new-web" || both.Jump != "@aaaaaaaaaaaa" {
		t.Errorf("the copy is %+v; its jump host was skipped, so mine is used", both)
	}
	if p := get(t, got, "db"); p.Host != "new-db" || p.ID != "@cccccccccccc" {
		t.Errorf("db is %+v; what refers to it goes by id", p)
	}
	if p := get(t, got, "fresh"); p.Jump != both.ID {
		t.Errorf("fresh jumps through %s, not the restored copy", p.Jump)
	}
	if p := get(t, got, "tool"); p.Restored != "my-backup" {
		t.Error("a restored command would run without a question")
	}
	if !slices.Contains(got.Folders, "Empty") {
		t.Error("an empty folder is gone")
	}
}

func TestAConnectionRenamedSinceTheBackupIsRecognised(t *testing.T) {
	mine := parse(t, sshTo("a", "renamed", "h", ""))
	theirs := parse(t, sshTo("a", "before", "h", ""))
	plan := Compare(mine, theirs, nil)
	if len(plan.Clashes) != 1 || plan.Clashes[0].Name != "before" || plan.Clashes[0].Mine != "renamed" {
		t.Fatalf("clashes %+v", plan.Clashes)
	}
	got, _, err := plan.Apply(nil, "b")
	if err != nil || len(got.Profiles) != 2 || get(t, got, "before").ID == get(t, got, "renamed").ID {
		t.Errorf("keeping both: %+v, %v", got.Profiles, err)
	}
	// Names and ids that cross each other must not make two restored ones replace the same connection.
	theirs = parse(t, sshTo("a", "x", "1", "")+sshTo("b", "renamed", "2", ""))
	plan = Compare(mine, theirs, nil)
	got, _, err = plan.Apply(map[string]Choice{"@aaaaaaaaaaaa": ReplaceMine, "@bbbbbbbbbbbb": ReplaceMine}, "b")
	if err != nil || len(got.Profiles) != 2 || get(t, got, "renamed").Host != "2" || get(t, got, "x").Host != "1" {
		t.Errorf("crossed: %+v, %v", got.Profiles, err)
	}
}

func TestARestoredKeyMovesWithItsConnection(t *testing.T) {
	key := strings.Replace(sshTo("a", "web", "h", "key = \"deploy\""), `"agent"`, `"key"`, 1)
	plan := Compare(parse(t, key), parse(t, key), map[string]string{"deploy": "deploy-restored"})
	if len(plan.Clashes) != 1 {
		t.Fatal("the same name with another key passed for the same connection")
	}
	got, _, err := plan.Apply(nil, "b")
	if err != nil || get(t, got, "web").Key != "deploy" || get(t, got, "web-restored").Key != "deploy-restored" {
		t.Errorf("%+v, %v", got.Profiles, err)
	}
}

func TestARestoreThatCannotWorkChangesNothing(t *testing.T) {
	b := Book{Paths: paths.New(t.TempDir())}
	mine := parse(t, sshTo("a", "one", "1", "jump = \"@bbbbbbbbbbbb\"")+sshTo("b", "two", "2", ""))
	if err := b.write(mine); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(b.Paths.StoreFile)
	// two would jump through one, which jumps through two.
	theirs := parse(t, sshTo("a", "one", "other", "")+sshTo("b", "two", "2", "jump = \"@aaaaaaaaaaaa\""))
	if _, err := b.Restore(theirs, nil, map[string]Choice{"@aaaaaaaaaaaa": Skip, "@bbbbbbbbbbbb": ReplaceMine}, "b"); err == nil {
		t.Error("a circle of jump hosts was written")
	}
	if after, _ := os.ReadFile(b.Paths.StoreFile); string(after) != string(before) {
		t.Error("the file changed")
	}
}

func TestARestoredCommandIsTrustedOnlyAsShown(t *testing.T) {
	b := Book{Paths: paths.New(t.TempDir())}
	if _, err := b.Restore(parse(t, command("a", "tool", "tsh ssh x")), nil, nil, "my-backup"); err != nil {
		t.Fatal(err)
	}
	s, err := b.Load()
	if err != nil || get(t, s, "tool").Restored != "my-backup" {
		t.Fatalf("%+v, %v", s.Profiles, err)
	}
	id := get(t, s, "tool").ID
	if err := b.Trust(id, "something else"); err == nil {
		t.Error("another command than the one shown was trusted")
	}
	if err := b.Trust(id, "tsh ssh x"); err != nil {
		t.Fatal(err)
	}
	if s, _ = b.Load(); get(t, s, "tool").Restored != "" {
		t.Error("it would ask again")
	}
	// Restoring it once more finds it unchanged, and it stays trusted.
	res, err := b.Restore(parse(t, command("a", "tool", "tsh ssh x")), nil, nil, "my-backup")
	if s, _ = b.Load(); err != nil || len(res.Same) != 1 || get(t, s, "tool").Restored != "" {
		t.Errorf("%+v, %v", res, err)
	}
}
