import { Terminal } from "@xterm/headless";
import { describe, expect, test } from "vitest";
import { STYLES, rowsAt } from "./harvest";
import { Recorder, type Rec } from "./recorder";

const D = (code: number | "" = 0) => `\x1b]133;D;${code}\x07\x1b[0m\r\x1b[J`;
const A = (cwd = "~", branch = "") => `\x1b]133;A;${branch};${cwd};me@mac\x07`;
const B = "\x1b]133;B\x07";
const C = (cmd = "") => `\x1b]133;C;${cmd}\x07`;
/** What a shell prints around one command: the echo of the typed line, the output, the next prompt. */
const run = (cmd: string, out = "", code = 0) => `${cmd}\r\n${C(cmd)}${out}${D(code)}${A()}${B}`;
const boot = D() + A() + B;

function setup(cols = 40, rows = 10, scrollback = 50_000) {
  const term = new Terminal({ cols, rows, scrollback, allowProposedApi: true });
  const recs: Rec[] = [], log: string[] = [];
  const rec = new Recorder(term as never, {
    prompt: () => log.push("prompt"), ready: () => log.push("ready"), started: () => log.push("started"), piece: () => {},
    finished: (r) => { recs.push(r); log.push("finished"); },
    cleared: () => { recs.length = 0; log.push("cleared"); }, wiped: () => log.push("wiped"), busy: () => {},
  });
  const write = (s: string | Uint8Array) => new Promise<void>((res) => term.write(s, res));
  return { term, rec, recs, log, write };
}
const text = (r: Rec) => r.pieces.map((p) => p.text).join("\n");

describe("records", () => {
  test("hold the command, its output, folder, branch and exit code", async () => {
    const t = setup();
    await t.write(D() + A("~/src", "main") + B + "ls\r\n" + C("ls") + "a\r\nb\r\n" + D(2) + A() + B);
    expect(t.recs).toHaveLength(1);
    expect(t.recs[0]).toMatchObject({ command: "ls", cwd: "~/src", branch: "main", exitCode: 2, lines: 2, kind: "command" });
    expect(text(t.recs[0])).toBe("a\nb");
  });

  test("come out the same when the stream is split at every byte", async () => {
    const stream = new TextEncoder().encode(boot + run("echo héllo 日本", "héllo 日本\r\n\x1b[31mred\x1b[0m\r\n") + run("true"));
    const t = setup();
    for (const b of stream) await t.write(Uint8Array.of(b));
    expect(t.recs.map((r) => [r.command, text(r)])).toEqual([["echo héllo 日本", "héllo 日本\nred"], ["true", ""]]);
  });

  test("keep blank lines and a last line without a newline", async () => {
    const t = setup();
    await t.write(boot + run("x", "one\r\n\r\n") + run("y", "two") + run("z", "\r\n"));
    expect(t.recs.map(text)).toEqual(["one\n", "two", ""]);
    expect(t.recs.map((r) => r.lines)).toEqual([2, 1, 1]);
  });

  test("join wrapped rows and keep long output whole", async () => {
    const t = setup(20, 5), long = "abcdefghij".repeat(7);
    const many = Array.from({ length: 3000 }, (_, i) => `row ${i}`);
    await t.write(boot + run("x", long + "\r\n" + many.join("\r\n") + "\r\n"));
    expect(text(t.recs[0])).toBe([long, ...many].join("\n"));
    expect(t.recs[0].dropped).toBe(0);
  });

  test("say how much had already gone", async () => {
    const t = setup(20, 5, 100);
    await t.write(boot + run("seq", Array.from({ length: 500 }, (_, i) => `${i}\r\n`).join("")));
    const lines = text(t.recs[0]).split("\n");
    expect(lines.at(-1)).toBe("499");
    expect(+lines[0]).toBe(t.recs[0].dropped);
  });

  test("show the last state of a progress bar", async () => {
    const t = setup();
    await t.write(boot + run("get", "10%\r50%\r100%\r\n"));
    expect(text(t.recs[0])).toBe("100%");
  });

  test("leave a full-screen program's screen out", async () => {
    const t = setup();
    await t.write(boot + run("vim", "\x1b[?1049h\x1b[2Jlots of text\x1b[?1049l") + run("ls", "a\r\n"));
    expect(t.recs.map(text)).toEqual(["", "a"]);
  });

  test("colour exactly the coloured text", async () => {
    const t = setup(80);
    await t.write(boot + run("x", "a \x1b[31m日本\x1b[0m b \x1b[32m😀x\x1b[0m é\x1b[1;33mé\x1b[0m\r\n"));
    const p = t.recs[0].pieces[0], got = [];
    for (let i = 0; i < p.runs.length; i += 3) got.push([p.text.slice(p.runs[i], p.runs[i + 1]), STYLES[p.runs[i + 2]]]);
    expect(got).toEqual([["日本", "color:var(--ansi-1);"], ["😀x", "color:var(--ansi-2);"], ["é", "color:var(--ansi-3);font-weight:700;"]]);
  });
});

