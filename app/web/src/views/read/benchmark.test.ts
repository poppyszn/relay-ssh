// Evaluation benchmark across 29 diverse real & unseen CLI outputs (21 structured + 8 plain-text negatives).
// Measures how well the deterministic reading engine classifies unseen tools without AI,
// and verifies 0 false positives on plain text.
import { describe, expect, it } from "vitest";
import { finish } from "../source";
import { looksReadable, parseRead, type ReadShape, type ScreenMotion } from "./read";

interface Case {
  name: string;
  cmd: string;
  exit?: number;
  motion?: ScreenMotion;
  want: ReadShape | undefined;
  out: string;
}

const CORPUS: Case[] = [
  // --- Test runners (6) ---
  {
    name: "vitest passing",
    cmd: "npx vitest run",
    want: "tests",
    out: ` ✓ src/keys.test.ts (3 tests) 2ms\n ✓ src/format.test.ts (2 tests) 2ms\n ✓ src/reid/reid.test.ts (5 tests) 8ms\n Test Files  3 passed (3)\n      Tests  10 passed (10)\n   Duration  412ms`,
  },
  {
    name: "go test failing",
    cmd: "go test ./...",
    exit: 1,
    want: "tests",
    out: `ok  \tgithub.com/acme/app/config\t0.012s\n--- FAIL: TestParse (0.01s)\n\tparser_test.go:42: want 3, got 2\nFAIL\tgithub.com/acme/app/parser\t0.045s\nFAIL`,
  },
  {
    name: "pytest mixed",
    cmd: "pytest",
    exit: 1,
    want: "tests",
    out: `tests/test_auth.py::test_login PASSED\ntests/test_auth.py::test_logout PASSED\ntests/test_pay.py::test_charge FAILED\n  File "tests/test_pay.py", line 18, in test_charge\n  AssertionError: assert 500 == 200\n2 passed, 1 failed in 0.42s`,
  },
  {
    name: "cargo test",
    cmd: "cargo test",
    want: "tests",
    out: `running 3 tests\ntest parser::tests::basic ... ok\ntest parser::tests::empty ... ok\ntest parser::tests::nested ... ignored\ntest result: ok. 2 passed; 0 failed; 1 ignored; finished in 0.04s`,
  },
  {
    name: "jest failing with assertion diff",
    cmd: "jest",
    exit: 1,
    want: "tests",
    out: `PASS src/math.test.js\nFAIL src/cart.test.js\n  Expected: 42\n  Received: 41\n  at Object.<anonymous> (src/cart.test.js:12:5)\nTests: 1 failed, 4 passed, 5 total`,
  },
  {
    name: "unseen custom test runner",
    cmd: "zig-check --all",
    want: "tests",
    out: `✔ suite/lexer (4ms)\n✔ suite/parser (11ms)\n✔ suite/codegen (29ms)\n✔ suite/linker (18ms)\n4 passed, 0 failed in 62ms`,
  },

  // --- Builds & installs (5) ---
  {
    name: "vite build",
    cmd: "npm run build",
    want: "build",
    out: `vite v8.4.4 building for production...\n✓ 262 modules transformed.\ndist/index.html         0.53 kB\ndist/assets/index.css  83.18 kB\ndist/assets/index.js  992.50 kB\n✓ built in 694ms`,
  },
  {
    name: "cargo build",
    cmd: "cargo build --release",
    want: "build",
    out: `   Compiling serde v1.0.210\n   Compiling tokio v1.40.0\n   Compiling relay-core v0.4.0\n    Finished release [optimized] target(s) in 14.2s`,
  },
  {
    name: "docker build",
    cmd: "docker build .",
    want: "build",
    out: `[1/4] FROM node:22-alpine (1.2s)\n[2/4] COPY package.json . (0.1s)\n[3/4] RUN npm ci (8.4s)\n[4/4] RUN npm run build (3.1s)`,
  },
  {
    name: "unseen installer with steps",
    cmd: "pkgx install",
    want: "build",
    out: `Fetching registry metadata (180ms)\nResolving 14 packages (42ms)\nDownloading 14.2 MB (1.1s)\nInstalling binaries (310ms)\nFinished in 1.6s`,
  },
  {
    name: "unseen progress-rewrite tool (screen motion)",
    cmd: "sync-assets",
    motion: { rewrites: 12, duration: 2400, lines: 4 },
    want: "build",
    out: `Uploading assets...\n[1/2] images (1.2s)\n[2/2] fonts (0.8s)\nDone`,
  },

  // --- Services / running apps (3) ---
  {
    name: "vite dev server",
    cmd: "npm run dev",
    want: "service",
    out: `VITE v8.4.4  ready in 148ms\n  ➜  Local:   http://localhost:5173/\n  ➜  Network: http://192.168.1.5:5173/`,
  },
  {
    name: "uvicorn / fastapi",
    cmd: "uvicorn main:app",
    want: "service",
    out: `INFO:     Started server process [4821]\nINFO:     Uvicorn running on http://127.0.0.1:8000\nINFO:     Application startup complete.`,
  },
  {
    name: "unseen steady-state server (screen motion)",
    cmd: "my-proxy",
    motion: { rewrites: 0, duration: 5000, lines: 3 },
    want: "service",
    out: `my-proxy v1.2.0\nbound 0.0.0.0:9090\nworkers: 4`,
  },

  // --- Unified diffs (2) ---
  {
    name: "git diff multi-file",
    cmd: "git diff",
    want: "diff",
    out: `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n const c = 4;\ndiff --git a/src/b.ts b/src/b.ts\n--- a/src/b.ts\n+++ b/src/b.ts\n@@ -5,2 +5,3 @@\n export const ok = true;\n+export const extra = 1;`,
  },
  {
    name: "diff -u",
    cmd: "diff -u old.txt new.txt",
    want: "diff",
    out: `--- old.txt\n+++ new.txt\n@@ -1,2 +1,2 @@\n-hello\n+world\n same`,
  },

  // --- Key-value / inspect (3) ---
  {
    name: "curl -I HTTP headers",
    cmd: "curl -sI https://example.com",
    want: "kv",
    out: `HTTP/2 200\ncontent-type: text/html; charset=UTF-8\ncontent-length: 1256\ncache-control: max-age=604800\nserver: ECS\nstrict-transport-security: max-age=31536000`,
  },
  {
    name: "systemctl status",
    cmd: "systemctl status nginx",
    want: "kv",
    out: `● nginx.service - A high performance web server\n   Loaded: loaded (/lib/systemd/system/nginx.service; enabled)\n   Active: active (running) since Mon 2026-12-21 10:00:00 UTC\n     Docs: man:nginx(8)\n Main PID: 1024 (nginx)\n    Tasks: 5 (limit: 4915)\n   Memory: 12.4M`,
  },
  {
    name: "unseen tool info block",
    cmd: "relay-ctl info",
    want: "kv",
    out: `Version: v2.1.0\nEndpoint: https://api.internal:8443\nRegion: eu-west-1\nStatus: healthy\nUptime: 14h`,
  },

  // --- Structured compiler/linter errors (2) ---
  {
    name: "tsc errors",
    cmd: "npx tsc --noEmit",
    exit: 2,
    want: "structured",
    out: `src/app.ts:14:5 - error TS2322: Type 'string' is not assignable to type 'number'.\nsrc/util.ts:88:12 - error TS2304: Cannot find name 'foo'.\nFound 2 errors in 2 files.`,
  },
  {
    name: "rust compiler errors",
    cmd: "cargo check",
    exit: 101,
    want: "structured",
    out: `error[E0308]: mismatched types\n  --> src/main.rs:24:9\nwarning: unused variable: x\n  --> src/lib.rs:11:9\nerror: could not compile \`demo\``,
  },

  // --- Negative / plain text fixtures that MUST stay original (8) ---
  { name: "ls", cmd: "ls", want: undefined, out: `docs      internal  Makefile\nREADME    app       scripts` },
  { name: "ls -la", cmd: "ls -la", want: undefined, out: `total 16\ndrwxr-xr-x  5 me  staff   160 Dec 16 22:14 app\n-rw-r--r--  1 me  staff  1204 Dec 16 22:14 Makefile` },
  { name: "git status", cmd: "git status", want: undefined, out: `On branch main\nYour branch is up to date with 'origin/main'.\n\nnothing to commit, working tree clean` },
  { name: "git log --oneline", cmd: "git log --oneline", want: undefined, out: `8777bea feat: the new window\n8d2bd42 feat: terminal sessions\nce0aee7 feat: prototype` },
  { name: "cat poem.txt", cmd: "cat poem.txt", want: undefined, out: `The fog comes\non little cat feet.\n\nIt sits looking\nover harbor and city` },
  { name: "cat main.go", cmd: "cat main.go", want: undefined, out: `package main\n\nfunc main() {\n\tprintln(1)\n}` },
  { name: "ping", cmd: "ping -c 3 host", want: undefined, out: `PING host (10.0.0.1): 56 data bytes\n64 bytes from 10.0.0.1: icmp_seq=0 ttl=64 time=1.2 ms\n64 bytes from 10.0.0.1: icmp_seq=1 ttl=64 time=1.1 ms` },
  { name: "wc -l", cmd: "wc -l *", want: undefined, out: `     12 a\n    120 b\n    132 total` },
];

