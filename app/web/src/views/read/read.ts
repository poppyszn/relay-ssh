// The deterministic reading engine (without AI): understands output from any tool by its shape.
// Rules:
// - Exit code always wins over any parsed summary.
// - Anything unclear stays as original text (returns undefined).
// - Every label and row points back to the original line index so Copy never surprises.

import type { Work } from "../source";
import { buildSections, groupLines, type ReadLine, type Section } from "./sections";
import { extractTemplates, type TemplateTable } from "./templates";
import { lineTone, scanTokens, type LineTone } from "./tokens";

export type ReadShape = "tests" | "build" | "service" | "structured";

export interface SummaryPart {
  label: string;
  count: number;
  tone: "ok" | "warn" | "err" | "skip" | "neutral";
}

export interface ReadDoc {
  shape: ReadShape;
  headline: string;
  headlineTone: LineTone;
  exitCode: number;
  parts: SummaryPart[];
  duration?: string;
  addresses: { text: string; line: number }[];
  errors: ReadLine[];
  warnings: ReadLine[];
  templates: TemplateTable[];
  sections: Section[];
  lines: ReadLine[];
  changedCount: number;
  totalLines: number;
}

const TEST_SUMMARY = /\b(\d+)\s+(passed|failed|skipped|pending|errors?|failures?|passing|failing|ok)\b/gi;
const STEP_LINE = /^\s*(?:\[\d+\/\d+\]|Step\s+\d+(?:\/\d+)?|\d+\/\d+\s|=>|▸|▶|✓|✔|✗|✘|✖|Building|Compiling|Downloading|Installing|Linking|Bundling|Finished|Built|Transformed)/i;
const LISTEN_LINE = /\b(?:listening(?:\s+on)?|running(?:\s+at|\s+on)?|ready\s+in|started\s+server|serving\s+at|local:|network:|available\s+on)\b/i;

/** Computes which line indices are new/changed compared to a previous run of the same command. */
function diffLines(current: string[], previous?: string[]): Set<number> {
  const changed = new Set<number>();
  if (!previous?.length) return changed;
  const prevSet = new Set(previous.map((l) => l.trim()).filter(Boolean));
  for (let i = 0; i < current.length; i++) {
    const t = current[i].trim();
    if (t && !prevSet.has(t)) changed.add(i);
  }
  return changed;
}

/** Fast check used by detect() on the first 200 lines. Returns the shape if worth formatting, else undefined. */
export function looksReadable(lines: string[], exitCode = 0): { shape: ReadShape; sure: boolean } | undefined {
  const nonEmpty = lines.filter((l) => l.trim());
  if (nonEmpty.length < 3) return;

  let ok = 0, err = 0, warn = 0, skip = 0, steps = 0, files = 0, urls = 0, addrs = 0, listens = 0, durations = 0, sizes = 0;
  let testSummaryHits = 0;

  for (const l of nonEmpty) {
    const toks = scanTokens(l);
    const tone = lineTone(l, toks);
    if (tone === "ok") ok++;
    else if (tone === "err") err++;
    else if (tone === "warn") warn++;
    else if (tone === "skip") skip++;
    if (STEP_LINE.test(l)) steps++;
    if (LISTEN_LINE.test(l)) listens++;
    for (const t of toks) {
      if (t.kind === "file") files++;
      else if (t.kind === "url") urls++;
      else if (t.kind === "addr") addrs++;
      else if (t.kind === "duration") durations++;
      else if (t.kind === "size") sizes++;
    }
    TEST_SUMMARY.lastIndex = 0;
    if (TEST_SUMMARY.test(l)) testSummaryHits++;
  }

  // 1. Test runner output: pass/fail/skip lines or test summary counts
  if (testSummaryHits >= 1 && (ok + err + skip >= 2 || testSummaryHits >= 2)) {
    return { shape: "tests", sure: true };
  }
  if (ok + err + skip >= 3 && (ok + err >= 2)) {
    return { shape: "tests", sure: ok + err + skip >= 4 };
  }

  // 2. Running app / service output: listening/ready cue + URL or host:port
  if (listens >= 1 && (urls + addrs >= 1)) {
    return { shape: "service", sure: true };
  }

  // 3. Build / install / step output: multiple step lines or templates with sizes/durations
  const templates = extractTemplates(lines);
  if (steps >= 3 || (steps >= 2 && (durations >= 2 || sizes >= 2)) || (templates.length >= 1 && sizes >= 3)) {
    return { shape: "build", sure: steps >= 3 || sizes >= 3 };
  }

  // 4. Structured errors/warnings with file:line references or clear template tables
  if ((err >= 1 && files >= 2) || (err + warn >= 3 && files >= 1)) {
    return { shape: "structured", sure: exitCode !== 0 || err >= 2 };
  }
  if (templates.length >= 1 && templates.reduce((n, t) => n + t.rows.length, 0) >= 4) {
    return { shape: "structured", sure: false };
  }

  return undefined;
}

