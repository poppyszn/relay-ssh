// Decides whether a finished command's output is worth another shape. It looks at the command and at most
// the first 200 lines. A wrong guess is worse than none: when in doubt, the original stays.
import { finish } from "./source";
import { table } from "./table";
import { head } from "./log";

export type ViewKind = "table" | "log" | "json" | "yaml";
export const names: Record<ViewKind, string> = { table: "Table", log: "Log", json: "JSON", yaml: "YAML" };
const SAMPLE = 200;
const TABLES = new Set(["docker", "podman", "nerdctl", "kubectl", "k", "oc", "helm", "ps", "df", "lsof", "netstat", "ss", "systemctl", "free", "lsblk", "crictl", "nomad", "gh", "psql", "mysql", "aws", "top", "w", "squeue", "terraform", "flyctl", "fly", "brew", "pip", "pip3"]);

/** The program a command runs, past sudo, env and settings in front of it. */
export function program(command: string): string {
  const words = command.trim().split(/\s+/);
  while (words.length > 1 && (/^(sudo|env|time|command|exec|nohup|doas)$/.test(words[0]) || /^\w+=/.test(words[0]) || /^-\w/.test(words[0]))) words.shift();
  return (words[0] ?? "").replace(/^.*\//, "");
}

export function detect(command: string, lines: string[], dropped = 0): { kind: ViewKind; sure: boolean } | undefined {
  const sample = lines.slice(0, SAMPLE), text = sample.filter((l) => l.trim());
  if (!text.length) return;
  const last = command.split(/[|;&]+/).filter((c) => c.trim()).at(-1) ?? "", name = program(last);
  const start = text[0].trimStart()[0];

  const heads = text.map(head), timed = heads.filter((h) => h?.time).length, levelled = heads.filter((h) => h?.word).length;
  // A stack trace or a wrapped message can outnumber the lines that start an entry.
  const own = text.filter((l, i) => heads[i] || !/^(\s|at |Caused by|goroutine |Traceback|\S+\.go:|\S+\(.*\)$|[}\])]|$)/.test(l)).length;
  const logs = /^(journalctl|dmesg|stern)$/.test(name) || /\blogs?\b/.test(last);
  if (timed >= 3 && timed >= own * 0.8) return { kind: "log", sure: true };
  if (logs && (timed >= 2 || levelled >= 2) && timed + levelled >= own * 0.5) return { kind: "log", sure: true };
  if (levelled >= 5 && levelled >= own * 0.8) return { kind: "log", sure: false };
  if (dropped) return; // the beginning is gone, so no header and no whole document

  if (start === "{" || start === "[") return { kind: "json", sure: true }; // the parser has the last word
  if (/\bya?ml\b/i.test(command)) return { kind: "yaml", sure: true };

  const t = finish(table(sample));
  if (!t) return;
  const known = TABLES.has(name), filled = t.rows.filter((r) => r.cells.filter(([a, b]) => b > a).length >= Math.min(2, t.columns.length)).length;
  if (filled < t.rows.length * 0.8) return;
  if (t.caps && (known || (t.columns.length >= 3 && t.rows.length >= 2))) return { kind: "table", sure: true };
  const worded = t.columns.every((c) => !c.name || /^[A-Za-z%#][\w %#()/.+-]*$/.test(c.name));
  if (known && worded && t.columns.length >= 3) return { kind: "table", sure: true };
  if (worded && t.columns.length >= 3 && t.rows.length >= 3) return { kind: "table", sure: false };
}
