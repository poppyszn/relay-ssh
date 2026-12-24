// The record of what agents ran, while Relay is open. ledger.ts reads what they report.
import { foretell } from "../assist/foretell.svelte";
import type { Effect } from "../assist/warning";
import type { Rec } from "../session/recorder";
import type { Session } from "../session/session.svelte";
import type { AgentId } from "./agents";
import { add, answered, blank, followed, heard, put, settle, type Entry } from "./ledger";
import type { Hook, Talk } from "./talk";

export interface Run { id: number; agent: AgentId; at: number; tab: number /* a session's id; 0: the sidebar */; place: string; folder: string }
let ids = 0;

class Ledger {
  entries: Entry[] = $state.raw([]);
  runs: Run[] = $state.raw([]);
  private blocks = new Map<number, WeakRef<Rec>>(); // the record keeps no output

  begin(agent: AgentId, s: Session | undefined, folder = ""): number {
    const id = ++ids;
    this.runs = [...this.runs.filter((r) => this.entries.some((e) => e.run === r.id)), { id, agent, at: Date.now(), tab: s?.id ?? 0, place: s ? Ledger.place(s) : "", folder }];
    return id;
  }
  static place(s: Session) { return `${s.where || "This Mac"}${s.conn?.production ? " · production" : ""}`; }

  private set(next: Entry[], s: Session) {
    const was = new Map(this.entries.map((e) => [e.id, e]));
    this.entries = next;
    for (const e of next) {
      const old = was.get(e.id);
      if (e.kind === "command" && e.what && e.state !== "refused" && (!old || old.what !== e.what)) this.look(e.id, s, e.what, e.where || (this.runs.find((r) => r.id === e.run)?.folder ?? ""));
    }
  }
  private look(id: number, s: Session, command: string, folder: string) {
    void foretell(s, command, folder).then((says) => { const e = this.entries.find((x) => x.id === id); if (e && e.what === command && !e.says.some((x) => /\d rows? /.test(x.text))) this.entries = put(this.entries, e, { says }); });
  }

  hook(run: number, s: Session, e: Hook, ask: string) {
    const r = this.runs.find((x) => x.id === run);
    if (r && !r.folder && e.cwd) this.runs = this.runs.map((x) => (x === r ? { ...r, folder: e.cwd! } : x));
    const next = heard(this.entries, e, ask, run, Date.now(), r?.folder || e.cwd || "");
    if (next !== this.entries) this.set(next, s);
  }
  talk(run: number, s: Session, was: Talk, now: Talk) { const next = followed(this.entries, was, now, run, Date.now()); if (next !== this.entries) this.set(next, s); }
  answer(run: number, ask: string, yes: boolean) { this.entries = answered(this.entries, run, ask, yes); }
  end(run: number) { this.entries = settle(this.entries, run, true); }

  /** For the sidebar, which knows itself what it does. */
  note(run: number, s: Session | undefined, more: Partial<Entry>): number {
    const e = blank(run, Date.now(), more);
    if (s) this.set(add(this.entries, e), s); else this.entries = add(this.entries, e);
    return e.id;
  }
  change(id: number, more: Partial<Entry>, r?: Rec) {
    if (r) this.blocks.set(id, new WeakRef(r));
    this.entries = put(this.entries, this.entries.find((e) => e.id === id), more);
  }
  block(e: Entry) { return this.blocks.get(e.id)?.deref(); }

  /** What was said beside a question, with the rows counted. */
  said(command: string, says: Effect[]) {
    const e = this.entries.findLast((x) => x.what === command.trim() && x.how === "asked" && x.state === "running");
    if (e) this.entries = put(this.entries, e, { says });
  }
  clear() { this.entries = []; this.blocks.clear(); }
}
export const ledger = new Ledger();
