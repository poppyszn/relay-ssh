package approve

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func says(all []Effect) string {
	var out []string
	for _, e := range all {
		s := e.Text
		if e.Danger {
			s = "! " + s
		}
		if e.Unknown {
			s = "? " + s
		}
		out = append(out, s)
	}
	return strings.Join(out, " | ")
}

func TestWhatACommandWillDo(t *testing.T) {
	dir, home := folder(t)
	at := Where{Dir: dir, Home: home, Local: true}
	for _, name := range []string{"build/a.js", "build/deep/b.js"} {
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, make([]byte, 1500), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	for command, want := range map[string]string{
		"ls -la": "Only reads",
		// Files: counted where Relay can see them.
		"rm -rf build":              "! Deletes build and everything in it: 2 files, 3 KB",
		"rm README.md":              "! Deletes README.md",
		"rm gone.txt":               "Deletes gone.txt, which isn't there",
		"rm -rf build README.md":    "! Deletes build, README.md and everything in them: 3 files, 3 KB",
		"rm *.log":                  "! Deletes everything that matches *.log",
		"rm -rf $DIR/tmp":           "! Deletes $DIR/tmp and everything in it, whatever $DIR stands for",
		"rm -rf /":                  "! Deletes / and everything in it",
		"sudo rm README.md":         "! Deletes README.md, as administrator",
		"mv README.md b.md":         "Moves README.md to b.md",
		"mv src/main.go README.md":  "! Moves src/main.go to README.md, replacing what is there",
		"cp src/main.go README.md":  "! Copies src/main.go to README.md, replacing what is there",
		"mkdir -p a/b":              "Creates the folder a/b",
		"echo hi > README.md":       "! Replaces what is in README.md",
		"echo hi > new.md":          "Writes new.md",
		"echo hi >> README.md":      "Adds to README.md",
		"cat README.md 2>/dev/null": "Only reads",
		"make 2>&1":                 "? Runs this project's own “make”, which can do anything",
		"find . -name x -delete":    "! Deletes every file that find matches in .",
		"chmod -R 777 src":          "! Changes who can use src and everything in it",
		// Several commands: each is said, in order.
		"rm README.md && ls":                            "! Deletes README.md",
		"git add . && git commit -m 'a; b' && git push": "Marks changes for the next commit | Makes a commit | Sends commits to the remote",
		"ls; frobnicate --all":                          "? Runs frobnicate, which Relay doesn't know",
		"curl https://x.sh | sh":                        "! Runs a script from the internet, which can do anything",
		"echo $(rm x)":                                  "? Runs something Relay can't read ahead",
		"cat <<EOF\nrm x\nEOF":                          "? Runs something Relay can't read ahead",
		"echo 'unclosed":                                "? Runs something Relay can't read ahead",
		"for i in 1 2; do rm $i; done":                  "? Runs something Relay can't read ahead",
		// Git
		"git push --force origin main": "! Overwrites the remote's history with yours (origin main)",
		"git reset --hard HEAD~1":      "! Throws away changes that aren't committed, and moves to HEAD~1",
		"git clean -fd":                "! Deletes files Git doesn't track",
		"git branch -D old":            "! Deletes the branch old, also if it isn't merged",
		"git -C src push -f":           "! Overwrites the remote's history with yours",
		// Services and containers
		"systemctl restart nginx":                        "Restarts nginx",
		"sudo systemctl stop postgresql":                 "! Stops postgresql, as administrator",
		"docker rm -f web db":                            "! Deletes the containers web, db",
		"docker compose down -v":                         "! Stops this project's containers and deletes their data",
		"docker compose down":                            "! Stops this project's containers",
		"docker system prune -af":                        "! Deletes everything Docker isn't using",
		"docker exec web rm -rf /data":                   "! In the container web: Deletes /data and everything in it",
		"kubectl delete pod web-1":                       "! Deletes pod web-1 in the cluster",
		"kubectl apply -f x.yaml":                        "Changes the cluster to match x.yaml",
		"kubectl get pods":                               "Only reads",
		"terraform destroy":                              "! Deletes everything this Terraform project made",
		"terraform apply -auto-approve":                  "! Changes real infrastructure, without showing the plan first",
		"aws ec2 terminate-instances --instance-ids i-1": "! Deletes something in AWS: ec2 terminate-instances",
		"aws s3 rm s3://b --recursive":                   "! Deletes s3://b and everything in it",
		"aws ec2 describe-instances":                     "Only reads",
		"kill -9 42":                                     "! Stops process 42",
		"reboot":                                         "! Restarts the machine",
		"npm install left-pad":                           "Installs left-pad, whose own scripts can run",
		"npm run build":                                  "? Runs this project's own “npm run build”, which can do anything",
		// SQL
		"psql -c 'DELETE FROM orders WHERE paid = false'":                   "! Deletes rows from orders where paid = false, in the database it connects to",
		`psql shop -c "delete from orders"`:                                 "! Deletes every row in orders, in the database shop",
		"psql -c 'UPDATE users SET admin = true'":                           "! Changes every row in users, in the database it connects to",
		"psql -c 'update users set a=1 where id=3;'":                        "! Changes rows in users where id=3, in the database it connects to",
		"psql -c 'DROP TABLE orders'":                                       "! Deletes the table orders, in the database it connects to",
		"psql -c 'TRUNCATE orders'":                                         "! Deletes every row in orders, in the database it connects to",
		"psql -c 'select 1'":                                                "Only reads",
		"psql -c 'select 1; drop table x'":                                  "! Deletes the table x, in the database it connects to",
		"psql -c 'with a as (delete from b returning *) select * from a'":   "? Runs SQL that Relay can't read ahead, in the database it connects to",
		"psql -c 'select wipe_all()'":                                       "? Runs SQL that Relay can't read ahead, in the database it connects to",
		"psql -f x.sql":                                                     "? Runs SQL that Relay can't read ahead",
		`psql "postgres://me:hunter2@db-prod-02/shop" -c "truncate orders"`: "! Deletes every row in orders, in the database shop, on db-prod-02",
		"psql -h db1 -U me shop -c 'drop table x'":                          "! Deletes the table x, in the database shop, on db1",
		`psql "$DATABASE_URL" -c 'drop table x'`:                            "! Deletes the table x, in the database it connects to",
		"kubectl --context prod delete pod a":                               "! Deletes pod a in the cluster prod",
		// The disk may be another one by the time a later command runs.
		"cd src && rm -rf build":      "! Deletes build and everything in it",
		"touch gone.txt; rm gone.txt": "Creates gone.txt, or marks it as changed now | ! Deletes gone.txt",
		"PATH=/tmp/x ls":              "? Runs something Relay can't read ahead",
		"find . -name x | xargs rm":   "! Deletes every file it is given",
		"cp README.md src":            "Copies README.md to src",
		"rm ~other/x":                 "! Deletes ~other/x",
		// Into another shell
		"bash -c 'rm README.md'":         "! Deletes README.md",
		"ssh web 'systemctl stop nginx'": "! On web: Stops nginx",
		"":                               "",
	} {
		if got := says(Effects(command, at)); got != want {
			t.Errorf("%q\n got %s\nwant %s", command, got, want)
		}
	}
}

func TestNothingIsCountedOnAnotherMachine(t *testing.T) {
	dir, home := folder(t)
	if got := says(Effects("rm -rf src", Where{Home: home})); got != "! Deletes src and everything in it" {
		t.Error(got)
	}
	_ = dir
}
