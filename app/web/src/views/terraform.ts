// Parses terraform / tofu plan, apply, destroy, show and output text.
// Returns undefined when the text does not match Terraform's format, so the original stays.
import type { Work } from "./source";

export type Action = "destroy" | "replace" | "update" | "create" | "read" | "move" | "import" | "forget";

export interface ChangeLine {
  line: number;
  op: "" | "+" | "-" | "~" | "-/+" | "+/-" | "<=";
  indent: number;
  key?: string;
  before?: string;
  after?: string;
  value?: string;
  forces?: boolean;
  context?: boolean;
}

export interface Resource {
  address: string;
  type: string;
  name: string;
  action: Action;
  symbol: string;
  reason: string;
  forces: string[];
  changes: ChangeLine[];
  from: number;
  to: number;
}

export interface OutputChange {
  op: "+" | "-" | "~" | "";
  name: string;
  before?: string;
  after?: string;
  value: string;
  sensitive: boolean;
  from: number;
  to: number;
}

export interface OutputEntry {
  name: string;
  value: string;
  multiline: boolean;
  sensitive: boolean;
  from: number;
  to: number;
}

export interface Diagnostic {
  level: "error" | "warning";
  summary: string;
  lines: string[];
  from: number;
  to: number;
}

export interface PlanSummary {
  add: number;
  change: number;
  destroy: number;
  replace: number;
  applied?: { add: number; change: number; destroy: number };
  noChanges?: boolean;
  line?: number;
}

export interface TerraformPlan {
  kind: "plan";
  summary: PlanSummary;
  resources: Resource[];
  outputs: OutputChange[];
  appliedOutputs: OutputEntry[];
  diagnostics: Diagnostic[];
}

export interface TerraformOutputs {
  kind: "outputs";
  entries: OutputEntry[];
}

export type TerraformData = TerraformPlan | TerraformOutputs;

