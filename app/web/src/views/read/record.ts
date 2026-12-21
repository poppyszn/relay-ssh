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

export function clearMisreads(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
