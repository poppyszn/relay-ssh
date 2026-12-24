// Finds the web link or the place in a file at a position of a line. What is opened is decided by the user's ⌘-click,
// and checked again in Go.
export type Link = { from: number; to: number } & ({ url: string } | { file: string; line: number; col: number });

const URLS = /\bhttps?:\/\/[^\s"'<>`│]+|(?<![\w/.:-])(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d{2,5}(?:\/[^\s"'<>`]*)?/g;
const PYTHON = /File "([^"]+)", line (\d+)/g;
const FILES = /(?<![\w/:@-])((?:~?\/|\.{1,2}\/)?(?:[\w.@+-]+\/)*[\w.@+-]*\.[A-Za-z]\w{0,9}):(\d+)(?::(\d+))?/g;

export function linksIn(line: string): Link[] {
  if (line.length > 5000) return [];
  const out: Link[] = [], free = (from: number, to: number) => !out.some((l) => from < l.to && to > l.from);
  for (const m of line.matchAll(URLS)) {
    let url = m[0].replace(/[.,;:!?*]+$/, "");
    for (const [a, b] of ["()", "[]", "{}"]) while (url.endsWith(b) && url.split(b).length > url.split(a).length) url = url.slice(0, -1).replace(/[.,;:!?]+$/, "");
    out.push({ from: m.index, to: m.index + url.length, url }); // Go puts http before one without it
  }
  for (const m of line.matchAll(PYTHON)) if (free(m.index, m.index + m[0].length)) out.push({ from: m.index, to: m.index + m[0].length, file: m[1], line: +m[2], col: 0 });
  for (const m of line.matchAll(FILES)) if (free(m.index, m.index + m[0].length)) out.push({ from: m.index, to: m.index + m[0].length, file: m[1], line: +m[2], col: +(m[3] ?? 0) });
  return out;
}
export const linkAt = (line: string, at: number) => linksIn(line).find((l) => at >= l.from && at < l.to);

/** The link under a point of the page, whatever drew the text there. */
export function linkUnder(x: number, y: number, within: Element): { link: Link; range: Range } | undefined {
  const c = document.caretRangeFromPoint(x, y), node = c?.startContainer;
  if (!c || node?.nodeType !== Node.TEXT_NODE || !within.contains(node)) return;
  let box = node.parentElement!;
  while (box !== within && getComputedStyle(box).display.startsWith("inline")) box = box.parentElement!;
  if ((box.textContent?.length ?? 0) > 500_000) return;
  const texts: Text[] = [], walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  let before = 0, at = 0;
  for (let t = walk.nextNode() as Text | null; t; t = walk.nextNode() as Text | null) { if (t === node) at = before + c.startOffset; before += t.length; texts.push(t); }
  const all = texts.map((t) => t.data).join(""), start = all.lastIndexOf("\n", at - 1) + 1, stop = all.indexOf("\n", at);
  const line = all.slice(start, stop < 0 ? undefined : stop), link = linkAt(line, at - start) ?? linkAt(line, at - start - 1);
  if (!link) return;
  const range = document.createRange(), spot = (i: number): [Text, number] => { for (const t of texts) { if (i <= t.length) return [t, i]; i -= t.length; } return [texts.at(-1)!, texts.at(-1)!.length]; };
  range.setStart(...spot(start + link.from)); range.setEnd(...spot(start + link.to));
  // The nearest letter to a point can be far from it, past the end of a line.
  return [...range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) ? { link, range } : undefined;
}
