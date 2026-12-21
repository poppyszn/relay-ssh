// Turns rows of a terminal buffer into plain text plus colour runs, with wrapped rows joined.
import type { IBufferCell, Terminal } from "@xterm/xterm";

/** `runs` is flat: start, end, style, start, end, style… where style indexes STYLES. */
export interface Piece { text: string; runs: number[]; lines: number }

export const STYLES: string[] = [""];
const styleIds = new Map<string, number>([["", 0]]);
const styleOf = (c: IBufferCell) => {
  const css = cssOf(c);
  let id = styleIds.get(css);
  if (id === undefined) { id = STYLES.push(css) - 1; styleIds.set(css, id); }
  return id;
};

const palette = (n: number) => {
  if (n < 16) return `var(--ansi-${n})`; // the theme decides, also for output already on the page
  if (n > 231) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})`; }
  const l = (v: number) => (v ? 55 + v * 40 : 0);
  n -= 16;
  return `rgb(${l(Math.floor(n / 36))},${l(Math.floor(n / 6) % 6)},${l(n % 6)})`;
};
const hex = (n: number) => "#" + n.toString(16).padStart(6, "0");

function cssOf(c: IBufferCell): string {
  if (c.isAttributeDefault()) return "";
  let fg = c.isFgRGB() ? hex(c.getFgColor()) : c.isFgPalette() ? palette(c.getFgColor()) : "";
  let bg = c.isBgRGB() ? hex(c.getBgColor()) : c.isBgPalette() ? palette(c.getBgColor()) : "";
  if (c.isInverse()) [fg, bg] = [bg || "var(--bg)", fg || "var(--body)"];
  let css = "";
  if (fg) css += `color:${fg};`;
  if (bg) css += `background:${bg};`;
  if (c.isBold()) css += "font-weight:700;";
  if (c.isDim()) css += "opacity:.6;";
  if (c.isItalic()) css += "font-style:italic;";
  if (c.isInvisible()) css += "visibility:hidden;";
  const deco = (c.isUnderline() ? "underline " : "") + (c.isStrikethrough() ? "line-through" : "");
  if (deco) css += `text-decoration:${deco};`;
  return css;
}

const PIECE_LINES = 200;
const SLICE_MS = 8;

/** Reads rows [from, end) in pieces. Short ranges finish synchronously (returns undefined); long ones yield between slices. */
export function harvest(term: Terminal, from: number, end: number, emit: (p: Piece) => void, atOnce = false): Promise<void> | undefined {
  const buf = term.buffer.active;
  const cell = buf.getNullCell();
  let y = from, parts: string[] = [], at = 0, runs: number[] = [], lines = 0;
  const add = (t: string) => { parts.push(t); at += t.length; };
  const flush = () => {
    if (!lines) return;
    emit({ text: parts.join(""), runs, lines });
    parts = []; at = 0; runs = []; lines = 0;
  };
  const slice = () => {
    const stop = atOnce ? Infinity : performance.now() + SLICE_MS;
    while (y < end) {
      if (lines) add("\n");
      // One logical line: this row and every row wrapped onto it.
      for (let first = true; y < end; first = false) {
        const line = buf.getLine(y)!;
        if (!first && !line.isWrapped) break;
        const wrapsOn = y + 1 < end && buf.getLine(y + 1)!.isWrapped;
        const row = line.translateToString(!wrapsOn);
        // The cell data is read directly to skip the per-cell API wherever the style doesn't change.
        const data = (line as unknown as { _line: { _data: Uint32Array } })._line._data;
        let col = 0, st = 0, start = 0, fg = 0, bg = 0; // col counts UTF-16 units, as `row` does
        for (let x = 0; x < line.length; x++) {
          const content = data[x * 3];
          if (data[x * 3 + 1] !== fg || data[x * 3 + 2] !== bg) {
            fg = data[x * 3 + 1]; bg = data[x * 3 + 2];
            line.getCell(x, cell);
            const id = styleOf(cell);
            if (id !== st) {
              if (st && Math.min(col, row.length) > start) runs.push(at + start, at + Math.min(col, row.length), st);
              st = id; start = col;
            }
          }
          if (content & 0x200000) { line.getCell(x, cell); col += cell.getChars().length; } // combined characters
          else if (content >>> 22 || !(content & 0x1fffff)) col += (content & 0x1fffff) > 0xffff ? 2 : content >>> 22 || x === 0 || data[(x - 1) * 3] >>> 22 !== 2 ? 1 : 0;
        }
        if (st && row.length > start) runs.push(at + start, at + row.length, st);
        add(row);
        y++;
      }
      lines++;
      if (lines >= PIECE_LINES) flush();
      if (performance.now() > stop) return false;
    }
    flush();
    return true;
  };
  if (slice()) return;
  return new Promise((res) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => { if (slice()) { ch.port1.close(); res(); } else ch.port2.postMessage(0); };
    ch.port2.postMessage(0);
  });
}

/** Puts a piece's text into its block. */
export function draw(el: HTMLElement, p: Piece) {
  const frag = document.createDocumentFragment();
  let at = 0;
  for (let i = 0; i < p.runs.length; i += 3) {
    const [from, to, st] = [p.runs[i], p.runs[i + 1], p.runs[i + 2]];
    if (from > at) frag.append(p.text.slice(at, from));
    const s = document.createElement("span");
    s.style.cssText = STYLES[st];
    s.textContent = p.text.slice(from, to);
    frag.append(s);
    at = to;
  }
  if (at < p.text.length) frag.append(p.text.slice(at));
  el.append(frag);
  // An empty first or last line has no height of its own in HTML.
  if (p.text === "" || p.text.endsWith("\n")) el.append(document.createElement("br"));
}

/** Rows the piece takes at a width, for sizing it while it is off screen. */
export function rowsAt(p: Piece, cols: number): number {
  let rows = 0, from = 0;
  for (;;) {
    const nl = p.text.indexOf("\n", from);
    const len = (nl < 0 ? p.text.length : nl) - from;
    rows += Math.max(1, Math.ceil(len / cols));
    if (nl < 0) return rows;
    from = nl + 1;
  }
}
