import { describe, expect, test } from "vitest";
import { Source } from "../views/source";
import { finish } from "../views/source";
import { table } from "../views/table";
import { actionsFor, commandMatches, extensionTable, quoteValue, renderTemplate, setExtensions, type ExtensionDef } from "./extension";

const defs: ExtensionDef[] = [
  {
    id: "docker", name: "Docker",
    tables: [{ commands: ["docker ps", "docker container ls"], fields: { container: { column: ["NAMES", "CONTAINER ID"] } } }],
    actions: [
      { name: "Logs", why: "Shows logs", command: "docker logs --tail 200 {container}" },
      { name: "Restart", why: "Restarts", command: "docker restart {container}" },
    ],
  },
  {
    id: "git", name: "Git",
    tables: [{
      commands: ["git branch"],
      reader: {
        pattern: String.raw`^([*+]?)\s+(\S+)(\s+([0-9a-f]{4,64})(\s+\[([^\]]+)\])?(\s+(.*))?)?$`,
        columns: ["Current", "Branch", "Commit", "Upstream", "Subject"],
        groups: [1, 2, 4, 6, 8],
      },
      fields: { branch: { column: ["Branch"] }, current: { column: ["Current"] } },
    }],
    actions: [
      { name: "Switch", command: "git switch {branch}", unless: "current" },
      { name: "Log", command: "git log --oneline -20 {branch}" },
    ],
  },
  {
    id: "ports", name: "Ports",
    tables: [
      { commands: ["lsof"], fields: { port: { column: "NAME", pattern: String.raw`^\S*?[:.]([0-9]{1,5})( |->|$)` }, pid: { column: ["PID"] } } },
      { commands: ["netstat"], fields: { port: { column: "Local Address", pattern: String.raw`^\S*?[:.]([0-9]{1,5})( |->|$)` } } },
    ],
    actions: [
      { name: "Who's using it", command: "lsof -nP -i :{port}" },
      { name: "Stop process", command: "kill {pid}" },
    ],
  },
];

const src = (lines: string[]) => new Source([{ text: lines.join("\n"), runs: [], lines: lines.length }]);

describe("command matching", () => {
  test("whole command or a longer one with the same words, not a different word", () => {
    expect(commandMatches("docker ps", ["docker ps"])).toBe(true);
    expect(commandMatches("docker ps -a", ["docker ps"])).toBe(true);
    expect(commandMatches("docker  ps   -a", ["docker ps"])).toBe(true);
    expect(commandMatches("docker pull", ["docker ps"])).toBe(false);
    expect(commandMatches("sudo docker ps", ["docker ps"])).toBe(false);
    expect(commandMatches("git branch -vv", ["git branch"])).toBe(true);
  });
});

describe("generic table actions", () => {
  const lines = [
    "CONTAINER ID   IMAGE   COMMAND   CREATED   STATUS   PORTS    NAMES",
    "abc123         nginx   nginx     2h ago    Up 2h    80/tcp   web",
    "def456         redis   redis     1h ago    Up 1h    90/tcp   cache",
  ];
  const source = src(lines);
  const t = finish(table(lines))!;

  test("fills {container} from the row", () => {
    setExtensions(defs);
    expect(actionsFor("docker ps -a", t, source, 0)).toEqual({
      extension: "docker", subject: "web",
      actions: [
        { name: "Logs", why: "Shows logs", command: "docker logs --tail 200 'web'" },
        { name: "Restart", why: "Restarts", command: "docker restart 'web'" },
      ],
    });
    expect(actionsFor("docker ps", t, source, 1)?.subject).toBe("cache");
  });

  test("needs a matching command and a column it can use", () => {
    setExtensions(defs);
    expect(actionsFor("ls", t, source, 0)).toBeUndefined();
    expect(actionsFor("docker ps", t, source, 9)).toBeUndefined();
    setExtensions([]);
    expect(actionsFor("docker ps", t, source, 0)).toBeUndefined();
  });
});

