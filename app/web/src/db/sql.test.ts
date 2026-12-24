import { expect, test } from "vitest";
import { broken, connect, fields, ident, listing, literal, query, read, readListing, rows, wrong, type Field, type Relation } from "./sql";

const orders: Relation = { schema: "public", name: "orders", kind: "table", about: 1240 };
const cols: Field[] = [{ name: "id", type: "bigint", key: 0 }, { name: "state", type: "character varying(20)", key: -1 }, { name: "notes", type: "text", key: -1 }, { name: "tags", type: "integer[]", key: -1 }];

test("names and values can't end their quotes", () => {
  expect(ident('a"b; DROP TABLE x')).toBe('"a""b; DROP TABLE x"');
  expect(literal("it's")).toBe("'it''s'");
  expect(literal("\\' OR 1=1 --")).toBe("E'\\\\'' OR 1=1 --'"); // the same whatever standard_conforming_strings is
  expect(ident("a\n\x1b[31m\u009b")).toBe('"a  [31m "');
});

test("a page of a table", () => {
  expect(rows(orders, cols, { filters: [], page: 0 })).toBe('SELECT regexp_replace(to_json(ARRAY["id"::text, "state"::text, left("notes"::text, 1000), left("tags"::text, 1000)])::text, E\'[\\\\u007f-\\\\u009f]\', \'?\', \'g\') FROM "public"."orders" ORDER BY "id" LIMIT 51 \\g (format=unaligned tuples_only=on expanded=off)');
  const q = rows(orders, cols, { filters: [{ column: "state", op: "is", value: "paid" }, { column: "notes", op: "has", value: "50%_a" }, { column: "tags", op: "none", value: "" }], sort: { column: "state", down: true }, page: 2 });
  expect(q).toContain(`WHERE "state" = 'paid' AND "notes"::text ILIKE E'%50\\\\%\\\\_a%' AND "tags" IS NULL ORDER BY "state" DESC, "id" LIMIT 51 OFFSET 100`);
  for (const s of [q, listing(), fields(orders)]) expect(s).not.toMatch(/\n/);
});

test("another database, by a name psql takes as a name", () => {
  expect(connect("shop")).toBe('\\connect "shop"');
  expect([connect("a=b"), connect("postgres://x"), connect("a\nb")]).toEqual([undefined, undefined, undefined]);
});

test("a query is run as it was typed", () => {
  expect([query(" select 1 "), query("select 1;"), query("\\d orders"), query("select 1 \\gx"), query("")]).toEqual(["select 1;", "select 1;", "\\d orders", "select 1 \\gx", ""]);
});

test("rows are read back whole", () => {
  expect(read(['["9007199254740993","a\\nb | c",null,""]', "NOTICE:  x", "[1,2]", "[broken", "Time: 1 ms"])).toEqual([["9007199254740993", "a\nb | c", null, ""]]);
  expect(broken(['["a"]', "[broken", "NOTICE"])).toBe(1);
  expect(readListing(['["database","shop","","",""]', '["database","app","","",""]', '["table","public","orders","r","1240"]', '["table","s","v","m","-1"]'])).toEqual({ databases: ["app", "shop"], tables: [orders, { schema: "s", name: "v", kind: "view", about: -1 }] });
  expect(wrong(["ERROR:  relation \"x\" does not exist", "LINE 1: …"])).toBe('relation "x" does not exist');
});
