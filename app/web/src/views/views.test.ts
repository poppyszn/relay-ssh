import { markdown as md } from "./markdown";
import { describe, expect, test } from "vitest";
import { detect, program } from "./detect";
import { Log, head } from "./log";
import { closedAtFirst, outline, parse, rows } from "./json";
import { anchor, markdown, outside } from "./markdown";
import { finish, Source } from "./source";
import { amount, sorted, table } from "./table";

const L = (s: string) => s.replace(/^\n/, "").replace(/\n$/, "").split("\n");
const read = (s: string) => {
  const lines = L(s), t = finish(table(lines))!;
  return t && { t, lines, names: t.columns.map((c) => c.name), cells: t.rows.map((r) => r.cells.map((c) => lines[r.line].slice(...c))) };
};

const docker = `
CONTAINER ID   IMAGE                COMMAND                  CREATED        STATUS                    PORTS                    NAMES
3f9a1c2e7b10   meridian-api:2.14    "/app/server --confi…"   3 hours ago    Up 3 hours                0.0.0.0:8080->8080/tcp   meridian-api
a71d04be9c55   postgres:16.4        "docker-entrypoint.s…"   3 hours ago    Up 3 hours (healthy)      5432/tcp                 meridian-db
9d4f3301ab78   nginx:1.27           "/docker-entrypoint.…"   2 days ago     Restarting (1) 10 s ago                            edge-proxy`;
const pods = `
NAME                              READY   STATUS             RESTARTS        AGE     NOMINATED NODE
payments-api-7d9f8c6b5-xk2lq      0/1     CrashLoopBackOff   41 (3m ago)     3h12m   <none>
payments-web-58c9d7f5c4-abcde     1/1     Running            0               12d     <none>
payments-cron-28904160-q7vtz      0/1     CrashLoopBackOff   3 (9m ago)      12m     <none>`;
const ps = `
USER               PID  %CPU %MEM      VSZ    RSS   TT  STAT STARTED      TIME COMMAND
me               41022  12.5  1.2 412345678 201234   ??  S    Mon09AM  12:03.11 /Applications/App.app/Contents/MacOS/App --type=renderer --lang=en
root                 1   0.1  0.1 410123456  12345   ??  Ss   10Dec26   5:11.02 /sbin/launchd
_windowserver      398   8.0  0.9 415555555 150000   ??  Ss   10Dec26 301:22.90 /System/Library/WindowServer -daemon`;
const df = `
Filesystem      Size  Used Avail Use% Mounted on
/dev/sda1        98G   61G   33G  66% /
tmpfs           7.8G  1.2M  7.8G   1% /run
/dev/sdb1       1.8T  1.1T  620G  64% /srv`;
const units = `
  UNIT                          LOAD   ACTIVE SUB     DESCRIPTION
  nginx.service                 loaded active running A high performance web server
● relay-agent.service           loaded failed failed  Meridian relay agent
  ssh.service                   loaded active running OpenBSD Secure Shell server

3 loaded units listed.`;
const psql = `
 id | name  |        email         
----+-------+----------------------
  1 | Ada   | ada@example.com
  2 | Grace | grace | hopper
(2 rows)`;
const mysql = `
+----+-------+
| id | name  |
+----+-------+
|  1 | Ada   |
|  2 | NULL  |
+----+-------+
2 rows in set (0.00 sec)`;

