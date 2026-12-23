import { describe, expect, it } from "vitest";
import { detect } from "../detect";
import { finish } from "../source";
import { looksReadable, parseRead } from "./read";
import { groupLines } from "./sections";
import { extractDiffFiles, extractSteps } from "./shapes";
import { extractTemplates } from "./templates";
import { scanTokens } from "./tokens";

describe("Reading engine: tokens", () => {
  it("extracts file:line, URLs, host:port, durations, sizes, versions and status words with exact offsets", () => {
    const line = "PASS src/app.ts:42:10 built v8.4.4 in 412ms (14.2 kB) at http://localhost:5173/api and 127.0.0.1:8080";
    const toks = scanTokens(line);
    const byKind = Object.fromEntries(toks.map((t) => [t.kind, t.text]));
    expect(byKind.ok).toBe("PASS");
    expect(byKind.file).toBe("src/app.ts:42:10");
    expect(byKind.version).toBe("v8.4.4");
    expect(byKind.duration).toBe("412ms");
    expect(byKind.size).toBe("14.2 kB");
    expect(byKind.url).toBe("http://localhost:5173/api");
    expect(byKind.addr).toBe("127.0.0.1:8080");
    for (const t of toks) expect(line.slice(t.start, t.end)).toBe(t.text);
  });
});

describe("Reading engine: templates", () => {
  it("clusters repeated lines from the same template into aligned columns", () => {
    const lines = [
      "dist/index.html         0.53 kB",
      "dist/assets/app.css    83.18 kB",
      "dist/assets/app.js    992.50 kB",
      "dist/assets/font.woff  38.91 kB",
    ];
    const tables = extractTemplates(lines);
    expect(tables).toHaveLength(1);
    expect(tables[0].rows).toHaveLength(4);
    expect(tables[0].rows[0].cells[0]).toBe("dist/index.html");
    expect(tables[0].rows[2].line).toBe(2);
  });
});

describe("Reading engine: stack traces", () => {
  it("attaches indented stack traces directly under their parent error line", () => {
    const raw = [
      "FAIL src/reid/reid.test.ts",
      "  at Object.<anonymous> (src/reid/reid.test.ts:14:5)",
      "  at runTest (node_modules/vitest/runner.js:88:12)",
      "PASS src/keys.test.ts",
    ];
    const grouped = groupLines(raw);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].tone).toBe("err");
    expect(grouped[0].trace).toEqual([1, 2]);
    expect(grouped[1].tone).toBe("ok");
  });
});

describe("Reading engine: long output", () => {
  const read = (lines: string[]) => { const g = parseRead(lines, "npm test", 1); for (;;) { const r = g.next(); if (r.done) return r.value!; } };
  it("keeps an error's details with it wherever it stands", () => {
    for (const at of [150, 198, 199, 200, 399]) {
      const lines = Array.from({ length: at }, (_, i) => (i ? `✓ case ${i}` : "✗ first"));
      lines.push("✗ the failing one", "    Expected: 1", "    Received: 2", "    at src/a.ts:10:2", ...Array.from({ length: 250 }, (_, i) => `✓ later ${i}`));
      const e = read(lines).errors.find((x) => x.text === "✗ the failing one")!;
      expect([at, e.index, e.trace, e.diff?.length]).toEqual([at, at, [at + 1, at + 2, at + 3], 2]);
    }
  });
});