const ACTION_ORDER: Record<Action, number> = { destroy: 0, replace: 1, update: 2, create: 3, import: 4, move: 5, forget: 6, read: 7 };
const HEADER_RE = /^\s*#\s+(\S+)\s+(will be created|will be updated in-place|will be destroyed|must be replaced|is tainted, so(?: it)? must be replaced|will be read during apply|has moved to .+|will be imported|will be forgotten|has been deleted|has changed)\b(.*)$/;
const BLOCK_RE = /^(\s*)(\+|-|~|-\/\+|\+\/-|<=)?(\s*)(resource|data)\s+"([^"]+)"\s+"([^"]+)"\s*\{\s*$/;
const PLAN_RE = /^Plan:\s*(\d+)\s+to add,\s*(\d+)\s+to change,\s*(\d+)\s+to destroy\./;
const APPLY_RE = /^Apply complete!\s*Resources:\s*(\d+)\s+added,\s*(\d+)\s+changed,\s*(\d+)\s+destroyed\./;
const NO_CHANGES_RE = /^No changes\.\s+(?:Your infrastructure matches|Infrastructure is up-to-date)/;
const OUTPUT_LINE_RE = /^([A-Za-z_][\w-]*)\s*=\s*(.+)$/;
const CHANGE_OUTPUT_RE = /^\s*(\+|-|~)?\s+([A-Za-z_][\w-]*)\s*=\s*(.+)$/;
const FORCES_RE = /\s*#\s*forces replacement\s*$/;
const HEREDOC_RE = /<<-?([A-Za-z_]\w*)\s*$/;
const UNCHANGED_COMMENT_RE = /^\s*#\s*\(\d+\s+unchanged\b/;

/** Splits "old -> new" at the top-level arrow outside double quotes. */
export function splitArrow(s: string): [string, string] | undefined {
  let quoted = false, esc = false, depth = 0;
  for (let i = 0; i < s.length - 3; i++) {
    const c = s[i];
    if (esc) { esc = false; continue; }
    if (quoted) { if (c === "\\") esc = true; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if (!depth && s.startsWith(" -> ", i)) return [s.slice(0, i).trim(), s.slice(i + 4).trim()];
  }
  return undefined;
}

function actionOf(symbol: string, reason: string): Action {
  if (symbol === "-" || /\bwill be destroyed\b/.test(reason)) return "destroy";
  if (symbol === "-/+" || symbol === "+/-" || /\bmust be replaced\b/.test(reason)) return "replace";
  if (symbol === "~" || /\bwill be updated\b/.test(reason)) return "update";
  if (symbol === "+" || /\bwill be created\b/.test(reason)) return "create";
  if (symbol === "<=" || /\bwill be read\b/.test(reason)) return "read";
  if (/\bwill be imported\b/.test(reason)) return "import";
  if (/\bhas moved to\b/.test(reason)) return "move";
  if (/\bwill be forgotten\b/.test(reason)) return "forget";
  return "update";
}

function bracketDelta(s: string): number {
  let quoted = false, esc = false, d = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (esc) { esc = false; continue; }
    if (quoted) { if (c === "\\") esc = true; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === "{" || c === "[" || c === "(") d++;
    else if (c === "}" || c === "]" || c === ")") d--;
  }
  return d;
}

interface Node {
  line: number;
  op: ChangeLine["op"];
  indent: number;
  text: string;
  key?: string;
  forces: boolean;
  children: Node[];
  closeLine?: number;
  closeText?: string;
  closeOp?: ChangeLine["op"];
  changed: boolean;
  isBlock: boolean;
}

function parseBodyLine(raw: string, baseIndent: number): { op: ChangeLine["op"]; indent: number; text: string; forces: boolean } {
  let s = raw;
  const forces = FORCES_RE.test(s);
  if (forces) s = s.replace(FORCES_RE, "");
  const m = s.match(/^(\s*)(-\/\+|\+\/-|<=|\+|-|~)(\s+)(.*)$/);
  if (m) {
    const col = m[1].length + m[2].length + m[3].length;
    return { op: m[2] as ChangeLine["op"], indent: Math.max(0, col - baseIndent), text: m[4].trimEnd(), forces };
  }
  const lead = s.match(/^\s*/)![0].length;
  return { op: "", indent: Math.max(0, lead - baseIndent), text: s.trim(), forces };
}

function keyOf(text: string): string | undefined {
  const eq = text.match(/^("[^"]+"|[A-Za-z_][\w.-]*)\s*=/);
  if (eq) return eq[1];
  const blk = text.match(/^([A-Za-z_][\w.-]*)\s*\{$/);
  if (blk) return blk[1];
  return undefined;
}

function buildChangeLine(line: number, op: ChangeLine["op"], indent: number, text: string, forces: boolean, context = false): ChangeLine {
  const eq = text.match(/^("[^"]+"|[A-Za-z_][\w.-]*)\s*=\s*(.*)$/);
  if (eq) {
    const val = eq[2];
    const arrow = splitArrow(val);
    if (arrow) return { line, op, indent, key: eq[1], before: arrow[0], after: arrow[1], forces, context };
    return { line, op, indent, key: eq[1], value: val, forces, context };
  }
  return { line, op, indent, value: text, forces, context };
}

function extractBody(lines: string[], start: number, end: number, baseIndent: number, action: Action): { changes: ChangeLine[]; forces: string[] } {
  const roots: Node[] = [];
  const stack: Node[] = [];
  const forces: string[] = [];
  let heredoc: string | undefined;

  const pushNode = (n: Node) => {
    if (stack.length) stack[stack.length - 1].children.push(n);
    else roots.push(n);
  };

  for (let i = start; i < end; i++) {
    const raw = lines[i];
    if (heredoc !== undefined) {
      const n: Node = { line: i, op: "", indent: Math.max(0, (raw.match(/^\s*/)![0].length) - baseIndent), text: raw.trimEnd(), forces: false, children: [], changed: true, isBlock: false };
      pushNode(n);
      if (raw.trim() === heredoc) heredoc = undefined;
      continue;
    }
    if (!raw.trim() || UNCHANGED_COMMENT_RE.test(raw)) continue;

    const p = parseBodyLine(raw, baseIndent);
    // Closing delimiter of current open block/map/list
    if (stack.length && /^[}\])](?:\s*->\s*.+)?$/.test(p.text)) {
      const top = stack.pop()!;
      top.closeLine = i;
      top.closeText = p.text;
      top.closeOp = p.op;
      if (p.op || p.forces) top.changed = true;
      continue;
    }

    const key = keyOf(p.text);
    const delta = bracketDelta(p.text);
    const opens = delta > 0 && /[{[(]\s*$/.test(p.text);
    const node: Node = {
      line: i, op: p.op, indent: p.indent, text: p.text, key, forces: p.forces,
      children: [], changed: !!p.op || p.forces, isBlock: opens,
    };

    if (p.forces) {
      const path = [...stack.map((s) => s.key).filter(Boolean), key ?? p.text.replace(/\s*\{$/, "")].join(".");
      if (path && !forces.includes(path)) forces.push(path);
    }

    pushNode(node);
    if (opens) stack.push(node);
    else {
      const hm = p.text.match(HEREDOC_RE);
      if (hm) heredoc = hm[1];
    }
  }

  // Propagate changed status upward so ancestor blocks of changed attributes are kept.
  const mark = (n: Node): boolean => {
    let any = n.changed;
    for (const c of n.children) if (mark(c)) any = true;
    n.changed = any;
    return any;
  };
  for (const r of roots) mark(r);

  const changes: ChangeLine[] = [];
  const keepAll = action === "create" || action === "destroy" || action === "read";
  const emit = (n: Node, parentFull: boolean) => {
    const full = parentFull || keepAll || n.op === "+" || n.op === "-";
    if (!full && !n.changed) return;
    const isContext = !n.op && !n.forces && !full && n.isBlock;
    changes.push(buildChangeLine(n.line, n.op, n.indent, n.text, n.forces, isContext));
    for (const c of n.children) emit(c, full);
    if (n.closeLine !== undefined && n.closeText !== undefined) {
      changes.push({ line: n.closeLine, op: n.closeOp ?? "", indent: n.indent, value: n.closeText, context: isContext });
    }
  };
  for (const r of roots) emit(r, false);

  // Fallback: if nothing matched as changed (e.g. moved with no diff), show non-empty body lines.
  if (!changes.length) {
    for (let i = start; i < end; i++) {
      const raw = lines[i];
      if (!raw.trim() || UNCHANGED_COMMENT_RE.test(raw)) continue;
      const p = parseBodyLine(raw, baseIndent);
      changes.push(buildChangeLine(i, p.op, p.indent, p.text, p.forces));
    }
  }

  return { changes, forces };
}

/** Parses `terraform output` or the `Outputs:` section at the end of `terraform apply`. */
export function parseOutputEntries(lines: string[], from = 0): OutputEntry[] | undefined {
  const entries: OutputEntry[] = [];
  let i = from;
  while (i < lines.length) {
    const raw = lines[i];
    if (!raw.trim()) { i++; continue; }
    const m = raw.match(OUTPUT_LINE_RE);
    if (!m) return undefined;
    const name = m[1], first = m[2].trimEnd(), start = i;
    let value = first, multiline = false;
    const hm = first.match(HEREDOC_RE);
    if (hm) {
      const delim = hm[1], parts = [first];
      i++;
      while (i < lines.length) {
        parts.push(lines[i]);
        if (lines[i].trim() === delim) { i++; break; }
        i++;
      }
      value = parts.join("\n");
      multiline = true;
    } else {
      let depth = bracketDelta(first);
      if (depth > 0) {
        const parts = [first];
        i++;
        while (i < lines.length && depth > 0) {
          parts.push(lines[i]);
          depth += bracketDelta(lines[i]);
          i++;
        }
        value = parts.join("\n");
        multiline = true;
      } else {
        i++;
      }
    }
    const sensitive = value === "<sensitive>" || value === "(sensitive value)";
    entries.push({ name, value, multiline, sensitive, from: start, to: i - 1 });
  }
  return entries.length ? entries : undefined;
}

/** Quick check used by detect.ts to decide if output looks like Terraform plan/apply/output. */
export function looksLikeTerraform(command: string, sample: string[], isTfCmd: boolean): "plan" | "outputs" | undefined {
  let hasActions = false, hasPlan = false, hasHeader = false, hasRefresh = false;
  for (let i = 0; i < sample.length; i++) {
    const l = sample[i];
    if (/^(?:Terraform|OpenTofu) will perform the following actions:/.test(l)) { hasActions = true; break; }
    if (/^(?:Terraform|OpenTofu) used the selected providers to generate the following execution plan/.test(l)) { hasActions = true; break; }
    if (PLAN_RE.test(l) || APPLY_RE.test(l)) { hasPlan = true; break; }
    if (HEADER_RE.test(l) && sample[i + 1] && (BLOCK_RE.test(sample[i + 1]) || /^\s*#\s*\(/.test(sample[i + 1]))) { hasHeader = true; break; }
    if (isTfCmd && /^[\w."[\]-]+:\s*(?:Refreshing state\.\.\.|Reading\.\.\.|Creating\.\.\.|Modifying\.\.\.|Destroying\.\.\.)/.test(l)) hasRefresh = true;
  }
  if (hasActions || hasPlan || hasHeader || hasRefresh) return "plan";
  if (isTfCmd && /\boutput\b/.test(command) && !/\s-(?:json|raw)\b/.test(command)) {
    const first = sample.find((l) => l.trim());
    if (first && OUTPUT_LINE_RE.test(first)) return "outputs";
  }
  return undefined;
}

export function* parseTerraform(lines: string[], command = ""): Work<TerraformData | undefined> {
  const resources: Resource[] = [];
  const outputs: OutputChange[] = [];
  let appliedOutputs: OutputEntry[] = [];
  const diagnostics: Diagnostic[] = [];
  let planCounts: { add: number; change: number; destroy: number; line: number } | undefined;
  let appliedCounts: { add: number; change: number; destroy: number; line: number } | undefined;
  let noChanges = false;
  let sawPlanSignal = false;

  for (let i = 0; i < lines.length; i++) {
    if (i % 500 === 0) yield;
    const raw = lines[i];

    // Diagnostics box: ╷ ... ╵
    if (raw.trim() === "╷") {
      const start = i;
      const box: string[] = [];
      let level: "error" | "warning" | undefined;
      let summary = "";
      i++;
      while (i < lines.length && lines[i].trim() !== "╵") {
        const line = lines[i].replace(/^\s*│\s?/, "");
        if (!level) {
          const em = line.match(/^(Error|Warning):\s*(.*)$/);
          if (em) { level = em[1].toLowerCase() as "error" | "warning"; summary = em[2].trim(); }
        }
        box.push(line);
        i++;
      }
      if (level) diagnostics.push({ level, summary: summary || box[0] || level, lines: box, from: start, to: Math.min(i, lines.length - 1) });
      continue;
    }

    if (/^(?:Terraform|OpenTofu) will perform the following actions:/.test(raw)) { sawPlanSignal = true; continue; }
    if (NO_CHANGES_RE.test(raw)) { noChanges = true; continue; }

    const pm = raw.match(PLAN_RE);
    if (pm) { planCounts = { add: +pm[1], change: +pm[2], destroy: +pm[3], line: i }; sawPlanSignal = true; continue; }

    const am = raw.match(APPLY_RE);
    if (am) { appliedCounts = { add: +am[1], change: +am[2], destroy: +am[3], line: i }; sawPlanSignal = true; continue; }

    // Changes to Outputs:
    if (/^Changes to Outputs:\s*$/.test(raw)) {
      sawPlanSignal = true;
      i++;
      while (i < lines.length) {
        const ol = lines[i];
        if (!ol.trim()) { i++; break; }
        const om = ol.match(CHANGE_OUTPUT_RE);
        if (!om) { i--; break; }
        const start = i, op = (om[1] ?? "") as OutputChange["op"], name = om[2], rest = om[3].trimEnd();
        let val = rest;
        let depth = bracketDelta(rest);
        const hm = rest.match(HEREDOC_RE);
        if (hm) {
          const delim = hm[1], parts = [rest];
          i++;
          while (i < lines.length) { parts.push(lines[i]); if (lines[i].trim() === delim) break; i++; }
          val = parts.join("\n");
        } else if (depth > 0) {
          const parts = [rest];
          i++;
          while (i < lines.length && depth > 0) { parts.push(lines[i]); depth += bracketDelta(lines[i]); if (depth > 0) i++; }
          val = parts.join("\n");
        }
        const arrow = !val.includes("\n") ? splitArrow(val) : undefined;
        const sensitive = val.includes("(sensitive value)") || val === "<sensitive>";
        outputs.push({ op, name, before: arrow?.[0], after: arrow?.[1], value: val, sensitive, from: start, to: i });
        i++;
      }
      continue;
    }

    // Outputs: at the end of `terraform apply`
    if (/^Outputs:\s*$/.test(raw) && sawPlanSignal) {
      const parsed = parseOutputEntries(lines, i + 1);
      if (parsed) { appliedOutputs = parsed; break; }
      continue;
    }

    // Resource header: # <address> <reason>
    const hm = raw.match(HEADER_RE);
    if (hm) {
      const start = i;
      const address = hm[1];
      let reason = (hm[2] + hm[3]).trim();
      let j = i + 1;
      // Skip any extra comment lines like "# (because ...)" or "# (moved from ...)"
      while (j < lines.length && /^\s*#/.test(lines[j])) {
        const extra = lines[j].replace(/^\s*#\s*/, "").trim();
        if (extra && !reason.includes(extra)) reason = `${reason} ${extra}`;
        j++;
      }
      const bm = j < lines.length ? lines[j].match(BLOCK_RE) : null;
      if (bm) {
        sawPlanSignal = true;
        const symbol = bm[2] ?? "";
        const baseIndent = bm[1].length + symbol.length + bm[3].length;
        const type = bm[5];
        const name = address.replace(/^.*\./, ""); // keeps index e.g. public[0]
        const action = actionOf(symbol, reason);
        let k = j + 1;
        let hd: string | undefined;
        while (k < lines.length) {
          const l = lines[k];
          if (hd !== undefined) { if (l.trim() === hd) hd = undefined; k++; continue; }
          const lead = l.match(/^\s*/)![0].length;
          if (lead === baseIndent && /^\s*\}\s*$/.test(l)) break;
          const hdm = l.match(HEREDOC_RE);
          if (hdm) hd = hdm[1];
          k++;
        }
        const closeLine = k < lines.length ? k : lines.length - 1;
        const { changes, forces } = extractBody(lines, j + 1, closeLine, baseIndent, action);
        resources.push({ address, type, name, action, symbol, reason, forces, changes, from: start, to: closeLine });
        i = closeLine;
        continue;
      }
    }
  }

  if (resources.length || outputs.length || appliedOutputs.length || (sawPlanSignal && (planCounts || appliedCounts))) {
    const replace = resources.filter((r) => r.action === "replace").length;
    const add = planCounts ? planCounts.add : resources.filter((r) => r.action === "create" || r.action === "replace").length;
    const change = planCounts ? planCounts.change : resources.filter((r) => r.action === "update").length;
    const destroy = planCounts ? planCounts.destroy : resources.filter((r) => r.action === "destroy" || r.action === "replace").length;
    // Destroy and replace first, then update, create, and others; keep original order within each group.
    resources.sort((a, b) => ACTION_ORDER[a.action] - ACTION_ORDER[b.action]);
    return {
      kind: "plan",
      summary: {
        add, change, destroy, replace,
        applied: appliedCounts ? { add: appliedCounts.add, change: appliedCounts.change, destroy: appliedCounts.destroy } : undefined,
        noChanges,
        line: appliedCounts?.line ?? planCounts?.line,
      },
      resources,
      outputs,
      appliedOutputs,
      diagnostics,
    };
  }

  // Fallback: check if this is `terraform output` (key = value table)
  if (!command || (/\boutput\b/.test(command) && !/\s-(?:json|raw)\b/.test(command))) {
    const entries = parseOutputEntries(lines);
    if (entries) return { kind: "outputs", entries };
  }

  return undefined;
}