describe("tables", () => {
  test("docker ps: values of several words stay whole, and a missing one stays missing", () => {
    const r = read(docker);
    expect(r.names).toEqual(["CONTAINER ID", "IMAGE", "COMMAND", "CREATED", "STATUS", "PORTS", "NAMES"]);
    expect(r.cells[1]).toEqual(["a71d04be9c55", "postgres:16.4", '"docker-entrypoint.s…"', "3 hours ago", "Up 3 hours (healthy)", "5432/tcp", "meridian-db"]);
    expect(r.cells[2][5]).toBe("");
  });
  test("kubectl: a header of two words over short values", () => {
    const r = read(pods);
    expect(r.names).toEqual(["NAME", "READY", "STATUS", "RESTARTS", "AGE", "NOMINATED NODE"]);
    expect(r.cells[0][3]).toBe("41 (3m ago)");
  });
  test("ps: right-aligned numbers and a last column with spaces", () => {
    const r = read(ps);
    expect(r.names).toEqual(["USER", "PID", "%CPU", "%MEM", "VSZ", "RSS", "TT", "STAT", "STARTED", "TIME", "COMMAND"]);
    expect(r.cells[0][10]).toBe("/Applications/App.app/Contents/MacOS/App --type=renderer --lang=en");
    expect(r.t.columns.map((c) => c.numeric)).toEqual([false, true, true, true, true, true, false, false, false, true, false]);
  });
  test("df, with Mounted on as one column", () => {
    const r = read(df);
    expect(r.names).toEqual(["Filesystem", "Size", "Used", "Avail", "Use%", "Mounted on"]);
    expect(r.cells[0]).toEqual(["/dev/sda1", "98G", "61G", "33G", "66%", "/"]);
  });
  test("systemctl, with a note after it", () => {
    const r = read(units);
    expect(r.names.slice(-5)).toEqual(["UNIT", "LOAD", "ACTIVE", "SUB", "DESCRIPTION"]);
    expect(r.cells).toHaveLength(3);
    expect(r.t.after.map((i) => r.lines[i])).toEqual(["3 loaded units listed."]);
  });
  test("psql and mysql", () => {
    const p = read(psql.replace("grace | hopper", "g@example.com"));
    expect(p.names).toEqual(["id", "name", "email"]);
    expect(p.cells).toEqual([["1", "Ada", "ada@example.com"], ["2", "Grace", "g@example.com"]]);
    expect(p.t.after).toHaveLength(1);
    const m = read(mysql);
    expect(m.cells).toEqual([["1", "Ada"], ["2", "NULL"]]);
    expect(m.t.after.map((i) => m.lines[i])).toEqual(["2 rows in set (0.00 sec)"]);
  });
  test("sort by what values amount to", () => {
    const by = (s: string, name: string, down = false) => { const r = read(s), i = r.names.indexOf(name); return sorted(r.t, r.lines, i, down).map((n) => r.cells[n][i]); };
    expect(by(pods, "RESTARTS", true)).toEqual(["41 (3m ago)", "3 (9m ago)", "0"]);
    expect(by(pods, "AGE")).toEqual(["12m", "3h12m", "12d"]);
    expect(by(df, "Size")).toEqual(["7.8G", "98G", "1.8T"]);
    expect(by(docker, "CREATED", true)[0]).toBe("2 days ago");
    expect(by(docker, "PORTS", true).at(-1)).toBe("");
    expect(by(docker, "NAMES")).toEqual(["edge-proxy", "meridian-api", "meridian-db"]);
  });
  test("amounts", () => {
    expect([amount("1,024"), amount("12Mi"), amount("1.5G"), amount("66%"), amount("301:22.90"), amount("3h12m"), amount("2-03:00:00"), amount("1/2"), amount("abc"), amount("v1.2")])
      .toEqual([1024, 12 * 1024 ** 2, 1.5e9, 66, 18082.9, 11520, 183600, 1.000002, undefined, undefined]);
  });
});

const app = `
2026-12-16T14:22:07.481Z INFO  GET /v1/invoices 200 18ms
2026-12-16T14:22:08.330Z WARN  upstream edge-proxy unreachable, retrying in 2s
2026-12-16T14:22:10.331Z WARN  upstream edge-proxy unreachable, retrying in 2s
2026-12-16T14:22:12.332Z WARN  upstream edge-proxy unreachable, retrying in 2s
2026-12-16T14:23:02.904Z ERROR panic: runtime error: invalid memory address
goroutine 4127 [running]:
	/src/internal/payments/client.go:118 +0x4c
2026-12-16T14:24:51.112Z WARN  slow query 1204ms`;
const read2 = (s: string) => finish(new Log().read(L(s)));

