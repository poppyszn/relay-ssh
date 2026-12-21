// Records where the reading engine guessed wrong (when a user switches back to Original).
// Stores only metadata (program name, shape, timestamp) — never command output or secrets.

export interface Misread {
  program: string;
  shape: string;
  at: number;
}

const KEY = "relay.read.misreads";
const MAX = 200;

export function recordMisread(program: string, shape: string): void {
  if (!program) return;
  try {
    const list = misreads();
    list.push({ program, shape, at: Date.now() });
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch { /* storage unavailable in tests or restricted contexts */ }
}

export function misreads(): Misread[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Aggregates misreads by program + shape so we can see where the engine falls short. */
export function misreadSummary(): { program: string; shape: string; count: number }[] {
  const map = new Map<string, { program: string; shape: string; count: number }>();
  for (const m of misreads()) {
    const k = `${m.program}\0${m.shape}`;
    const cur = map.get(k);
    if (cur) cur.count++; else map.set(k, { program: m.program, shape: m.shape, count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

export function clearMisreads(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
