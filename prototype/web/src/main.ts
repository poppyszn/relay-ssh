import "@fontsource/geist-mono/400.css";
import "@fontsource/geist-mono/500.css";
import "@fontsource/geist-mono/700.css";
import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { Tab } from "./tab";

const q = new URLSearchParams(location.search);
const tab = new Tab();
(window as any).tab = tab;
await tab.open(q.get("ws")!, q.get("token")!);
const bench = q.get("bench");
if (bench) (await import("./bench")).run(tab, bench);
