// The vault as the window knows it: whether it is open and what its entries are called. Secrets stay in Go,
// except one the user asks to read.
import { ask } from "./control";
import type { Entry, VaultState } from "./vault";

class Vault {
  state: VaultState = $state.raw({ exists: false, unlocked: false, wait: 0, old: false, entries: [] });
  known = $state(false); // it has been asked for at least once
  editing: Entry | undefined = $state.raw(); // in the sidebar's form; without an id it is new
  deleting: Entry | undefined = $state.raw();
  changing = $state(false);
  resetting = $state(false);
  /** Runs after every change, for cards waiting for the vault. */
  changed = () => {};

  async load() { this.state = await ask<VaultState>("vault", {}); this.known = true; if (!this.state.unlocked) { this.editing = undefined; this.changing = false; } }
  /** Asks for something and takes in what it changed. Refusals are for the caller to show. */
  async run<T>(kind: string, body: object = {}): Promise<T> {
    try { return await ask<T>(kind, body); } finally { await this.load(); this.changed(); }
  }
}
export const vault = new Vault();

/** A refusal from Go, as a sentence. */
export const words = (e: unknown) => (e as Error).message.replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/[^.?!]$/, "$&.");
