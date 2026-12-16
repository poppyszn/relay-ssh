// The window: its tabs, what each is called, and every action a menu item or shortcut can name.
import { ask } from "./control";
import { blank } from "./connections";
import { base, elapsed } from "./format";
import { Session, type Connection, type Target } from "./session/session.svelte";
import { save, settings, zoom } from "./settings.svelte";

class App {
  tabs: Session[] = $state.raw([]);
  active = $state(0); // a session's id
  overlay: "" | "open" | "palette" | "shortcuts" = $state("");
  finding = $state(false);
  closing: Session | undefined = $state.raw();
  quitting = $state(false);
  connections: Connection[] = $state.raw([]);
  sidebar = $state(false);
  editing: Connection | undefined = $state.raw(); // in the sidebar's form; without an id it is new
  deleting: Connection | undefined = $state.raw();
  importing = $state(false);
  missing: string[] = $state.raw([]); // programs a saved connection needs that aren't installed
  private checked = new Map<string, Promise<void>>();
  problem = $state(""); // why the connections couldn't be read

  get current() { return this.tabs.find((t) => t.id === this.active); }

  open(target: Target = { kind: "local" }) {
    const s = new Session(target);
    const at = this.tabs.findIndex((t) => t.id === this.active);
    this.tabs = [...this.tabs.slice(0, at + 1), s, ...this.tabs.slice(at + 1)];
    this.select(s);
    return s;
  }

  select(s: Session | undefined) {
    if (!s) return;
    if (this.finding) this.stopFinding();
    this.active = s.id;
    s.unseen = "";
  }

  close(s = this.current, sure = false) {
    if (!s) return;
    if (!sure && s.running && s.phase === "live" && !(s.remote && !s.integrated && !s.full)) { this.closing = s; return; }
    this.closing = undefined;
    const at = this.tabs.indexOf(s);
    s.dispose();
    this.tabs = this.tabs.filter((t) => t !== s);
    if (!this.tabs.length) void ask("quit");
    else if (s.id === this.active) this.select(this.tabs[Math.min(at, this.tabs.length - 1)]);
  }

  /** Tabs with something to lose. A remote shell counts as a session, its login is not "running". */
  get busy() { return this.tabs.filter((t) => t.phase === "live" && t.running && !(t.remote && t.command === t.heading) && !t.dialled); }
  get remote() { return this.tabs.filter((t) => t.phase === "live" && (t.remote || t.away || t.dialled)); }

  quit(sure = false) {
    void ask("quitting"); // tells Go the page is alive and deciding
    if (sure || this.quitting || (!this.busy.length && !this.remote.length)) void ask("quit");
    else { this.overlay = ""; this.closing = undefined; this.quitting = true; }
  }

  async load() {
    try { this.connections = (await ask<Connection[] | null>("connections")) ?? []; this.problem = ""; }
    catch (e) { this.problem = (e as Error).message; }
  }

  /** Asks once for each program. The answer takes as long as opening a shell, so nothing waits for it. */
  async checkTools(programs: string[], again = false) {
    const all = [...new Set(programs)], unknown = all.filter((p) => again || !this.checked.has(p));
    if (unknown.length) {
      const answer = ask<string[]>("missing", unknown).catch(() => []).then((gone) => { this.missing = [...this.missing.filter((p) => !unknown.includes(p)), ...gone]; });
      for (const p of unknown) this.checked.set(p, answer);
    }
    await Promise.all(all.map((p) => this.checked.get(p)));
  }

  edit(c: Connection = blank()) { this.overlay = ""; this.sidebar = true; this.editing = c; }

  async remove(c: Connection) {
    try { await ask("remove", c.id); if (this.editing?.id === c.id) this.editing = undefined; }
    catch (e) { this.current?.say(`${c.name} wasn't deleted: ${(e as Error).message}`); }
    await this.load();
    this.deleting = undefined;
  }

  /** Something in front is waiting for an answer, so keys aren't for the session. */
  get covered() { return !!(this.overlay || this.closing || this.quitting || this.finding || this.deleting || this.importing); }

  show(o: typeof this.overlay) {
    if (o === "open") void this.load();
    this.overlay = this.overlay === o ? "" : o;
    if (!this.overlay) this.current?.focus();
  }
  dismiss() { const side = !!this.deleting; this.overlay = ""; this.closing = this.deleting = undefined; this.quitting = this.importing = false; if (!side) this.current?.focus(); }
  stopFinding() { this.finding = false; this.current?.endFind(); }

  do(id: string) {
    const s = this.current, n = this.tabs.length;
    const go = (i: number) => this.select(this.tabs[(i + n) % n]);
    const at = this.tabs.findIndex((t) => t.id === this.active);
    const tab = /^tab-(\d)$/.exec(id);
    if (tab) return this.select(tab[1] === "9" ? this.tabs.at(-1) : this.tabs[+tab[1] - 1]);
    switch (id) {
      case "new-tab": this.overlay = ""; this.open(); break;
      case "close-tab": if (this.closing) this.close(this.closing, true); else this.close(); break;
      case "next-tab": go(at + 1); break;
      case "prev-tab": go(at - 1); break;
      case "quick-open": this.show("open"); break;
      case "sidebar": this.sidebar = !this.sidebar; if (this.sidebar) void this.load(); else s?.focus(); break;
      case "connections": this.editing = undefined; this.sidebar = true; void this.load(); break;
      case "new-connection": if (!this.editing) this.edit(); break;
      case "import": this.overlay = ""; this.importing = true; break;
      case "palette": this.show("palette"); break;
      case "shortcuts": this.show("shortcuts"); break;
      case "find": this.finding = true; break;
      case "find-next": s?.step(1); break;
      case "find-prev": s?.step(-1); break;
      case "zoom-in": zoom(1); break;
      case "zoom-out": zoom(-1); break;
      case "zoom-reset": zoom(0); break;
      case "prev-command": s?.move(-1); break;
      case "next-command": s?.move(1); break;
      case "latest": s?.focus(); s?.follow(); break;
      case "copy-command": s?.copyCommand(); break;
      case "copy-output": s?.copyOutput(); break;
      case "run-again": s?.runAgain(); break;
      case "view": s?.toggleView(); break;
      case "views": settings.views = !settings.views; save(); break;
      case "views-reset": settings.original = {}; save(); break;
      case "clear": s?.clear(); s?.follow(); break;
      case "blocks-on": if (s?.plain) void s.turnOnBlocks(false); break;
      case "theme-system": case "theme-dark": case "theme-light": settings.theme = id.slice(6) as never; save(); break;
      case "keep-prompt": settings.keepPrompt = !settings.keepPrompt; save(); break;
      case "quit": this.quit(); break;
    }
  }
}
export const app = new App();

