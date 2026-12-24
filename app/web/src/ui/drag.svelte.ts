// Dragging a tab or a pane: along the tabs, onto a side of a pane, or out to a tab of its own.
import { app } from "../app.svelte";
import { nearest, type Side } from "../panes";
import type { Session } from "../session/session.svelte";

type Spot = { on: Session; side: Side } | { before: Session | undefined; x: number };
class Drag {
  what: { s: Session; whole: boolean } | undefined = $state.raw();
  x = $state(0); y = $state(0);
  spot: Spot | undefined = $state.raw();
}
export const drag = new Drag();

function look(s: Session, whole: boolean, x: number, y: number): Spot | undefined {
  const header = document.querySelector("header")!.getBoundingClientRect();
  if (y < header.bottom) {
    const tabs = [...document.querySelectorAll<HTMLElement>("header .tab")], r = tabs.map((t) => t.getBoundingClientRect());
    const at = r.findIndex((b) => x < b.left + b.width / 2), last = r.at(-1)!, of = (i: number) => app.tabs.find((t) => String(t.id) === tabs[i].dataset.id);
    if (at >= 0) return { before: of(at), x: r[at].left - 2 };
    const end = app.strip.indexOf(of(tabs.length - 1)!); // some may be in the list of more tabs
    return { before: app.strip[end + 1], x: last.right + 2 };
  }
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>(".session"), on = el && app.tabs.find((t) => String(t.id) === el.dataset.id);
  if (!on || on.tunnel || s.tunnel || (whole ? app.panes(s) : [s]).includes(on)) return;
  const b = el.getBoundingClientRect(), side = nearest((x - b.left) / b.width, (y - b.top) / b.height);
  return app.roomy(on, side) ? { on, side } : undefined;
}

/** For `onpointerdown` of what can be dragged. A click stays a click. */
export function grab(e: PointerEvent, s: Session, whole: boolean) {
  if (e.button || (e.target as Element).closest("input, .x")) return;
  const from = { x: e.clientX, y: e.clientY }, stop = new AbortController(), o = { capture: true, signal: stop.signal };
  const end = (drop: boolean) => {
    const { what, spot } = drag;
    stop.abort();
    drag.what = drag.spot = undefined;
    document.documentElement.classList.remove("dragging");
    if (!what) return;
    // The click that follows letting go isn't one.
    const no = (c: Event) => { c.preventDefault(); c.stopPropagation(); };
    addEventListener("click", no, { capture: true, once: true });
    setTimeout(() => removeEventListener("click", no, true));
    if (!drop || !spot || !app.tabs.includes(s)) return;
    if ("on" in spot) { if (app.tabs.includes(spot.on)) app.dock(s, whole, spot.on, spot.side); }
    else if (!spot.before || app.tabs.includes(spot.before)) app.line(s, whole, spot.before);
  };
  addEventListener("pointermove", (m) => {
    if (!drag.what) {
      if (Math.hypot(m.clientX - from.x, m.clientY - from.y) < 6) return;
      drag.what = { s, whole };
      document.documentElement.classList.add("dragging");
    }
    m.preventDefault(); m.stopPropagation();
    drag.x = m.clientX; drag.y = m.clientY;
    drag.spot = look(s, whole, m.clientX, m.clientY);
  }, o);
  addEventListener("pointerup", () => end(true), o);
  addEventListener("pointercancel", () => end(false), o);
  addEventListener("blur", () => end(false), { signal: stop.signal });
  addEventListener("keydown", (k) => { if (drag.what && k.key === "Escape") { k.preventDefault(); k.stopPropagation(); end(false); } }, o);
}
