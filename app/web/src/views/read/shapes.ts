// Shape-specific extractors for the deterministic reading engine:
// unified diffs, key-value blocks, build/install timelines, and test assertion diffs.

import type { DiffLine } from "../blocks/DiffBlock.svelte";
import type { KVItem } from "../blocks/KeyValues.svelte";
import type { StepItem } from "../blocks/Timeline.svelte";
import type { ReadLine } from "./sections";
import { scanTokens } from "./tokens";

export interface DiffFile {
  name: string;
  added: number;
  removed: number;
  from: number;
  to: number;
  lines: DiffLine[];
  before: { line: number; text: string }[]; // what was printed before it, such as a commit's message
  after?: { line: number; text: string }[]; // and after the last one
}

const HEADER = /^(?:index [0-9a-f]+\.\.|(?:old|new|deleted file|new file) mode |(?:dis)?similarity index )/;

/** Parses unified diff output (`git diff`, `diff -u`, patches) into per-file diff blocks. */
export function extractDiffFiles(raw: string[]): DiffFile[] {
  const files: DiffFile[] = [];
  let cur: DiffFile | undefined;
  let left = 0, right = 0; // lines the hunk still has on each side: only they say where it ends
  let before: DiffFile["before"] = [];

  const push = () => {
    if (cur?.lines.length) files.push(cur);
    else if (cur) before = [...cur.before, ...before]; // only renamed, or binary: its notes go to the next
    cur = undefined;
  };
  const start = (name: string, i: number) => { push(); cur = { name, added: 0, removed: 0, from: i, to: i, lines: [], before }; before = []; };

  for (let i = 0; i < raw.length; i++) {
    const l = raw[i];
    if (cur && (left > 0 || right > 0)) {
      const kind = l[0] === "+" ? "add" : l[0] === "-" ? "del" : l === "" || l[0] === " " ? "ctx" : l[0] === "\\" ? "note" : undefined;
      if (kind) {
        if (kind === "add") { cur.added++; right--; } else if (kind === "del") { cur.removed++; left--; } else if (kind === "ctx") { left--; right--; }
        cur.to = i;
        cur.lines.push({ line: i, kind: kind === "note" ? "ctx" : kind, text: l });
        continue;
      }
      left = right = 0; // cut short
    }
    const git = l.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (git) {
      start(git[2], i);
      continue;
    }
    if (l.startsWith("--- ") && raw[i + 1]?.startsWith("+++ ")) {
      if (!cur || cur.lines.length) {
        const name = raw[i + 1].slice(4).replace(/^[ab]\//, "").split("\t")[0].trim() || "diff";
        start(name, i);
      }
      i++; // skip +++ header line
      continue;
    }
    const hunk = cur && l.match(/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/);
    if (cur && hunk) {
      left = +(hunk[1] ?? 1); right = +(hunk[2] ?? 1);
      cur.to = i;
      cur.lines.push({ line: i, kind: "hunk", text: l });
      continue;
    }
    if (cur && l[0] === "\\") { cur.to = i; cur.lines.push({ line: i, kind: "ctx", text: l }); continue; } // "No newline at end of file"
    if (l.trim() && !HEADER.test(l)) before.push({ line: i, text: l });
  }
  push();
  if (before.length && files.length) files.at(-1)!.after = before;
  return files;
}

const KV_LINE = /^\s*([A-Za-z][A-Za-z0-9 _./-]{1,28}):\s+(.+?)\s*$/;

/** Extracts structured `Key: Value` pairs (HTTP headers, systemctl status, info commands). */
export function extractKeyValues(raw: string[]): KVItem[] {
  const items: KVItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i].match(KV_LINE);
    if (!m) continue;
    const key = m[1].trim(), value = m[2].trim();
    // Skip URL schemes or timestamps mistaken for keys (e.g. "https", "12:34:56")
    if (/^https?$/i.test(key) || /\d{2}:\d{2}/.test(key)) continue;
    const tokens = scanTokens(value);
    const copyable = tokens.some((t) => t.kind === "url" || t.kind === "addr");
    items.push({ key, value, line: i, tokens, copyable });
  }
  return items;
}

const STEP_HEAD = /^\s*(?:\[\d+\/\d+\]|Step\s+\d+(?:\/\d+)?|\d+\/\d+\s|=>|▸|▶|✓|✔|✗|✘|✖|Building|Compiling|Downloading|Installing|Linking|Bundling|Finished|Built|Transformed|Fetching|Resolving|Updating|Applying|Migrating)/i;

/** Extracts a timeline of steps from build/install/migration output. */
export function extractSteps(grouped: ReadLine[]): StepItem[] {
  const steps: StepItem[] = [];
  for (const l of grouped) {
    const text = l.text.trim();
    if (!text) continue;
    const isHead = STEP_HEAD.test(l.text) || l.tone === "err" || l.tone === "warn";
    if (isHead) {
      const dur = l.tokens.find((t) => t.kind === "duration")?.text;
      steps.push({
        id: `step-${l.index}`,
        line: l.index,
        label: text,
        tone: l.tone,
        duration: dur,
        tokens: scanTokens(text), // the label has no indentation, so neither can its offsets
        changed: l.changed,
      });
    } else if (steps.length) {
      const prev = steps.at(-1)!;
      (prev.details ??= []).push({ line: l.index, text, tokens: scanTokens(text) });
    }
  }
  return steps;
}

/** Extracts an inline assertion diff (Expected/Received, -/+, want/got) from a failing test's trace. */
export function extractAssertionDiff(raw: string[], trace?: number[]): DiffLine[] {
  if (!trace?.length) return [];
  const out: DiffLine[] = [];
  for (const idx of trace) {
    const l = raw[idx] ?? "";
    const t = l.trimStart();
    if (/^(?:Expected:|-\s+Expected|want[: ]|-\s+\S)/.test(t)) out.push({ line: idx, kind: "del", text: l });
    else if (/^(?:Received:|Actual:|\+\s+Received|got[: ]|\+\s+\S)/.test(t)) out.push({ line: idx, kind: "add", text: l });
  }
  return out.length >= 2 ? out : [];
}
