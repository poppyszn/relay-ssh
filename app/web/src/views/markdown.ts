// Reads Markdown into a flat list of blocks. `marked` does the parsing; nothing here ever becomes HTML, so a
// document can't add elements, run anything or load a picture.
import { lexer, type Token, type Tokens } from "marked";

/** A run of text with one look. `href` is where a link goes. */
export interface Bit { text: string; css: string; href?: string }
export interface Block {
  kind: "heading" | "text" | "code" | "table" | "tr" | "rule" | "meta";
  from: number; to: number; // the printed lines it came from
  level: number; // of a heading
  indent: number; // how many lists it is in
  quote: number; // how many quotes it is in
  mark: string; // a list item's bullet or number, on its first block only
  bits: Bit[];
  text: string; // code, or everything readable
  lang: string;
  cells: Bit[][]; // a table's headings, or a row
  align: (string | null)[];
}
export interface Doc { blocks: Block[]; /** The last block under a heading, or the block itself. */ last: number[] }

const MAX = 300_000; // characters; it is drawn whole
const TAGS = new Set("a abbr b big blockquote br center code dd del details div dl dt em font h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p picture pre q s samp small source span strike strong sub summary sup table tbody td tfoot th thead tr tt u ul var video".split(" "));
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", copy: "©", reg: "®", trade: "™", rarr: "→", larr: "←", bull: "•", middot: "·", times: "×" };
const plain = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, dec, hex, name) => {
  const n = dec ? +dec : hex ? parseInt(hex, 16) : 0;
  return n ? (n > 31 && n < 0x110000 ? String.fromCodePoint(n) : all) : Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : all;
});
/** HTML as its text. A tag that isn't HTML, such as <file>, is something the writer meant to be read. */
const untag = (s: string) => s.replace(/<!--[\s\S]*?(-->|$)/g, "").replace(/<\/?([a-z][\w-]*)\b[^>]*>/gi, (all, name) => {
  const t = name.toLowerCase();
  return t === "br" ? "\n" : t === "img" ? (/\balt\s*=\s*["']([^"']*)["']/i.exec(all)?.[1] ?? "") : TAGS.has(t) ? "" : all;
});

function bits(tokens: Token[] = [], css = "", href?: string, out: Bit[] = []): Bit[] {
  const put = (text: string, look = css) => { if (text) out.push({ text, css: look, href }); };
  for (const t of tokens as Tokens.Generic[]) {
    if (t.type === "checkbox") continue;
    if (t.type === "strong" || t.type === "em" || t.type === "del") bits(t.tokens, `${css} ${t.type}`.trim(), href, out);
    else if (t.type === "link") bits(t.tokens, css, plain(t.href), out);
    else if (t.type === "image") put(plain(t.text) || "image", `${css} image`.trim());
    else if (t.type === "codespan") put(t.text, `${css} tick`.trim());
    else if (t.type === "br") put("\n");
    else if (t.type === "html") put(untag(t.raw));
    else if (t.tokens?.length) bits(t.tokens, css, href, out);
    else put(t.type === "escape" ? t.text : plain(t.text ?? t.raw).replace(/\n/g, " "));
  }
  return out;
}
const said = (b: Bit[]) => b.map((x) => x.text).join("");
const newlines = (s: string) => { let n = 0; for (let i = s.indexOf("\n"); i >= 0; i = s.indexOf("\n", i + 1)) n++; return n; };

/** `breaks` keeps the line breaks inside a paragraph, as an assistant means them. */
export function markdown(lines: string[], breaks = false): Doc | undefined {
  if (lines.reduce((n, l) => n + l.length + 1, 0) > MAX) return;
  const blocks: Block[] = [];
  let mark = "";
  const add = (kind: Block["kind"], from: number, raw: string, indent: number, quote: number, more: Partial<Block> = {}) => {
    const b: Block = { kind, from, to: from + newlines(raw.trimEnd()), level: 0, indent, quote, mark, bits: [], text: "", lang: "", cells: [], align: [], ...more };
    if (!b.text) b.text = said(b.bits);
    blocks.push(b);
    mark = "";
  };

  function walk(tokens: Token[], line: number, indent: number, quote: number) {
    for (const t of tokens as Tokens.Generic[]) {
      if (t.type === "heading") add("heading", line, t.raw, indent, quote, { level: t.depth, bits: bits(t.tokens) });
      else if (t.type === "code") add("code", line, t.raw, indent, quote, { text: t.text, lang: (t.lang ?? "").split(/[\s{]/)[0] });
      else if (t.type === "hr") add("rule", line, t.raw, indent, quote);
      else if (t.type === "blockquote") walk(t.tokens!, line, indent, quote + 1);
      else if (t.type === "list") {
        let at = line, n = +(t.start || 1);
        for (const item of t.items as Tokens.ListItem[]) {
          mark = item.task ? (item.checked ? "☑" : "☐") : t.ordered ? `${n++}.` : "•";
          walk(item.tokens, at, indent + 1, quote);
          if (mark) add("text", at, item.raw, indent + 1, quote); // an empty item
          at += newlines(item.raw);
        }
      } else if (t.type === "table") {
        const cells = (row: Tokens.TableCell[]) => { const c = row.map((x) => bits(x.tokens)); return { cells: c, text: c.map(said).join(" ") }; };
        add("table", line, "x\nx", indent, quote, { ...cells(t.header), align: t.align });
        (t.rows as Tokens.TableCell[][]).forEach((r, i) => add("tr", line + 2 + i, "", indent, quote, { ...cells(r), align: t.align }));
      } else if (t.type === "html") {
        const text = plain(untag(t.raw)).replace(/^[ \t]+/gm, "").replace(/\n{2,}/g, "\n").trim(), h = /^\s*<h([1-6])\b[^>]*>[^\n]*<\/h\1>\s*$/i.exec(t.raw);
        if (text) add(h ? "heading" : "text", line, t.raw, indent, quote, { level: h ? +h[1] : 0, bits: [{ text, css: "" }] });
      } else if (t.type === "paragraph" || t.type === "text") {
        const b = bits(t.tokens ?? [t as Token]);
        if (said(b).trim()) add("text", line, t.raw, indent, quote, { bits: b });
      }
      line += newlines(t.raw);
    }
  }

  let start = 0;
  if (lines[0] === "---") { // settings at the top, as skills and static sites have
    const end = lines.slice(0, 200).indexOf("---", 1);
    if (end > 1 && /^[\w-]+:/.test(lines[1])) { start = end + 1; add("meta", 0, "", 0, 0, { to: end, text: lines.slice(1, end).join("\n") }); }
  }
  walk(lexer(lines.slice(start).join("\n"), { gfm: true, breaks }), start, 0, 0);
  if (!blocks.length) return;

  const last = blocks.map((_, i) => i), open: number[] = [];
  const shut = (level: number, end: number) => { while (open.length && blocks[open.at(-1)!].level >= level) last[open.pop()!] = end; };
  blocks.forEach((b, i) => { if (b.kind === "heading" && !b.indent && !b.quote) { shut(b.level, i - 1); open.push(i); } });
  shut(0, blocks.length - 1);
  return { blocks, last };
}

/** The name a heading gets in links such as #how-to-work. */
export const anchor = (s: string) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

/** Only these leave Relay, for the browser or the mail program. */
export const outside = (href: string) => /^(https?:\/\/|mailto:)/i.test(href);
