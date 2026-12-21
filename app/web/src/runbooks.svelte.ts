// Runbooks: saved steps with blanks, run here or on another connection under the same approval rules.
import { ask } from "./control";
import type { Runbook } from "./runbooks";
export type { Runbook, RunbookStep } from "./runbooks";
export { quoteBlank, renderRunbook, runbookBlanks } from "./runbooks";

export class Runbooks {
  list: Runbook[] = $state.raw([]);
  loaded = $state(false);
  problem = $state("");
  selected = $state(""); // id of the open runbook
  editing: Runbook | undefined = $state(); // a draft
  message = $state("");
  running: { id: string; step: number; total: number; title: string } | undefined = $state.raw();

  async load() {
    try { this.list = await ask<Runbook[]>("runbooks"); this.problem = ""; }
    catch (e) { this.problem = (e as Error).message; }
    finally { this.loaded = true; }
  }
  select(id: string) { this.selected = id; this.editing = undefined; this.message = ""; this.problem = ""; }
  newRunbook(command = "") {
    this.selected = "";
    this.message = "";
    this.problem = "";
    this.editing = { id: "", name: "", steps: [{ id: "", title: "", command }] };
  }
  edit(r: Runbook) {
    this.selected = r.id;
    this.message = "";
    this.problem = "";
    this.editing = { ...r, steps: r.steps.map((s) => ({ ...s })) };
  }
  cancelEdit() { this.editing = undefined; }
  addStep() { if (this.editing) this.editing.steps = [...this.editing.steps, { id: "", title: "", command: "" }]; }
  removeStep(i: number) { if (this.editing) this.editing.steps = this.editing.steps.filter((_, n) => n !== i); }
  async save() {
    if (!this.editing) return;
    const saved = await ask<Runbook>("runbook-save", this.editing);
    this.list = this.list.some((r) => r.id === saved.id) ? this.list.map((r) => (r.id === saved.id ? saved : r)) : [...this.list, saved];
    this.selected = saved.id;
    this.editing = undefined;
    this.problem = "";
  }
  async remove(id: string) {
    await ask("runbook-remove", id);
    this.list = this.list.filter((r) => r.id !== id);
    if (this.selected === id) this.selected = "";
  }
}

export const runbooks = new Runbooks();