describe("markers", () => {
  test("printed by a program while it runs start nothing", async () => {
    const t = setup();
    await t.write(boot + "evil\r\n" + C("evil") + A("/fake") + B + C("rm -rf /") + "out\r\n" + D() + A() + B);
    expect(t.recs.map((r) => [r.command, r.cwd])).toEqual([["evil", "~"]]);
    expect(text(t.recs[0])).toBe("out");
  });

  test("decode a command of several lines", async () => {
    const t = setup();
    await t.write(boot + "for i in 1\r\n> do echo 50%; done\r\n" + C("for i in 1%0Ado echo 50%25; done") + D() + A() + B);
    expect(t.recs[0].command).toBe("for i in 1\ndo echo 50%; done");
  });

  test("with a command the screen doesn't show are not believed", async () => {
    const t = setup();
    await t.write(boot + " secret one\r\n" + C("the previous command") + D() + A() + B);
    expect(t.recs[0].command).toBe(" secret one");
  });

  test("read the typed command from the screen, past a visible prompt and a wrap", async () => {
    const t = setup(20), cmd = "echo " + "x".repeat(40);
    await t.write(D() + A() + "mine> " + B + cmd + "\r\n" + C() + "ok\r\n" + D() + A() + B);
    expect(t.recs[0].command).toBe(cmd);
    expect(text(t.recs[0])).toBe("ok");
  });

  test("without a start still give a record", async () => {
    const t = setup();
    await t.write(boot + "(echo hi)\r\nhi\r\n" + D() + A() + B);
    expect(t.recs[0].command).toBe("(echo hi)");
    expect(text(t.recs[0])).toBe("hi");
  });

  test("for an empty line give none", async () => {
    const t = setup();
    await t.write(boot + "\r\n" + D() + A() + B + "\r\n" + D() + A() + B);
    expect(t.recs).toHaveLength(0);
  });
});

test("what a background job prints at the prompt is kept", async () => {
  const t = setup();
  await t.write(boot + run("(sleep 1; echo late) &") + "late\r\n" + "ls\r\n" + C("ls") + "a\r\n" + D() + A() + B);
  expect(t.recs.map((r) => [r.kind, r.command, text(r)])).toEqual([["command", "(sleep 1; echo late) &", ""], ["background", "", "late"], ["command", "ls", "a"]]);
});

test("what the shell prints before its first prompt is kept apart", async () => {
  const t = setup();
  await t.write("Last login: today\r\n" + boot + run("ls", "a\r\n"));
  expect(t.recs.map((r) => [r.kind, r.command, text(r)])).toEqual([["startup", "", "Last login: today"], ["command", "ls", "a"]]);
});

test("and so is a notice after which the shell draws its prompt again", async () => {
  const t = setup();
  await t.write(boot + "[1]  + done sleep 1\r\n" + B + "ls\r\n" + C("ls") + "a\r\n" + D() + A() + B);
  expect(t.recs.map((r) => [r.kind, text(r)])).toEqual([["background", "[1]  + done sleep 1"], ["command", "a"]]);
});

