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
}

/** Parses unified diff output (`git diff`, `diff -u`, patches) into per-file diff blocks. */
export function extractDiffFiles(raw: string[]): DiffFile[] {
  const files: DiffFile[] = [];
  let cur: DiffFile | undefined;
  let inHunk = false;

  const push = () => {
    if (cur && cur.lines.length) files.push(cur);
    cur = undefined;
    inHunk = false;
  };

  for (let i = 0; i < raw.length; i++) {
    const l = raw[i];
    const git = l.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (git) {
      push();
      cur = { name: git[2], added: 0, removed: 0, from: i, to: i, lines: [] };
      continue;
    }
    if (l.startsWith("--- ") && raw[i + 1]?.startsWith("+++ ")) {
      if (!cur) {
        const name = raw[i + 1].slice(4).replace(/^[ab]\//, "").split("\t")[0].trim() || "diff";
        cur = { name, added: 0, removed: 0, from: i, to: i, lines: [] };
      }
      i++; // skip +++ header line
      continue;
    }
    if (!cur) continue;
    if (l.startsWith("@@ ")) {
      inHunk = true;
      cur.to = i;
      cur.lines.push({ line: i, kind: "hunk", text: l });
      continue;
    }
    if (!inHunk) continue;
    if (l.startsWith("+") && !l.startsWith("+++")) {
      cur.added++;
      cur.to = i;
      cur.lines.push({ line: i, kind: "add", text: l });
    } else if (l.startsWith("-") && !l.startsWith("---")) {
      cur.removed++;
      cur.to = i;
      cur.lines.push({ line: i, kind: "del", text: l });
    } else if (l.startsWith(" ") || l === "") {
      cur.to = i;
      cur.lines.push({ line: i, kind: "ctx", text: l });
    }
  }
  push();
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
        tokens: l.tokens,
        changed: l.changed,
      });
    } else if (steps.length) {
      const prev = steps.at(-1)!;
      (prev.details ??= []).push({ line: l.index, text, tokens: l.tokens });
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
