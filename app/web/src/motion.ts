// How things come and go. Each starts where it was asked for: at the click, or at the edge it belongs to.
// Only position, size and opacity move, so nothing is laid out twice, and nothing waits for a movement:
// what opens can be used at once, and what closes is already gone for the rest of the app.
import { untrack } from "svelte";
import { settings } from "./settings.svelte";

const system = matchMedia("(prefers-reduced-motion: reduce)");
export const still = () => settings.motion === "reduced" || system.matches;

let press = { x: 0, y: 0, at: -Infinity };
addEventListener("pointerdown", (e) => { press = { x: e.clientX, y: e.clientY, at: performance.now() }; }, true);
addEventListener("keydown", () => { press.at = -Infinity; }, true);

const EASE = "cubic-bezier(0.2, 0, 0, 1)";
/** The keyframe for the size it has at the click, or the other one when it came from a key or the menu. */
function fromClick(el: HTMLElement, scale: number, otherwise: Keyframe): Keyframe {
  if (performance.now() - press.at > 1000) return otherwise;
  const r = el.getBoundingClientRect();
  el.style.transformOrigin = `${press.x - r.left}px ${press.y - r.top}px`;
  return { scale: String(scale) };
}

type Start = (el: HTMLElement) => Keyframe;
/** An attachment: comes from `start`, and goes back there. `inner` moves the first child, for what sits in a veil. */
const comesAndGoes = (start: Start, ms: number, { inner = false, seen = false, place = "" } = {}) => (node: HTMLElement) => untrack(() => {
  const parent = node.parentElement, el = inner ? (node.firstElementChild as HTMLElement) : node;
  if (still()) return;
  const from = start(el);
  el.animate([{ opacity: seen ? 1 : 0, ...from, offset: 0 }], { duration: ms, easing: EASE });
  // Svelte takes it out of the page straight away. It is put back for the way out, where nothing can reach it.
  return () => queueMicrotask(() => {
    if (still() || node.isConnected || !parent?.isConnected) return;
    node.inert = true;
    node.dataset.leaving = "";
    node.style.cssText += place;
    parent.append(node);
    const out = ms * 0.7;
    el.animate([{ opacity: place ? 1 : 0, ...from, offset: 1 }], { duration: out, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" });
    setTimeout(() => node.remove(), out);
  });
});

export const dialog = comesAndGoes((el) => fromClick(el, 0.9, { scale: "0.97", translate: "0 8px" }), 200, { inner: true });
/** Lists opened from the keyboard many times a day: readable from the first frame. */
export const list = comesAndGoes((el) => fromClick(el, 0.94, { scale: "0.985", translate: "0 -8px" }), 140, { inner: true, seen: true });
export const menu = comesAndGoes((el) => fromClick(el, 0.9, { scale: "0.96" }), 130);
export const sheet = comesAndGoes((el) => fromClick(el, 0.94, { translate: "0 12px" }), 220);
export const fromRight = comesAndGoes(() => ({ translate: "100% 0" }), 240, { seen: true, place: "; position: absolute; top: 0; right: 0; bottom: 0; z-index: 5" });
/** A card at the right edge that others may stand beside. */
export const fromSide = comesAndGoes(() => ({ translate: "24px 0" }), 200);
export const fromTop = comesAndGoes(() => ({ translate: "0 -16px" }), 160);
export const fromBottom = comesAndGoes(() => ({ translate: "0 16px" }), 180);

/** Only comes: for what takes another's place, or stands in the session, where the next output can't wait. */
export function enter(el: HTMLElement, x = 0, y = 0, ms = 170) {
  if (!untrack(still)) el.animate([{ opacity: 0, translate: `${x}px ${y}px`, offset: 0 }], { duration: ms, easing: EASE });
}
export const rise = (el: HTMLElement) => enter(el, 0, 8);
export const forward = (el: HTMLElement) => enter(el, 20);
export const back = (el: HTMLElement) => enter(el, -20);
export const fade = (el: HTMLElement) => enter(el);

/** For Svelte's own transition of a folder's rows, where what is below has to make room. */
export function room(el: HTMLElement) {
  const size = el.offsetHeight;
  return { duration: still() ? 0 : 150, easing: (t: number) => 1 - (1 - t) ** 3, css: (t: number) => `overflow: hidden; height: ${t * size}px; opacity: ${t}` };
}

/** Neighbours move over when one of them comes or goes. `places` is taken before the change, `glide` runs after it.
 *  Not a Svelte transition: that keeps a closed tab, with all its output, until the movement is over and longer. */
export const places = (all: Iterable<Element>) => new Map([...all].map((el) => [el, el.getBoundingClientRect().left]));
export function glide(before: Map<Element, number>) {
  if (untrack(still)) return;
  for (const [el, was] of before) {
    const by = el.isConnected ? was - el.getBoundingClientRect().left : 0;
    if (Math.abs(by) > 1) el.animate([{ translate: `${by}px 0`, offset: 0 }], { duration: 180, easing: EASE });
  }
}
export const open = (el: HTMLElement) => untrack(() => { if (!still()) el.animate([{ opacity: 0, scale: "0.8", offset: 0 }], { duration: 180, easing: EASE }); });
