// Reads lines that start with a time, or that are JSON with a level and a message.
import type { Work } from "./source";

export type Level = "" | "trace" | "debug" | "info" | "warn" | "error";
export interface Entry {
  line: number;
  time: string;
  level: Level;
  word: string; // the level as printed
  from: number; // where the message starts in the line
  message?: string; // for JSON
  fields?: string; // and the rest of it
  source?: string; // which process or container said it, as pm2 and docker compose print
  more: number; // lines after it that belong to it, such as a stack trace
  times: number; // how often it was printed in a row, when only the time differs
}

const DATE = String.raw`\d{4}[-/]\d\d[-/]\d\d`, CLOCK = String.raw`\d\d:\d\d:\d\d(?:[.,]\d+)?`;
const TIME = new RegExp(String.raw`^\W{0,2}(?:(${DATE})[T ](${CLOCK})\s?(?:Z\b|UTC\b|[+-]\d\d:?\d\d\b)?|((?:Mon |Tue |Wed |Thu |Fri |Sat |Sun )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ \d]\d (?:\d{4} )?${CLOCK})|(${CLOCK}))[\])]?:?\s*`);
const KLOG = /^([IWEF])\d{4} (\d\d:\d\d:\d\d\.\d+)\s+/;
const ACCESS = new RegExp(String.raw`^\S+ \S+ \S+ \[(\d\d/\w{3}/\d{4}):(${CLOCK}) [+-]\d{4}\] `);
const WORDS = "TRACE|DEBUG|DBG|INFO|INF|NOTICE|WARNING|WARN|WRN|ERROR|ERR|FATAL|CRITICAL|CRIT|PANIC|EMERG|ALERT|SEVERE";
const FIRST = new RegExp(String.raw`^[\[(<]?(${WORDS})[\])>]?(?=[\s:|]|$)[:|]?\s*`, "i");
const NAMED = new RegExp(String.raw`\b(?:level|lvl|severity)=["']?(${WORDS})\b`, "i");
const WITHIN = new RegExp(String.raw`[\[(<](${WORDS})[\])>]|\s(${WORDS.replace(/\|ERR\b/, "")})[\s:]`);
const level = (w: string): Level => {
  const c = w[0].toLowerCase();
  return c === "t" ? "trace" : c === "d" ? "debug" : c === "i" || c === "n" ? "info" : c === "w" ? "warn" : "error";
};

type Head = Omit<Entry, "line" | "more" | "times">;
// "6|api  | ", as pm2 prints, and "web-1  | ", as docker compose does. A name without a number could be anything,
// so it counts only before something that starts an entry by itself.
const TAG = /^(\d+\|[^|]{1,64}?|[\w.-]{1,64}[-_]\d+)\s*\| ?/, NAME = /^([A-Za-z][\w.-]{0,63})\s+\| /;

/** The source, time and level a line starts with, if it has any. */
export function head(line: string): Head | undefined {
  const t = TAG.exec(line), tag = t ?? NAME.exec(line);
  if (!tag) return untagged(line);
  const rest = line.slice(tag[0].length), h = untagged(rest);
  if (h) return { ...h, from: h.from + tag[0].length, source: tag[1] };
  if (t && rest.trim() && !/^(\s|at |Caused by|[}\])])/.test(rest)) return { time: "", level: "", word: "", from: tag[0].length, source: tag[1] };
}

