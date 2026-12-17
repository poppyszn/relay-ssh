import { expect, test } from "vitest";
import { rest, word } from "./suggest";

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
