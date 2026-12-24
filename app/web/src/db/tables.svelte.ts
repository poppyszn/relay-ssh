// The tables of a Postgres tab. It has no connection of its own: each statement is typed at the tab's psql, one after
// the other, so the database's rules, an open transaction and the sign-in are the same, and all of it can be read there.
import type { Rec } from "../session/recorder";
import { broken, connect, fields, listing, PAGE, query, read, readFields, readListing, rows, wrong, type Field, type Look, type Relation } from "./sql";

export interface Psql { cwd: string; ranOut(line: string): Promise<Rec>; send(text: string): void; readonly running: boolean }
const lines = (r: Rec) => r.pieces.flatMap((p) => p.text.split("\n"));
const STALE = new Error("something else was asked for since");

export class Tables {
  database = $state(""); // the one that was listed
  databases: string[] = $state.raw([]);
  tables: Relation[] = $state.raw([]);
  table: Relation | undefined = $state.raw();
  fields: Field[] = $state.raw([]);
  look: Look = $state.raw({ filters: [], page: 0 });
  rows: (string | null)[][] = $state.raw([]);
  more = $state(false);
  page: "rows" | "query" = $state("rows");
  text = $state(""); // the query that is being written
  result: Rec | undefined = $state.raw();
  busy = $state(0);
  problem = $state("");
  loaded = $state(false);
  private last: Promise<unknown> = Promise.resolve();
  private turn = 0;
  private able = false; // psql is new enough

  constructor(private psql: Psql) {}

  /** One statement after the other. What nobody waits for any more isn't begun. */
  private run(line: string, still: () => boolean): Promise<Rec> {
    const next = this.last.then(() => { if (!still()) throw STALE; return this.psql.ranOut(line); });
    this.last = next.catch(() => {});
    return next;
  }
  /** Runs what a click asked for. A later click makes an earlier one's answer worthless. */
  private async ask(work: (get: (line: string) => Promise<string[]>, still: () => boolean) => Promise<void>) {
    const turn = ++this.turn, still = () => turn === this.turn;
    this.busy++;
    this.problem = "";
    try {
      await work(async (line) => {
        const r = await this.run(line, still), said = lines(r);
        if (!still()) throw STALE;
        if (r.exitCode) throw new Error(wrong(said) ?? "The database refused this");
        return said;
      }, still);
    } catch (e) { if (e !== STALE && still()) this.problem = (e as Error).message; }
    this.busy--;
  }

  /** Lists what is there, unless it is known. */
  open(again = false) {
    if (!again && this.loaded && this.database === this.psql.cwd) return Promise.resolve();
    return this.ask(async (get) => { await this.list(get); if (again && this.table) await this.load(get); });
  }
  private async list(get: (line: string) => Promise<string[]>) {
    if (!this.able) {
      const v = Number((await get("\\echo :VERSION_NUM")).find((l) => /^\d{5,6}$/.test(l)));
      if (!(v >= 130000)) throw new Error("This needs psql 13 or newer. The prompt works as before");
      this.able = true;
    }
    const got = readListing(await get(listing()));
    if (this.database !== this.psql.cwd) this.leave();
    this.databases = got.databases; this.tables = got.tables; this.database = this.psql.cwd; this.loaded = true;
    if (this.table && !got.tables.some((t) => same(t, this.table!))) this.leave();
  }
  private leave() { this.table = undefined; this.fields = []; this.rows = []; this.more = false; this.look = { filters: [], page: 0 }; }

  pick(t: Relation) {
    this.page = "rows";
    if (this.table && same(this.table, t) && this.fields.length) return Promise.resolve();
    this.leave();
    this.table = t;
    return this.ask((get) => this.load(get));
  }
  private async load(get: (line: string) => Promise<string[]>) {
    const t = this.table!, f = readFields(await get(fields(t)));
    if (!f.length) throw new Error("This table has no columns that can be read");
    this.fields = f;
    await this.turnTo(get, this.look);
  }
  private async turnTo(get: (line: string) => Promise<string[]>, look: Look) {
    const said = await get(rows(this.table!, this.fields, look)), got = read(said), lost = broken(said);
    this.rows = got.slice(0, PAGE); this.more = got.length + lost > PAGE; this.look = look;
    if (lost) this.problem = `${lost} of these rows can't be shown here. The prompt has them as they were printed`;
  }
  /** Other filters, another order or another page. What is on screen stays until the answer is there. */
  see(next: Partial<Look>) { if (this.table && this.fields.length) return this.ask((get) => this.turnTo(get, { ...this.look, page: 0, ...next })); }
  sort(column: string) {
    const s = this.look.sort;
    return this.see({ sort: s?.column !== column ? { column, down: false } : s.down ? undefined : { column, down: true } });
  }

  use(database: string) {
    if (database === this.psql.cwd) return this.open();
    const line = connect(database);
    if (!line) { this.problem = "This name has to be connected to at the prompt"; return; }
    return this.ask(async (get) => {
      const said = await get(line);
      if (this.psql.cwd !== database) throw new Error(wrong(said) ?? `psql is still connected to ${this.psql.cwd}`);
      await this.list(get);
    });
  }

  /** Runs what is in the box, as it stands. */
  ran() {
    const line = query(this.text);
    if (!line) return;
    this.result = undefined;
    return this.ask(async (_, still) => { const r = await this.run(line, still); if (still()) this.result = r; });
  }
  stop() { if (this.psql.running) this.psql.send("\x03"); }
}
export const same = (a: Relation, b: Relation) => a.name === b.name && a.schema === b.schema;
