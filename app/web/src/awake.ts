// While its window is closed or covered, a page's timers are held back, more and more, up to many seconds each. The
// terminal draws what a program prints in steps with a timer of 0 between them, and the program waits for that. So
// short timers of a hidden page go through a message instead, which isn't held back.
const later = window.setTimeout.bind(window), never = window.clearTimeout.bind(window);
const ch = new MessageChannel(), queue: { id: number; run: () => void }[] = [];
let ids = -1;
ch.port1.onmessage = () => queue.shift()?.run();

window.setTimeout = ((run: TimerHandler, ms = 0, ...args: unknown[]) => {
  if (!document.hidden || ms > 4 || typeof run !== "function") return later(run, ms, ...args);
  const id = ids--;
  queue.push({ id, run: () => run(...args) });
  ch.port2.postMessage(0);
  return id;
}) as typeof window.setTimeout;
window.clearTimeout = (id) => {
  if (typeof id !== "number" || id >= 0) return never(id);
  const t = queue.find((q) => q.id === id);
  if (t) t.run = () => {};
};