function untagged(line: string): Head | undefined {
  if (line.charCodeAt(0) === 123) return json(line);
  const k = KLOG.exec(line);
  if (k) return { time: k[2], level: level(k[1] === "F" ? "e" : k[1]), word: { I: "INFO", W: "WARN", E: "ERROR", F: "FATAL" }[k[1]]!, from: k[0].length };
  const a = ACCESS.exec(line);
  if (a) { const code = /" (\d)\d\d /.exec(line)?.[1]; return { time: a[2], level: code === "5" ? "error" : code === "4" ? "warn" : "", word: code === "5" ? "5xx" : code === "4" ? "4xx" : "", from: 0 }; }
  const m = TIME.exec(line);
  let from = m ? m[0].length : 0;
  const rest = line.slice(from), l = FIRST.exec(rest), time = m ? (m[1] ? `${m[1]} ${m[2]}` : m[3] ?? m[4]) : "";
  if (l && (m || l[1] === l[1].toUpperCase())) return { time, level: level(l[1]), word: l[1].toUpperCase(), from: from + l[0].length };
  if (!m) return;
  const near = rest.slice(0, 200), w = NAMED.exec(near) ?? WITHIN.exec(near), word = w && (w[1] ?? w[2]);
  return { time, level: word ? level(word) : "", word: word ? word.toUpperCase() : "", from };
}

const WORD_ONLY = new RegExp(`^(${WORDS})$`);
const pick = (o: Record<string, unknown>, names: string[]) => names.find((n) => o[n] !== undefined && o[n] !== null);
function json(line: string): Head | undefined {
  let o: Record<string, unknown>;
  try { o = JSON.parse(line); } catch { return; }
  const t = pick(o, ["time", "ts", "timestamp", "@timestamp", "datetime", "date"]), l = pick(o, ["level", "severity", "lvl", "levelname", "log.level"]), m = pick(o, ["msg", "message", "event", "error"]);
  if (!l && !(t && m)) return;
  let time = "", word = "";
  if (t) {
    const v = o[t], n = typeof v === "number" ? new Date(v > 1e11 ? v : v * 1000) : undefined;
    time = n ? (Number.isNaN(+n) ? String(v) : n.toISOString().replace("T", " ").replace("Z", "")) : String(v).replace("T", " ").replace(/(Z|[+-]\d\d:?\d\d)$/, "");
  }
  if (l) { const v = o[l]; word = (typeof v === "number" ? ["TRACE", "TRACE", "DEBUG", "INFO", "WARN", "ERROR", "FATAL"][Math.min(6, Math.floor(v / 10))] : String(v)).toUpperCase(); }
  const rest = Object.entries(o).filter(([k]) => k !== t && k !== l && k !== m).map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`);
  return { time, level: WORD_ONLY.test(word) ? level(word) : "", word, from: 0, message: m ? String(o[m]) : "", fields: rest.join("  ") };
}

/** An entry on screen, and how many like it are folded into it. */
export interface Row { at: number; times: number; until: number; more: number }

export class Log {
  entries: Entry[] = [];
  levels = false;
  /** Everyone who said something. One alone isn't worth a column. */
  sources = new Set<string>();
  /** Every time is on the same day, so only the clock is shown. */
  day: string | undefined;
  private at = 0;

  /** Reads the lines that are new since the last call. */
  *read(lines: string[], end = lines.length): Work<this> {
    for (; this.at < end; this.at++) {
      const i = this.at, h = head(lines[i]) ?? (/^\S+\.log last \d+ lines:$/.test(lines[i]) ? { time: "", level: "" as Level, word: "", from: 0 } : undefined), last = this.entries.at(-1);
      if (!h) {
        if (last) { if (lines[i].trim()) last.more = i - last.line; }
        else if (lines[i].trim()) this.entries.push({ line: i, time: "", level: "", word: "", from: 0, more: 0, times: 1 });
        continue;
      }
      if (h.word) this.levels = true;
      if (h.source) this.sources.add(h.source);
      const day = /^\d{4}.\d\d.\d\d/.exec(h.time)?.[0] ?? "";
      if (h.time) this.day = this.day === undefined || this.day === day ? day : "";
      this.entries.push({ line: i, ...h, more: 0, times: 1 });
      if (i % 500 === 499) yield;
    }
    return this;
  }

  clock(e: Entry) { return this.day && e.time.startsWith(this.day) ? e.time.slice(this.day.length).trim() : e.time; }

  /** Entries to show: those the filter lets through, with repeats folded onto the first unless opened. */
  shown(lines: string[], filter: string, open: Set<number>): Row[] {
    const f = words(filter), out: Row[] = [];
    const said = (e: Entry) => `${e.source ?? ""} ${e.message === undefined ? lines[e.line].slice(e.from) : `${e.message}  ${e.fields}`}`;
    let held = "", first = -1;
    this.entries.forEach((e, i) => {
      if (filter && !matches(e, lines, f)) { return; }
      const s = e.more ? "" : `${e.level} ${said(e)}`, last = out.at(-1);
      if (last && s && s === held && !open.has(first)) { last.times++; last.until = i; return; }
      if (!(s && s === held)) first = i;
      held = s;
      out.push({ at: i, times: 1, until: i, more: e.more });
    });
    return out;
  }
}

interface Filter { levels: string[]; words: string[] }
export function words(filter: string): Filter {
  const f: Filter = { levels: [], words: [] };
  for (const w of filter.toLowerCase().split(/\s+/).filter(Boolean)) {
    if (w.startsWith("level:")) f.levels.push(...w.slice(6).split(",").filter(Boolean).map((l) => (/^(err|fatal|crit|panic)/.test(l) ? "error" : l.startsWith("warn") ? "warn" : l)));
    else f.words.push(w);
  }
  return f;
}
function matches(e: Entry, lines: string[], f: Filter): boolean {
  if (f.levels.length && !f.levels.some((l) => e.level && e.level.startsWith(l))) return false;
  return f.words.every((w) => { for (let i = e.line; i <= e.line + e.more; i++) if (lines[i].toLowerCase().includes(w)) return true; return false; });
}