test("clear empties the page, and Ctrl-L at the prompt doesn't", async () => {
  const t = setup();
  await t.write(boot + run("ls", "a\r\n") + run("clear", "\x1b[3J\x1b[H\x1b[2J"));
  expect(t.recs.map((r) => r.command)).toEqual([""]);
  await t.write("\x1b[H\x1b[2J" + B);
  expect(t.log.at(-2)).toBe("wiped");
});

test("a login is one record, ending where the server's markers begin", async () => {
  const t = setup(80);
  t.rec.begin("ssh db");
  await t.write("Welcome\r\nme@db:~$ ");
  t.rec.cutHere();
  await t.write(' eval "$(...)"\r\n' + D() + A("/srv") + B + run("ls", "a\r\n"));
  expect(t.recs.map((r) => [r.kind, r.command, text(r), r.exitCode])).toEqual([["login", "ssh db", "Welcome", null], ["command", "ls", "a", 0]]);
});

describe("ssh typed at a prompt", () => {
  const DW = (who: string, code: number | "" = 0) => `\x1b]133;D;${code};${who}\x07\x1b[0m\r\x1b[J`;
  const at = (who: string, code: number | "" = 0) => DW(who, code) + `\x1b]133;A;;~;${who}\x07` + B;
  const typed = `ssh web\r\n${C("ssh web")}Welcome\r\nme@web:~$ `;

  test("becomes the server's own records, then the local shell's again", async () => {
    const t = setup();
    await t.write(at("me@mac") + typed);
    t.rec.cutHere("web");
    await t.write("eval junk\r\n" + at("me@web") + `false\r\n${C("false")}` + at("me@web", 1));
    await t.write(`exit\r\n${C("exit")}logout\r\nConnection to web closed.\r\n` + at("me@mac") + `ls\r\n${C("ls")}a\r\n` + at("me@mac"));
    expect(t.recs.map((r) => [r.command, r.host, r.exitCode])).toEqual([["ssh web", "", null], ["false", "web", 1], ["exit", "web", 0], ["ls", "", 0]]);
    expect(text(t.recs[0])).toBe("Welcome");
    expect(t.rec.cur!.host).toBe("");
  });

  test("that drops at the server's prompt leaves ssh's words, not a command", async () => {
    const t = setup();
    await t.write(at("me@mac") + typed);
    t.rec.cutHere("web");
    await t.write("eval junk\r\n" + at("me@web") + "client_loop: send disconnect: Broken pipe\r\n" + at("me@mac", 255));
    expect(t.recs.map((r) => [r.kind, r.command])).toEqual([["command", "ssh web"], ["background", ""]]);
    expect(text(t.recs[1]).replace(/\n/g, "")).toContain("client_loop");
    expect(t.rec.cur!.host).toBe("");
  });

  test("and then another user keeps the server and gains a name", async () => {
    const t = setup();
    await t.write(at("me@mac/1") + typed);
    t.rec.cutHere("web");
    await t.write("eval junk\r\n" + at("me@box/2") + `sudo su\r\n${C("sudo su")}root@box:~# `);
    t.rec.cutHere();
    await t.write("eval junk\r\n" + at("root@box/3") + `id\r\n${C("id")}0\r\n` + at("root@box/3"));
    await t.write(`exit\r\n${C("exit")}` + at("me@box/2") + `ls\r\n${C("ls")}` + at("me@box/2"));
    expect(t.recs.map((r) => [r.command, r.host, r.user])).toEqual([["ssh web", "", ""], ["sudo su", "web", ""], ["id", "web", "root"], ["exit", "web", "root"], ["ls", "web", ""]]);
    expect(t.recs.map(text)).toEqual(["Welcome", "", "0", "", ""]);
  });

  test("a shell inside a shell of the same user is its own", async () => {
    const t = setup();
    await t.write(at("me@mac/1") + `bash\r\n${C("bash")}bash$ `);
    t.rec.cutHere();
    await t.write("eval junk\r\n" + at("me@mac/2") + `ls\r\n${C("ls")}a\r\n` + at("me@mac/2"));
    expect(t.recs.map((r) => [r.command, r.host, r.user, text(r)])).toEqual([["bash", "", "", ""], ["ls", "", "", "a"]]);
  });

  test("to a shell that can't be marked stays one whole command", async () => {
    const t = setup();
    await t.write(at("me@mac") + typed);
    t.rec.cutHere("web");
    await t.write("eval: unknown\r\nme@web:~$ exit\r\n" + at("me@mac", 3));
    expect(t.recs).toHaveLength(1);
    expect(t.recs[0].exitCode).toBe(3);
    expect(text(t.recs[0])).toContain("exit");
    expect(t.rec.cur!.host).toBe("");
  });
});

