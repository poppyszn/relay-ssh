// Structural template clustering: finds lines printed from the same template so their
// changing parts can be shown as aligned columns, without hardcoding any tool.

export interface TemplateTable {
  from: number; // first line index
  to: number;   // last line index (inclusive)
  headers: string[];
  rows: { line: number; cells: string[] }[];
}

// Split a line into alternating whitespace-separated chunks, preserving key delimiters.
const SPLIT = /\S+/g;

/** Normalizes a token into a structural shape so lines from the same template share a signature. */
function shapeOf(word: string): string {
  if (/^\d+(?:\.\d+)?(?:ms|µs|us|s|min|m|h)$/.test(word)) return "<DUR>";
  if (/^\d+(?:\.\d+)?(?:[KMGT]i?B|kB|B)$/.test(word)) return "<SIZE>";
  if (/^v?\d+\.\d+\.\d+/.test(word)) return "<VER>";
  if (/^\d+(?:\.\d+)?%?$/.test(word)) return "<NUM>";
  if (/^(?:ok|PASS|FAIL|SKIP|✓|✔|✗|✘|✖|\?|---)$/.test(word)) return "<STAT>";
  if (/[/.]/.test(word) && word.length > 3) return "<PATH>";
  return word;
}

/** Infers a plain-English column label from the values in a varying slot. */
function guessHeader(values: string[], index: number): string {
  const sample = values.filter(Boolean);
  if (!sample.length) return `Col ${index + 1}`;
  if (sample.every((v) => /^\d+(?:\.\d+)?\s?(?:ms|µs|us|s|min|m|h)$/.test(v))) return "Time";
  if (sample.every((v) => /^\d+(?:\.\d+)?\s?(?:[KMGT]i?B|kB|B)$/.test(v))) return "Size";
  if (sample.every((v) => /^(?:ok|PASS|FAIL|SKIP|✓|✔|✗|✘|✖|\?)$/.test(v))) return "Status";
  if (sample.every((v) => /^v?\d+\.\d+/.test(v))) return "Version";
  if (sample.every((v) => /^\d+(?:\.\d+)?%?$/.test(v))) return "Count";
  if (sample.every((v) => /\//.test(v) || /\.\w{1,5}(?::\d+)?$/.test(v))) return "Target";
  return index === 0 ? "Item" : `Value ${index + 1}`;
}

/**
 * Finds contiguous runs of >= 3 lines that share the exact same token count and template skeleton,
 * where 2..5 slots vary cleanly across rows.
 */
export function extractTemplates(lines: string[]): TemplateTable[] {
  const parsed = lines.map((l) => {
    const words = l.match(SPLIT) ?? [];
    return { words, sig: words.length >= 2 && words.length <= 12 ? words.map(shapeOf).join(" ") : "" };
  });

  const out: TemplateTable[] = [];
  let i = 0;
  while (i < parsed.length) {
    const sig = parsed[i].sig;
    if (!sig) { i++; continue; }
    let j = i + 1;
    while (j < parsed.length && parsed[j].sig === sig) j++;
    const count = j - i;
    if (count >= 3) {
      const cols = parsed[i].words.length;
      const varying: number[] = [];
      for (let c = 0; c < cols; c++) {
        const uniq = new Set<string>();
        for (let r = i; r < j; r++) uniq.add(parsed[r].words[c]);
        if (uniq.size > 1) varying.push(c);
      }
      // Require 2..5 varying slots, or 1 varying slot alongside a status/time/size column
      if (varying.length >= 2 && varying.length <= 5) {
        const headers = varying.map((c, idx) => guessHeader(
          Array.from({ length: count }, (_, k) => parsed[i + k].words[c]),
          idx,
        ));
        const rows = Array.from({ length: count }, (_, k) => ({
          line: i + k,
          cells: varying.map((c) => parsed[i + k].words[c]),
        }));
        out.push({ from: i, to: j - 1, headers, rows });
      }
    }
    i = j;
  }
  return out;
}
