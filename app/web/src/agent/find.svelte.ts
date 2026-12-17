// Find in a conversation that is going on. What is drawn is searched as it is drawn; a tool that is closed is
// searched by what it would show, and opened once a match inside it is gone to.
import { pattern, type Query } from "../session/find";
import { hidden, type Tool } from "./talk";

export type Spot = Range | { tool: number; nth: number };
const BLOCKS = "div, p, pre, td, th, li, section, b, button:not(.link)", SKIP = ".ui, .acts2, .acts, .thinking, .twist, .sign, i, svg, style, select";
const LIMIT = 10_000;

/** The text nodes of an element, with what belongs to one block joined, and the closed tools between them. */
function parts(root: HTMLElement) {
  const out: ({ text: string; nodes: { node: Text; at: number }[] } | { tools: number[] })[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (n) => (n instanceof Element && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  let block: Element | null | undefined, now: { text: string; nodes: { node: Text; at: number }[] } | undefined;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n instanceof HTMLElement) {
      if (n.dataset.tools && n.getAttribute("aria-expanded") === "false") { out.push({ tools: n.dataset.tools.split(" ").map(Number) }); block = undefined; }
      continue;
    }
    const t = n as Text, own = t.parentElement!.closest(BLOCKS);
    if (own !== block || !now) { out.push((now = { text: "", nodes: [] })); block = own; }
    now.nodes.push({ node: t, at: now.text.length });
    now.text += t.data;
  }
  return out;
}

export class TalkFind {
  spots: Spot[] = $state.raw([]);
  at = $state(-1);
  private q?: Query;
  private seen: MutationObserver;
  private wait = 0;

  constructor(private root: HTMLElement, private page: HTMLElement, private tools: () => Tool[], private open: (tool: number) => void, private leave: () => void) {
    this.seen = new MutationObserver(() => { if (this.q && !this.wait) this.wait = window.setTimeout(() => { this.wait = 0; this.again(); }, 150); });
  }

  find(q: Query) {
    this.q = q.text ? q : undefined;
    if (this.q) this.seen.observe(this.root, { childList: true, characterData: true, subtree: true }); else this.seen.disconnect();
    this.spots = this.look();
    this.at = this.spots.length - 1; // the newest
    void this.go();
  }

  step(by: number) {
    if (!this.spots.length) return;
    this.at = (this.at + by + this.spots.length) % this.spots.length;
    void this.go();
  }

  end() {
    clearTimeout(this.wait);
    this.wait = 0; this.q = undefined; this.seen.disconnect();
    this.spots = []; this.at = -1;
    this.paint();
    this.page.dispatchEvent(new Event("scroll")); // it follows what comes in again, if it is at the end
  }

  private look(): Spot[] {
    const re = this.q && pattern(this.q), out: Spot[] = [];
    if (!re) return out;
    const each = (text: string, hit: (from: number, to: number) => void) => {
      re.lastIndex = 0;
      for (let m; out.length < LIMIT && (m = re.exec(text)); ) { if (m[0]) hit(m.index, m.index + m[0].length); else re.lastIndex++; }
    };
    const all = new Map(this.tools().map((t) => [t.key, t]));
    for (const p of parts(this.root)) {
      if ("tools" in p) for (const tool of p.tools) { let nth = 0; const t = all.get(tool); if (t) each(hidden(t), () => out.push({ tool, nth: nth++ })); }
      else each(p.text, (from, to) => {
        const r = document.createRange(), a = p.nodes.findLast((n) => n.at <= from)!, b = p.nodes.findLast((n) => n.at < to)!;
        r.setStart(a.node, from - a.at); r.setEnd(b.node, to - b.at);
        out.push(r);
      });
    }
    return out;
  }

  /** The page has changed: the same match stays the current one. */
  private again() {
    const was = this.spots[this.at], end = this.spots.length - this.at;
    this.spots = this.look();
    const same = this.spots.findIndex((s) => (s instanceof Range ? was instanceof Range && s.startContainer === was.startContainer && s.startOffset === was.startOffset : was && !(was instanceof Range) && s.tool === was.tool && s.nth === was.nth));
    this.at = same >= 0 ? same : was ? Math.min(Math.max(0, this.spots.length - end), this.spots.length - 1) : this.spots.length - 1;
    this.paint();
  }

  private async go() {
    const s = this.spots[this.at];
    if (s && !(s instanceof Range)) {
      this.leave();
      this.open(s.tool);
      await new Promise((r) => setTimeout(r)); // drawn by then
      if (this.spots[this.at] !== s) return;
      this.spots = this.look();
      const inside = this.spots.flatMap((x, i) => (x instanceof Range && x.startContainer.parentElement?.closest<HTMLElement>("[data-in]")?.dataset.in === String(s.tool) ? [i] : []));
      this.at = inside[Math.min(s.nth, inside.length - 1)] ?? Math.min(this.at, this.spots.length - 1);
    }
    const now = this.spots[this.at];
    if (now instanceof Range) {
      const inner = now.startContainer.parentElement?.closest("pre"), p = this.page.getBoundingClientRect();
      if (inner && inner.scrollHeight > inner.clientHeight) { const b = now.getBoundingClientRect(), i = inner.getBoundingClientRect(); if (b.top < i.top || b.bottom > i.bottom) inner.scrollTop += b.top - i.top - i.height / 2; }
      const box = now.getBoundingClientRect();
      this.leave();
      if (box.top < p.top + 80 || box.bottom > p.bottom - 40) this.page.scrollTop += box.top - p.top - p.height / 2;
    }
    this.paint();
  }

  private paint() {
    if (!("highlights" in CSS)) return;
    const now = this.spots[this.at];
    CSS.highlights.set("found", new Highlight(...this.spots.filter((s): s is Range => s instanceof Range && s !== now)));
    CSS.highlights.set("found-now", new Highlight(...(now instanceof Range ? [now] : [])));
  }
}
