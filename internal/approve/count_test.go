package approve

import (
	"strings"
	"testing"
)

func TestSQLAtThePrompt(t *testing.T) {
	for text, want := range map[string]string{
		"select * from orders":                   "select * from orders;",
		"select 'a  b', total::int from orders;": "select 'a  b', total::int from orders;",
		"\\d orders":                             "\\d orders",
		"\\dt+":                                  "\\dt+",
		"select 1; select 2":                     "select 1; select 2;",
	} {
		if v := SQL(text); !v.Reads || v.Line != want {
			t.Errorf("%q: %+v", text, v)
		}
	}
	for _, text := range []string{"", "delete from orders", "select 1; drop table x", "\\! rm -rf x", "\\d x \\! ls", "\\copy orders to 'x'", "select :'x'", "select :x", "select wipe()", "select \"wipe\"()",
		"select * from pg_shadow", "select pg_read_file('x')", "select * from orders for update", "select 1 -- x", "select $$x$$", "explain analyze delete from x", "with a as (delete from b returning *) select * from a", "set default_transaction_read_only = off", "select 1 into x", "'"} {
		if SQL(text).Reads {
			t.Errorf("%q was taken to only read", text)
		}
	}
}

func TestCounting(t *testing.T) {
	for q, want := range map[string]string{
		"delete from orders where state = 'where from'":            "SELECT count(*) FROM orders where state = 'where from'",
		"DELETE FROM shop.orders o WHERE o.id < 5":                 "SELECT count(*) FROM shop.orders o WHERE o.id < 5",
		"delete from orders":                                       "SELECT count(*) FROM orders",
		"update orders set a = 'x where y' where id in (1, 2)":     "SELECT count(*) FROM orders where id in (1, 2)",
		"update orders set a = 1":                                  "SELECT count(*) FROM orders",
		"update orders set a = (select max(b) from c where d = 1)": "SELECT count(*) FROM orders",
		"update orders set a = 1 from b where b.id = orders.id":    "",
		"delete from orders using b where b.id = 1":                "",
		"delete from orders where wipe(id)":                        "",
		"delete from orders where id = 1 returning *":              "",
		"drop table orders":                                        "",
	} {
		if got := counting(q); got != want {
			t.Errorf("%q: %q, want %q", q, got, want)
		}
	}
	if got := sqlDoes("update orders set a = (select max(b) from c where d = 1)"); got.Text != "Changes every row in orders" {
		t.Errorf("says %q", got.Text)
	}
}

func TestCounterReachesTheSameDatabase(t *testing.T) {
	for command, want := range map[string]string{
		`psql -h db1 -U me -d shop -c "delete from orders"`:                   "-h db1 -U me -d shop",
		`psql --host=db1 -p 6000 --username me shop -c 'delete from orders;'`: "--host db1 -p 6000 --username me -d shop",
		`psql postgres://me@db1/shop -c 'delete from orders'`:                 "-d postgres://me@db1/shop",
	} {
		if got, _, ok := Counter(command); !ok || strings.Join(got, " ") != want {
			t.Errorf("%s: %q %v", command, got, ok)
		}
	}
	for _, command := range []string{
		`psql -c "delete from orders"`, `psql -h db1 shop -c "delete from orders"`, `psql -h "$H" -U me shop -c "delete from orders"`, `PGPORT=1 psql -h db1 -U me shop -c "delete from orders"`,
		`psql "host=db1 user=me dbname=shop" -c "delete from orders"`, `psql "postgres://me@db1/shop?options=-c%20x" -c "delete from orders"`, `psql -h db1 -U me shop -c "delete from orders" | cat`,
		`psql -h db1 -U me shop -v x=1 -c "delete from orders"`, `psql -h db1 -U me shop -c "delete from a" -c "delete from b"`, `psql -h db1 -U me shop -c "delete from a; delete from b"`, `cd x && psql -h db1 -U me shop -c "delete from a"`, `./psql -h db1 -U me shop -c "delete from a"`,
	} {
		if got, _, ok := Counter(command); ok {
			t.Errorf("%s would be counted with %q", command, got)
		}
	}
}
