import { expect, test } from "vitest";
import { linkAt, linksIn } from "./links";

test.each([
  ["see https://a.io/x?y=1.", ["https://a.io/x?y=1"]],
  ["(https://en.wikipedia.org/wiki/A_(b)), then", ["https://en.wikipedia.org/wiki/A_(b)"]],
  ["[docs](https://a.io/b)", ["https://a.io/b"]],
  ["Local: localhost:5173/app", ["localhost:5173/app"]],
  ["src/a.ts:12:4 - error", ["src/a.ts|12|4"]],
  ["    at f (/w/my-app/b.js:3:1)", ["/w/my-app/b.js|3|1"]],
  ["./main.go:7: undefined, ~/x/y.py:9", ["./main.go|7|0", "~/x/y.py|9|0"]],
  ['  File "/w/a b.py", line 12, in <module>', ["/w/a b.py|12|0"]],
  ["12:30:15 api 1.2.3.4:80 v1.2:3 nothing here", []],
])("%s", (line, want) => {
  expect(linksIn(line).map((l) => ("url" in l ? l.url : `${l.file}|${l.line}|${l.col}`))).toEqual(want);
});
test("only where the link is", () => {
  expect(linkAt("a https://b.io c", 0)).toBeUndefined();
  expect(linkAt("a https://b.io c", 4)).toMatchObject({ from: 2, to: 14 });
});
