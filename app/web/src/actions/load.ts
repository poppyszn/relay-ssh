// Asks Go for the extensions Relay ships with and installs them. Called once before the window opens.
import { ask } from "../control";
import { setExtensions, type ExtensionDef } from "./extension";

export async function loadExtensions(): Promise<void> {
  try { setExtensions(await ask<ExtensionDef[]>("extensions")); }
  catch { setExtensions([]); }
}
