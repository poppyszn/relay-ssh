// Runbook shapes and blank filling, kept apart from the store so they can be tested on their own.
export interface RunbookStep { id: string; title: string; command: string }
export interface Runbook { id: string; name: string; steps: RunbookStep[] }

const BLANK = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;

/** The unique blanks in a runbook's steps, in the order they appear. */
export function runbookBlanks(steps: Pick<RunbookStep, "command">[]): string[] {
  const out: string[] = [];
  for (const s of steps) for (const m of s.command.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** A value as one shell argument; control characters and backslashes are refused (fish escapes inside single quotes). */
export function quoteBlank(value: string): string | undefined {
  if (/[\x00-\x1f\x7f\\]/.test(value)) return undefined;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Fills every {blank} in one step's command, quoting each value as one argument. */
export function renderRunbook(command: string, values: Record<string, string>): string | undefined {
  let bad = false;
  const out = command.replace(BLANK, (_, name: string) => {
    const v = values[name];
    if (v === undefined || v === "") { bad = true; return ""; }
    const q = quoteBlank(v);
    if (q === undefined) { bad = true; return ""; }
    return q;
  });
  return bad ? undefined : out;
}