describe("logs", () => {
  test("time, level, message, and the trace that belongs to an error", () => {
    const lines = L(app), l = read2(app);
    expect(l.entries).toHaveLength(6);
    expect(l.clock(l.entries[0])).toBe("14:22:07.481");
    expect(l.entries.map((e) => e.word)).toEqual(["INFO", "WARN", "WARN", "WARN", "ERROR", "WARN"]);
    expect(lines[0].slice(l.entries[0].from)).toBe("GET /v1/invoices 200 18ms");
    expect(l.entries[4].more).toBe(2);
  });
  test("repeats fold, and open again", () => {
    const l = read2(app), lines = L(app);
    expect(l.shown(lines, "", new Set()).map((s) => s.times)).toEqual([1, 3, 1, 1]);
    expect(l.shown(lines, "", new Set([1])).map((s) => s.times)).toEqual([1, 1, 1, 1, 1, 1]);
  });
  test("filter by level and by words, also inside a trace", () => {
    const l = read2(app), lines = L(app), n = (f: string) => l.shown(lines, f, new Set()).length;
    expect([n("level:error"), n("level:warn,error"), n("client.go"), n("SLOW level:warn"), n("nothing")]).toEqual([1, 3, 1, 1, 0]);
  });
  test("is the same read in parts, as while a command runs", () => {
    const lines = L(app), l = new Log();
    for (let i = 1; i <= lines.length; i++) finish(l.read(lines, i));
    expect(l.entries).toEqual(read2(app).entries);
  });
  test.each([
    ["Dec 16 14:22:07 web-1 sshd[812]: Accepted publickey for me", "Dec 16 14:22:07", ""],
    ["2026/12/16 14:22:07 listening on :8080", "2026/12/16 14:22:07", ""],
    ["[2026-12-16 14:22:07,123] ERROR in app: failed", "2026-12-16 14:22:07,123", "ERROR"],
    ["E1216 14:22:07.123456   12 reflector.go:1] failed", "14:22:07.123456", "ERROR"],
    ['time="x" level=info msg=hi', undefined, undefined],
    ['2026-12-16T14:22:07Z level=warning msg=hi', "2026-12-16 14:22:07", "WARNING"],
    ['10.0.0.1 - - [16/Dec/2026:14:22:07 +0000] "GET / HTTP/1.1" 502 12 "-" "curl"', "14:22:07", "5xx"],
    ['{"level":"error","ts":1797430927.5,"msg":"failed","code":7}', "2026-12-16 14:22:07.500", "ERROR"],
    ["10:15 standup with the team", undefined, undefined],
  ])("%s", (line, time, word) => { const h = head(line); expect([h?.time, h?.word]).toEqual([time, word]); });
  test("a JSON line becomes a sentence", () => expect(head('{"level":"error","ts":1,"msg":"failed","code":7,"who":{"id":1}}')).toMatchObject({ message: "failed", fields: 'code=7  who={"id":1}' }));
});

describe("JSON", () => {
  const tree = (s: string) => finish(parse(s));
  test("keeps what was printed, where JSON.parse would not", () => {
    const t = tree('{"total":108.00,"id":12345678901234567890,"a":1,"a":2}')!;
    expect([1, 2, 3, 4].map((n) => t.value(n))).toEqual(["108.00", "12345678901234567890", "1", "2"]);
  });
  test("paths in jq's syntax", () => {
    const t = tree('{"data":[{"customer":{"id":"c_1"}},{"odd key":[true]}]}')!;
    const at = (v: string) => t.path([...Array(t.size).keys()].find((n) => t.value(n) === v)!);
    expect(at('"c_1"')).toBe(".data[0].customer.id");
    expect(at("true")).toBe('.data[1]["odd key"][0]');
    expect(tree("[1]")!.path(1)).toBe(".[0]");
  });
  test("rows close what they open, and folding hides the inside", () => {
    const t = tree('{"a":[1,2],"b":{}}')!;
    expect(rows(t, new Set())).toEqual([0, 2, 4, 6, 3, 8, 1]);
    expect(rows(t, new Set([1]))).toEqual([0, 2, 8, 1]);
  });
  test("several documents, as jq -c prints them", () => expect(tree('{"a":1}\n{"a":2}\n')!.roots).toBe(2));
  test("strings are copied without quotes", () => expect(tree('["a\\nb"]')!.copy(1)).toBe("a\nb"));
  test.each(["", "{", "[1,]", '{"a":}', "{'a':1}", "[INFO] started", '{"a":1} trailing', "[1 2]", "42", '"x"', "{,}", '{"a" 1}', "[01]", "]", "{]"])("%j is not JSON", (s) => expect(tree(s)).toBeUndefined());
  test("agrees with JSON.parse about what is valid", () => {
    const bits = ["{", "}", "[", "]", ",", ":", '"a"', "1", "-0.5e3", "true", "null", " "];
    let seed = 7, valid = 0;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 12) % n;
    for (let i = 0; i < 40_000; i++) {
      const s = (rnd(2) ? "[" : "{") + Array.from({ length: rnd(7) }, () => bits[rnd(bits.length)]).join("");
      let ok = true;
      try { JSON.parse(s); } catch { ok = false; }
      const t = tree(s);
      if (ok) { valid++; expect(t, s).toBeDefined(); } else if (t) expect(t.roots, s).toBeGreaterThan(1);
    }
    expect(valid).toBeGreaterThan(50);
  });
  test("a long document starts folded", () => {
    const t = tree(JSON.stringify({ data: Array.from({ length: 500 }, (_, id) => ({ id })), meta: { total: 1 } }))!;
    expect(rows(t, closedAtFirst(t)).length).toBeLessThan(10);
  });
});

