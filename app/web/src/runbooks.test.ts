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
  });
});