describe("headerless reader", () => {
  test("reads git branch -vv and keeps cells on the original line", () => {
    setExtensions(defs);
    const lines = [
      "* main                        9f6ebff [origin/main] feat: reading engine",
      "  feat/actions                a95f2bb [origin/feat/actions] feat: row actions",
      "  old/branch                  b123456 commit without upstream",
      "  remotes/origin/HEAD -> origin/main",
    ];
    const t = extensionTable("git branch -vv", lines)!;
    expect(t.columns.map((c) => c.name)).toEqual(["Current", "Branch", "Commit", "Upstream", "Subject"]);
    expect(t.rows.length).toBe(3);
    const cell = (r: number, c: number) => lines[t.rows[r].line].slice(...t.rows[r].cells[c]);
    expect([cell(0, 0), cell(0, 1), cell(0, 2), cell(0, 3), cell(0, 4)]).toEqual(["*", "main", "9f6ebff", "origin/main", "feat: reading engine"]);
    expect([cell(1, 0), cell(1, 1), cell(1, 2), cell(1, 3), cell(1, 4)]).toEqual(["", "feat/actions", "a95f2bb", "origin/feat/actions", "feat: row actions"]);
    expect([cell(2, 2), cell(2, 3), cell(2, 4)]).toEqual(["b123456", "", "commit without upstream"]);
  });

  test("a current branch hides Switch but keeps Log", () => {
    setExtensions(defs);
    const lines = [
      "* main    9f6ebff [origin/main] first",
      "  feat    a95f2bb [origin/feat] second",
    ];
    const t = extensionTable("git branch", lines)!;
    const source = src(lines);
    expect(actionsFor("git branch", t, source, 0)?.actions.map((a) => a.name)).toEqual(["Log"]);
    expect(actionsFor("git branch", t, source, 1)?.actions.map((a) => a.name)).toEqual(["Switch", "Log"]);
    expect(actionsFor("git branch", t, source, 1)?.actions[0].command).toBe("git switch 'feat'");
  });

  test("plain git branch with no hashes, and a single line stays original text", () => {
    setExtensions(defs);
    const lines = ["* main", "  feat"];
    const t = extensionTable("git branch", lines)!;
    expect(t.rows.length).toBe(2);
    expect(actionsFor("git branch", t, src(lines), 1)?.actions.map((a) => a.command)).toEqual(["git switch 'feat'", "git log --oneline -20 'feat'"]);
    expect(extensionTable("git branch", ["* main"])).toBeUndefined();
  });
});

describe("field patterns and untrusted values", () => {
  const lsof = [
    "COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME",
    "node    123 me   20u IPv4 0x1    0t0      TCP *:3000 (LISTEN)",
    "node    124 me   21u IPv4 0x2    0t0      TCP 127.0.0.1:8080->10.0.0.5:5432 (ESTABLISHED)",
  ];

  test("takes the port from NAME and keeps the pid", () => {
    setExtensions(defs);
    const source = src(lsof), t = finish(table(lsof))!;
    expect(actionsFor("lsof -i", t, source, 0)?.actions.map((a) => a.command)).toEqual(["lsof -nP -i :'3000'", "kill '123'"]);
    expect(actionsFor("lsof -i", t, source, 1)?.actions.map((a) => a.command)).toEqual(["lsof -nP -i :'8080'", "kill '124'"]);
  });

  test("netstat has no pid, so only the port action is shown", () => {
    setExtensions(defs);
    const lines = [
      "Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)",
      "tcp4       0      0  127.0.0.1.3000         *.*                    LISTEN",
      "tcp4       0      0  192.168.1.5.8080       *.*                    LISTEN",
    ];
    const source = src(lines), t = finish(table(lines))!;
    expect(actionsFor("netstat -an", t, source, 0)?.actions.map((a) => a.command)).toEqual(["lsof -nP -i :'3000'"]);
    expect(actionsFor("netstat -an", t, source, 1)?.actions.map((a) => a.command)).toEqual(["lsof -nP -i :'8080'"]);
  });

  test("values are one quoted argument, and dangerous ones are refused", () => {
    expect(quoteValue("web")).toBe("'web'");
    expect(quoteValue("it's")).toBe("'it'\\''s'");
    expect(quoteValue("$(rm -rf ~)")).toBe("'$(rm -rf ~)'");
    expect(quoteValue("a b; echo hi")).toBe("'a b; echo hi'");
    expect(quoteValue("a\nb")).toBeUndefined();
    expect(quoteValue("a\x1b[31m")).toBeUndefined();
    expect(quoteValue("-H")).toBeUndefined();
    expect(quoteValue("")).toBeUndefined();
    expect(renderTemplate("docker logs {container}", () => "-rf")).toBeUndefined();
    expect(renderTemplate("docker logs {container}", () => undefined)).toBeUndefined();
  });

  test("a hostile container name stays one argument in the rendered command", () => {
    setExtensions([{ id: "x", name: "X", tables: [{ commands: ["x ls"], fields: { item: { column: ["NAME"] } } }], actions: [{ name: "Show", command: "x show {item}" }] }]);
    const lines = ["| NAME | ID |", "|---|---|", "| $(touch /tmp/pwned) `id`; rm -rf / | 1 |"];
    const source = src(lines), t = finish(table(lines))!;
    const cmd = actionsFor("x ls", t, source, 0)?.actions[0].command;
    expect(cmd).toBe(`x show '$(touch /tmp/pwned) \`id\`; rm -rf /'`);
  });
});
