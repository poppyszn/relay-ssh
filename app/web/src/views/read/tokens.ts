// Universal value extraction: finds values every tool prints alike, with exact [start, end] offsets
// pointing back to the original line so nothing is ever invented or lost.

export type TokenKind = "file" | "url" | "addr" | "duration" | "size" | "version" | "ok" | "warn" | "err" | "skip";

export interface Token {
  kind: TokenKind;
  start: number;
  end: number;
  text: string;
}

export type LineTone = "ok" | "warn" | "err" | "skip" | "neutral";

const RULES: [TokenKind, RegExp][] = [
  // URLs first so host:port inside URLs isn't double-matched
  ["url", /\bhttps?:\/\/[^\s"'<>)\]]+/g],
  // file:line(:col) — requires a path separator or known extension + colon + line number
  ["file", /(?<![\w/:])(?:[\w.@/-]+\/)?[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|svelte|vue|go|rs|py|rb|java|kt|c|cc|cpp|h|hpp|cs|php|sh|zsh|bash|tf|hcl|yaml|yml|json|toml|md|sql|css|scss|html):\d+(?::\d+)?/g],
  // host:port / IP:port
  ["addr", /\b(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|0\.0\.0\.0|\[::1?\]):\d{2,5}\b/g],
  // Durations: 12ms, 1.42s, 420µs, 3m12s
  ["duration", /(?<![\w.])\d+(?:\.\d+)?\s?(?:ms|µs|us|ns|s|min|m|h)(?![\w])/g],
  // Byte sizes: 14.2 kB, 992.5 KB, 1.4 GiB, 512MB
  ["size", /(?<![\w.])\d+(?:\.\d+)?\s?(?:[KMGT]i?B|kB|bytes?)(?![\w])/g],
  // Versions: v1.2.3, 1.22.0-rc.1 (at least major.minor.patch)
  ["version", /(?<![\w.])v?\d+\.\d+\.\d+(?:-[\w.-]+)?(?![\w.])/g],
  // Status symbols and words
  ["err", /(?:^|(?<=\s))(?:FAIL(?:ED)?|ERROR|ERR|FATAL|PANIC|✗|✘|✖)(?=$|[\s:.,;)\]])|(?:^|(?<=\s))error(?=(?:\[[^\]]+\])?:|\s+[A-Z]+\d+:)/g],
  ["warn", /(?:^|(?<=\s))(?:WARN(?:ING)?|DEPRECATED|⚠)(?=$|[\s:.,;)\]])/g],
  ["ok", /(?:^|(?<=\s))(?:PASS(?:ED)?|OK|DONE|SUCCESS|READY|✓|✔)(?=$|[\s:.,;)\]])|(?<=\.\.\.\s)ok(?=$|\s)/g],
  ["skip", /(?:^|(?<=\s))(?:SKIP(?:PED)?|PENDING|IGNORED|↓)(?=$|[\s:.,;)\]])|(?<=\.\.\.\s)ignored(?=$|\s)/g],
];

const STATUS = RULES.filter(([k]) => /^(err|warn|ok|skip)$/.test(k));

/** Extracts non-overlapping universal tokens from a single line, sorted by start offset. `status`: only what gives the line its tone. */
export function scanTokens(line: string, status = false): Token[] {
  const found: Token[] = [];
  if (line.length > 2000) return found; // minified or encoded: nothing to read, and slow to look through
  for (const [kind, re] of status ? STATUS : RULES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const start = m.index, end = start + m[0].length;
      // Avoid matching a lone "1s" inside random hex or "0 m" false positives
      if (kind === "duration" && /\s[ms]$/.test(m[0])) continue;
      if (found.some((t) => start < t.end && end > t.start)) continue;
      found.push({ kind, start, end, text: m[0] });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Overall semantic tone of a line from its tokens and common phrasing. */
export function lineTone(line: string, tokens: Token[]): LineTone {
  const trimmed = line.trim();
  if (!trimmed) return "neutral";
  if (tokens.some((t) => t.kind === "err") || /^\s*(?:--- FAIL:|Error:|TypeError:|SyntaxError:|ReferenceError:|AssertionError:|panic:|E\s{3,})/i.test(line)) return "err";
  if (tokens.some((t) => t.kind === "warn") || /^\s*warning(?:\[[^\]]+\])?:/i.test(line)) return "warn";
  if (tokens.some((t) => t.kind === "skip") || /^\s*--- SKIP:/.test(line)) return "skip";
  if (tokens.some((t) => t.kind === "ok") || /^\s*(?:--- PASS:|ok\s+\S+)/.test(line)) return "ok";
  return "neutral";
}
