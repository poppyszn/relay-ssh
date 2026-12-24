import { expect, test } from "vitest";
import { day, howMany, outcome, size, vaultName, type Restored } from "./backup";

test("sizes, days and counts are written to be read", () => {
  expect([size(900), size(214_300), size(2_140_000)]).toEqual(["900 bytes", "214 KB", "2.1 MB"]);
  expect(day("2026-11-30T12:00:00Z")).toBe("30 Nov 2026");
  expect(howMany({ connections: 1, folders: 0 })).toBe("1 connection");
  expect(howMany({ connections: 12, folders: 3 })).toBe("12 connections in 3 folders");
  expect([vaultName(0), vaultName(1), vaultName(8)]).toEqual(["Vault", "Vault, 1 entry", "Vault, 8 entries"]);
});

test("the outcome names what changed under another name or over mine", () => {
  const r: Restored = { added: ["a"], kept: [], replaced: [], skipped: ["s"], same: [], commands: 0, keys: [], vault: "", entries: 0, problem: "" };
  expect(outcome(r)).toBe("");
  expect(outcome({ ...r, kept: ["db-restored"], replaced: ["gate"], same: ["x", "y"] })).toBe("1 kept beside yours: db-restored · 1 replaced: gate · 2 already here, unchanged");
});
