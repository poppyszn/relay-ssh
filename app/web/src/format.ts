export function duration(ms: number): string {
  const s = ms / 1000;
  if (s < 0.095) return `${Math.max(0.01, s).toFixed(2)}s`;
  if (s < 59.95) return `${s.toFixed(1)}s`;
  return elapsed(ms);
}

/** Whole seconds, for something still going. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60), h = Math.floor(m / 60);
  if (h) return `${h}h ${m % 60}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

export const count = (n: number) => n.toLocaleString("en-US");
export const plural = (n: number, one: string, many = one + "s") => `${count(n)} ${n === 1 ? one : many}`;

/** The last part of a folder, as a tab shows it. */
export const base = (cwd: string) => cwd.split("/").filter(Boolean).at(-1) ?? (cwd || "~");
