// Sections and stack-trace grouping: splits output by blank lines, rules and headings,
// and attaches stack traces directly beneath their parent error line.

import { lineTone, scanTokens, type LineTone, type Token } from "./tokens";

export interface ReadLine {
  index: number;
  text: string;
  tokens: Token[];
  tone: LineTone;
  trace?: number[]; // attached stack-trace / detail line indices under an error or item
  changed?: boolean; // differs from the previous run of the same command
}

export interface Section {
  id: string;
  title: string;
  tone: LineTone;
  from: number;
  to: number;
  lines: ReadLine[];
  collapsed?: boolean;
}

const RULE = /^\s*(?:[-=─━═_*]{4,})\s*$/;
const TRACE = /^(?:\s{2,}at\s|\s+File\s+"|\t\S+\.(?:go|py|rs|ts|js|java):\d+|\s+\S+\.(?:go|py|rs|ts|js|java):\d+|\s+Caused by:|\s*\|\s|\s+\^+\s*$|\s+Expected:|\s+Received:|\s+Actual:|\s+goroutine\s+\d+)/;

/** Attaches stack-trace / error-detail lines directly under their parent error line. A part at a time goes on with the same `out`. */
export function groupLines(raw: string[], changedLines?: Set<number>, out: ReadLine[] = [], from = 0, to = raw.length): ReadLine[] {
  for (let i = from; i < Math.min(to, raw.length); i++) {
    const text = raw[i];
    const tokens = scanTokens(text);
    const tone = lineTone(text, tokens);
    const prev = out.at(-1);
    if (prev && prev.tone === "err" && text.trim() && (TRACE.test(text) || (/^\s{2,}\S/.test(text) && tone === "neutral"))) {
      (prev.trace ??= []).push(i);
      continue;
    }
    out.push({ index: i, text, tokens, tone, changed: changedLines?.has(i) });
  }
  return out;
}

/** Splits grouped lines into sections using horizontal rules, blank-line blocks, or headings. */
export function buildSections(lines: ReadLine[]): Section[] {
  const sections: Section[] = [];
  let cur: ReadLine[] = [];
  let title = "";

  const flush = () => {
    const nonEmpty = cur.filter((l) => l.text.trim() && !RULE.test(l.text));
    if (!nonEmpty.length) { cur = []; title = ""; return; }
    const from = nonEmpty[0].index;
    const last = nonEmpty.at(-1)!;
    const to = last.trace?.at(-1) ?? last.index;
    const tone: LineTone =
      nonEmpty.some((l) => l.tone === "err") ? "err" :
      nonEmpty.some((l) => l.tone === "warn") ? "warn" :
      nonEmpty.some((l) => l.tone === "ok") ? "ok" :
      "neutral";
    const heading = title || nonEmpty[0].text.trim().slice(0, 72);
    sections.push({ id: `s-${from}`, title: heading, tone, from, to, lines: nonEmpty });
    cur = [];
    title = "";
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const trimmed = l.text.trim();
    if (!trimmed) {
      if (cur.length >= 2) flush();
      continue;
    }
    if (RULE.test(trimmed)) {
      if (cur.length) flush();
      continue;
    }
    // Explicit section headers (e.g. "=== RUN ...", "FAIL ...", "Errors:", "Build output:")
    if (cur.length >= 2 && /^(?:=== |--- FAIL|FAIL\s+\S|Error:|Warnings?:|Summary:|Results?:|[A-Z][A-Za-z0-9 _-]{2,36}:$)/.test(trimmed)) {
      flush();
      title = trimmed.replace(/:$/, "");
    }
    cur.push(l);
  }
  flush();
  return sections;
}
