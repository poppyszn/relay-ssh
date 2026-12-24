// Decides whether a finished command's output is worth another shape. It looks at the command and at most
// the first 200 lines. A wrong guess is worse than none: when in doubt, the original stays.
import { finish } from "./source";
import { table } from "./table";
import { extensionTable } from "../actions/extension";
import { head } from "./log";
import { looksLikeTerraform } from "./terraform";
import { looksReadable, type ScreenMotion } from "./read/read";

export type ViewKind = "table" | "log" | "json" | "yaml" | "markdown" | "terraform" | "plan" | "read" | "agent";
export const names: Record<ViewKind, string> = { table: "Table", log: "Log", json: "JSON", yaml: "YAML", markdown: "Markdown", terraform: "Terraform", plan: "Terraform list", read: "Summary", agent: "Conversation" };
/** The name inside a sentence: "a table", but "JSON". */
export const noun = (k: ViewKind) => (k === "table" || k === "log" ? k : k === "agent" ? "conversation" : k === "plan" ? "the Terraform list" : k === "read" ? "a summary" : names[k]);
const SAMPLE = 200;
const TABLES = new Set(["docker", "podman", "nerdctl", "kubectl", "k", "oc", "helm", "ps", "df", "lsof", "netstat", "ss", "systemctl", "free", "lsblk", "crictl", "nomad", "gh", "psql", "mysql", "aws", "top", "w", "squeue", "terraform", "flyctl", "fly", "brew", "pip", "pip3"]);

/** The program a command runs, past sudo, env and settings in front of it. */
export function program(command: string): string {
  const words = command.trim().split(/\s+/);
  while (words.length > 1 && (/^(sudo|env|time|command|exec|nohup|doas)$/.test(words[0]) || /^\w+=/.test(words[0]) || /^-\w/.test(words[0]))) words.shift();
  return (words[0] ?? "").replace(/^.*\//, "");
}

// Programs that print a file as it is, and ones that answer in Markdown.
const READERS = /^(cat|head|tail|curl|wget|git|cd|bat|batcat)$/, WRITERS = /^(claude|codex|gemini|llm|ollama|aichat|mods|opencode|gh)$/;
function isMarkdown(command: string, text: string[]): boolean | undefined {
  const parts = command.split(/&&|[|;&]/).filter((c) => c.trim()), names = parts.map(program);
  const raw = (c: string, n: string) => (n !== "git" || /\bshow\s+\S*:\S+/.test(c)) && (!/^bat/.test(n) || /\s(-p+|--plain|--style[= ]plain)\b/.test(c)) && !(n === "cat" && /\s-\w*[bnetv]/.test(c));
  if (/\.(md|markdown|mdx)(["'?#\s|;&]|$)/i.test(command) && names.every((n, i) => READERS.test(n) && raw(parts[i], n))) return true;
  let fence = false, heads = 0, fences = 0, signs = 0;
  for (const l of text) {
    if (/^\s*```/.test(l)) { fence = !fence; if (fence) fences++; }
    else if (fence) continue;
    else if (/^#{2,4} \S/.test(l)) heads++;
    else if (/\*\*[^*\s][^*]*\*\*|\[[^\]]+\]\(\S+\)|^\s*\|?[ :]*-{3,}[ :]*\|/.test(l)) signs++;
  }
  const kinds = +(heads > 0) + +(fences > 0) + +(signs > 0);
  if (WRITERS.test(names.at(-1) ?? "")) return kinds > 0 || undefined;
  return kinds >= 2 && heads + fences + signs >= 3 ? false : undefined;
}

export function detect(command: string, lines: string[], dropped = 0, exitCode = 0, motion?: ScreenMotion): { kind: ViewKind; sure: boolean } | undefined {
  const sample = lines.slice(0, SAMPLE), text = sample.filter((l) => l.trim());
  if (!text.length) return;
  const last = command.split(/[|;&]+/).filter((c) => c.trim()).at(-1) ?? "", name = program(last);
  const start = text[0].trimStart()[0];

  const md = dropped ? undefined : isMarkdown(command, text);
  if (md) return { kind: "markdown", sure: true };

  const heads = text.map(head), timed = heads.filter((h) => h?.time).length, levelled = heads.filter((h) => h?.word).length, tagged = heads.filter((h) => h?.source).length;
  // A stack trace or a wrapped message can outnumber the lines that start an entry.
  const own = text.filter((l, i) => heads[i] || !/^(\s|at |Caused by|goroutine |Traceback|\S+\.go:|\S+\(.*\)$|[}\])]|$)/.test(l)).length;
  const logs = /^(journalctl|dmesg|stern)$/.test(name) || /\blogs?\b/.test(last);
  if (timed >= 3 && timed >= own * 0.8) return { kind: "log", sure: true };
  if (logs && (timed >= 2 || levelled >= 2) && timed + levelled >= own * 0.5) return { kind: "log", sure: true };
  if (logs && tagged >= 2 && tagged >= own * 0.5) return { kind: "log", sure: true };
  if (levelled >= 5 && levelled >= own * 0.8) return { kind: "log", sure: false };
  if (dropped) return; // the beginning is gone, so no header and no whole document

  if (start === "{" || start === "[") return { kind: "json", sure: true }; // the parser has the last word
  if (/\bya?ml\b/i.test(command)) return { kind: "yaml", sure: true };
  if (looksLikeTerraform(last, sample, /^(terraform|tofu|terragrunt)$/.test(name))) return { kind: "terraform", sure: true };

  if (md === false) return { kind: "markdown", sure: false };

  // Headerless tables an extension knows how to read (such as `git branch`).
  if (extensionTable(command, sample)) return { kind: "table", sure: true };

  const t = finish(table(sample));
  // The line psql draws under its headings says so by itself, whatever the statement was.
  if (t && t.columns.length > 1 && text.slice(1, 3).some((l) => /^-+(\+-+)+$/.test(l.trim()))) return { kind: "table", sure: true };
  if (t) {
    const known = TABLES.has(name), filled = t.rows.filter((r) => r.cells.filter(([a, b]) => b > a).length >= Math.min(2, t.columns.length)).length;
    if (filled >= t.rows.length * 0.8) {
      if (t.caps && (known || (t.columns.length >= 3 && t.rows.length >= 2))) return { kind: "table", sure: true };
      const worded = t.columns.every((c) => !c.name || /^[A-Za-z%#][\w %#()/.+-]*$/.test(c.name));
      if (known && worded && t.columns.length >= 3) return { kind: "table", sure: true };
      if (worded && t.columns.length >= 3 && t.rows.length >= 3) return { kind: "table", sure: false };
    }
  }

  const r = looksReadable(sample, exitCode, motion);
  if (r) return { kind: "read", sure: r.sure };
}
