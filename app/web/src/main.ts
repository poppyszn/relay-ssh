import "@fontsource/geist-mono/400.css";
import "@fontsource/geist-mono/500.css";
import "@fontsource/geist-mono/700.css";
import "@fontsource/geist-sans/400.css";
import "@fontsource/geist-sans/500.css";
import "@wailsio/runtime"; // lets the title bar drag the window
import "@xterm/xterm/css/xterm.css";
import { mount } from "svelte";
import "./style.css";
import { app } from "./app.svelte";
import { checks, connectControl } from "./control";
import App from "./ui/App.svelte";

declare const __CHECKS__: boolean;

await connectControl((event, value) => { if (event === "menu") app.do(value); });
mount(App, { target: document.body });
if (__CHECKS__) (globalThis as any).app = app;
if (__CHECKS__ && checks) void import("./checks").then((m) => m.run(checks!));