test("YAML folds by indentation, with lists at their key's own level", () => {
  const o = finish(outline(L(`
kind: Deployment
spec:
  containers:
  - name: api
    image: x:1
  - name: web
  note: |
    free text: here
      and here
status: ok`)))!;
  expect(o.last).toEqual([0, 8, 5, 4, 4, 5, 8, 7 + 1, 8, 9]);
  expect(finish(outline(L("Hello there.\nThis is: prose")))).toBeUndefined();
});

describe("Markdown", () => {
  const text = `
---
name: x
---
# Relay *now*

Run \`make run\` in **the [docs](https://x.dev/a?b=1&c=2)** folder,
with <file> &amp; <b>care</b>.

## Steps

1. First
   - [x] inner
   - [ ] other

     more
2. Second

\`\`\`sh
# not a heading
ls
\`\`\`

| a | b |
|---|--:|
| 1 | \`2\` |
| 3 | 4 |

> quoted

<h2 align="center">Last</h2>
<!-- hidden -->
end`;
  const lines = L(text), d = markdown(lines)!;
  const find = (s: string) => d.blocks.findIndex((b) => b.text === s);
  test("blocks in order, each knowing its printed lines", () => {
    expect(d.blocks.map((b) => [b.kind, b.mark, b.indent, lines[b.from]])).toEqual([
      ["meta", "", 0, "---"], ["heading", "", 0, "# Relay *now*"], ["text", "", 0, lines[5]], ["heading", "", 0, "## Steps"],
      ["text", "1.", 1, "1. First"], ["text", "☑", 2, "   - [x] inner"], ["text", "☐", 2, "   - [ ] other"], ["text", "", 2, "     more"], ["text", "2.", 1, "2. Second"],
      ["code", "", 0, "```sh"], ["table", "", 0, "| a | b |"], ["tr", "", 0, "| 1 | `2` |"], ["tr", "", 0, "| 3 | 4 |"], ["text", "", 0, "> quoted"],
      ...d.blocks.slice(14).map((b) => [b.kind, "", 0, lines[b.from]]),
    ]);
    expect(d.blocks.find((b) => b.text === "quoted")!.quote).toBe(1);
  });
  test("text keeps its look, and only real HTML tags go", () => {
    const b = d.blocks[2];
    expect(b.text).toBe("Run make run in the docs folder, with <file> & care.");
    expect(b.bits.find((x) => x.text === "docs")).toEqual({ text: "docs", css: "strong", href: "https://x.dev/a?b=1&c=2" });
    expect(d.blocks.map((x) => x.text).join()).not.toContain("hidden");
    expect(d.blocks.at(-1)!.text).toContain("end");
  });
  test("a heading holds what is under it", () => {
    expect(d.last[find("Relay now")]).toBe(d.blocks.length - 1);
    expect(d.last[find("First")]).toBe(find("First"));
    const two = markdown(L("## A\nx\n### B\ny\n## C\nz"))!;
    expect(two.last).toEqual([3, 1, 3, 3, 5, 5]);
  });
  test("links", () => {
    expect(anchor("How to work, now")).toBe("how-to-work-now");
    expect(["https://a.b", "mailto:a@b.c", "javascript:alert(1)", "file:///etc/passwd", "docs/a.md"].map(outside)).toEqual([true, true, false, false, false]);
  });
  test("too long is left alone", () => expect(markdown(["x".repeat(400_000)])).toBeUndefined());
});

