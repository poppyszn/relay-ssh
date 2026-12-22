import { describe, expect, test } from "vitest";
import { quoteBlank, renderRunbook, runbookBlanks } from "./runbooks";

const steps = [
  { command: "docker restart {container}" },
  { command: "echo {message} {container}" },
  { command: "echo plain" },
];

describe("runbooks", () => {
  test("finds each blank once, in order", () => {
    expect(runbookBlanks(steps)).toEqual(["container", "message"]);
    expect(runbookBlanks([{ command: "echo plain" }])).toEqual([]);
  });
  test("fills blanks as one quoted argument", () => {
    expect(renderRunbook("docker restart {container}", { container: "web" })).toBe("docker restart 'web'");
    expect(renderRunbook("echo {message}", { message: "it's $(here)" })).toBe("echo 'it'\\''s $(here)'");
    expect(quoteBlank("-f")).toBe("'-f'");
    expect(renderRunbook("echo {missing}", {})).toBeUndefined();
    expect(renderRunbook("echo {empty}", { empty: "" })).toBeUndefined();
    expect(renderRunbook("echo {bad}", { bad: "a\nb" })).toBeUndefined();
    expect(renderRunbook("grep {re} x", { re: "a\\.b" })).toBe("grep 'a\\.b' x");
    for (const v of ["a\\", "a\\'; id #", "a\\\\b"]) expect(renderRunbook("echo {v}", { v })).toBeUndefined();
  });
  test("leaves the braces of other tools alone", () => {
    for (const command of ["awk '{print}' x", "awk '{print $1}' x", "docker ps --format '{{.Names}}'", "docker ps --format {{name}}", "echo ${HOME} \"${HOME}\"", "cp a.{txt,md} /tmp", "echo \\{x}", "echo {x", "echo '\\'{x}'"]) {
      expect(runbookBlanks([{ command }])).toEqual([]);
      expect(renderRunbook(command, {})).toBe(command);
    }
  });
  test("a value between double quotes can't run anything", () => {
    expect(renderRunbook('git commit -m "Fix {what} now"', { what: "$(id) \"x\"" })).toBe(`git commit -m "Fix "'$(id) "x"'" now"`);
    expect(runbookBlanks([{ command: 'echo "$(cat {x})" {y}' }, { command: 'echo "`cat {x}`"' }])).toEqual([]);
  });
});
