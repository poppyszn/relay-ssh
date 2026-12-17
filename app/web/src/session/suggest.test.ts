import { expect, test } from "vitest";
import { learn, past, remember, rest, suggestion, word } from "./suggest";

const ran = [{ command: "make test", cwd: "~/a" }, { command: "make run", cwd: "~/b" }, { command: "git push", cwd: "~/b" }];

test("this folder comes first, then any folder, then the shell's history", () => {
  expect(rest("ma", "~/a", ran, ["make old"])).toBe("ke test");
  expect(rest("ma", "~/c", ran, ["make old"])).toBe("ke run");
  expect(rest("make o", "~/a", ran, ["make old", "make older"])).toBe("ld");
});
test("there is nothing to add to nothing, to a whole command, or after a space in front", () => {
  for (const t of ["", "  ", "git push", " ma", "zz", "MA"]) expect(rest(t, "~/a", ran, []), t).toBe("");
});
test("a word at a time stops after spaces and inside paths", () => {
  expect(word("sh origin main")).toBe("sh");
  expect(word(" origin main")).toBe(" origin");
  expect(word("rc/ui/App.svelte")).toBe("rc/");
  expect(word("/ui")).toBe("/");
});
test("each place has its own", () => {
  remember("@web", { command: "systemctl restart app", cwd: "~", exitCode: 0 });
  learn("root@web", ["systemctl stop app"]);
  expect(["@web", "root@web", "", "@db"].map((p) => suggestion(p, "systemctl ", "~"))).toEqual(["restart app", "stop app", "", ""]);
});
test("a server's history is taken newest first, without what can't be suggested", () => {
  const told = (s: string) => past(btoa(String.fromCharCode(...new TextEncoder().encode(s))));
  expect(told("ls\n secret\necho caf\u00e9\nls\nfor a\\ndone\nbad\x1b[31m\n\n")).toEqual(["ls", "echo caf\u00e9"]);
  expect(past("%%")).toEqual([]);
});
