import "@fontsource/geist-mono/400.css";
import "@fontsource/geist-mono/500.css";
import "@fontsource/geist-mono/700.css";
import "@fontsource/geist-sans/400.css";
import "@fontsource/geist-sans/500.css";
import "./awake"; // before anything that takes the timers
import "@wailsio/runtime"; // lets the title bar drag the window
import "@xterm/xterm/css/xterm.css";
import { mount } from "svelte";
import "./style.css";
import { app } from "./app.svelte";
import { loadExtensions } from "./actions/load";
import { checks, connectControl } from "./control";
import { vault } from "./vault.svelte";
import App from "./ui/App.svelte";

declare const __CHECKS__: boolean;

await connectControl((event, value) => { if (event === "menu") app.do(value); else if (event === "tab") app.select(app.tabs.find((t) => String(t.id) === value)); else if (event === "vault") void vault.load(); else if (event === "notice") app.current?.say(value); else if (event === "given") app.given(value); else if (event === "assist") app.assisted(JSON.parse(value)); else if (event === "agent") app.hear(JSON.parse(value)); });
await loadExtensions();
mount(App, { target: document.body });
if (__CHECKS__) Object.assign(globalThis, { app, vault });
if (__CHECKS__ && checks) void import("./checks").then((m) => m.run(checks!));
