// Runbook shapes and blank filling, kept apart from the store so they can be tested on their own.
export interface RunbookStep { id: string; title: string; command: string }
export interface Runbook { id: string; name: string; steps: RunbookStep[] }

/** A command in parts: text as it is, and the blanks in it. `inside` is a blank between double quotes. */
type Part = string | { blank: string; inside: boolean };

/**
 * Finds the {blanks} the way a shell would read the line. Braces that belong to something else stay text:
 * between single quotes (awk), after a $, doubled (docker's templates) or behind a backslash. Where the quoting
 * can't be followed, such as a command inside double quotes, the rest stays text too, because a value put there
 * could run.
 */
function parts(command: string): Part[] {
  const out: Part[] = [];
  let text = "", quote = "";
  for (let i = 0; i < command.length; i++) {
    const c = command[i], rest = command.slice(i);
    const take = (n: number) => { text += command.slice(i, i + n); i += n - 1; };
    if (quote === "'") {
      if (c === "\\" && /^\\['\\]/.test(rest)) { text += rest; break; } // fish and other shells disagree on where this ends
      if (c === "'") quote = "";
      take(1);
    } else if (c === "\\") take(2);
    else if (quote && (c === "`" || rest.startsWith("$("))) { text += rest; break; }
    else if (c === quote) { quote = ""; take(1); }
    else if (!quote && (c === "'" || c === '"')) { quote = c; take(1); }
    else if (rest.startsWith("${")) take(2);
    else if (rest.startsWith("{{")) { const end = rest.indexOf("}}"); take(end < 0 ? rest.length : end + 2); }
    else {
      const m = /^\{([a-zA-Z_][a-zA-Z0-9_]*)\}/.exec(rest);
      if (!m) { take(1); continue; }
      out.push(text, { blank: m[1], inside: !!quote });
      text = "";
      i += m[0].length - 1;
    }
  }
  return [...out, text];
}

/** The unique blanks in a runbook's steps, in the order they appear. */
export function runbookBlanks(steps: Pick<RunbookStep, "command">[]): string[] {
  return [...new Set(steps.flatMap((s) => parts(s.command).flatMap((p) => (typeof p === "string" ? [] : [p.blank]))))];
}

/** A value as one shell argument. Refused: control characters, and a backslash that fish would read as an escape. */
export function quoteBlank(value: string): string | undefined {
  if (/[\x00-\x1f\x7f]|\\(?=['\\]|$)/.test(value)) return undefined;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Fills every {blank} in one step's command, quoting each value as one argument. */
export function renderRunbook(command: string, values: Record<string, string>): string | undefined {
  let out = "";
  for (const p of parts(command)) {
    if (typeof p === "string") { out += p; continue; }
    const v = Object.hasOwn(values, p.blank) ? values[p.blank] : "", q = v ? quoteBlank(v) : undefined;
    if (q === undefined) return undefined;
    out += p.inside ? `"${q}"` : q; // the double quotes end, the value has its own, and they begin again
  }
  return out;
}