test("a login that fails keeps ssh's own words", async () => {
  const t = setup(80);
  t.rec.begin("ssh db");
  await t.write("me@db: Permission denied (publickey).\r\n");
  await t.rec.end(255);
  expect(t.recs[0]).toMatchObject({ exitCode: 255 });
  expect(text(t.recs[0])).toContain("Permission denied");
});

test("rowsAt counts wrapped and empty lines", () => {
  expect(rowsAt({ text: "abcdef\n\nab", runs: [], lines: 3 }, 4)).toBe(4);
});

describe("psql, which marks its prompt and nothing else", () => {
  const D = (failed = false) => `\x1b]133;D;${failed};psql\x07`, P = (tx = "") => `\x1b]133;A;${tx};shop;psql\x07shop=> \x1b]133;B\x07`, more = "\x1b]133;K\x07> ";
  const start = async () => { const t = setup(); t.rec.host = "orders"; t.rec.begin("psql"); await t.write("psql (17.2)\r\n" + D() + P()); return t; };

  test("a statement over several lines is one command, and its error is a failure", async () => {
    const t = await start();
    await t.write("select 1,"); t.rec.enter();
    await t.write("\r\n" + more + "2;"); t.rec.enter();
    await t.write("\r\n a | b\r\n---+---\r\n 1 | 2\r\n(1 row)\r\n\r\n" + D() + P("*"));
    await t.write("oops;"); t.rec.enter();
    await t.write("\r\nERROR:  syntax error\r\n" + D(true) + P("!"));
    await t.write("\\dt"); t.rec.enter();
    await t.write("\r\nnone\r\n" + D(true) + P());
    expect(t.recs.slice(1).map((r) => [r.command, r.exitCode, r.branch, r.cwd, r.host])).toEqual([["select 1,\n2;", 0, "", "shop", "orders"], ["oops;", 1, "*", "shop", "orders"], ["\\dt", null, "!", "shop", "orders"]]);
    expect(text(t.recs[1])).toBe(" a | b\n---+---\n 1 | 2\n(1 row)\n");
  });

  test("one that takes a while is running, and keeps output longer than the screen", async () => {
    const t = await start();
    await t.write("select slow();"); t.rec.enter();
    await t.write("\r\n"); t.rec.run();
    expect([t.rec.running, t.rec.cur?.command]).toEqual([true, "select slow();"]);
    await t.write("done\r\n" + D() + P());
    await t.write("select many;"); t.rec.enter();
    await t.write("\r\n" + Array.from({ length: 30 }, (_, i) => `${i}\r\n`).join(""));
    expect(t.rec.pouring).toBe(true); t.rec.run();
    await t.write("end\r\n" + D() + P());
    expect(t.recs.slice(1).map((r) => [r.command, r.lines, text(r).split("\n")[0]])).toEqual([["select slow();", 1, "done"], ["select many;", 31, "0"]]);
  });

  test("an empty line, one given up with ^C, and one drawn again from the past", async () => {
    const t = await start();
    t.rec.enter(); await t.write("\r\n" + D() + P());
    await t.write("select 1^C\r\n" + D() + P());
    expect(t.recs).toHaveLength(1);
    await t.write("select 1,\r\n" + more + "2;\r\nout\r\n" + D() + P());
    expect([t.recs[1].command, text(t.recs[1])]).toEqual(["select 1,\n2;", "out"]);
  });
});
