import { Terminal } from "@xterm/headless";
import { expect, test } from "vitest";
import { Reader } from "./reader";
import { Recorder } from "./recorder";

async function running(cols = 60, rows = 8, scrollback = 50_000) {
  const term = new Terminal({ cols, rows, scrollback, allowProposedApi: true }), none = () => {};
  const rec = new Recorder(term as never, { prompt: none, ready: none, started: none, piece: none, finished: none, cleared: none, wiped: none, busy: none });
  const write = (s: string) => new Promise<void>((r) => term.write(s, r));
  await write("\x1b]133;D;0\x07\x1b]133;A;;~;me@mac\x07\x1b]133;B\x07x\r\n\x1b]133;C;x\x07");
  const reader = new Reader(term as never, rec);
  return { term, reader, write, all: () => { while (reader.read(1000)); return reader.counts; } };
}
const texts = (r: Reader, command = "make", log = false) => r.facts(command, log).map((f) => f.text);

test("each line is counted once, and only when it is complete", async () => {
  const t = await running();
  await t.write("✓ a\r\n✓ b\r\n✗ c\r\nWARN");
  expect(t.all()).toEqual({ ok: 2, err: 1, warn: 0, skip: 0 });
  await t.write("ING: old\r\n✓ d\r\n");
  t.all();
  expect(t.all()).toEqual({ ok: 3, err: 1, warn: 1, skip: 0 });
  expect(texts(t.reader)).toEqual(["1 error", "1 warning", "3 ok"]);
  expect(texts(t.reader, "npm test")).toEqual(["1 failure", "1 warning", "3 passed"]);
  expect(texts(t.reader, "docker logs x", true)).toEqual(["1 error", "1 warning"]);
});

test("a line that is written over counts as what it says now", async () => {
  const t = await running();
  await t.write("✗ a\r\n✓ b\r\nx\r\n");
  t.all();
  await t.write("\x1b[3A\x1b[2K✓ a\r\n\x1b[2B");
  expect(t.all()).toMatchObject({ ok: 2, err: 0 });
  expect(t.reader.nextError()).toBeUndefined();
});

test("a wrapped line is one line, and a new width doesn't count again", async () => {
  const t = await running(20);
  await t.write(`ERROR: ${"x".repeat(50)} ERROR: y\r\nERROR: z\r\n`);
  expect(t.all().err).toBe(2);
  t.term.resize(50, 8);
  await t.write("ERROR: w\r\n");
  t.all();
  await t.write("ERROR: v\r\n");
  expect(t.all().err).toBeGreaterThanOrEqual(3);
  expect(t.all().err).toBeLessThanOrEqual(4);
});

test("the errors are found again, in turn, after more was printed", async () => {
  const t = await running();
  await t.write("a\r\nERROR: one\r\nb\r\nERROR: two\r\n" + "c\r\n".repeat(40));
  t.all();
  const at = () => t.term.buffer.normal.getLine(t.reader.nextError()!)!.translateToString(true);
  expect([at(), at(), at()]).toEqual(["ERROR: one", "ERROR: two", "ERROR: one"]);
});

test("what left the terminal unread is said to be missing", async () => {
  const t = await running(60, 8, 50);
  await t.write("ERROR: a\r\n".repeat(500));
  expect(t.all().err).toBeLessThan(80);
  expect(texts(t.reader)[0]).toMatch(/^\d+\+ errors$/);
});

test("progress and an address, but no dates", async () => {
  const t = await running();
  await t.write("on 12/24 we met\r\n[1/40] a\r\n");
  t.all(); expect(texts(t.reader)).toEqual([]);
  await t.write("[2/40] b\r\n[3/40] c\r\n  Local: http://localhost:5173/\r\n");
  t.all(); expect(texts(t.reader)).toEqual(["at http://localhost:5173/", "3 of 40"]);
});

test("a long flood is read in parts", async () => {
  const t = await running();
  await t.write("ERROR: a\r\n".repeat(20_000));
  expect(t.reader.read(0)).toBe(true);
  expect(t.all().err).toBe(20_000);
});