/** Full sliced parser for the reading engine. */
export function* parseRead(
  rawLines: string[],
  _command: string,
  exitCode = 0,
  prevLines?: string[],
): Work<ReadDoc | undefined> {
  const guess = looksReadable(rawLines.slice(0, 200), exitCode);
  if (!guess) return undefined;

  const changed = diffLines(rawLines, prevLines);
  const grouped: ReadLine[] = [];
  for (let i = 0; i < rawLines.length; i += 200) {
    const chunk = rawLines.slice(i, i + 200);
    const local = groupLines(chunk, undefined);
    for (const l of local) {
      const idx = i + l.index;
      grouped.push({
        ...l,
        index: idx,
        trace: l.trace?.map((t) => i + t),
        changed: changed.has(idx),
      });
    }
    if (i + 200 < rawLines.length) yield;
  }

  const templates = extractTemplates(rawLines);
  const sections = buildSections(grouped);
  const errors = grouped.filter((l) => l.tone === "err");
  const warnings = grouped.filter((l) => l.tone === "warn");
  const passed = grouped.filter((l) => l.tone === "ok");
  const skipped = grouped.filter((l) => l.tone === "skip");

  // Extract unique URLs / host:port addresses with their line numbers
  const seenAddr = new Set<string>();
  const addresses: { text: string; line: number }[] = [];
  for (const l of grouped) {
    for (const t of l.tokens) {
      if ((t.kind === "url" || t.kind === "addr") && !seenAddr.has(t.text)) {
        seenAddr.add(t.text);
        addresses.push({ text: t.text, line: l.index });
      }
    }
  }

  // Last duration mentioned in the tail (often total runtime/build time)
  let duration: string | undefined;
  for (let i = grouped.length - 1; i >= Math.max(0, grouped.length - 12); i--) {
    const d = grouped[i].tokens.find((t) => t.kind === "duration");
    if (d) { duration = d.text; break; }
  }

  // Summary counts — extract explicit counts from test summary lines if present, else line counts
  let cPass = passed.length, cFail = errors.length, cWarn = warnings.length, cSkip = skipped.length;
  if (guess.shape === "tests") {
    let sp = 0, sf = 0, ss = 0;
    for (const l of rawLines) {
      TEST_SUMMARY.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = TEST_SUMMARY.exec(l))) {
        const n = Number(m[1]), w = m[2].toLowerCase();
        if (w.startsWith("pass") || w === "ok") sp = Math.max(sp, n);
        else if (w.startsWith("fail") || w.startsWith("err")) sf = Math.max(sf, n);
        else if (w.startsWith("skip") || w.startsWith("pend")) ss = Math.max(ss, n);
      }
    }
    if (sp || sf || ss) { cPass = sp; cFail = sf; cSkip = ss; }
  }

  const parts: SummaryPart[] = [];
  if (cPass) parts.push({ label: guess.shape === "tests" ? "passed" : "ok", count: cPass, tone: "ok" });
  if (cWarn) parts.push({ label: cWarn === 1 ? "warning" : "warnings", count: cWarn, tone: "warn" });
  if (cFail) parts.push({ label: guess.shape === "tests" ? "failed" : cFail === 1 ? "error" : "errors", count: cFail, tone: "err" });
  if (cSkip) parts.push({ label: "skipped", count: cSkip, tone: "skip" });

  // Exit code ALWAYS wins over any parsed summary.
  let headline: string;
  let headlineTone: LineTone;
  if (exitCode !== 0) {
    headlineTone = "err";
    headline = guess.shape === "tests"
      ? (cFail ? `Tests failed (exit ${exitCode})` : `Exited with code ${exitCode}`)
      : guess.shape === "build"
        ? `Build failed (exit ${exitCode})`
        : `Failed (exit ${exitCode})`;
  } else if (guess.shape === "tests") {
    headlineTone = cFail ? "err" : cWarn ? "warn" : "ok";
    headline = cFail ? "Tests reported failures" : "Tests passed";
  } else if (guess.shape === "service") {
    headlineTone = "ok";
    headline = addresses[0] ? `Running at ${addresses[0].text}` : "Service running";
  } else if (guess.shape === "build") {
    headlineTone = cFail ? "err" : cWarn ? "warn" : "ok";
    headline = duration ? `Built in ${duration}` : "Build finished";
  } else {
    headlineTone = cFail ? "err" : cWarn ? "warn" : "neutral";
    headline = cFail ? "Errors found" : cWarn ? "Warnings found" : "Structured output";
  }

  // Collapse quiet/passed sections by default when errors exist, so failures come first.
  for (const s of sections) {
    if (errors.length && s.tone !== "err" && s.lines.length > 4) s.collapsed = true;
  }

  return {
    shape: guess.shape,
    headline,
    headlineTone,
    exitCode,
    parts,
    duration,
    addresses,
    errors,
    warnings,
    templates,
    sections,
    lines: grouped,
    changedCount: changed.size,
    totalLines: rawLines.length,
  };
}
