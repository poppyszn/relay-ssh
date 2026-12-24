// The statements behind the tables of a Postgres tab, and what psql prints for them. No state.
// Values come back as one JSON array of text for each row, so a line break, a bar or an escape in a value can't be
// taken for anything else, and a number keeps all of its digits.
export interface Relation { schema: string; name: string; kind: "table" | "view" | "partitioned" | "foreign"; about: number }
export interface Field { name: string; type: string; key: number } // `key` is its place in the primary key, or -1
export const ops = { is: "is", not: "is not", has: "contains", more: ">", least: "≥", less: "<", most: "≤", none: "is empty", some: "is not empty" } as const;
export type Op = keyof typeof ops;
export interface Filter { column: string; op: Op; value: string }
export interface Look { filters: Filter[]; sort?: { column: string; down: boolean }; page: number }

export const PAGE = 50, LONG = 1000; // rows at a time, and characters of a value
const AS_ROWS = " \\g (format=unaligned tuples_only=on expanded=off)"; // for this statement only; psql 13 and newer

const plain = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
export const ident = (s: string) => `"${plain(s).replace(/"/g, '""')}"`;
export const literal = (s: string) => { const t = plain(s).replace(/'/g, "''"); return t.includes("\\") ? `E'${t.replace(/\\/g, "\\\\")}'` : `'${t}'`; };
const from = (r: { schema: string; name: string }) => `${ident(r.schema)}.${ident(r.name)}`;

/** The other databases here, and the tables and views of this one. */
export const listing = () => `SELECT to_json(ARRAY['database', datname, '', '', '']) FROM pg_database WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname, 'CONNECT') UNION ALL `
  + `SELECT * FROM (SELECT to_json(ARRAY['table', n.nspname, c.relname, c.relkind::text, c.reltuples::bigint::text]) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace `
  + `WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%' ORDER BY n.nspname <> 'public', n.nspname, c.relname LIMIT 2000) t${AS_ROWS}`;

export const fields = (r: Relation) => `SELECT to_json(ARRAY[a.attname, format_type(a.atttypid, a.atttypmod), coalesce(array_position(i.indkey::int2[], a.attnum), -1)::text]) FROM pg_attribute a `
  + `LEFT JOIN pg_index i ON i.indrelid = a.attrelid AND i.indisprimary WHERE a.attrelid = ${literal(from(r))}::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum${AS_ROWS}`;

const SHORT = /^(smallint|integer|bigint|real|double precision|numeric|boolean|date|time|interval|uuid|inet|cidr|macaddr|oid|money|character(?: varying)?\(\d{1,3}\)|name|bit)(?!.*\[\])/;
const value = (f: Field) => (SHORT.test(f.type) ? `${ident(f.name)}::text` : `left(${ident(f.name)}::text, ${LONG})`);

function where(f: Filter): string {
  const c = ident(f.column), v = literal(f.value);
  switch (f.op) {
    case "is": return `${c} = ${v}`;
    case "not": return `${c} IS DISTINCT FROM ${v}`;
    case "has": return `${c}::text ILIKE ${literal(`%${f.value.replace(/[\\%_]/g, "\\$&")}%`)}`;
    case "more": return `${c} > ${v}`;
    case "least": return `${c} >= ${v}`;
    case "less": return `${c} < ${v}`;
    case "most": return `${c} <= ${v}`;
    case "none": return `${c} IS NULL`;
    case "some": return `${c} IS NOT NULL`;
  }
}

/** One page of a table. One row more than a page says whether there is another. */
export function rows(r: Relation, all: Field[], look: Look): string {
  const keys = all.filter((f) => f.key >= 0).sort((a, b) => a.key - b.key).map((f) => f.name), s = look.sort;
  const order = [...(s ? [`${ident(s.column)}${s.down ? " DESC" : ""}`] : []), ...keys.filter((k) => k !== s?.column).map(ident)];
  // JSON escapes the control characters below a space, but not these, and a terminal would act on them.
  return `SELECT regexp_replace(to_json(ARRAY[${all.map(value).join(", ")}])::text, ${literal("[\\u007f-\\u009f]")}, '?', 'g') FROM ${from(r)}`
    + (look.filters.length ? ` WHERE ${look.filters.map(where).join(" AND ")}` : "") + (order.length ? ` ORDER BY ${order.join(", ")}` : "")
    + ` LIMIT ${PAGE + 1}${look.page ? ` OFFSET ${look.page * PAGE}` : ""}${AS_ROWS}`;
}

/** psql's own command for another database; undefined for a name it would read as something else. */
export const connect = (database: string) => (/[=\x00-\x1f\x7f\\]|:\/\//.test(database) ? undefined : `\\connect ${ident(database)}`);

/** What a query needs to be run as it was typed. */
export const query = (text: string) => { const t = text.trim(); return !t || t.startsWith("\\") || /;$|\\g\w*(\s.*)?$/.test(t) ? t : `${t};`; };

/** Lines that begin as a row and can't be read as one. Nothing is left out without a word. */
export const broken = (lines: string[]) => lines.filter((l) => l[0] === "[").length - read(lines).length;

/** Rows as psql printed them. Notices and timings in between are left out. */
export function read(lines: string[]): (string | null)[][] {
  const out: (string | null)[][] = [];
  for (const l of lines) {
    if (l[0] !== "[") continue;
    try { const r: unknown = JSON.parse(l); if (Array.isArray(r) && r.every((v) => v === null || typeof v === "string")) out.push(r); } catch { /* not a row */ }
  }
  return out;
}
const KINDS: Record<string, Relation["kind"]> = { r: "table", p: "partitioned", v: "view", m: "view", f: "foreign" };
export function readListing(lines: string[]): { databases: string[]; tables: Relation[] } {
  const all = read(lines);
  return {
    databases: all.filter((r) => r[0] === "database").map((r) => r[1]!).sort((a, b) => a.localeCompare(b)),
    tables: all.filter((r) => r[0] === "table").map((r) => ({ schema: r[1]!, name: r[2]!, kind: KINDS[r[3]!] ?? "table", about: Number(r[4]) })),
  };
}
export const readFields = (lines: string[]): Field[] => read(lines).map((r) => ({ name: r[0]!, type: r[1]!, key: Number(r[2]) }));
/** What the database said was wrong. */
export const wrong = (lines: string[]) => lines.map((l) => /^(?:ERROR|FATAL|\\connect: .*|psql: error): *(.*)/.exec(l)).find(Boolean)?.[1] || lines.find((l) => /error|invalid/i.test(l));
