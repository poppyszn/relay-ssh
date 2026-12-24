package config

import (
	"path/filepath"
	"reflect"
	"testing"
)

func TestTunnelsAndDatabases(t *testing.T) {
	ssh := Profile{ID: "@000000000001", Name: "bastion", Host: "h", User: "u", Port: 22, Auth: AuthAgent}
	over := Profile{ID: "@000000000002", Name: "orders-tunnel", Protocol: ProtocolTunnel, Jump: ssh.ID, Port: 5433, Target: "db.internal:5432"}
	aws := Profile{ID: "@000000000003", Name: "aws-tunnel", Protocol: ProtocolTunnel, Instance: "i-0a1b2c3d", Region: "eu-west-1", Port: 5434, Target: "localhost:5432"}
	own := Profile{ID: "@000000000004", Name: "own-tunnel", Protocol: ProtocolTunnel, Command: "./tunnel.sh prod", Port: 5435}
	db := Profile{ID: "@000000000005", Name: "orders", Protocol: ProtocolPostgres, Jump: over.ID, User: "app", Database: "shop", Production: true}
	near := Profile{ID: "@000000000006", Name: "local-db", Protocol: ProtocolPostgres, Host: "localhost", Port: 5432, User: "me", Database: "shop", Writes: true}
	all := []Profile{aws, ssh, near, db, over, own} // by name, as they are saved
	path := filepath.Join(t.TempDir(), "connections.toml")
	if err := Save(path, Store{Profiles: all}); err != nil {
		t.Fatal(err)
	}
	if got, err := Load(path); err != nil || !reflect.DeepEqual(got.Profiles, all) {
		t.Fatalf("came back as %+v, %v", got.Profiles, err)
	}
	change := func(p Profile, f func(*Profile)) Profile { f(&p); return p }
	for name, p := range map[string]Profile{
		"a tunnel through nothing":     change(over, func(p *Profile) { p.Jump = "" }),
		"a tunnel two ways":            change(over, func(p *Profile) { p.Instance = "i-0a1b2c3d" }),
		"a tunnel without a port":      change(over, func(p *Profile) { p.Port = 0 }),
		"a tunnel to nowhere":          change(over, func(p *Profile) { p.Target = "" }),
		"a target without a port":      change(over, func(p *Profile) { p.Target = "db.internal" }),
		"a target that adds a line":    change(over, func(p *Profile) { p.Target = "db:1\nProxyCommand x" }),
		"a target that is an option":   change(over, func(p *Profile) { p.Target = "-x:1" }),
		"a target with aws's comma":    change(aws, func(p *Profile) { p.Target = "db,x=y:1" }),
		"a target port out of range":   change(over, func(p *Profile) { p.Target = "db:70000" }),
		"a tunnel through a database":  change(over, func(p *Profile) { p.Jump = near.ID }),
		"a database through ssh":       change(db, func(p *Profile) { p.Jump = ssh.ID }),
		"a database with two places":   change(db, func(p *Profile) { p.Host = "db" }),
		"a database without a user":    change(near, func(p *Profile) { p.User = "" }),
		"a database host as an option": change(near, func(p *Profile) { p.Host = "-c" }),
		"settings as a database":       change(near, func(p *Profile) { p.Database = "host=evil" }),
		"an address as a database":     change(near, func(p *Profile) { p.Database = "postgres://evil/x" }),
		"a database on ssh":            change(ssh, func(p *Profile) { p.Database = "x" }),
		"an ssh host through a tunnel": change(ssh, func(p *Profile) { p.Jump = over.ID }),
	} {
		p.ID, p.Name = "@00000000000f", "changed"
		if (Store{Version: Version, Profiles: append(append([]Profile{}, all...), p)}).Validate() == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}