describe("Reading engine: unseen-tool benchmark", () => {
  it("classifies 21 real & unseen tools accurately with 0 false positives on plain text", () => {
    let hits = 0;
    const misses: string[] = [];
    for (const c of CORPUS) {
      const lines = c.out.split("\n");
      const got = looksReadable(lines, c.exit ?? 0, c.motion)?.shape;
      if (got === c.want) {
        hits++;
        if (got) {
          const doc = finish(parseRead(lines, c.cmd, c.exit ?? 0, undefined, c.motion));
          expect(doc, `parseRead(${c.name})`).toBeTruthy();
          expect(doc!.shape).toBe(c.want);
        }
      } else {
        misses.push(`${c.name}: got ${String(got)}, want ${String(c.want)}`);
      }
    }
    expect(misses).toEqual([]);
    expect(hits / CORPUS.length).toBeGreaterThanOrEqual(0.95);
  });

  it("extracts assertion diffs for failing tests and steps for builds", () => {
    const jest = CORPUS.find((c) => c.name === "jest failing with assertion diff")!;
    const jdoc = finish(parseRead(jest.out.split("\n"), jest.cmd, 1))!;
    expect(jdoc.errors[0].diff?.length).toBe(2);

    const docker = CORPUS.find((c) => c.name === "docker build")!;
    const ddoc = finish(parseRead(docker.out.split("\n"), docker.cmd, 0))!;
    expect(ddoc.steps).toHaveLength(4);
    expect(ddoc.steps[2].duration).toBe("8.4s");
  });
});
