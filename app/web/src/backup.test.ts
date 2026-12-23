import { expect, test } from "vitest";
import { day, howMany, leftIn, nth, outcome, size, vaultName, when, type Plan, type Restored } from "./backup";

test("sizes, days and counts are written to be read", () => {
  expect([size(900), size(214_300), size(2_140_000)]).toEqual(["900 bytes", "214 KB", "2.1 MB"]);
  expect(day("2026-11-30T12:00:00Z")).toBe("30 Nov 2026");
  expect(howMany({ connections: 1, folders: 0 })).toBe("1 connection");
  expect(howMany({ connections: 12, folders: 3 })).toBe("12 connections in 3 folders");
  expect([vaultName(0), vaultName(1), vaultName(8)]).toEqual(["Vault", "Vault, 1 entry", "Vault, 8 entries"]);
});

test("the outcome names what changed under another name or over mine", () => {
  const r: Restored = { added: ["a"], kept: [], replaced: [], skipped: ["s"], same: [], commands: 0, keys: [], vault: "", entries: 0, problem: "", runbooks: 0, trouble: "" };
  expect(outcome(r)).toBe("");
  expect(outcome({ ...r, kept: ["db-restored"], replaced: ["gate"], same: ["x", "y"] })).toBe("1 kept beside yours: db-restored · 1 replaced: gate · 2 already here, unchanged");
});

test("a schedule and what it holds are said in words", () => {
  const p: Plan = { on: true, every: "week", day: 1, at: "09:00", skip: [], keep: 0, dir: "", next: "" };
  expect(when(p)).toBe("every Monday at 09:00");
  expect(when({ ...p, every: "day" })).toBe("every day at 09:00");
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 28].map(nth).join(" ")).toBe("the 1st the 2nd the 3rd the 4th the 11th the 12th the 13th the 21st the 22nd the 23rd the 28th");
  expect([leftIn([]), leftIn(["keys"]), leftIn(["keys", "vault"])]).toEqual(["your connections, SSH keys, vault, runbooks and settings", "your connections, vault, runbooks and settings", "your connections, runbooks and settings"]);
});
