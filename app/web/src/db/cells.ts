// Rows from the database in the shape the table view draws. What was asked for is kept beside what is shown.
import type { Seg } from "../views/source";
import type { Table } from "../views/table";
import { LONG, type Field } from "./sql";

const NUMBER = /^(smallint|integer|bigint|real|double|numeric|money|oid)/;
export class Cells {
  lines: string[];
  constructor(rows: (string | null)[][]) { this.lines = rows.map((r) => r.map((v) => v ?? "").join("\t")); }
  /** One line for a cell, whatever is in it; nothing at all is said in words. */
  segs(line: number, start: number, end: number): Seg[] {
    const text = this.lines[line].slice(start, end);
    return [{ text: text.replace(/\r?\n/g, " ↵ ").replace(/\t/g, " ") + (end - start >= LONG ? "…" : ""), css: "" }];
  }
}
export function cells(fields: Field[], rows: (string | null)[][]): { table: Table; source: Cells; empty: (row: number, col: number) => boolean } {
  const table: Table = {
    caps: false, before: [], after: [],
    columns: fields.map((f, c) => ({ name: f.name, start: 0, end: 0, numeric: NUMBER.test(f.type) && !f.type.endsWith("[]"), width: rows.reduce((w, r) => Math.max(w, r[c] === null ? 4 : r[c]?.length ?? 0), f.name.length + 2) })),
    rows: rows.map((r, line) => { let at = 0; return { line, cells: r.map((v): [number, number] => { const a = at, b = a + (v?.length ?? 0); at = b + 1; return [a, b]; }) }; }),
  };
  return { table, source: new Cells(rows), empty: (row, col) => rows[row]?.[col] === null };
}