describe("guesses", () => {
  const guess = (cmd: string, out: string, dropped = 0) => { const d = detect(cmd, L(out), dropped); return d && `${d.kind}${d.sure ? "" : "?"}`; };
  test.each([
    ["docker ps", docker, "table"], ["kubectl get pods -o wide", pods, "table"], ["ps aux", ps, "table"], ["df -h", df, "table"],
    ["systemctl list-units", units, "table"], ["psql -c 'select 1'", psql.replace("grace | hopper", "x"), "table"], ["sudo docker ps | grep -v x", docker, "table"],
    ["docker logs api", app, "log"], ["cat app.txt", app, "log"],
    ["curl -s x", '{"a":1}', "json"], ["kubectl get deploy x -o yaml", "kind: A\nspec: 1", "yaml"],
    ["cat README.md", "[![Build](x)](y)\n\nhello", "markdown"], ["cd docs && cat 'a b.md' | head -20", "hello", "markdown"], ["git show HEAD:README.md", "# Hi", "markdown"],
    ["claude -p 'why'", "Because:\n\n- **one** thing", "markdown"], ["cat notes", "## Plan\n\n- **a**\n- [b](c)", "markdown?"],
    ["cat people.txt", "name    age  city\nada     36   london\ngrace   85   arlington\nalan    41   wilmslow", "table?"],
    ["terraform plan", "Terraform will perform the following actions:\n\n  # aws_s3_bucket.x will be created\n  + resource \"aws_s3_bucket\" \"x\" {\n      + bucket = \"b\"\n    }\n\nPlan: 1 to add, 0 to change, 0 to destroy.", "terraform"],
    ["tofu plan", "OpenTofu will perform the following actions:\n\nPlan: 0 to add, 1 to change, 0 to destroy.", "terraform"],
    ["terraform output", "api_url = \"https://example.com\"\nport = 5432", "terraform"],
    ["terraform output -json", "{\"api_url\":{\"value\":\"https://example.com\"}}", "json"],
    ["npm test", " Test Files  4 passed (4)\n      Tests  81 passed (81)\n   Start at  22:34:12\n   Duration  506ms", "read"],
  ])("%s is shown as it should be", (cmd, out, want) => expect(guess(cmd, out)).toBe(want));

  test.each([
    ["ls", "docs      internal  Makefile\nREADME    app       scripts"],
    ["ls -la", "total 16\ndrwxr-xr-x  5 me  staff   160 Dec 16 22:14 app\n-rw-r--r--  1 me  staff  1204 Dec 16 22:14 Makefile"],
    ["git status", "On branch main\nYour branch is up to date with 'origin/main'.\n\nnothing to commit, working tree clean"],
    ["git log --oneline", "8777bea feat: the new window\n8d2bd42 feat: terminal sessions\nce0aee7 feat: prototype"],
    ["git branch -vv", "* main    8777bea [origin/main] feat: x\n  legacy  acd8835 chore: bump"],
    ["cat notes.txt", "Meeting at 10:15.\nCall Ada at 14:30:00 tomorrow.\nERROR handling is still missing."],
    ["cat poem.txt", "The fog comes\non little cat feet.\n\nIt sits looking\nover harbor and city"],
    ["make", "go build ./...\ngofmt -l .\nok   relay  0.2s"],
    ["cat main.go", "package main\n\nfunc main() {\n\tprintln(1)\n}"],
    ["cat config.txt", "a: 1\nb: 2"],
    ["ping -c 3 host", "PING host (10.0.0.1): 56 data bytes\n64 bytes from 10.0.0.1: icmp_seq=0 ttl=64 time=1.2 ms\n64 bytes from 10.0.0.1: icmp_seq=1 ttl=64 time=1.1 ms"],
    ["wc -l *", "     12 a\n    120 b\n    132 total"],
    ["echo", "hello"],
    ["grep -n x README.md", "3:# Relay\n9:x"], ["wc -l README.md", "62 README.md"], ["cat -n README.md", "     1\t# Relay"], ["git diff README.md", "-# a\n+# b"],
    ["cat run.sh", "#!/bin/sh\n## setup\n# one\necho hi"], ["claude --version", "2.1.0 (Claude Code)"],
    ["terraform output -raw api_url", "https://example.com"], ["terraform version", "Terraform v1.9.8\non darwin_arm64"],
  ])("%s stays as it is", (cmd, out) => expect(guess(cmd, out)).toBeUndefined());

  test("nothing that needs a beginning, once the beginning is gone", () => {
    expect(guess("docker ps", docker, 5)).toBeUndefined();
    expect(guess("docker logs x", app, 5)).toBe("log");
  });
  test("the program behind a command", () => expect(["sudo -E docker ps", "FOO=1 /usr/bin/ps aux", "cat x"].map(program)).toEqual(["docker", "ps", "cat"]));
});

