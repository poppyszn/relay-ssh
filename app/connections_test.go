package main

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func request(t *testing.T, c *core, kind string, body any) (map[string]any, error) {
	t.Helper()
	in, _ := json.Marshal(body)
	got, err := c.handle(kind, in)
	data, _ := json.Marshal(got)
	var out map[string]any
	_ = json.Unmarshal(data, &out)
	return out, err
}

func write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestAWSAndCommandConnectionsRunInTheLoginShell(t *testing.T) {
	c := testCore(t)
	save := func(p connection) string {
		body, _ := json.Marshal(p)
		id, err := c.handle("save", body)
		if err != nil {
			t.Fatal(err)
		}
		return id.(string)
	}
	// The leftovers of another kind of form are dropped.
	id := save(connection{Name: "api", Protocol: "ssm", Instance: "i-0a1b2c3d", Region: "eu-west-1", AWSProfile: "it's $(touch x)", Host: "left over", Port: 22})
	got, err := c.resolve(url.Values{"kind": {"saved"}, "id": {id}})
	want := []string{"/bin/sh", "-l", "-i", "-c", `exec "$@"`, "relay", "aws", "ssm", "start-session", "--target", "i-0a1b2c3d", "--region", "eu-west-1", "--profile", "it's $(touch x)"}
	if err != nil || !slices.Equal(got.Argv, want) {
		t.Errorf("ssm runs %q, %v", got.Argv, err)
	}
	got, err = c.resolve(url.Values{"kind": {"signin"}, "id": {id}})
	if err != nil || !slices.Equal(got.Argv[6:], []string{"aws", "sso", "login", "--profile", "it's $(touch x)"}) {
		t.Errorf("signing in runs %q, %v", got.Argv, err)
	}
	id = save(connection{Name: "k8s", Protocol: "command", Command: "aws-vault exec prod -- kubectl get pods | less"})
	got, err = c.resolve(url.Values{"kind": {"saved"}, "id": {id}})
	if err != nil || !slices.Equal(got.Argv, []string{"/bin/sh", "-l", "-i", "-c", "aws-vault exec prod -- kubectl get pods | less"}) {
		t.Errorf("a command runs %q, %v", got.Argv, err)
	}
	if _, err := c.resolve(url.Values{"kind": {"signin"}, "id": {id}}); err == nil {
		t.Error("a command has an AWS sign-in")
	}
}

func TestPreviewAndKeys(t *testing.T) {
	c := testCore(t)
	write(t, filepath.Join(c.user, ".ssh", "id_test"), "-----BEGIN OPENSSH PRIVATE KEY-----\n")
	write(t, filepath.Join(c.user, ".ssh", "id_test.pub"), "ssh-ed25519 AAAA\n")
	write(t, filepath.Join(c.managed(), "old"), "-----BEGIN OPENSSH PRIVATE KEY-----\n")
	write(t, filepath.Join(c.user, ".aws", "config"), "[default]\n[profile prod]\nregion = x\n[sso-session s]\n")
	write(t, filepath.Join(c.user, ".aws", "credentials"), "[secret]\n")
	got, err := request(t, c, "choices", nil)
	if data, _ := json.Marshal(got); err != nil || string(data) != `{"keys":["old","~/.ssh/id_test"],"profiles":[{"keyless":"default","mfa":false,"name":"default"},{"keyless":"prod","mfa":false,"name":"prod"}]}` {
		t.Errorf("choices %s, %v", data, err)
	}

	p := connection{ID: "@000000000001", Name: "db", Folder: "Prod", Protocol: "ssh", Host: "10.0.0.9", User: "me", Port: 22, Auth: "key", Key: "~/.ssh/id_test"}
	before, _ := os.ReadFile(c.book.Paths.StoreFile)
	got, err = request(t, c, "preview", p)
	if err != nil || got["run"] != "ssh Prod/db" || got["problem"] != "" || !strings.HasPrefix(got["settings"].(string), "HostName 10.0.0.9\nUser me") || strings.Contains(got["settings"].(string), "Host ") {
		t.Errorf("preview %v, %v", got, err)
	}
	for want, change := range map[string]func(*connection){
		"host is required":                 func(p *connection) { p.Host = " " },
		"There is no key file at ~/.ssh/x": func(p *connection) { p.Key = "~/.ssh/x" },
		"must be a saved ssh profile":      func(p *connection) { p.Jump = "nobody" },
	} {
		bad := p
		change(&bad)
		if got, _ := request(t, c, "preview", bad); !strings.Contains(got["problem"].(string), want) {
			t.Errorf("problem %q, want %q", got["problem"], want)
		}
		if _, err := request(t, c, "save", bad); err == nil {
			t.Errorf("saved although: %s", want)
		}
	}
	if after, _ := os.ReadFile(c.book.Paths.StoreFile); string(after) != string(before) {
		t.Error("a preview or a refused save wrote something")
	}
}

func TestImportReadsTheUsersConfigOnly(t *testing.T) {
	c := testCore(t)
	path := filepath.Join(c.user, ".ssh", "config")
	write(t, path, "Host new\n  HostName n.example\nHost *\n  Port 2200\n")
	got, err := request(t, c, "import-list", nil)
	if err != nil || len(got["hosts"].([]any)) != 1 || len(got["skipped"].([]any)) != 1 {
		t.Fatalf("found %v, %v", got, err)
	}
	if n, err := c.handle("import", json.RawMessage(`["new"]`)); n != 1 || err != nil {
		t.Errorf("imported %v, %v", n, err)
	}
	if data, _ := os.ReadFile(path); string(data) != "Host new\n  HostName n.example\nHost *\n  Port 2200\n" {
		t.Error("the user's config was changed")
	}
}

func TestMissingPrograms(t *testing.T) {
	c := testCore(t)
	t.Setenv("HOME", c.home) // sh -l reads ~/.profile
	got := c.missing([]string{"ls", "relay-no-such-program", "cd", "x; touch y", "$(id)"})
	if !slices.Equal(got, []string{"relay-no-such-program"}) {
		t.Errorf("missing %q", got)
	}
}

func TestWhichAWSProfilesSayWhereTheirKeysAre(t *testing.T) {
	c := testCore(t)
	write(t, filepath.Join(c.user, ".aws", "config"), `
[profile vaulted]
region = eu-west-1
mfa_serial = arn:aws:iam::1:mfa/me
# credential_process = old
[profile role]
role_arn = arn:aws:iam::2:role/x
source_profile = vaulted
[profile "two words"]
credential_process = aws-vault export --format=json "two words"
[sso-session s]
sso_start_url = https://example.com
[profile sso]
sso_session = s
[profile circle]
source_profile = round
[profile round]
source_profile = circle
`)
	want := []awsProfile{{"vaulted", "vaulted", true}, {"role", "vaulted", true}, {"two words", "", false}, {"sso", "", false}, {"circle", "circle", false}, {"round", "round", false}}
	if got := c.awsProfiles(); !slices.Equal(got, want) {
		t.Errorf("got  %v\nwant %v", got, want)
	}
}