describe("Reading engine: diffs", () => {
  const patch = (msg: string) => ["commit 1f2e", "", `    ${msg}`, "", "diff --git a/q.sql b/q.sql", "index 1a2b3c..4d5e6f 100644", "--- a/q.sql", "+++ b/q.sql", "@@ -1,3 +1,3 @@", " a", "--- old comment", "+++ new comment", " b"];
  it("counts by the hunk, keeps commit messages, and reads the same file twice", () => {
    const raw = [...patch("First"), "", ...patch("Second"), "\\ No newline at end of file", "commit 9a"];
    const files = extractDiffFiles(raw);
    expect(files.map((f) => [f.name, f.from, f.added, f.removed])).toEqual([["q.sql", 4, 1, 1], ["q.sql", 18, 1, 1]]);
    expect(files.map((f) => f.before.map((n) => n.text))).toEqual([["commit 1f2e", "    First"], ["commit 1f2e", "    Second"]]);
    expect(files[1].after).toEqual([{ line: raw.length - 1, text: "commit 9a" }]);
  });
  it("separates plain diffs, and keeps the note of a file without lines", () => {
    const two = ["--- a.txt", "+++ b.txt", "@@ -1 +1 @@", "-x", "+y", "--- c.txt", "+++ d.txt", "@@ -1 +1 @@", "-x", "+y"];
    expect(extractDiffFiles(two).map((f) => f.name)).toEqual(["b.txt", "d.txt"]);
    const moved = ["diff --git a/i.png b/i.png", "Binary files a/i.png and b/i.png differ", ...patch("x").slice(4)];
    expect(extractDiffFiles(moved)[0].before.map((n) => n.text)).toEqual(["Binary files a/i.png and b/i.png differ"]);
  });
  it("points at the right words of an indented step, and passes over a very long line quickly", () => {
    const [step] = extractSteps(groupLines(["  ✓ built in 412ms"]));
    for (const t of step.tokens!) expect(step.label.slice(t.start, t.end)).toBe(t.text);
    const at = performance.now();
    expect(scanTokens("a-".repeat(200_000))).toEqual([]);
    expect(performance.now() - at).toBeLessThan(50);
  });
});

describe("Reading engine: end-to-end classification", () => {
  it("reads test output from an unseen tool and lets exit code win over summary text", () => {
    const lines = [
      "✓ auth/login.spec (12ms)",
      "✓ auth/token.spec (8ms)",
      "✗ billing/charge.spec (45ms)",
      "  at chargeCard (billing/charge.ts:88:4)",
      "  Expected: 200",
      "  Received: 500",
      "2 passed, 1 failed in 65ms",
    ];
    expect(detect("my-custom-runner", lines, 0, 1)).toEqual({ kind: "read", sure: true });
    const doc = finish(parseRead(lines, "my-custom-runner", 1))!;
    expect(doc.shape).toBe("tests");
    expect(doc.headlineTone).toBe("err");
    expect(doc.headline).toContain("exit 1");
    expect(doc.errors).toHaveLength(1);
    expect(doc.errors[0].trace).toEqual([3, 4, 5]);
    expect(doc.parts).toEqual([
      { label: "passed", count: 2, tone: "ok" },
      { label: "failed", count: 1, tone: "err" },
    ]);

    // Exit code ALWAYS wins even when output claims 0 failed / passed
    const deceptive = [
      "✓ suite A (5ms)",
      "✓ suite B (6ms)",
      "2 passed, 0 failed in 11ms",
    ];
    const forced = finish(parseRead(deceptive, "custom", 2))!;
    expect(forced.headlineTone).toBe("err");
    expect(forced.headline).toContain("2");
  });

  it("reads running service output with listening address and ready time", () => {
    const lines = [
      "my-dev-server v2.4.0",
      "  ready in 148ms",
      "  Local:   http://localhost:5173/",
      "  Network: http://192.168.1.12:5173/",
    ];
    const doc = finish(parseRead(lines, "my-dev-server", 0))!;
    expect(doc.shape).toBe("service");
    expect(doc.headline).toBe("Running at http://localhost:5173/");
    expect(doc.addresses.map((a) => a.text)).toEqual(["http://localhost:5173/", "http://192.168.1.12:5173/"]);
  });

  it("reads build/install output and highlights lines changed since a previous run", () => {
    const prev = [
      "[1/3] Compiling core (120ms)",
      "[2/3] Bundling web (340ms)",
      "[3/3] Built in 460ms",
    ];
    const next = [
      "[1/3] Compiling core (120ms)",
      "[2/3] Bundling web (390ms)",
      "[3/3] Built in 510ms",
    ];
    const doc = finish(parseRead(next, "my-build", 0, prev))!;
    expect(doc.shape).toBe("build");
    expect(doc.changedCount).toBe(2);
    expect(doc.lines[0].changed).toBe(false);
    expect(doc.lines[1].changed).toBe(true);
  });

  it("leaves plain/unclear output untouched so original text stays", () => {
    expect(looksReadable(["hello world", "just a note", "nothing special"])).toBeUndefined();
    expect(looksReadable(["README.md", "Makefile", "go.mod", "app/"])).toBeUndefined();
    expect(looksReadable(["only one line"])).toBeUndefined();
  });
});
