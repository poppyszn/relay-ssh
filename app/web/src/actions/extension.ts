// What a tool's rows can do, as described in its extension file (see internal/ext). An extension only
// says which table belongs to it, how to take values from a row, and which command templates to run.
// Values from output are untrusted: each one fills a single shell argument, quoted, and is never read
// as part of the command.
import type { Source } from "../views/source";
import type { Table } from "../views/table";

export interface FieldDef { column: string | string[]; pattern?: string }
export interface ReaderDef { pattern: string; columns: string[]; groups?: number[] }
export interface TableDef { commands: string[]; reader?: ReaderDef | null; fields: Record<string, FieldDef> }
export interface ActionDef { name: string; why?: string; command: string; unless?: string }
export interface ExtensionDef { id: string; name: string; tables: TableDef[]; actions: ActionDef[] }

/** One action ready to run for a picked row. */
export interface ReadyAction { name: string; why: string; command: string }
/** A risky action waiting for the user's yes, with why and where it would run. */
export interface PendingAction extends ReadyAction { where: string; reason: string; strict: boolean; warn: boolean }
/** The actions for one row, and the row's first field (for labels). */
export interface RowActions { extension: string; subject: string; actions: ReadyAction[] }

let loaded: ExtensionDef[] = [];

/** Installs the extensions Relay ships with (built-ins from Go in the app; fixtures in tests). */
export function setExtensions(list: ExtensionDef[]) { loaded = Array.isArray(list) ? list : []; }
export function getExtensions() { return loaded; }

const norm = (s: string) => s.trim().replace(/\s+/g, " ");
const header = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** A command matches when it is the prefix or starts with it and a space (`docker ps -a`). */
export function commandMatches(command: string, prefixes: string[]): boolean {
  const c = norm(command);
  return prefixes.some((p) => { const q = norm(p); return !!q && (c === q || c.startsWith(q + " ")); });
}

const cache = new Map<string, RegExp | null>();
function compiled(pattern: string, flags = ""): RegExp | undefined {
  const key = `${flags}\0${pattern}`;
  if (!cache.has(key)) {
    try { cache.set(key, new RegExp(pattern, flags)); } catch { cache.set(key, null); }
  }
  return cache.get(key) ?? undefined;
}

const columnsOf = (f: FieldDef): string[] => (typeof f.column === "string" ? [f.column] : f.column);

/** The columns of a headerless table read by an extension's pattern, or nothing if its command doesn't match. */
export function extensionTable(command: string, lines: string[]): Table | undefined {
  for (const ext of loaded) for (const def of ext.tables) {
    const reader = def.reader;
    if (!reader || !commandMatches(command, def.commands)) continue;
    const re = compiled(reader.pattern, "d");
    if (!re) continue;
    const groups = reader.groups ?? reader.columns.map((_, i) => i + 1), rows: Table["rows"] = [];
    const widths = reader.columns.map((c) => c.length);
    for (let y = 0; y < lines.length; y++) {
      const line = lines[y];
      if (!line.trim()) continue;
      const m = re.exec(line);
      if (!m || m.index !== 0 || m[0].length !== line.length) continue; // not a row of this table
      const cells = groups.map((g, i) => {
        const span = (m as RegExpExecArray & { indices?: (number[] | undefined)[] }).indices?.[g];
        if (!span) return [0, 0] as [number, number];
        widths[i] = Math.max(widths[i], span[1] - span[0]);
        return [span[0], span[1]] as [number, number];
      });
      if (cells.every(([a, b]) => a === b)) continue;
      rows.push({ line: y, cells });
    }
    if (rows.length < 2) return undefined; // a single line stays the original text
    return {
      columns: reader.columns.map((name, i) => ({ name, start: 0, end: 0, width: widths[i], numeric: false })),
      rows, before: [], after: [], caps: false,
    };
  }
  return undefined;
}

interface Binding { ext: ExtensionDef; table: TableDef; cols: Record<string, number> }

/** Which extension and table describe this table output, if any, with each field's column mapped. */
export function matchTable(command: string, table: Table): Binding | undefined {
  const names = table.columns.map((c) => header(c.name));
  for (const ext of loaded) for (const def of ext.tables) {
    if (!commandMatches(command, def.commands)) continue;
    const cols: Record<string, number> = {};
    for (const [field, f] of Object.entries(def.fields)) {
      for (const want of columnsOf(f)) {
        const at = names.indexOf(header(want));
        if (at >= 0) { cols[field] = at; break; }
      }
    }
    if (Object.keys(cols).length) return { ext, table: def, cols };
  }
  return undefined;
}

function rawField(b: Binding, table: Table, lines: string[], row: number, name: string): string | undefined {
  const def = b.table.fields[name], col = b.cols[name];
  if (!def || col === undefined) return undefined;
  const r = table.rows[row];
  if (!r) return undefined;
  const [a, e] = r.cells[col];
  let value = e > a ? (lines[r.line] ?? "").slice(a, e).trim() : "";
  if (def.pattern) {
    const re = compiled(def.pattern);
    if (!re) return undefined;
    const m = re.exec(value);
    value = m?.[1]?.trim() ?? "";
  }
  return value || undefined;
}

/** A value as one shell argument, or nothing if it can't be passed safely. */
export function quoteValue(value: string): string | undefined {
  if (!value || /[\x00-\x1f\x7f\\]/.test(value) || value.startsWith("-")) return undefined;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Fills {field} blanks in a command template, quoting every value as one argument. */
export function renderTemplate(command: string, value: (field: string) => string | undefined): string | undefined {
  let failed = false;
  const out = command.replace(/\{([a-z][a-z0-9_]*)\}/g, (_, field: string) => {
    const raw = value(field), quoted = raw && quoteValue(raw);
    if (!quoted) { failed = true; return ""; }
    return quoted;
  });
  return failed ? undefined : out;
}

/** The actions a row offers, hidden when a value they need is missing or unsafe. */
export function actionsFor(command: string, table: Table, source: Pick<Source, "lines">, row: number): RowActions | undefined {
  const b = matchTable(command, table);
  if (!b) return undefined;
  const seen = new Map<string, string | undefined>();
  const value = (field: string) => {
    if (!seen.has(field)) seen.set(field, rawField(b, table, source.lines, row, field));
    return seen.get(field);
  };
  const actions: ReadyAction[] = [];
  for (const a of b.ext.actions) {
    if (a.unless && value(a.unless)) continue;
    const line = renderTemplate(a.command, value);
    if (line) actions.push({ name: a.name, why: a.why || a.name, command: line });
  }
  if (!actions.length) return undefined;
  const first = Object.keys(b.table.fields)[0];
  return { extension: b.ext.id, subject: (first && value(first)) || "", actions };
}