/** A tab's name and what it is doing, in words. */
export function label(s: Session, active: boolean): { name: string; state: string; bad: boolean } {
  const out = (state: string, bad = false) => ({ name: s.user ? `${s.user}${s.where ? `@${s.where}` : ` · ${base(s.cwd)}`}` : s.where || s.dialled || base(s.cwd), state, bad });
  if (s.phase === "connecting") return out("connecting");
  if (s.phase === "ended") {
    const e = s.ending;
    return e?.why === "dropped" ? out(e.left ? "reconnecting" : "disconnected", !e.left) : e?.why === "failed" ? out(s.remote ? "not connected" : "didn't start", true) : out(s.remote ? "closed" : "exited");
  }
  if (s.full && !s.where && !s.dialled) return { name: `${s.command.trim().split(/\s+/)[0]} · ${base(s.cwd)}`, state: "", bad: false };
  if (s.running && !(s.remote && s.command === s.heading) && !s.dialled) {
    const ms = s.now - s.since;
    return out(ms < 2000 ? "" : active || ms < 60_000 ? "running" : `running ${elapsed(ms).split(" ")[0]}`);
  }
  if (s.unseen && !active) return out(s.unseen === "done" ? "done ✓" : "failed", s.unseen === "failed");
  return out("");
}

/** One list for the palette, the shortcut sheet and, in Go, the menu. */
export const actions: { id: string; title: string; keys: string; group: string; note?: () => string }[] = [
  { group: "Tabs", id: "new-tab", title: "New tab", keys: "⌘T" },
  { group: "Tabs", id: "close-tab", title: "Close tab", keys: "⌘W" },
  { group: "Tabs", id: "next-tab", title: "Next tab", keys: "⌘⇧]" },
  { group: "Tabs", id: "prev-tab", title: "Previous tab", keys: "⌘⇧[" },
  { group: "Session", id: "find", title: "Find in session", keys: "⌘F" },
  { group: "Session", id: "prev-command", title: "Previous command", keys: "⌘↑" },
  { group: "Session", id: "next-command", title: "Next command", keys: "⌘↓" },
  { group: "Session", id: "latest", title: "Jump to latest output", keys: "⌘⇧↓" },
  { group: "Session", id: "view", title: "Switch between view and original", keys: "⌘R" },
  { group: "Session", id: "copy-command", title: "Copy command", keys: "⌘⇧C" },
  { group: "Session", id: "copy-output", title: "Copy output", keys: "⌥⌘C" },
  { group: "Session", id: "run-again", title: "Run the last command again", keys: "" },
  { group: "Session", id: "clear", title: "Clear session", keys: "⌘⇧K" },
  { group: "Session", id: "blocks-on", title: "Turn on blocks for this session", keys: "" },
  { group: "Window", id: "quick-open", title: "Quick open", keys: "⌘K" },
  { group: "Window", id: "sidebar", title: "Show or hide the sidebar", keys: "⌘J" },
  { group: "Window", id: "connections", title: "Connections", keys: "⌥⌘2" },
  { group: "Window", id: "new-connection", title: "New connection", keys: "⌘N" },
  { group: "Window", id: "import", title: "Import from ~/.ssh/config", keys: "" },
  { group: "Window", id: "palette", title: "Command palette", keys: "⌘⇧P" },
  { group: "Window", id: "shortcuts", title: "Keyboard shortcuts", keys: "⌘/" },
  { group: "Window", id: "zoom-in", title: "Larger text", keys: "⌘+" },
  { group: "Window", id: "zoom-out", title: "Smaller text", keys: "⌘−" },
  { group: "Window", id: "zoom-reset", title: "Normal text size", keys: "⌘0" },
  { group: "Settings", id: "theme-system", title: "Theme: follow the system", keys: "", note: () => (settings.theme === "system" ? "in use" : "") },
  { group: "Settings", id: "theme-dark", title: "Theme: dark", keys: "", note: () => (settings.theme === "dark" ? "in use" : "") },
  { group: "Settings", id: "theme-light", title: "Theme: light", keys: "", note: () => (settings.theme === "light" ? "in use" : "") },
  { group: "Settings", id: "views", title: "Show tables, logs and JSON in their own shape", keys: "", note: () => (settings.views ? "on" : "off") },
  { group: "Settings", id: "views-reset", title: "Forget which commands always show the original", keys: "", note: () => Object.keys(settings.original).join(", ") },
  { group: "Settings", id: "keep-prompt", title: "Keep my prompt", keys: "", note: () => (settings.keepPrompt ? "on, from the next tab" : "off") },
];