test("colours survive being cut into cells", () => {
  const s = new Source([{ text: "ab\ncd", runs: [], lines: 2 }, { text: "one two\nx", runs: [2, 5, 0, 8, 9, 0], lines: 2 }]);
  expect(s.lines).toEqual(["ab", "cd", "one two", "x"]);
  expect(s.segs(2, 0, 7).map((g) => g.text)).toEqual(["on", "e t", "wo"]);
  expect(s.segs(2, 4, 7).map((g) => g.text)).toEqual(["t", "wo"]);
  expect(s.segs(3).map((g) => g.text)).toEqual(["x"]);
  expect(s.segs(0).map((g) => g.text)).toEqual(["ab"]);
});

const PM2 = `[TAILING] Tailing last 15 lines for [api] process (change the value with --lines option)
/home/me/.pm2/logs/api-error.log last 15 lines:
6|api      | IMPORTANT! Eviction policy is volatile-lru. It should be "noeviction"
6|api      | IMPORTANT! Eviction policy is volatile-lru. It should be "noeviction"
7|api      | Error: no such user
7|api      |     at find (/srv/user.js:3:9)

/home/me/.pm2/logs/api-out.log last 15 lines:
6|api      | text":"Http","level":"info","message":"GET /stats 200 153ms"}
6|api      | {"context":"Http","level":"info","message":"GET /auth/me 200 12ms","status":200,"ts":"2026-12-17T01:41:55.244Z"}
6|api      | {"context":"Exception","level":"warn","message":"GET / 404","status":404,"ts":"2026-12-17T01:42:07.045Z"}`.split("\n");

test("pm2 and docker compose say who each line is from", () => {
  expect(detect("pm2 logs api", PM2)).toEqual({ kind: "log", sure: true });
  const log = finish(new Log().read(PM2));
  expect([...log.sources]).toEqual(["6|api", "7|api"]);
  expect(log.entries.at(-1)).toMatchObject({ source: "6|api", level: "warn", time: "2026-12-17 01:42:07.045", message: "GET / 404", fields: "context=Exception  status=404" });
  expect(log.shown(PM2, "", new Set()).map((r) => [log.entries[r.at].line, r.times, r.more])).toEqual([[0, 1, 0], [1, 1, 0], [2, 2, 0], [4, 1, 1], [7, 1, 0], [8, 1, 0], [9, 1, 0], [10, 1, 0]]);
  expect(detect("docker compose logs", ["web-1  | ready", "db-1   | listening", "web-1  | GET /"])).toEqual({ kind: "log", sure: true });
  expect(detect("psql -c x", [" id | level", "----+-------", "  1 | ERROR", "  2 | INFO", "(2 rows)"])?.kind).toBe("table");
});

test("the table of pm2 ls, with its line about the host", () => {
  const ls = ["┌────┬──────┬─────┐", "│ id │ name │ ↺   │", "├────┼──────┼─────┤", "│ 6  │ api… │ 5   │", "│ 7  │ api… │ 5   │", "└────┴──────┴─────┘", "host metrics | cpu: 6.1% | ram usage: 45.1% | lo: ⇓ 0.052mb/s ⇑ 0.052mb/s |"];
  expect(detect("pm2 ls", ls)).toEqual({ kind: "table", sure: true });
});

test("keeps an assistant's line breaks, and joins a document's", () => {
  expect([false, true].map((b) => md(["one", "two"], b)!.blocks[0].text)).toEqual(["one two", "one\ntwo"]);
});
