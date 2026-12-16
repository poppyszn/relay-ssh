package config

import (
	"path/filepath"
	"reflect"
	"testing"
)

func TestToolConnections(t *testing.T) {
	ssm := Profile{Name: "a", Protocol: ProtocolSSM, Instance: "i-0a1b2c3d4e5f67890", Region: "eu-west-1", AWSProfile: "prod admin"}
	cmd := Profile{Name: "b", Protocol: ProtocolCommand, Command: "aws-vault exec prod -- kubectl get pods | less", Folder: "Work"}
	path := filepath.Join(t.TempDir(), "connections.toml")
	if err := Save(path, Store{Profiles: []Profile{ssm, cmd}}); err != nil {
		t.Fatal(err)
	}
	got, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range []Profile{ssm, cmd} {
		want.ID = got.Profiles[i].ID
		if !reflect.DeepEqual(got.Profiles[i], want) {
			t.Errorf("came back as %+v, want %+v", got.Profiles[i], want)
		}
	}

	change := func(p Profile, f func(*Profile)) Profile { f(&p); return p }
	for name, p := range map[string]Profile{
		"no instance":         change(ssm, func(p *Profile) { p.Instance = "" }),
		"option as instance":  change(ssm, func(p *Profile) { p.Instance = "--document-name=x" }),
		"option as region":    change(ssm, func(p *Profile) { p.Region = "--debug" }),
		"option as profile":   change(ssm, func(p *Profile) { p.AWSProfile = "--debug" }),
		"newline in profile":  change(ssm, func(p *Profile) { p.AWSProfile = "a\nb" }),
		"host on ssm":         change(ssm, func(p *Profile) { p.Host = "x" }),
		"empty command":       change(cmd, func(p *Profile) { p.Command = " " }),
		"escape in command":   change(cmd, func(p *Profile) { p.Command = "ls \x1b[2K" }),
		"command on ssh":      {Name: "c", Host: "h", User: "u", Port: 22, Auth: AuthAgent, Command: "ls"},
		"an unknown protocol": {Name: "c", Protocol: "telnet"},
	} {
		if p.Validate() == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	ssm.ID, cmd.ID = "@000000000001", "@000000000002"
	ssh := Profile{Name: "c", Host: "h", User: "u", Port: 22, Auth: AuthAgent, Jump: ssm.ID}
	if (Store{Version: Version, Profiles: []Profile{ssm, ssh}}).Validate() == nil {
		t.Error("an ssm connection was accepted as a jump host")
	}
}
