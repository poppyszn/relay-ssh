// Drives the real window and a real shell (developer builds only): make checks. Unit tests cover the
// rules; this covers what only a running web view can show, such as speed, scrolling and drawing.
import { app } from "./app.svelte";
import { ledger } from "./agent/ledger.svelte";
import { outcome } from "./agent/ledger";
import { blank } from "./connections";
import { ask } from "./control";
import { status } from "./reid/menubar";
import { change, isLight, save, settings } from "./settings.svelte";
import { reid } from "./reid/reid.svelte";
import { vault } from "./vault.svelte";
import type { Rec } from "./session/recorder";
import type { Connection, Session } from "./session/session.svelte";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const report = (s: string) => ask("report", s);
const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(`.session:not([hidden]) ${s}`)!;

function lag() {
  let timer = 0, gap = 0, last = performance.now(), lastF = last, on = true;
  const tick = () => { const n = performance.now(); timer = Math.max(timer, n - last - 5); last = n; if (on) setTimeout(tick, 5); };
  const fr = () => { const n = performance.now(); gap = Math.max(gap, n - lastF); lastF = n; if (on) requestAnimationFrame(fr); };
  setTimeout(tick, 5); requestAnimationFrame(fr);
  return () => { on = false; return { timer: Math.round(timer), frame: Math.round(gap) }; };
}

function exec(s: Session, cmd: string): Promise<Rec> {
  return new Promise((res) => {
    let rec: Rec | undefined;
    s.onFinish = (r) => { if (r.kind === "command") rec = r; };
    s.onReady = () => { if (rec) { s.onFinish = s.onReady = undefined; res(rec); } };
    if (s.database) { s.send(cmd); setTimeout(() => s.typeThrough("\r"), 80); } else s.send(cmd + "\r");
    doing = cmd; at = s;
  });
}
let doing = "", at: Session | undefined; // for a check that never ends
async function fresh(): Promise<Session> {
  const s = app.open();
  await new Promise<void>((r) => { s.onReady = r; });
  s.onReady = undefined;
  return s;
}
const text = (r: Rec) => r.pieces.map((p) => p.text).join("\n");
/** The checks never spend anyone's plan: Claude Code is always the stand-in. */
const standIn = (path: string) => must(path.includes("testdata/bin/claude"), `the real Claude Code would run: ${path}`);
const el = (s: Session, r: Rec) => s.views.get(r)!;
const drawn = (s: Session, r: Rec) => el(s, r).chunks.every((c, i) => !c.firstChild || c.textContent === r.pieces[i].text);
const must = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };
const same = (a: unknown, b: unknown, what: string) => must(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)?.slice(0, 200)} is not ${JSON.stringify(b)?.slice(0, 200)}`);
const width = async (w: string) => { document.body.style.width = w; await sleep(400); };

const BIG = "/tmp/relay-checks-200m.txt";
const all: Record<string, () => Promise<unknown>> = {
  async many() {
    const s = await fresh(), want: [string, string][] = [], stop = lag(), t0 = performance.now();
    for (let i = 0; i < 300; i++) {
      const pick: [string, string][] = [[`echo line ${i}`, `line ${i}`], [`seq ${i} ${i + (i % 7)}`, Array.from({ length: (i % 7) + 1 }, (_, j) => i + j).join("\n")],
        [`printf 'no newline ${i}'`, `no newline ${i}`], [`printf '\\e[31mred\\e[0m ${i}\\n\\n'`, `red ${i}\n`], [`true ${i}`, ""]];
      want.push(pick[i % 5]);
      await exec(s, want[i][0]);
    }
    const got = s.recs.filter((r) => r.kind === "command");
    same(got.map((r) => [r.command, text(r)]), want, "records");
    must(got.every((r) => drawn(s, r)), "the page differs from the records");
    return { each: Math.round((performance.now() - t0) / 300), ...stop() };
  },

  async finish() {
    const s = await fresh();
    await exec(s, "clear");
    for (const [cmd, overflows] of [["print -l a b c; sleep .3", false], ["seq 1 100; sleep .3", true]] as const) {
      const seen: { live: boolean; top: number }[] = [];
      let on = true;
      const tick = () => {
        const r = s.running ? s.recorder.cur : s.recs.at(-1);
        if (r?.command === cmd) seen.push({ live: s.running, top: (s.running ? $(".live") : el(s, r).chunks[0]).getBoundingClientRect().top });
        if (on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      await exec(s, cmd);
      await sleep(200);
      on = false;
      const i = seen.findIndex((x) => !x.live), moved = Math.round(seen[i].top - seen[i - 1].top);
      must(overflows ? moved <= 0 && moved > -70 : Math.abs(moved) <= 1, `output jumped ${moved}px when "${cmd}" finished`);
      same(seen.slice(i).map((x) => Math.round(x.top)).filter((v, _, a) => v !== a[0]), [], "it kept moving");
    }
  },

  async resize() {
    const s = await fresh(), page = $(".page");
    const a = await exec(s, `printf '%s\\n' ${"x".repeat(95)}{1..40}`), h = el(s, a).el.offsetHeight;
    const p = exec(s, `for i in {1..300}; do echo "row $i ${"y".repeat(90)} end$i"; sleep .005; done`);
    await sleep(300);
    for (const w of ["700px", "900px", "560px", ""]) await width(w);
    same(text(await p).split("\n"), Array.from({ length: 300 }, (_, i) => `row ${i + 1} ${"y".repeat(90)} end${i + 1}`), "rows printed while resizing");
    await width("600px");
    must(el(s, a).el.offsetHeight > h * 1.7, "finished output didn't rewrap");
    must(page.scrollWidth <= page.clientWidth, "the page scrolls sideways");
    await width("");
    same(el(s, a).el.offsetHeight, h, "height after widening again");
  },

  async programs() {
    const s = await fresh(), page = $(".page");
    await exec(s, "seq 1 80");
    const ran: string[] = [];
    for (const [cmd, quit] of [["less /etc/services", "q"], ["vim -u NONE -N /etc/services", ":q!\r"], ["top", "q"], ["htop", "q"]]) {
      if ((await exec(s, `command -v ${cmd.split(" ")[0]} >/dev/null`)).exitCode) continue;
      const before = s.recs[0] && text(s.recs[0]), cols = s.term.cols, p = exec(s, cmd);
      await sleep(900);
      must(s.full && $(".host").getBoundingClientRect().height >= page.clientHeight - 1, `${cmd} doesn't fill the tab`);
      const covers = () => Math.abs($(".host").getBoundingClientRect().top - page.getBoundingClientRect().top) < 1;
      must(page.scrollTop > 0 && covers(), `${cmd} isn't where the tab is looking`);
      must(s.term.cols > cols, `${cmd} didn't get the full width`);
      await width("700px");
      const b = s.term.buffer.active;
      must(Array.from({ length: s.term.rows }, (_, i) => b.getLine(b.baseY + i)!.translateToString(true)).filter(Boolean).length > s.term.rows - 4, `${cmd} didn't redraw after a resize`);
      await width("");
      s.send(quit);
      same(text(await p), "", `${cmd} left text behind`);
      await sleep(100);
      same(text(s.recs[0]), before, "earlier output changed");
      same(s.term.cols, cols, "columns after the program");
      must(page.scrollHeight - page.clientHeight - page.scrollTop < 2, "the prompt is not in view");
      ran.push(cmd.split(" ")[0]);
    }
    // One that opens while the command before it is shown as a log, as on a server without blocks.
    const p = exec(s, `for i in {10..59}; do echo "2026-12-17 10:00:$i INFO request $i served"; done; sleep 1; less /etc/services; echo "2026-12-17 10:01:00 INFO done"`);
    await sleep(800);
    must($(".rec.viewing"), "the log isn't shown as one");
    await sleep(1000);
    must(s.full && Math.abs($(".host").getBoundingClientRect().top - page.getBoundingClientRect().top) < 1, "the log covers the program after it");
    s.toggleView();
    await sleep(100);
    must(Math.abs($(".host").getBoundingClientRect().top - page.getBoundingClientRect().top) < 1, "the original of the log covers the program");
    s.send("q");
    await p;
    await sleep(100);
    must(page.scrollHeight - page.clientHeight - page.scrollTop < 2, "the prompt is not in view after the log");
    return ran.join(" ");
  },

  async scrollUp() {
    const s = await fresh(), page = $(".page");
    const long = await exec(s, "seq 1 200"), cap = el(s, long).el.querySelector<HTMLElement>(".cap")!;
    // Halfway down a long output, its caption and buttons stay at the top.
    page.scrollTop = el(s, long).el.offsetTop + 1500;
    await sleep(50);
    must(Math.abs(cap.getBoundingClientRect().top - page.getBoundingClientRect().top) < 1, "the caption of a long output doesn't stay in view");
    s.follow();
    await sleep(50);
    for (const back of [300, 0]) {
      const p = exec(s, "for i in {1..4000}; do echo tick $i; (( i % 10 )) || sleep .005; done");
      await sleep(800);
      page.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
      page.scrollTop = back ? page.scrollTop - back : 400;
      await sleep(100);
      const top = page.scrollTop, y = s.term.buffer.active.viewportY;
      await sleep(600);
      must(page.scrollTop === top && s.term.buffer.active.viewportY === y, "the view moved while output arrived");
      must(s.scrolledUp && s.fresh > 50 && $(".note"), "no note about new lines");
      if (back) must($(".above"), "the running command's name is not shown");
      same(text(await p).split("\n").length, 4000, "lines");
      await sleep(100);
      same(page.scrollTop, top, "position after finishing");
      s.follow();
      await sleep(50);
    }
  },

  async selection() {
    const s = await fresh(), page = $(".page");
    const a = await exec(s, "printf 'one  two\\n\\n  three\\n'");
    await exec(s, "seq 1 1000");
    const c = await exec(s, `printf '%s\\n' ${"w".repeat(300)} 'tail end'`);
    const sel = getSelection()!;
    page.scrollTop = 0; await sleep(150);
    sel.setPosition(el(s, a).el.querySelector(".cmd")!.firstChild!, 0);
    page.scrollTop = page.scrollHeight; await sleep(150);
    const end = el(s, c).chunks.at(-1)!.lastChild!;
    sel.extend(end, end.textContent!.length);
    const data = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
    const lines = [a.command, "one  two\n\n  three", "seq 1 1000", Array.from({ length: 1000 }, (_, i) => i + 1).join("\n"), c.command, "w".repeat(300) + "\ntail end"];
    must(data.getData("text/plain") === lines.join("\n"), "the copied text differs");
    must(s.selected(true).startsWith("$ printf"), "no $ before the command");
    sel.removeAllRanges();
  },

  async suggest() {
    const s = await fresh(), ghost = () => $(".ghost"), line = () => s.recorder.typed;
    const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 4000; !ok(); await sleep(10)) must(Date.now() < end, `never: ${what} (${JSON.stringify([line(), ghost().textContent])})`); };
    const press = (more = {}) => s.term.textarea!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", keyCode: 39, bubbles: true, cancelable: true, ...more }));
    const type = (t: string) => s.term.input(t);
    await exec(s, "cd /tmp"); await exec(s, "echo suggest-me in tmp"); await exec(s, "cd /"); await exec(s, "echo suggest-me elsewhere"); await exec(s, "suggest-nothing-like-it");
    type("echo sugg"); await until("the newest from here", () => ghost().textContent === "est-me elsewhere");
    const at = ghost().getBoundingClientRect(), host = $(".host").getBoundingClientRect();
    must(Math.abs(at.left - host.left - 9 * s.cw) < 1.5 && at.bottom <= host.bottom + 1, `it isn't after the cursor: ${JSON.stringify([at, host])}`);
    press({ altKey: true }); await until("one word", () => line() === "echo suggest-me" && ghost().textContent === " elsewhere");
    press(); await until("all of it", () => line() === "echo suggest-me elsewhere" && !ghost().textContent);
    type("\x15"); await until("an empty line", () => line() === "");
    type("suggest-n"); await sleep(150); same(ghost().textContent, "", "a command that doesn't exist"); type("\x15");
    type("relay-old"); await until("the shell's history", () => ghost().textContent === "-command --with options");
    type("\x1b[D"); await until("nothing inside the line", () => !ghost().textContent); type("\x15"); await until("cleared", () => line() === "");
    // It is never part of what was run or copied.
    type("echo sugg"); await until("again", () => ghost().textContent); type("\r"); await until("it ran", () => s.recs.at(-1)!.command === "echo sugg"); same(text(s.recs.at(-1)!), "sugg", "the output");
    settings.suggest = false; type("echo sugg"); await sleep(150); same(ghost().textContent, "", "while turned off"); settings.suggest = true; type("\x15"); await sleep(50);
    await exec(s, "_zsh_autosuggest_start() { }; true"); type("echo sugg"); await sleep(200); same(ghost().textContent, "", "beside zsh-autosuggestions"); type("\x15");
  },

  async find() {
    const s = await fresh();
    await exec(s, "seq 1 3000");
    await exec(s, "echo needle-1 haystack needle-2");
    app.do("find");
    await sleep(50);
    const input = document.querySelector<HTMLInputElement>(".find input")!;
    const type = async (v: string) => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); await sleep(250); };
    await type("NEEDLE-");
    same(s.matches.length, 4, "matches"); // two in the command, two in its output
    await type("1234");
    const box = $(".page").getBoundingClientRect(), hit = [...(CSS.highlights.get("found-now") ?? [])][0] as Range;
    const at = hit?.getBoundingClientRect();
    must(at && at.top > box.top && at.bottom < box.bottom, "the match is not in view");
    app.stopFinding();
    same(s.matches.length, 0, "matches after closing");
  },

  async tabs() {
    const a = await fresh(), p = exec(a, "for i in {1..60}; do echo hidden $i; sleep .04; done; false"), b = await fresh();
    must(!a.visible && b.visible, "the wrong tab is in front");
    const r = await p;
    same(a.unseen, "failed", "the hidden tab's news");
    app.select(a);
    await sleep(200);
    same(el(a, r).chunks[0].textContent!.split("\n").length, 60, "lines drawn once shown");
    must($(".page").scrollTop + $(".page").clientHeight >= $(".page").scrollHeight - 2, "not at the prompt");
    void exec(a, "sleep 30");
    await sleep(300);
    const n = app.tabs.length;
    app.do("close-tab");
    await sleep(50);
    must(app.closing === a && document.querySelector("[role=alertdialog]"), "no question before stopping a command");
    app.dismiss();
    app.close(a, true);
    same(app.tabs.length, n - 1, "tabs");
    app.close(b);
    const many = [];
    for (let i = 0; i < 20; i++) many.push(await fresh());
    await exec(many[0], "echo still drawn");
    app.select(many[0]);
    await sleep(100);
    must(many[0].term.element!.querySelector("canvas"), "the first of twenty tabs lost its drawing");
    for (const t of many) app.close(t);
    const log = await fresh(); await exec(log, "for i in 1 2 3 4; do echo \"2026-12-17T10:00:0$i INFO line $i\"; done"); await sleep(50);
    must(log.shown.size, "no view"); app.close(log); same(log.shown.size, 0, "views left behind by a closed tab");
  },

  async split() {
    const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 8000; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    const one = await fresh(), n = document.querySelectorAll("header .tab").length, tabs = () => document.querySelectorAll("header .tab").length;
    const pane = (s: Session) => document.querySelector<HTMLElement>(`.session[data-id="${s.id}"]`)!, box = (s: Session) => pane(s).getBoundingClientRect(), typing = (s: Session) => pane(s).contains(document.activeElement);
    const ready = async (s: Session | undefined) => { must(s, "no pane"); await until("the new pane", () => s!.integrated && !s!.running); return s!; };
    await exec(one, "cd /tmp");
    const wide = one.term.cols, t0 = performance.now();
    app.do("split-beside");
    const two = await ready(app.current); const ms = Math.round(performance.now() - t0);
    same([tabs(), app.panes(one).length, two.cwd, one.visible, two.visible, typing(two)], [n, 2, "/tmp", true, true, true], "a split");
    must(Math.abs(box(one).right - box(two).left) < 2 && Math.abs(box(one).width - box(two).width) < 2 && one.term.cols < wide / 2 + 2, "not two halves");
    same(text(await exec(one, "echo $COLUMNS")), String(one.term.cols), "the size its shell knows");
    must(typing(two) && app.current === two, "output in one pane took the keyboard from the other");
    // Both go on drawing, and one that is seen has no news to give.
    const told = app.lately.length;
    await Promise.all([exec(one, "sleep 2.2; echo left done"), sleep(100)]);
    same([one.unseen, app.lately.length], ["", told], "news from a pane that is on screen");
    app.do("split-below");
    const three = await ready(app.current);
    must(Math.abs(box(two).bottom - box(three).top) < 2 && box(three).left === box(two).left, "not below");
    app.do("pane-left"); await sleep(30); must(app.current === one && typing(one), "to the left");
    app.do("pane-right"); app.do("pane-down"); await sleep(30); must(app.current === three && typing(three), "right and down");
    const point = (type: string, x: number, y: number, on: Element) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1 }));
    point("pointerdown", box(two).left + 100, box(two).top + 60, pane(two).querySelector(".page")!); await sleep(30);
    must(app.current === two && typing(two), "a click in a pane doesn't give it the keyboard");
    // The line between them moves with the arrow keys.
    const before = one.term.cols, edge = document.querySelector<HTMLElement>(".edge.row")!;
    edge.focus();
    for (let i = 0; i < 5; i++) edge.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await until("another size", () => one.term.cols > before + 3); same(app.splits.map((n) => typeof n === "object" && Math.round(n.at * 100)), [60], "five steps");
    // What is dragged goes to a side of a pane, or becomes a tab.
    const drag = async (el: Element, x: number, y: number) => { const b = el.getBoundingClientRect(); point("pointerdown", b.left + 30, b.top + 8, el); point("pointermove", b.left + 50, b.top + 20, document.body); point("pointermove", x, y, document.body); await sleep(50); const shown = !!document.querySelector(".drop, .mark"); point("pointerup", x, y, document.body); await sleep(50); return shown; };
    must(await drag(pane(three).querySelector(".bar-of-pane")!, box(one).left + 200, box(one).top + 30), "nothing shows where it goes");
    must(Math.abs(box(three).bottom - box(one).top) < 2 && box(three).left === box(one).left, "it isn't above the first");
    const strip = document.querySelector("header .tab:last-of-type")!.getBoundingClientRect();
    await drag(pane(three).querySelector(".bar-of-pane")!, strip.right + 40, 15);
    same([tabs(), app.panes(three).length, app.strip.at(-1) === three, app.panes(one).length], [n + 1, 1, true, 2], "a tab of its own");
    app.select(three); app.do("tab-earlier"); await sleep(50);
    same([app.strip.at(-2) === three, app.strip.at(-1) === two], [true, true], "moved along");
    const tab = (s: Session) => document.querySelector<HTMLElement>(`header .tab[data-id="${s.id}"]`)!, last = tab(two).getBoundingClientRect();
    await drag(tab(three), last.right + 40, 15);
    same(app.strip.at(-1) === three, true, "dragged along the tabs");
    app.select(two); await sleep(50);
    await drag(tab(three), box(two).left + box(two).width / 2, box(two).bottom - 20);
    same([app.panes(one).map((s) => s.id), app.current === three], [[one.id, two.id, three.id], true], "a tab dragged into a pane");
    // Names.
    app.do("rename-tab"); await sleep(50);
    const field = pane(three).querySelector<HTMLInputElement>(".bar-of-pane input")!;
    must(document.activeElement === field, "the name isn't being typed");
    field.value = "  api logs "; field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await sleep(50);
    same([three.title, pane(three).querySelector(".name")!.textContent, tab(three).querySelector(".name")!.textContent, typing(three)], ["api logs", "api logs", "api logs", true], "its name");
    const kept = app.layout;
    same([kept.splits.length, kept.tabs.at(-1)!.title, JSON.stringify(kept.splits[0]).match(/"[ab]":\d+/g)?.length], [1, "api logs", 3], "what is written down");
    // Other tabs, and back.
    const other = await fresh(); must(!one.visible && !two.visible && !three.visible, "panes of another tab are still drawn");
    void exec(two, "sleep 2.1; false"); await until("news of a pane behind", () => / failed/.test(tab(three).textContent!));
    app.close(other); app.select(three); await sleep(50); must(one.visible && two.visible && typing(three), "back to all of them");
    app.do("find"); await sleep(50); must(pane(three).querySelector(".find input") === document.activeElement, "find isn't in the pane in front"); app.stopFinding();
    app.do("close-tab"); await sleep(50);
    same([app.panes(one).length, app.current === two, typing(two)], [2, true, true], "closing a pane");
    void exec(one, "sleep 31"); await sleep(200);
    app.closeTab(two); await sleep(50);
    must(/sleep 31/.test(document.querySelector("[role=alertdialog]")?.textContent ?? "") && app.tabs.includes(two), "closed a pane that is busy");
    app.do("close-tab"); await sleep(50);
    same([app.tabs.includes(one), app.tabs.includes(two), app.splits.length, tabs()], [false, false, 0, n - 1], "the whole tab");
    return { splitMs: ms };
  },

  async exits() {
    const s = await fresh();
    s.send("exit 4\r");
    while (s.phase !== "ended") await sleep(20);
    await sleep(50);
    same(s.ending, { why: "exited", code: 4 }, "ending");
    must($(".panel"), "nothing says the shell exited");
    const ready = new Promise<void>((r) => { s.onReady = r; });
    s.retry();
    await ready;
    same(text(await exec(s, "echo again")), "again", "the restarted shell");
    const h = app.open({ kind: "host", host: "relay.invalid" }); // reserved: never resolves
    while (h.phase !== "ended") await sleep(50);
    must(h.ending?.why === "failed" && h.ending.refused?.why === "reach", `ending ${JSON.stringify(h.ending)}`);
    must(/resolve|not known/.test(text(h.recs.at(-1)!)), "ssh's own message is missing");
    app.close(h);
  },

  // The ssh here is app/testdata/bin/ssh, a stand-in that opens a shell on this machine.
  async ssh() {
    await app.load();
    const to = (name: string) => app.open({ kind: "saved", conn: app.connections.find((c) => c.name === name)! });
    const until = async (what: string, ok: () => unknown, ms = 8000) => { for (const end = Date.now() + ms; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    const s = to("web");
    same(s.phase, "connecting", "phase");
    await until("offer", () => s.offer).catch((e) => { throw new Error(`${e.message} ${s.phase} ${JSON.stringify(s.ending)} ${JSON.stringify(s.liveText(10))}`); });
    must(/Welcome/.test(s.liveText(10)), "the greeting is missing");
    const ready = new Promise<void>((r) => { s.onReady = r; });
    await s.turnOnBlocks(false);
    await ready;
    same(text(await exec(s, "echo over there")), "over there", "a remote command");
    same((await exec(s, "false")).exitCode, 1, "a remote exit code");

    // Suggestions at its prompt are its own: what ran there, then its history, and nothing from this Mac.
    const ghost = () => $(".ghost").textContent, hints = async (t: string, want: string) => { s.send(t); await until(`“${want}” after “${t}” (${ghost()})`, () => ghost() === want); s.send("\x15"); await until("an empty line", () => s.recorder.blank); };
    await hints("echo ov", "er there"); await hints("relay-f", "ar --in its history");
    s.send("relay-old"); await sleep(300); same(ghost(), "", "this Mac's history on a server"); s.send("\x15"); await until("an empty line", () => s.recorder.blank);

    // The server stays away for longer than the first try, so the second has to follow by itself.
    s.send("touch $RELAY_SSH_HOME/down; exit 255\r");
    await until("the drop", () => s.ending?.why === "dropped");
    const at = (s.ending as { at: number }).at;
    await until("a second try", () => s.ending?.why === "dropped" && s.ending.attempt === 2);
    same((s.ending as { at: number }).at, at, "when it dropped");
    const back = new Promise<void>((r) => { s.onReady = r; });
    const rm = await exec(app.tabs[0], "rm $RELAY_SSH_HOME/down");
    same([rm.exitCode, text(rm)], [0, ""], "letting the server back");
    await back;
    must(!s.offer && s.integrated, "it asked about blocks again");
    must(s.recs.some((r) => r.kind === "command" && text(r) === "over there"), "the earlier output is gone");
    s.send("exit\r");
    await until("the end", () => s.ending?.why === "closed");

    const d = to("denied");
    await until("the refusal", () => d.phase === "ended");
    must(d.ending?.why === "failed" && d.ending.refused?.why === "login", `ending ${JSON.stringify(d.ending)}`);

    const p = to("web");
    await until("offer", () => p.offer);
    p.declineBlocks();
    p.send("echo plain\r");
    await until("plain output", () => /^plain$/m.test(p.liveText(20)));
    must(p.plain, "it doesn't say the terminal is plain");
  },

  async connections() {
    const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 8000; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    const side = <T extends HTMLElement>(q: string) => document.querySelector<T>(`.side ${q}`)!;
    const button = (label: string, where = ".side") => [...document.querySelectorAll<HTMLButtonElement>(`${where} button`)].find((b) => b.textContent!.trim().startsWith(label))!;
    const fill = (label: string, value: string) => {
      const l = [...document.querySelectorAll(".side label")].find((x) => x.textContent!.trim().startsWith(label));
      must(l, `no field ${label}`);
      const i = l!.querySelector<HTMLInputElement>("input, textarea, select")!;
      i.value = value; i.dispatchEvent(new Event(i.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    };
    const press = (key: string, meta = false, at: Element = document.activeElement!) => at.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: meta, bubbles: true, cancelable: true }));
    const add = async (kind: string, fields: Record<string, string>) => {
      app.edit(); await sleep(50);
      button(kind).click(); await sleep(30);
      for (const [k, v] of Object.entries(fields)) fill(k, v);
      await until("the preview", () => [...document.querySelectorAll(".side pre")].some((p) => p.textContent!.trim().length > 4));
      await sleep(60);
      const run = side("pre").textContent!;
      press("Enter", true, side("form"));
      await until(`${fields.Name} saved`, () => !app.editing && app.connections.some((c) => c.name === fields.Name));
      return run;
    };
    const to = (name: string) => app.open({ kind: "saved", conn: app.connections.find((c) => c.name === name)! });

    const first = await fresh();
    app.do("connections");
    await until("the list", () => side(".item"));
    same([...document.querySelectorAll(".side .rail button")].map((b) => b.getAttribute("aria-label")!), ["Assistant ⌥⌘1", "Connections ⌥⌘2", "Vault ⌥⌘3", "Hide the sidebar"], "sidebar rail");
    must(document.activeElement === side("input"), "the search isn't focused");
    must(!app.missing.length, "something is missing already");

    // Saving is refused with a reason, and typing here never reaches the shell.
    app.do("new-connection"); await sleep(60);
    press("Enter", true); await sleep(60);
    must(/Name is required/.test(side("[role=alert]").textContent!), "no reason for refusing");
    press("Escape"); await sleep(30);
    must(!app.editing, "an untouched form asks before closing");

    same(await add("SSH", { Name: "unknown", Host: "192.0.2.3", User: "me", Folder: "Lab" }), "ssh unknown", "ssh runs");
    await add("SSH", { Name: "changed", Host: "192.0.2.4", User: "me", Folder: "Lab", "Jump host": app.connections.find((c) => c.name === "unknown")!.id });
    same(await add("AWS SSM", { Name: "api", Instance: "i-0a1b2c3d4e5f67890", "AWS profile": "expired", Region: "eu-west-1" }), "aws ssm start-session --target i-0a1b2c3d4e5f67890 --region eu-west-1 --profile expired", "ssm runs");
    await add("Command", { Name: "tool", Command: "PS1='tool$ ' bash --norc -i" });
    await add("Command", { Name: "absent", Command: "relay-no-such-program x" });
    await until("what is missing", () => app.missing.includes("relay-no-such-program"));
    must(/Not installed: relay-no-such-program/.test(side(".list").textContent!), "it doesn't say what is missing");

    // A key in a file of its own becomes one of Relay's, from the form.
    await exec(first, "mkdir -p $RELAY_SSH_HOME/.ssh; echo 'PRIVATE KEY 5' > $RELAY_SSH_HOME/.ssh/form-key");
    app.edit(app.connections.find((c) => c.name === "unknown")); await sleep(100);
    const signs = [...document.querySelectorAll<HTMLSelectElement>(".side select")].find((x) => [...x.options].some((o) => o.value === "agent"))!;
    await until("the key to choose", () => [...signs.options].some((o) => o.value === "~/.ssh/form-key"));
    signs.value = "~/.ssh/form-key"; signs.dispatchEvent(new Event("change", { bubbles: true }));
    await until("the offer", () => button("Keep a copy in Relay")); button("Keep a copy in Relay").click();
    await until("the copy", () => /Copied\. Backups include it/.test(side("form").textContent!)); same(signs.value, "form-key", "the choice");
    signs.value = "agent"; signs.dispatchEvent(new Event("change", { bubbles: true })); await sleep(60);
    press("Enter", true, side("form")); await until("saved", () => !app.editing);

    // Find it, change it, open it, all from the keyboard.
    const search = side<HTMLInputElement>("input");
    search.focus(); search.value = "lab unk"; search.dispatchEvent(new Event("input", { bubbles: true })); await sleep(50);
    press("Enter"); await sleep(50);
    let s = app.current!;
    same(s.conn?.name, "unknown", "the tab opened by Return");
    await until("the question", () => s.asking?.kind === "host");
    must(/First connection to 192\.0\.2\.3/.test($(".panel").textContent!), "no card for the unknown key");
    button("Paste a fingerprint", ".panel").click(); await sleep(30);
    const paste = $<HTMLInputElement>(".paste");
    paste.value = "SHA256:another0000000000000000000000000000000000000"; paste.dispatchEvent(new Event("input", { bubbles: true })); await sleep(30);
    must(button("Trust", ".panel").disabled, "a wrong fingerprint can be trusted");
    press("Enter", true); await sleep(100);
    must(s.asking?.kind === "host", "⌘↵ trusted a wrong fingerprint");
    paste.value = "SHA256:q8Tz4m1v0bXcW9pK2eR7nJ5yL3hA6dF0sG4uI8oP1kE"; paste.dispatchEvent(new Event("input", { bubbles: true })); await sleep(30);
    press("Enter", true);
    await until("the code", () => s.asking?.kind === "code");
    s.term.input("123456\r");
    await until("the greeting", () => s.offer && !s.asking);

    s = to("changed");
    await until("the warning", () => s.phase === "ended");
    must(/key has changed/.test($(".panel").textContent!) && /ssh-keygen -R 192\.0\.2\.4/.test($(".panel").textContent!), "no warning about the changed key");
    s = to("api");
    await until("the expired sign-in", () => s.phase === "ended");
    button("Sign in to AWS", ".session:not([hidden]) .panel").click();
    await until("the sign-in", () => app.current!.target.kind === "signin" && app.current!.phase === "ended");
    app.close(app.current, true); app.select(s);
    s.retry();
    await until("the AWS shell", () => s.phase === "live" && s.offer);
    let ready = new Promise<void>((r) => { s.onReady = r; });
    await s.turnOnBlocks(false); await ready;
    same(text(await exec(s, "echo in aws")), "in aws", "a command over ssm");
    // aws-vault is installed and the profile has no keys: the guide shows, and goes once the line is there.
    await add("AWS SSM", { Name: "vaulted", Instance: "i-0a1b2c3d4e5f67890", "AWS profile": "vaulted" });
    app.edit(app.connections.find((c) => c.name === "vaulted"));
    await until("the offer in the form", () => side(".guide"));
    app.editing = undefined;
    s = to("vaulted");
    await until("the guide", () => $(".panel .guide"));
    must(/credential_process = aws-vault export --format=json vaulted/.test($(".guide").textContent!), "the guide has no line to copy");
    button("check again", ".session:not([hidden]) .guide").click();
    await until("that it isn't there", () => /isn't under that profile yet/.test($(".guide").textContent!));
    await exec(first, "echo 'credential_process = aws-vault export --format=json vaulted' >> $RELAY_SSH_HOME/.aws/config");
    button("Copy", ".session:not([hidden]) .guide").click();
    button("check again", ".session:not([hidden]) .guide").click();
    await until("that it is set up", () => /Set up/.test($(".guide")?.textContent ?? ""));
    s.retry();
    await until("the shell", () => s.phase === "live" && s.offer);
    s.declineBlocks();
    s = to("tool");
    await until("the command's prompt", () => s.offer);
    s.declineBlocks();

    // Edit, refuse to delete a jump host in use, delete, import.
    app.edit(app.connections.find((c) => c.name === "changed")); await sleep(60);
    same(side<HTMLInputElement>("label input").value, "changed", "the form's name");
    fill("Name", "moved"); await sleep(60);
    press("Escape", false, side("form")); await sleep(30);
    must(app.editing, "unsaved changes were dropped");
    press("Enter", true, side("form"));
    await until("the new name", () => app.connections.some((c) => c.name === "moved" && c.jump));
    await app.remove(app.connections.find((c) => c.name === "unknown")!);
    must(app.connections.some((c) => c.name === "unknown"), "a jump host in use was deleted");
    app.deleting = app.connections.find((c) => c.name === "moved"); await sleep(50);
    press("Backspace", true);
    await until("the deletion", () => !app.connections.some((c) => c.name === "moved") && !app.deleting);
    app.do("import");
    await until("the hosts", () => document.querySelector(".dialog label"));
    same(document.querySelectorAll(".dialog label").length, 2, "hosts offered");
    press("Enter", true);
    await until("the import", () => ["imported", "gate"].every((n) => app.connections.some((c) => c.name === n)));
    app.do("sidebar"); await sleep(50);
    must(!document.querySelector(".side:not([data-leaving])"), "the sidebar is still there");
    app.select(first);
    same(first.recs.filter((r) => r.command).length, 2, "typing in the sidebar reached the shell");
  },

  async tunnels() {
    const until = async (what: string, ok: () => unknown, ms = 8000) => { for (const end = Date.now() + ms; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    await app.load();
    const web = app.connections.find((c) => c.name === "web")!;
    const save = async (c: Partial<Connection>) => { await ask("save", { ...blank(c.protocol), ...c }); await app.load(); return app.connections.find((x) => x.name === c.name)!; };
    const over = await save({ protocol: "tunnel", name: "orders-tunnel", jump: web.id, port: 45433, target: "db.internal:5432" });
    const first = app.current!, strip = () => document.querySelectorAll('[role="tab"]').length, tabs = strip();
    app.do("connections"); await sleep(300);
    const sw = (c: Connection) => document.querySelector<HTMLElement>(`.side [data-key="${c.id}"] [role="switch"]`)!;
    same([sw(over).getAttribute("aria-checked"), sw(over).textContent!.trim()], ["false", "Off"], "the switch at first");
    sw(over).click();
    await until("the tunnel on", () => sw(over).textContent!.trim() === "On");
    same([strip(), app.current === first, sw(over).getAttribute("aria-checked")], [tabs, true, "true"], "a tunnel took a tab");
    must(first.visible && !app.tunnel(over)!.visible, "the hidden session is drawn");

    // The far end goes away: it comes back by itself.
    await exec(first, "touch $RELAY_SSH_HOME/tunnel-down");
    await until("reconnecting", () => sw(over).textContent!.trim() === "Reconnecting");
    await exec(first, "rm $RELAY_SSH_HOME/tunnel-down");
    await until("it back on", () => sw(over).textContent!.trim() === "On", 12000);
    sw(over).click();
    await until("it off", () => !app.tunnel(over) && sw(over).textContent!.trim() === "Off");

    // One that asks for something comes forward, and steps back once it is on.
    const asking = await save({ protocol: "tunnel", name: "asking-tunnel", jump: web.id, port: 45436, target: "db.internal:5432" });
    sw(asking).click();
    await until("it in front", () => app.current?.name === "asking-tunnel" && /password/.test(app.current.liveText(5)));
    same(strip(), tabs + 1, "tabs while it asks");
    app.current!.send("open-sesame\r");
    await until("the first tab again", () => app.current === first && sw(asking).textContent!.trim() === "On");
    app.switch(asking);

    const aws = await save({ protocol: "tunnel", name: "aws-tunnel", instance: "i-0a1b2c3d", port: 45434, target: "localhost:5432" });
    must(await app.turnOn(aws), "the aws tunnel isn't on"); app.switch(aws);
    const own = await save({ protocol: "tunnel", name: "own-tunnel", command: "sleep 1; exec nc -lk 127.0.0.1 45435", port: 45435 });
    must(await app.turnOn(own), "the command's tunnel isn't on");
    const twice = await save({ protocol: "tunnel", name: "twice-tunnel", jump: web.id, port: 45435, target: "x:1" });
    must(!await app.turnOn(twice), "two tunnels on one port");
    const e = app.tunnel(twice)!.ending;
    must(e?.why === "failed" && /already uses port 45435/.test(e.message), `it says ${JSON.stringify(e)}`);
    app.close(app.tunnel(twice), true); app.switch(own);
    for (const c of [over, asking, aws, own, twice]) await ask("remove", c.id);
    await app.load();
  },

  async postgres() {
    const until = async (what: string, ok: () => unknown, ms = 8000) => { for (const end = Date.now() + ms; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    await app.load();
    const web = app.connections.find((c) => c.name === "web")!;
    const save = async (c: Partial<Connection>) => { await ask("save", { ...blank(c.protocol), ...c }); await app.load(); return app.connections.find((x) => x.name === c.name)!; };
    const over = await save({ protocol: "tunnel", name: "shop-tunnel", jump: web.id, port: 45437, target: "db.internal:5432" });
    const db = await save({ protocol: "postgres", name: "shop", jump: over.id, user: "app", database: "shop", production: true });
    const s = (await app.connect(db))!;
    same(app.tunnel(over)?.phase, "live", "its tunnel");
    await until("psql's prompt", () => s.integrated && s.recorder.blank);
    must(/read_only=on -h 127.0.0.1 -p 45437 -U app -d shop/.test(text(await exec(app.tabs[0], "cat $RELAY_SSH_HOME/psql-args"))), "psql wasn't started read-only through the tunnel");
    const r = await exec(s, "select * from orders limit 2;");
    same([r.command, r.exitCode, r.cwd, s.shown.get(r)?.kind], ["select * from orders limit 2;", 0, "shop", "table"], "a query");
    must(/production/.test(el(s, r).el.textContent!), "production isn't marked");
    const no = await exec(s, "DELETE FROM orders;");
    same([no.exitCode, /read-only/.test(text(no))], [1, true], "a change where only reading is allowed");
    const many = await exec(s, "BEGIN;"); same(text(many), "BEGIN", "a transaction");
    const slow = exec(s, "select pg_sleep(2);");
    await until("a running statement", () => s.running && s.command === "select pg_sleep(2);");
    same((await slow).branch, "*", "inside a transaction");
    await exec(s, "ROLLBACK;");

    // Its tables, read through the same prompt.
    const said = s.recs.length, pane = document.querySelector<HTMLElement>(`.session[data-id="${s.id}"]`)!, data = () => pane.querySelector<HTMLElement>(".data"), cellsOf = (row: number) => [...data()!.querySelectorAll(`.tr[data-i="${row}"] [role=gridcell]`)].map((c) => c.textContent);
    const button = (t: string) => [...data()!.querySelectorAll("button")].find((b) => b.textContent!.trim().startsWith(t))!, idle = () => until("the answer", () => !s.tables!.busy);
    must(/shop.*production.*only reads/.test(pane.querySelector(".base")!.textContent!), "nothing above says where this is");
    app.do("tables"); await until("the tables", () => data() && data()!.querySelectorAll("[role=option]").length === 3); await idle();
    same(data()!.querySelector<HTMLSelectElement>("nav select")!.value, "shop", "the database that is chosen");
    must(data()!.contains(document.activeElement) && /audit/.test(data()!.textContent!), "the tables don't have the keyboard");
    const list = data()!.querySelector("[role=listbox]")!, down = (key: string) => list.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    down("ArrowDown"); await until("why not", () => /permission denied for table customers/.test(data()!.querySelector("[role=alert]")?.textContent ?? ""));
    down("ArrowDown"); await until("the rows", () => cellsOf(0).length === 3); await idle();
    same([cellsOf(0), cellsOf(1)], [["1", "paid", "a | b"], ["9007199254740993", "wait ↵ ing", "null"]], "the first rows");
    must(/Rows 1 to 50 of about 1,240/.test(data()!.textContent!), "which rows they are");
    button("Next").click(); await until("the last page", () => cellsOf(0)[0] === "51" && button("Next").disabled); await idle();
    button("state").click(); await until("sorted by the database", () => data()!.querySelector("[aria-sort=ascending]")); await idle();
    must(/ORDER BY "state", "id" LIMIT 51 \\g/.test(s.recs.at(-1)!.command), `how it was sorted: ${s.recs.at(-1)!.command}`);
    button("+ Filter").click(); await sleep(50);
    const [col] = data()!.querySelectorAll<HTMLSelectElement>(".filter select"), val = data()!.querySelector<HTMLInputElement>(".filter input")!;
    col.value = "state"; col.dispatchEvent(new Event("change", { bubbles: true })); val.value = "paid"; val.dispatchEvent(new Event("input", { bubbles: true })); await sleep(20);
    button("Apply").click(); await until("filtered by the database", () => cellsOf(0)[2] === "only this one"); await idle();
    // A query of one's own, and the prompt it ran at.
    button("Query").click(); await until("the box", () => document.activeElement?.matches(".write textarea"));
    const write = document.activeElement as HTMLTextAreaElement;
    must(/^SELECT \* FROM orders LIMIT 100;$/.test(write.value), "it doesn't begin with the table");
    write.value = "select * from orders limit 2"; write.dispatchEvent(new Event("input", { bubbles: true })); await sleep(20);
    write.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })); await until("its rows", () => /12\.50/.test(data()!.querySelector(".out .table")?.textContent ?? "")); await idle();
    app.do("view"); await sleep(50);
    must(!data() && s.recs.length > said + 6 && pane.querySelector(".host")!.contains(document.activeElement), "the prompt isn't back");
    must(/Run for the tables/.test(el(s, s.recs.at(-2)!).el.textContent!), "it doesn't say why that ran");
    s.send("sel"); await sleep(150); app.do("tables"); await sleep(50); button("Refresh").click(); await until("that something is typed", () => /typed at the prompt/.test(data()!.textContent!)); app.do("view"); s.send("\x15"); await until("an empty prompt", () => s.recorder.blank);
    // Another database, and one that isn't there.
    app.do("tables"); await until("the choice", () => data()?.querySelector("nav select:not(:disabled)"));
    const choose = async (name: string) => { const b = data()!.querySelector<HTMLSelectElement>("nav select")!; b.value = name; b.dispatchEvent(new Event("change", { bubbles: true })); await sleep(50); await idle(); };
    await choose("gone"); must(/"gone" does not exist/.test(data()!.textContent!) && s.tables!.database === "shop", "a database that isn't there");
    await choose("stats"); same([s.tables!.database, s.cwd, s.tables!.tables.map((t) => t.name)], ["stats", "stats", ["visits"]], "another database");
    await choose("shop"); app.do("view"); await sleep(50);

    // The assistant asks here in SQL's own terms, and the rows are counted only after a key press.
    const card = () => document.querySelector<HTMLElement>(".assist .card"), side = () => document.querySelector<HTMLElement>(".assist")?.innerText ?? "";
    const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    const say = async (command: string) => {
      await until("the assistant ready", () => document.querySelector(".assist .foot textarea") && !app.sideChat!.working);
      const f = document.querySelector<HTMLTextAreaElement>(".assist .foot textarea")!; f.focus(); f.value = `run_command ${JSON.stringify({ command, reason: "to see" })}`; f.dispatchEvent(new Event("input", { bubbles: true })); press("Enter");
    };
    standIn((await ask<Record<string, { path: string }>>("assist-found", true)).claude.path);
    settings.connected = { claude: true }; settings.agent = "claude"; app.sideChat?.close(); app.sideChat = undefined; app.do("assistant");
    await say("delete from orders where state = 'cancelled'");
    await until("the question", () => /Deletes rows from orders where state/.test(card()?.innerText ?? ""));
    must(/The database refuses changes/.test(card()!.innerText), "it doesn't say that the database refuses");
    const had = s.recs.length;
    card()!.focus(); press("c");
    await until("the count", () => /Deletes 1,240 rows from orders where state/.test(card()?.innerText ?? ""));
    same([s.recs.length, /^BEGIN READ ONLY;/.test(s.recs.at(-1)!.command)], [had + 1, true], "how it was counted");
    await sleep(700); card()!.focus(); press("Escape");
    await until("the no", () => /rejected by you/.test(side()));
    same(await ask("assist-count", `psql -h db1 -U me -d shop -c "delete from orders"`), "1240", "a count for a command");

    // Where the user allowed it and the database only reads, reading doesn't ask.
    const test = await save({ protocol: "postgres", name: "shop-test", host: "localhost", port: 5432, user: "app", database: "shop", approvals: "reads" });
    const t = (await app.connect(test))!;
    await until("the second prompt", () => t.integrated && t.recorder.blank);
    await say("select * from orders limit 2");
    await until("it run by itself", () => /read-only, ran without asking/.test(side()));
    same(t.recs.at(-1)!.command, "select * from orders limit 2;", "what ran");
    (app.sideChat as { close(): void } | undefined)?.close(); app.sideChat = undefined; settings.connected = {};
    app.close(t, true); app.close(s, true); app.switch(over);
    for (const c of [db, test, over]) await ask("remove", c.id);
    await app.load();
  },

  async vault() {
    const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 10000; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    const side = <T extends HTMLElement>(q: string) => document.querySelector<T>(`.side ${q}`)!;
    const set = (i: HTMLInputElement, v: string) => { must(i, "no field"); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); };
    const field = (label: string) => [...document.querySelectorAll(".side label, .side .label")].find((x) => x.textContent!.trim().startsWith(label))!.querySelector("input")!;
    const press = (key: string, mod: KeyboardEventInit = {}, at: Element = document.activeElement!) => at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mod }));
    const passwords = (...values: string[]) => document.querySelectorAll<HTMLInputElement>(".side input[type=password]").forEach((i, n) => set(i, values[n]));
    const live = (s: Session, rows: number) => (s.term ? s.liveText(rows) : "");
    const card = () => $(".card"), says = () => card()?.textContent ?? "";
    const master = "correct horse battery";

    const s = await fresh();
    await exec(s, "PATH=$RELAY_SSH_HOME/../../app/testdata/bin:$PATH");
    app.do("vault");
    await until("the form", () => /Create your vault/.test(side("h2")?.textContent ?? ""));
    passwords("short", "short"); press("Enter", { metaKey: true }, side("form")); await sleep(50);
    must(/at least 12/.test(side("[role=alert]").textContent!), "a short master password was accepted");
    passwords(master, master); press("Enter", { metaKey: true }, side("form"));
    await until("an empty vault", () => /No entries yet/.test(side(".list")?.textContent ?? ""));

    // A password that is typed and works is offered for saving; a wrong one isn't.
    let t = app.open({ kind: "host", host: "locked" });
    await until("the prompt", () => /password: $/.test(live(t, 3)));
    await sleep(400);
    t.term.input("wrong\r");
    await until("a second prompt", () => /try again/.test(live(t, 5)) && /password:\s*$/.test(live(t, 1)));
    await sleep(300);
    must(!t.saving && !card(), "a wrong password was offered");
    t.term.input("open-sesame\r");
    await until("the offer to save", () => /Save this password/.test(says()));
    must(document.activeElement === card(), "the save card isn't focused");
    must(!t.term.buffer.active.getLine(0)?.translateToString().includes("sesame"), "the password is on the page");
    press("Enter", { metaKey: true });
    await until("the entry", () => vault.state.entries.length === 1);
    same(vault.state.entries[0].uses.map((u) => [u.program, u.targets]), [["ssh", ["me@locked"]]], "what it is for");
    app.close(t, true);

    // The next time it is offered, and only Return, after a moment, fills it.
    t = app.open({ kind: "host", host: "locked" });
    await until("the card", () => t.card?.open);
    must(document.activeElement === card(), "the password card isn't focused");
    press("Enter"); await sleep(50);
    must(t.card?.open && !t.phase.includes("live"), "a key already on its way filled it");
    must(/checked: the prompt comes from ssh/.test(says()) && !says().includes("sesame"), says());
    await sleep(450);
    press("Enter");
    await until("the login", () => t.phase === "live");
    must(!t.saving, "it offered to save what it filled");

    // On the server only the words are there: nothing is offered until the entry allows it, and then ⌘⇧↵ is needed.
    await until("the prompt there", () => t.offer);
    t.declineBlocks();
    const ask = "printf '[sudo] password for me: '; read x; echo \"got ${#x}\"\r";
    t.focus();
    t.send(ask);
    await until("the login's entry", () => t.card?.open);
    must(/haven't allowed it for sudo/.test(says()), says());
    await sleep(450); press("Enter"); await sleep(100);
    must(t.card?.open, "Return filled an entry that isn't allowed there");
    [...document.querySelectorAll<HTMLButtonElement>(".card button")].find((x) => /allow sudo here/.test(x.textContent!))!.click();
    await until("the first answer", () => /got 11/.test(live(t, 5)));
    await sleep(900); // it is saved meanwhile
    t.send("clear\r"); await sleep(300);
    t.send(ask);
    await until("the card for sudo", () => t.card?.open);
    must(/can't check this prompt/.test(says()) && /may be used/.test(says()), says());
    await sleep(450); press("Enter"); await sleep(200);
    must(t.card?.open, "Return filled a prompt on a server");
    press("Enter", { metaKey: true, shiftKey: true });
    await until("the answer", () => /got 11/.test(live(t, 5)));
    app.close(t, true); app.select(s);

    // A program on this Mac. Typing puts the card away, and the keys go to the program.
    s.send("sudo echo it ran\r");
    await until("a prompt without a card", () => /Password:\s*$/.test(live(s, 1)));
    await sleep(300);
    must(!s.card?.open, "an entry for something else was offered");
    app.do("fill");
    await until("the list", () => s.card?.choosing);
    await sleep(450); press("Enter"); await sleep(50);
    must(/can't|another host|something else|doesn't/.test(says()), `no warning: ${says()}`);
    s.term.input("local-one\r");
    await until("the offer", () => s.saving);
    must(/sudo on this Mac/.test(says()), says());
    press("Enter", { metaKey: true });
    await until("two entries", () => vault.state.entries.length === 2);
    s.send("sudo echo it ran\r");
    await until("its card", () => s.card?.open);
    must(document.activeElement === card(), "the sudo card isn't focused");
    press("v", { metaKey: true }); // the terminal has to have the keyboard for what is pasted
    must(s.card?.open && document.activeElement?.closest(".xterm"), "a paste would be lost in the card");
    card().focus();
    card().querySelector("button")!.focus(); press(" ");
    must(s.card?.open, "Space on a button was typed into the prompt");
    card().focus();
    press("x", { altKey: true }); // typed from the focused card, here with ⌥; goes to the program and puts the card away
    await sleep(50);
    must(!s.card, "typing left the card there");
    s.term.input("\x7flocal-one\r");
    await until("that it ran", () => s.recs.at(-1)?.command === "sudo echo it ran" && s.recs.at(-1)?.exitCode === 0 && !s.running);
    await sleep(300);
    must(!s.saving, "it offered to save what is saved already");

    // A secret for one command.
    app.do("new-entry"); await sleep(60);
    [...document.querySelectorAll<HTMLButtonElement>(".side [role=radio]")][1].click(); await sleep(30);
    set(field("Name"), "app role"); set(field("Variable name"), "PGPASSWORD"); set(field("Value"), "s3cret"); set(field("May be used with"), "printenv");
    press("Enter", { metaKey: true }, side("form"));
    await until("three entries", () => vault.state.entries.length === 3 && !vault.editing);
    await app.give(vault.state.entries.find((x) => x.name === "app role")!);
    await sleep(30);
    must(/PGPASSWORD goes to your next command/.test($(".note")?.textContent ?? ""), `it doesn't say what will happen: ${s.notice}`);
    same(text(await exec(s, "printenv PGPASSWORD | wc -c")).trim(), "7", "the variable's length");
    await until("the note to go", () => !s.gift);
    same((await exec(s, "printenv PGPASSWORD")).exitCode, 1, "a second command's exit code");

    // Locked, it says so; opened, it carries on.
    app.do("vault-lock");
    await until("the lock", () => !vault.state.unlocked);
    t = app.open({ kind: "host", host: "locked" });
    await until("the locked card", () => /vault is locked/.test(says()));
    app.do("vault");
    await until("the question", () => side("input[type=password]"));
    passwords("not the right one"); press("Enter", {}, side("form"));
    await until("the refusal", () => /That isn't the master password/.test(side("[role=alert]")?.textContent ?? ""));
    passwords(master); press("Enter", {}, side("form"));
    await until("the entry", () => t.card?.open && !t.card.locked);
    t.term.focus(); press("Escape"); await sleep(50);
    must(!t.card, "Escape left the card there");
    app.close(t, true);
    vault.resetting = true; await sleep(50);
    press("Backspace", { metaKey: true }); await sleep(50);
    must(vault.state.exists, "reset without the words");
    set(document.querySelector<HTMLInputElement>(".dialog input")!, "reset vault"); await sleep(30);
    press("Backspace", { metaKey: true });
    await until("the reset", () => !vault.state.exists);
    app.do("sidebar");
  },

  async backup() {
    const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 10000; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}: ${says()}`); };
    const says = () => document.querySelector(".dialog")?.textContent ?? "";
    const set = (i: HTMLInputElement | HTMLSelectElement, v: string) => { must(i, "no field"); i.value = v; i.dispatchEvent(new Event(i.tagName === "SELECT" ? "change" : "input", { bubbles: true })); };
    const passwords = (...values: string[]) => document.querySelectorAll<HTMLInputElement>(".dialog input[type=password]").forEach((i, n) => { if (values[n] !== undefined) set(i, values[n]); });
    const press = (key: string, mod: KeyboardEventInit = {}, at: Element = document.activeElement!) => at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mod }));
    const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".dialog button")].find((b) => b.textContent!.trim().startsWith(label))!;
    const master = "correct horse battery", pass = "a long backup passphrase";

    const s = await fresh();
    await exec(s, "mkdir -p $RELAY_SSH_HOME/.ssh/relay-ssh.d/keys; echo 'PRIVATE KEY 1' > $RELAY_SSH_HOME/.ssh/relay-ssh.d/keys/deploy");
    const keep = (name: string, more: object) => ask<string>("save", { ...blank(), name, ...more });
    const web = await keep("b-web", { host: "b1", user: "me", auth: "key", key: "deploy" });
    const gate = await keep("b-gate", { host: "b2", user: "me" });
    await exec(s, "echo 'PRIVATE KEY 2' > $RELAY_SSH_HOME/.ssh/own");
    await keep("b-own", { host: "b3", user: "me", auth: "key", key: "~/.ssh/own" });
    const tool = await keep("b-tool", { ...blank("command"), name: "b-tool", command: "PS1='tool$ ' bash --norc -i" });
    await vault.load();
    if (vault.state.exists) await vault.run("vault-reset", { text: "reset vault" });
    await vault.run("vault-create", { master });
    await vault.run("vault-save", { entry: { name: "kept", uses: [{ program: "ssh", targets: ["me@b1"] }] }, secret: "one" });

    // A backup needs a passphrase typed twice, and says where it went.
    const look = settings.line; change("line", 1.7); await sleep(500);
    app.do("backup");
    await until("the contents", () => /SSH keys? Relay manages/.test(says()));
    button("Keep a copy").click();
    await until("the linked key kept", () => /deploy.*own/.test(says()) && !/Not included/.test(says()));
    await app.load(); same(app.connections.find((c) => c.name === "b-own")!.key, "own", "the connection uses the copy");
    must(/deploy/.test(says()) && /Vault, 1 entry/.test(says()) && /Settings and shortcuts/.test(says()), says());
    await until("the keyboard in the passphrase", () => document.activeElement?.matches(".dialog input[type=password]"));
    passwords("short", "short"); press("Enter", { metaKey: true }); await sleep(50);
    must(/at least 12/.test(says()), "a short passphrase was accepted");
    passwords(pass, pass + "x"); press("Enter", { metaKey: true }); await sleep(50);
    must(/don't match/.test(says()), "two different passphrases were accepted");
    passwords(pass, pass); button("Choose").click();
    await until("the chosen place", () => /chosen-relay-backup/.test(says()));
    press("Enter", { metaKey: true });
    await until("the backup", () => !app.backing);
    must(/Backup saved to .*chosen-/.test(s.notice), `it says ${s.notice}`);

    // Since then one changed, one went, and the vault has a new master password and one entry less.
    await ask("save", { ...app.connections.find((c) => c.id === gate), ...blank(), id: gate, name: "b-gate", host: "changed", user: "me" });
    await ask("save", { ...blank(), id: web, name: "b-web", host: "changed", user: "me" });
    await ask("remove", tool);
    await app.load();
    change("line", look);
    await vault.run("vault-delete", { id: vault.state.entries[0].id });
    await vault.run("vault-change", { old: master, master: "another master password" });
    await vault.run("vault-lock");

    app.do("restore");
    await until("the question", () => document.activeElement?.matches(".dialog input[type=password]"));
    passwords("not the passphrase"); await sleep(20); press("Enter");
    await until("the refusal", () => /doesn't open this backup/.test(says()));
    passwords(pass); await sleep(20); press("Enter");
    await until("the contents", () => document.querySelectorAll(".dialog select").length === 2);
    same([...document.querySelectorAll<HTMLSelectElement>(".dialog select")].map((x) => x.value), ["both", "both"], "what happens without a choice");
    const pick = [...document.querySelectorAll(".dialog .pick")].find((x) => /b-gate/.test(x.textContent!))!.querySelector("select")!;
    set(pick, "replace"); await sleep(20);
    press("Enter", { metaKey: true }); await sleep(100);
    must(!/Restore complete/.test(says()), "⌘↵ alone restored");
    press("Enter", { metaKey: true, shiftKey: true });
    await until("the result", () => /Restore complete/.test(says()));
    must(/b-web-restored/.test(says()) && /1 replaced: b-gate/.test(says()) && /commands? need a check/.test(says()), says());
    same(settings.line, 1.7, "the settings in the backup"); change("line", look);
    const now = (name: string) => app.connections.find((c) => c.name === name)!;
    same([now("b-web").host, now("b-web-restored").host, now("b-gate").host, now("b-tool").restored.slice(0, 6)], ["changed", "b1", "b2", "chosen"], "the connections");

    // There is a vault here already: it stays, and the page says so.
    must(/You already have a vault here/.test(says()), says());
    press("Escape"); await sleep(50);
    must(!app.covered, "the dialog is still there");
    must(vault.state.exists && !vault.state.unlocked, "the vault here was changed");

    // A command that came from a backup is shown before it runs, and only the first time.
    const tabs = app.tabs.length;
    app.connect(now("b-tool")); await sleep(60);
    must(app.tabs.length === tabs && /bash --norc/.test(says()), "a restored command ran unseen");
    press("Enter"); await sleep(60); // Cancel has the keyboard, and a synthetic Return presses nothing
    press("Enter", { metaKey: true });
    await until("the command's prompt", () => app.current!.conn?.name === "b-tool" && app.current!.offer);
    app.current!.declineBlocks();
    same(now("b-tool").restored, "", "it would ask again");
    app.close(app.current, true);

    // A damaged file is refused before anything else.
    app.select(s);
    await exec(s, "for f in $RELAY_SSH_HOME/chosen-*; do head -c 400 $f > $f.new; mv $f.new $f; done");
    app.do("restore");
    await until("the question again", () => document.activeElement?.matches(".dialog input[type=password]"));
    passwords(pass); await sleep(20); press("Enter");
    await until("that it can't be read", () => /can't be read/.test(says()));
    press("Escape");
    await ask("vault-reset", { text: "reset vault" }); await vault.load();
  },

  async settings() {
    const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 8000; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    const here = <T extends HTMLElement>(q: string) => document.querySelector<T>(`.settings ${q}`)!;
    const press = (key: string, mod: KeyboardEventInit = {}, at: Element = document.activeElement!) => at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mod }));
    const label = (t: string) => [...document.querySelectorAll<HTMLElement>(".settings label")].find((l) => l.textContent!.trim().startsWith(t))!;
    const type = (name: string, v: string) => { const i = here<HTMLInputElement>(`[aria-label="${name}"]`); i.value = v; i.dispatchEvent(new Event("change", { bubbles: true })); return i.value; };
    const before = JSON.stringify(settings), s = await fresh();
    try {
      await exec(s, "echo hello");
      const rows = s.term.rows;
      app.do("settings"); await sleep(50);
      must(document.activeElement?.textContent === "Appearance", "the keyboard isn't in the settings");
      for (const p of ["Terminal", "Views", "Connections", "Vault", "Assistant", "Backups", "Shortcuts", "About"]) { press("ArrowRight"); await sleep(40); same(here("[aria-selected=true]").textContent, p, "the page"); must(here(".sheet").textContent!.length > 60 && /Relay/.test(here("footer").textContent!), `${p} is empty`); }
      await until("the version", () => /dev/.test(here("footer").textContent!));

      // Each change shows at once, and nonsense is put right.
      app.settings = "Appearance"; await sleep(30);
      same([type("Line height", "9"), type("Line height", "x")], ["2", "2"], "a line height");
      await until("taller lines", () => Math.round(s.ch) === 27 && s.term.rows < rows);
      label("More contrast").querySelector("input")!.click(); await sleep(50);
      same(getComputedStyle(document.documentElement).getPropertyValue("--text").trim(), isLight() ? "#000" : "#fff", "more contrast");

      // The assistant is connected and disconnected without leaving the page.
      app.settings = "Assistant";
      const agent = (t: string) => [...document.querySelectorAll<HTMLElement>(".settings .b")].find((b) => b.textContent === t);
      settings.connected = { claude: true };
      await until("Disconnect", () => agent("Disconnect")); agent("Disconnect")!.click();
      await until("Connect", () => agent("Connect")); must(!settings.connected.claude, "still connected"); agent("Connect")!.click();
      await until("Disconnect again", () => agent("Disconnect")); must(settings.connected.claude && app.settings === "Assistant", "it left the settings");

      // A shortcut: one in use is refused, also when it arrives as the menu's own action, and a free one is taken.
      app.settings = "Shortcuts"; await sleep(50);
      const row = () => [...document.querySelectorAll<HTMLElement>(".settings .key")].find((k) => /Find in session/.test(k.textContent!))!;
      row().querySelector<HTMLElement>(".keys")!.click(); await sleep(30);
      app.do("new-tab"); await sleep(30);
      must(/⌘T is already used by New tab/.test(here("[role=status]").textContent!) && app.settings, "it didn't say which action has ⌘T");
      press("k", { code: "KeyK", ctrlKey: true }); await sleep(30);
      must(/can't be a shortcut/.test(here("[role=status]").textContent!), "a Control key was accepted");
      press("e", { code: "KeyE", metaKey: true, shiftKey: true }); await sleep(50);
      must(/⌘⇧E/.test(row().textContent!) && settings.keys.find === "⌘⇧E", "the new shortcut isn't there");
      app.do("palette"); await sleep(50);
      must(/⌘⇧E/.test(document.querySelector(".box")!.textContent!), "the palette shows the old one");
      press("Escape"); await sleep(30);
      must(app.settings === "Shortcuts", "Esc in the palette closed the settings too");
      [...row().querySelectorAll("button")].find((b) => b.textContent === "Reset")!.click(); await sleep(30);
      same(settings.keys, {}, "after resetting");

      app.settings = "Backups"; await until("both buttons", () => /Back up now/.test(here(".sheet").textContent!) && /Restore/.test(here(".sheet").textContent!));
      press("Escape", {}, here("")); await sleep(50);
      must(!app.settings && !app.covered, "the settings are still there");

      // Several lines are asked about only where they would run at once.
      const paste = (t: string) => { const d = new DataTransfer(); d.setData("text/plain", t); $(".host textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); };
      s.send("cat > /dev/null\r"); await until("cat", () => s.running && !s.term.modes.bracketedPasteMode);
      paste("one line"); must(!s.pasted, "one line was asked about");
      paste("one\ntwo\n"); await sleep(50);
      must(/Paste 2 lines/.test(document.querySelector(".dialog")?.textContent ?? ""), "two lines went straight in");
      press("Escape"); await sleep(30);
      must(!s.pasted, "they still wait");
      s.send("\x03"); await until("the prompt", () => !s.running);
      s.term.write("\x07"); await until("the flash", () => document.querySelector(".tab.rang"));

      // Views that are off, or only offered.
      settings.hidden = { table: true };
      let r = await exec(s, "printf 'NAME  STATUS  AGE\\na     Up      1d\\nb     Up      2d\\n'");
      must(!s.guesses.has(r), "a table was offered while tables are off");
      settings.hidden = {}; settings.views = "offer";
      r = await exec(s, "printf 'NAME  STATUS  AGE\\na     Up      1d\\nb     Up      2d\\n'");
      must(s.guesses.has(r) && !s.shown.has(r), "it wasn't only offered");
    } finally { Object.assign(settings, JSON.parse(before)); save(); app.settings = ""; app.tellGo(); }
  },

  async typedSsh() {
    const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 8000; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    const ready = (s: Session) => new Promise<void>((r) => { s.onReady = r; });
    const s = await fresh();
    await exec(s, "PATH=$RELAY_SSH_HOME/../../app/testdata/bin:$PATH"); // login shells reorder it
    must(/testdata/.test(text(await exec(s, "command -v ssh"))), "the stand-in isn't first");
    s.send("ssh web\r");
    await until("offer", () => s.offer);
    same(s.server, "web", "the server asked about");
    must(/Turn on blocks/.test($(".panel").textContent!), "no question on the page");
    s.term.input("echo typed past it\r"); await sleep(50);
    must(!s.offer && !s.plain, "typing on counted as a no");
    await until("the question once more", () => s.offer);
    let there = ready(s);
    await s.turnOnBlocks(false);
    await there;
    same([s.away, text(await exec(s, "echo over there"))], ["web", "over there"], "a remote command");
    const big = await exec(s, "seq -f %.0f 1 200000");
    same([big.lines + big.dropped, big.host, big.exitCode], [200000, "web", 0], "a long remote output");
    await exec(s, "exit 3");
    same([s.away, s.recs.at(-1)!.exitCode], ["", 3], "after leaving");
    same((await exec(s, "echo home")).host, "", "a local command afterwards");
    app.do("quick-open");
    await sleep(100);
    must(/echo home/.test(document.querySelector("#found")?.textContent ?? ""), "quick open doesn't list recent commands");
    app.dismiss();

    // Leaving without answering takes the question away; a refused login never asks.
    s.send("ssh web\r");
    await until("offer", () => s.offer);
    there = ready(s);
    s.send("\x04");
    await there;
    must(!s.offer && !s.plain && !s.dialled, "the question outlived ssh");
    await exec(s, "ssh denied");
    await sleep(900);
    must(!s.offer, "asked after a refused login");
  },

  async switchUser() {
    const ready = (s: Session) => new Promise<void>((r) => { s.onReady = r; });
    const s = await fresh();
    await exec(s, "PATH=$RELAY_SSH_HOME/../../app/testdata/bin:$PATH");
    let there = ready(s);
    s.send("su - deploy\r"); // a stand-in that opens a shell here
    await there;
    must(!s.offer, "it asked again");
    same(text(await exec(s, "echo inside")), "inside", "a command as the other user");
    must(!s.recs.some((r) => text(r).includes("base64")), "Relay's own typing is on the page");
    await exec(s, "exit");
    const r = await exec(s, "echo outside");
    same([text(r), r.user], ["outside", ""], "a command afterwards");
  },

  async buttons() {
    const n = app.tabs.length, press = (q: string) => document.querySelector<HTMLElement>(q)!.click();
    press(".add");
    await sleep(800);
    same(app.tabs.length, n + 1, "tabs after +");
    press("[role=tab][aria-selected=true] + .x");
    same(app.tabs.length, n, "tabs after ×");
    press(".help");
    await sleep(50);
    must(document.querySelector("[aria-label='Keyboard shortcuts'][role=dialog]"), "? doesn't list the shortcuts");
  },

  // What opens starts at the click or its edge, can be used at once, and leaves nothing behind.
  async motion() {
    const was = settings.motion, s = await fresh(), moving = (q: string) => document.querySelector(q)!.getAnimations().length, left = () => document.querySelectorAll("[data-leaving]").length;
    const type = (q: string) => document.querySelector<HTMLInputElement>(q)!;
    try {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return "the system asks for less motion";
      settings.motion = "system"; app.sidebar = false; await sleep(400);
      app.do("connections"); await sleep(30);
      must(moving(".side"), "the sidebar doesn't slide");
      for (let i = 0; i < 12; i++) { same([document.scrollingElement!.scrollLeft, document.querySelector("header")!.getBoundingClientRect().left], [0, 0], "the window moved with the sidebar"); await sleep(20); }
      app.do("sidebar"); await sleep(10);
      must(left() === 1 && !app.sidebar && document.activeElement?.closest(".host"), "the sidebar's way out holds the keyboard");
      await sleep(350); same(left(), 0, "left behind");

      // Closed and opened again before the first one is gone.
      app.do("palette"); await sleep(20); app.dismiss(); await sleep(10); app.do("palette"); await sleep(20);
      must(document.activeElement === type(".box input") && !type(".box input").closest("[data-leaving]"), "the keyboard isn't in the new list");
      app.dismiss(); await sleep(250); same(left(), 0, "lists left behind");

      const gear = document.querySelector(".gear")!, r = gear.getBoundingClientRect();
      gear.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: r.x + 12, clientY: r.y + 12 })); (gear as HTMLElement).click(); await sleep(20);
      must(parseFloat(document.querySelector<HTMLElement>(".settings")!.style.transformOrigin) > innerWidth / 2, "the settings don't come from the gear");
      app.dismiss(); await sleep(300);

      settings.motion = "reduced"; await sleep(20);
      app.do("settings"); await sleep(20); same(moving(".settings"), 0, "it still moves");
      app.dismiss(); await sleep(5); same(left(), 0, "it still moves out");
    } finally { settings.motion = was; save(); app.close(s, true); }
  },

  // From a key to its character in the terminal, from there to the next frame, and Return to the next prompt.
  async latency() {
    const s = await fresh(), mid = (a: number[]) => +a.sort((x, y) => x - y)[a.length >> 1].toFixed(1), frames: number[] = [];
    let last = await new Promise<number>(requestAnimationFrame);
    for (let i = 0; i < 60; i++) { const n = await new Promise<number>(requestAnimationFrame); frames.push(n - last); last = n; }
    const echo: number[] = [], drawn: number[] = [], prompt: number[] = [];
    for (let i = 0; i < 40; i++) {
      const t = performance.now();
      const parsed = new Promise<number>((r) => { const d = s.term.onWriteParsed(() => { d.dispose(); r(performance.now()); }); });
      const shown = new Promise<number>((r) => { const d = s.term.onRender(() => { d.dispose(); r(performance.now()); }); });
      s.send("x");
      echo.push(await parsed - t); drawn.push(await shown - t);
      await sleep(23 + (i % 7));
    }
    s.send("\x15");
    await sleep(50);
    for (const dir of ["/", "~/code/personal/relay-ssh"]) {
      await exec(s, `cd ${dir}`);
      const a: number[] = [];
      for (let i = 0; i < 20; i++) { const t = performance.now(); await exec(s, "true"); a.push(performance.now() - t); await sleep(30); }
      prompt.push(mid(a));
    }
    const opened: number[] = [], switched: number[] = [], overlay: number[] = [], held: number[] = [];
    const painted = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r)));
    for (let i = 0; i < 5; i++) { const t = performance.now(), n = await fresh(); opened.push(performance.now() - t); await exec(n, "ls -la /usr/bin | head -60"); }
    const two = app.tabs.slice(-2);
    for (let i = 0; i < 12; i++) { const t = performance.now(); app.select(two[i % 2]); await Promise.resolve(); held.push(performance.now() - t); await painted(); switched.push(performance.now() - t); await sleep(60); }
    for (let i = 0; i < 6; i++) {
      const t = performance.now();
      app.do("quick-open");
      await painted();
      const box = document.querySelector("#found")!.closest<HTMLElement>("[role=dialog], .box")!;
      while (getComputedStyle(box).opacity !== "1") await painted();
      overlay.push(performance.now() - t);
      app.dismiss();
      await sleep(40);
    }
    must(mid(drawn) < 17 && Math.max(...prompt) < 12 && mid(switched) < 34 && mid(overlay) < 34, `slower than two frames: ${JSON.stringify({ drawn: mid(drawn), prompt, switched: mid(switched), overlay: mid(overlay) })}`);
    return { frame: mid(frames), echo: mid(echo), drawn: mid(drawn), drawnMax: +Math.max(...drawn).toFixed(1), prompt: prompt[0], promptInRepo: prompt[1], newTab: mid(opened), switchTab: mid(switched), held: mid(held), overlay: mid(overlay) };
  },

  async views() {
    const s = await fresh(), view = (r: Rec) => s.shown.get(r), shownText = (r: Rec) => view(r)!.el.innerText, note: Record<string, number> = {};
    const t = await exec(s, "printf 'NAME    RESTARTS   AGE\\nweb     2          3h\\nworker  17         5m\\ncron    0          2d\\n'");
    same([view(t)?.kind, el(s, t).el.classList.contains("viewing")], ["table", true], "a table");
    // The caption keeps its main options and folds the rest behind the triple dot.
    el(s, t).el.dispatchEvent(new MouseEvent("mouseenter"));
    await sleep(30);
    const cap = el(s, t).cap, capButtons = [...cap.querySelectorAll<HTMLButtonElement>("button")];
    must(!capButtons.some((b) => /Copy command|Run again|Ask/.test(b.textContent!)), "caption still shows overflow actions");
    const dots = cap.querySelector<HTMLButtonElement>('[aria-label="More actions"]')!;
    must(dots, "no more-actions button");
    dots.click();
    await sleep(30);
    const more = [...document.querySelectorAll<HTMLButtonElement>(".views.float:not([data-leaving]) [role=menuitem]")].map((b) => b.textContent ?? "");
    must(more.some((x) => /Copy command/.test(x)) && more.some((x) => /Run again/.test(x)) && more.some((x) => /Ask/.test(x)), `more menu: ${JSON.stringify(more)}`);
    document.querySelector<HTMLElement>(".views.float:not([data-leaving])")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await sleep(200);
    must(!document.querySelector(".views.float:not([data-leaving])"), "more menu didn't close");
    must(el(s, t).chunks.every((c) => !c.firstChild), "the original was drawn first");
    const first = () => view(t)!.el.querySelector("[role=gridcell]")!.textContent;
    view(t)!.el.querySelectorAll<HTMLElement>("[role=columnheader]")[1].click();
    await sleep(30);
    same(first(), "worker", "sorted by restarts");
    view(t)!.part.search();
    await sleep(30);
    const input = view(t)!.el.querySelector("input")!;
    same(document.activeElement, input, "focus");
    input.value = "cron"; input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(30);
    same(first(), "cron", "filtered");
    app.do("view");
    await sleep(30);
    must(!view(t) && $(".chunk").textContent!.startsWith("NAME    RESTARTS"), "the original isn't back");
    app.do("view");
    must(view(t), "the view isn't back");

    const j = await exec(s, `echo '{"total":108.00,"items":[{"id":"a"},{"id":"b"}]}'`);
    must(/108\.00/.test(shownText(j)) && /"b"/.test(shownText(j)), "the JSON lost something");
    s.copyOutput();
    const range = document.createRange(), rows = view(t)!.el.querySelectorAll("[role=row][data-i]");
    range.setStart(rows[0].querySelector("[role=gridcell]")!, 0); range.setEnd([...rows[1].querySelectorAll("[role=gridcell]")].at(-1)!, 1);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range);
    same(s.selected(), "web     2          3h\nworker  17         5m", "rows copied as printed");
    getSelection()!.removeAllRanges();

    await exec(s, `printf '# Title\\n\\nSome **bold** text.\\n\\n## Part\\n\\n- one\\n- two\\n' > /tmp/relay-checks.md`);
    const m = await exec(s, "cat /tmp/relay-checks.md"), md = view(m)!;
    same([md?.kind, /\*\*|#/.test(shownText(m))], ["markdown", false], "a document");
    md.el.querySelectorAll<HTMLElement>(".twist")[1].click();
    await sleep(30);
    must(!/two/.test(shownText(m)) && /3 lines|4 lines/.test(shownText(m)), "the part didn't close");
    const whole = document.createRange(); whole.selectNodeContents(md.el);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(whole);
    same(s.selected(), text(m).trimEnd(), "a document copied as printed");
    getSelection()!.removeAllRanges();
    await exec(s, `for i in {1..4000}; do print "## Part $i\\n\\nSome **bold** text and a [link](mailto:a$i@b.c).\\n"; done > /tmp/relay-checks.md`);
    const stopMd = lag(), big = await exec(s, "cat /tmp/relay-checks.md");
    await sleep(300);
    same(view(big)?.kind, "markdown", "a long document");
    { const l = stopMd(); note.markdownGap = Math.max(l.frame, l.timer); }
    { // Only what is near the screen is drawn, and what is being read doesn't move when more of it is.
      const drawn = () => view(big)!.el.querySelectorAll("[data-i]").length, pg = $(".page");
      must(drawn() > 20 && drawn() < 600, `${drawn()} blocks of a long document are drawn`);
      for (let n = 0; n < 12; n++) {
        pg.dispatchEvent(new WheelEvent("wheel", { deltaY: -500, bubbles: true })); // as a hand does: the page stops following the prompt
        pg.scrollTop -= 500;
        const mid = document.elementFromPoint(pg.getBoundingClientRect().left + 200, pg.getBoundingClientRect().top + 300)?.closest<HTMLElement>("[data-i]");
        const was = mid?.getBoundingClientRect().top ?? 0;
        await sleep(60);
        if (mid) must(mid.isConnected && Math.abs(mid.getBoundingClientRect().top - was) < 3, `the document moved by ${Math.round(mid.getBoundingClientRect().top - was)} px while it was read`);
      }
      view(big)!.el.scrollIntoView({ block: "start" });
      await sleep(150);
      const top = view(big)!.el.querySelector<HTMLElement>("[data-i]")?.innerText ?? "";
      must(/Part 1\s*$/.test(top) && drawn() < 600, `the beginning of the document isn't drawn: ${top}, ${drawn()}`);
      app.do("latest");
      await sleep(150);
      must(/Part 4000/.test(shownText(big)), `the end of the document isn't drawn: ${Math.round(pg.scrollTop + pg.clientHeight - pg.scrollHeight)} px from the end, ${JSON.stringify([...view(big)!.el.querySelectorAll<HTMLElement>(".group")].filter((g) => g.firstElementChild).map((g) => g.dataset.group))}, ${shownText(big).slice(-200)}`);
    }

    const tf = await exec(s, `cat <<'EOF'
Terraform will perform the following actions:

  # aws_s3_bucket.logs will be created
  + resource "aws_s3_bucket" "logs" {
      + bucket = "prod-logs"
    }

  # aws_instance.web must be replaced
-/+ resource "aws_instance" "web" {
      ~ ami = "ami-1" -> "ami-2" # forces replacement
        instance_type = "t3.micro"
    }

  # aws_db_instance.old will be destroyed
  - resource "aws_db_instance" "old" {
      - identifier = "old-db" -> null
    }

Plan: 2 to add, 0 to change, 2 to destroy.
EOF`);
    const tfv = view(tf)!;
    same(tfv?.kind, "terraform", "a terraform plan");
    must(tfv.el.querySelector(".map .meter"), "a plan is shown as the map");
    const tfRows = [...tfv.el.querySelectorAll<HTMLElement>(".res .addr")].map((e) => e.textContent);
    same(tfRows, ["aws_db_instance.old", "aws_instance.web", "aws_s3_bucket.logs"], "destroy and replace first");
    same([...tfv.el.querySelectorAll(".ghead .gname")].map((e) => e.textContent), ["Destroyed or replaced", "root module"], "plan map groups");
    must(/forces replacement: ami/.test(shownText(tf)), "forces replacement named");
    tfv.el.querySelectorAll<HTMLElement>(".res .head")[1].click();
    await sleep(30);
    must(/"ami-1"/.test(tfv.el.querySelector(".diff")?.textContent ?? "") && !/t3\.micro/.test(shownText(tf)), "only changed attributes, before and after");
    tfv.part.search();
    await sleep(30);
    const tfIn = tfv.el.querySelector("input")!;
    tfIn.value = "s3_bucket"; tfIn.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(30);
    same(tfv.el.querySelectorAll(".res").length, 1, "terraform filter");
    tfv.el.querySelector<HTMLElement>(".bar button")!.click();
    await sleep(30);
    const tfRange = document.createRange(), tfEls = tfv.el.querySelectorAll(".res");
    tfRange.setStart(tfEls[0], 0); tfRange.setEnd(tfEls[1], 1);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(tfRange);
    must(/resource "aws_db_instance" "old"/.test(s.selected()) && /resource "aws_instance" "web"/.test(s.selected()), "terraform rows copy original");
    getSelection()!.removeAllRanges();
    // The same plan as one list, chosen from the menu.
    const listed = await new Promise<boolean>((done) => s.view(tf, "plan", done));
    const list = view(tf)!;
    must(listed && list.kind === "plan" && list.el.querySelector(".tf"), "the Terraform list");
    list.el.querySelectorAll<HTMLElement>(".res .head")[1].click();
    await sleep(30);
    must(/"ami-1"\s*→\s*"ami-2"/.test(shownText(tf)), "the list shows old → new");
    s.view(tf, "terraform");
    await sleep(50);

    // A view menu opened near the bottom of the window opens upwards, so every choice can be reached.
    s.menu = { r: tf, right: 100, top: innerHeight - 20, above: innerHeight - 50, kind: "views" };
    await sleep(300);
    const vm = $(".views.float").getBoundingClientRect();
    must(vm.bottom <= innerHeight && vm.top >= 0, `the view menu is cut off (${Math.round(vm.top)}–${Math.round(vm.bottom)} of ${innerHeight})`);
    s.menu = undefined;
    await sleep(200);

    const tfo = await exec(s, `terraform() { printf 'bucket_name = "prod-assets"\\ndb_password = <sensitive>\\n'; }; terraform output`);
    same(view(tfo)?.kind, "terraform", "terraform output");
    must(/bucket_name/.test(shownText(tfo)) && /<sensitive>/.test(shownText(tfo)), "terraform output table");

    for (const [name, cmd, kind] of [
      ["log", `for i in {1..40000}; do print "2026-12-16T14:22:07.$((i % 900 + 100))Z INFO request $i"; done`, "log"],
      ["table", `{ print "ID       NAME       SIZE"; for i in {1..40000}; do printf '%-8s name%-6s %s\\n' $i $i $i; done; }`, "table"],
      ["json", `{ print '{"data":['; for i in {1..30000}; do print "{\\"id\\":$i},"; done; print '0]}'; }`, "json"],
    ]) {
      const stop = lag(), r = await exec(s, cmd), t0 = performance.now();
      while (!view(r)) { await sleep(5); must(performance.now() - t0 < 4000, `${name} never became a view`); }
      same(view(r)!.kind, kind, name);
      await sleep(100);
      const l = stop();
      note[name] = Math.round(performance.now() - t0) - 100; note[`${name}Gap`] = Math.max(l.frame, l.timer);
      const page = $(".page");
      must(page.scrollTop + page.clientHeight >= page.scrollHeight - 2, `${name}: not at the prompt`);
      page.scrollTop -= page.clientHeight * 3;
      await sleep(60);
      if (name !== "json") must(view(r)!.el.querySelector("[data-i]")!.getBoundingClientRect().top < page.clientHeight / 2, `${name}: nothing is drawn after scrolling`);
      app.do("latest");
      must(view(r)!.el.querySelectorAll("[data-i]").length < 200, `${name}: too much is drawn`);
    }
    for (const id of ["theme-light", "zoom-in", "theme-dark", "zoom-reset", "theme-system"]) { app.do(id); await sleep(60); }
    must(view(t), "a view was lost to a theme or size change");

    // One that prints everything at once and then waits, as pm2 does.
    const waits = exec(s, "pm2() { for i in {1..12}; do print \"6|api  | {\\\"level\\\":\\\"info\\\",\\\"message\\\":\\\"GET /$i\\\",\\\"agent\\\":\\\"${(l:400::x:)}\\\"}\"; done; sleep 2; }; pm2 logs api");
    await sleep(1000);
    must(view(s.recorder.cur!)?.live && /GET \/12/.test(view(s.recorder.cur!)!.el.innerText), `a log that waits isn't shown as one: ${s.liveText(3)}`);
    await waits;

    // A log that is still being printed, read as it comes, then left behind by Ctrl-C.
    const running = exec(s, "for i in {1..2000}; do print \"2026-12-16T14:22:$((i % 50 + 10)).100Z $([ $((i % 9)) = 0 ] && echo ERROR || echo INFO) request $i\"; sleep .01; done");
    await sleep(1500);
    const cur = s.recorder.cur!, lv = view(cur);
    must(lv?.live && /request \d+/.test(lv.el.innerText), "a running log isn't shown as one");
    const seen = lv!.live!.lines.length;
    await sleep(300);
    must(lv!.live!.lines.length > seen, "it doesn't keep up");
    must($(".live").clientHeight === 0, "the terminal shows the same lines again");
    app.do("view");
    must(!view(cur) && $(".live").clientHeight > 100, "the original isn't there while it runs");
    app.do("view");
    must(view(cur)?.live, "the live view isn't back");
    view(cur)!.part.search();
    await sleep(30);
    const f = view(cur)!.el.querySelector("input")!;
    f.value = "level:error"; f.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(200);
    must(!/INFO/.test(view(cur)!.el.innerText), "the filter doesn't hold while it runs");
    const other = await fresh();
    await sleep(300);
    app.select(s);
    must(view(cur)?.live, "the live view was lost while another tab was in front");
    app.close(other);
    app.select(s);
    s.send("\x03");
    const ended = await running;
    await sleep(100);
    must(view(ended) && !view(ended)!.live && !/INFO/.test(view(ended)!.el.innerText), "the filter was lost at the end");
    must($(".live").clientHeight > 0, "the prompt is hidden");
    // Too fast to follow: the terminal takes over, and nothing is held up.
    const t1 = performance.now(), burst = lag();
    await exec(s, "seq -f '2026-12-16T14:22:07.100Z INFO request %.0f' 1 1000000");
    note.burst = Math.round(performance.now() - t1); note.burstGap = Math.max(...Object.values(burst()));

    must(Math.max(...Object.entries(note).filter(([k]) => k.endsWith("Gap")).map(([, v]) => v)) < 120, `held the page: ${JSON.stringify(note)}`);
    return note;
  },

  async agent() {
    const s = await fresh(), note: Record<string, number> = {}, root = () => $(".over"), page = () => $(".over .page");
    const until = async (ok: () => unknown, what: string) => { for (let i = 0; i < 100; i++) { if (ok()) return; await sleep(50); } throw new Error(`${what}: ${root()?.innerText.slice(-600) ?? "no conversation"}`); };
    const field = () => $<HTMLTextAreaElement>(".over textarea"), press = (key: string, more = {}) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
    const say = (t: string) => { field().value = t; field().dispatchEvent(new Event("input", { bubbles: true })); field().focus(); press("Enter"); };
    const has = (t: string) => () => page()?.innerText.includes(t);
    await exec(s, "path=(${RELAY_TOOLS_SHELL:h} $path)"); // the stand-in, whatever the shell's own files say
    standIn(text(await exec(s, "whence -p claude")));
    const plain = await exec(s, "whence -p claude");
    must(/testdata\/bin/.test(text(plain)), `this isn't the stand-in: ${text(plain)}`);
    same(text(await exec(s, "claude -p hi")), "stand-in claude without hooks", "one that isn't a conversation");
    const done = exec(s, "claude");
    await until(() => document.activeElement === field(), "the field has no focus");
    must(/Type a task below/.test(page().innerText), "nothing says what to do");

    // A turn with an edit, files read, and a permission question.
    say("fix the total");
    await until(has("Claude Code wants to run a command"), "no question");
    same(page().innerText.match(/You · .*\n.*/)?.[0].split("\n")[1], "fix the total", "the prompt");
    must(page().querySelector(".doc .strong")?.textContent === "never used" && page().querySelectorAll(".doc .mark").length === 2, "the reply isn't formatted");
    must(has("Read 2 files")() && has("Edited billing/invoice.go")() && has("+2 −1")(), `tools: ${page().innerText}`);
    must(field().disabled && document.activeElement?.getAttribute("role") === "listbox", "the question hasn't got the keyboard");
    press("Enter");
    await sleep(700);
    press("h"); press("i"); press("Enter");
    await sleep(50);
    must(s.talk!.asks.length, "a key that was on its way answered");
    const order = page().innerText;
    must(order.indexOf("never used") < order.indexOf("Read 2 files"), "out of order");
    await sleep(700);
    press("ArrowDown"); await sleep(30);
    must(/always allow docker ps … in this project/.test(page().querySelector("[aria-selected=true]")!.textContent!), "the arrow");
    press("Enter");
    await until(has("the containers are up"), "no answer reached Claude Code");
    same((s.talk!.items.findLast((i) => i.kind === "tool") as any).result.perms?.[0].type, "addRules", "what was allowed");
    await until(() => document.activeElement === field(), "the field didn't come back");
    const line = (t: string) => [...page().querySelectorAll<HTMLElement>(".line")].find((l) => l.innerText.includes(t))!;
    line("docker ps").click(); await sleep(200);
    must(page().querySelectorAll(".view [data-i]").length >= 2, "output isn't a table");
    line("Edited").click(); await sleep(50);
    same([page().querySelectorAll(".diff .plus").length, page().querySelectorAll(".diff .minus").length], [2, 1], "the edit");
    must(page().scrollHeight - page().clientHeight - page().scrollTop < 2 || page().scrollTop > 0, "lost its place");

    // Refused with a reason.
    say("fix it again");
    await until(() => s.talk!.asks.length, "no second question");
    await sleep(700);
    press("3"); await sleep(50);
    must(document.activeElement === field() && !field().disabled, "nowhere to type the reason");
    say("use podman");
    await until(has("The user said no, and: use podman"), "the reason didn't arrive");
    must(has("you said no")(), "the tool doesn't say it was refused");

    // Questions, one with several answers.
    say("ask me");
    await until(has("Which database?"), "no question");
    await sleep(700);
    press("2"); await until(has("Which checks?"), "no second question");
    press("1"); await sleep(30); press("2"); await sleep(30); press("ArrowUp"); await sleep(30); press("Enter");
    await until(has('You chose {"Which database?":"The local one","Which checks?":"Unit, Lint"}'), "the answers");

    // Interrupted, the mode, and several lines.
    say("long");
    await until(has("Running sleep 100"), "not running");
    press("Escape");
    await until(has("Interrupted by you at"), "not interrupted");
    press("Tab", { shiftKey: true });
    await until(() => /Mode: accept edits/.test(root().innerText), "the mode");
    say("one\ntwo");
    await until(has("You said: one\ntwo"), "several lines");
    same(page().innerText.split("one\ntwo").length, 3, "shown once");

    // Find goes through the conversation, and opens a tool that holds a match.
    if (line("docker ps").getAttribute("aria-expanded") === "true") line("docker ps").click();
    app.do("find"); await sleep(50);
    const query = async (v: string) => { const i = document.querySelector<HTMLInputElement>(".find input")!; i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); await sleep(300); };
    const now = () => [...(CSS.highlights.get("found-now") ?? [])][0] as Range | undefined;
    const inView = () => { const r = now()!.getBoundingClientRect(), p = page().getBoundingClientRect(); return r.top >= p.top && r.bottom <= p.bottom; };
    await query("NEVER USED"); same([s.found.of, String(now()), inView()], [s.talk!.items.filter((i) => i.kind === "reply" && /never used/.test(i.text)).length, "never used", true], "in a reply");
    const n = s.talk!.items.filter((i) => i.kind === "tool" && JSON.stringify(i.result ?? "").includes("9b2e41c07a55")).length;
    await query("9b2e41c07a55"); await sleep(200); same([s.found.of, String(now()), inView(), n > 0], [n, "9b2e41c07a55", true, true], "inside a closed tool");
    await query("nowhere to be found"); same(s.found.of, 0, "what isn't there");
    app.stopFinding(); await sleep(50); same([CSS.highlights.get("found-now")?.size, document.activeElement === field()], [0, true], "after find");

    // Its own screen is a key away, at the same size, and answers there count.
    const cols = s.term.cols;
    app.do("view"); await sleep(100);
    must(!root() && s.term.buffer.active.getLine(0)!.translateToString(true) === "CLAUDE SCREEN" && s.term.cols === cols, "its own screen");
    must(document.activeElement?.closest(".host"), "its own screen hasn't got the keyboard");
    s.send("fix there\r"); await until(() => s.talk!.asks.length, "no question there");
    (s as any).typed("1"); must(!s.talk!.asks.length, "still asking");
    app.do("view"); await until(has("the containers are up"), "back again");
    say("/model");
    await until(() => s.own, "its own command isn't shown there");
    must(document.activeElement?.closest(".host"), "the keyboard stayed behind");
    await sleep(1200); s.send("\x1b"); await until(() => !s.own && document.activeElement === field(), "didn't come back by itself");
    must(!has("/model")(), "a command of its own stayed in the conversation");

    // A dialog no hook tells of mustn't take a message as its answer.
    say("offer"); await sleep(600);
    say("not for you"); await until(has("asking something on its own screen"), "the dialog went unnoticed");
    await until(() => field().value === "not for you", "the message was lost");
    s.send("\r"); await until(() => !s.talk!.elsewhere, "the dialog is still there");
    press("Enter"); await until(has("You said: not for you"), "not sent afterwards");

    // In another tab it says when it waits; and it stays readable once it ends.
    const t0 = performance.now(); for (let i = 0; i < 200; i++) s.hear({ tab: s.tab, event: { hook_event_name: "MessageDisplay", message_id: `big${i >> 3}`, index: i & 7, delta: `Line ${i} with **bold** text\n\n`, final: (i & 7) === 7 } });
    await sleep(0); note.events = Math.round(performance.now() - t0); must(note.events < 400, `200 events took ${note.events} ms`);
    say("fix in the back");
    const other = app.open(); await until(() => document.querySelector("header")!.innerText.includes("waiting"), "the tab doesn't say so");
    app.close(other, true); app.select(s); await sleep(700);
    press("Escape"); await until(has("Interrupted"), "not stopped");
    await until(() => !field().disabled, "the field is closed"); say("/exit");
    const r = await done; await sleep(200);
    same([s.shown.get(r)?.kind, s.talking, !!document.activeElement?.closest(".host")], ["agent", false, true], "the end");
    must(el(s, r).el.innerText.includes("You chose") && !document.querySelector(".over"), "the conversation is gone");
    s.toggleView(r); await sleep(50);
    must(/Resume this session/.test(el(s, r).el.innerText), "the original");
    s.toggleView(r); await sleep(50);
    must(el(s, r).el.innerText.includes("You chose"), "and back");
    same(text(await exec(s, "echo after")), "after", "the shell");
    return note;
  },

  async antigravity() {
    const s = await fresh(), root = () => $(".over"), was = settings.agy;
    const until = async (ok: () => unknown, what: string) => { for (let i = 0; i < 120; i++) { if (ok()) return; await sleep(50); } throw new Error(`${what}: ${root()?.innerText.slice(-600) ?? s.liveText(8)}`); };
    const field = () => $<HTMLTextAreaElement>(".over textarea"), press = (key: string, more = {}) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
    const say = (t: string) => { field().value = t; field().dispatchEvent(new Event("input", { bubbles: true })); field().focus(); press("Enter"); };
    const has = (t: string) => () => root()?.innerText.includes(t), button = (t: string) => [...document.querySelectorAll<HTMLElement>(".session:not([hidden]) button")].find((b) => b.textContent!.includes(t));
    const ends = () => new Promise<void>((r) => { s.onReady = () => { s.onReady = undefined; r(); }; });
    await exec(s, "path=(${RELAY_TOOLS_SHELL:h} $path); cd /tmp");
    must(text(await exec(s, "whence -p agy")).includes("testdata/bin/agy"), "the real Antigravity would run");
    try {
      // The first time it asks, and remembers.
      settings.agy = ""; s.send("agy\r");
      await until(() => button("Relay's conversation") && document.activeElement === button("Relay's conversation"), "it didn't ask");
      let over = ends(); press("Escape"); await over; must(!s.choice && !s.talk, "cancelled, but it went on");
      s.send("agy\r"); await until(() => button("Its own screen"), "it didn't ask again");
      over = ends(); button("Its own screen")!.click(); await over;
      same([settings.agy, text(s.recs.at(-1)!)], ["own", "its own screen: agy"], "its own screen");
      settings.agy = "relay"; s.send("agy\r");
      await until(() => document.activeElement === field() && has("Model: Fast")(), "no conversation");

      await say("work"); await until(has("I'll look first."), "no reply");
      await until(has("Antigravity wants to edit a.txt"), "no question"); must(root().querySelector(".ask .mark-of, .mark-of") && has("Allow always")(), "its own choices aren't there");
      await sleep(650); press("1"); await until(has("Done: ok."), "not answered");
      must(has("Ran echo hi")() && has("Read a.txt")() && has("1 of 2 done")(), "a step is missing");
      say("work"); await until(() => s.talk!.asks.length, "no second question"); await sleep(650); press("3"); await until(has("Done: no."), "not refused"); must(has("you said no")(), "it doesn't say so");
      say("wait"); await until(() => root().querySelector(".thinking")?.textContent?.includes("Reading the config"), "nothing says that it thinks"); await until(has("Working"), "not working"); press("Escape"); await until(has("Interrupted by you"), "not stopped"); await until(() => s.talk!.state === "ready" && !root().querySelector(".thinking"), "still working");
      const model = root().querySelector<HTMLSelectElement>(".pick select")!; model.value = "deep"; model.dispatchEvent(new Event("change", { bubbles: true })); await until(has("Model: Deep"), "the model");
      press("Tab", { shiftKey: true }); await until(has("Mode: plan"), "the mode");
      say("hello"); await until(has("You said: hello (deep, plan)"), "the choices weren't used");
      app.do("view"); await sleep(50); must(s.talking && /no original screen/.test(s.notice), "it doesn't say there is no original");

      // It ends as a program does, and the conversation stays in its block.
      over = ends(); field().focus(); press("d", { ctrlKey: true }); await over; await sleep(100);
      must(!s.talk && el(s, s.recs.at(-1)!).el.innerText.includes("You said: hello"), "the conversation is gone");
      await exec(s, "export AGY_SIGNED_OUT=1"); s.send("agy\r"); await until(has("isn't signed in"), "no word on signing in");
      button("Use Antigravity's own screen")!.click(); await until(() => /its own screen/.test(s.recs.map(text).at(-1) ?? "") && !s.talk, "its own screen didn't open");
    } finally { settings.agy = was; save(); }
  },

  async assist() {
    const s = await fresh(), side = () => document.querySelector<HTMLElement>(".assist")!, field = () => side().querySelector<HTMLTextAreaElement>(".foot textarea")!, card = () => side()?.querySelector<HTMLElement>(".card");
    const until = async (ok: () => unknown, what: string) => { for (let i = 0; i < 120; i++) { if (ok()) return; await sleep(50); } throw new Error(`${what}: ${side()?.innerText.slice(-1400) ?? "no sidebar"}`); };
    const press = (key: string, more = {}) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
    const say = async (t: string) => { await until(() => !app.sideChat!.working, "still at it"); field().focus(); field().value = t; field().dispatchEvent(new Event("input", { bubbles: true })); press("Enter"); };
    const has = (t: string) => () => side()?.innerText.includes(t), asks = () => until(card, "no question"), yes = async () => { await asks(); await sleep(650); press("Enter", { metaKey: true }); };
    const call = (tool: string, input: object) => `${tool} ${JSON.stringify(input)}`, run = (command: string) => call("run_command", { command, reason: "to see" });
    const theme = settings.theme;
    await exec(s, "cd /tmp; echo seen-before");
    const found = await ask<Record<string, { path: string }>>("assist-found", true);
    standIn(found.claude.path); must(found.antigravity.path.includes("testdata/bin/agy"), `the real Antigravity would run: ${found.antigravity.path}`);
    // Nothing is sent before a yes.
    settings.connected = {}; settings.agent = "claude"; app.sideChat?.close(); app.sideChat = undefined; app.do("assistant");
    const connect = () => [...document.querySelectorAll<HTMLElement>(".connect .b")].find((b) => b.textContent === "Connect Claude Code");
    await until(() => connect() && document.activeElement === connect(), "the first screen");
    await app.chat(s).send("echo"); same(app.chat(s).items.length, 0, "sent before it was connected");
    connect()!.click();
    await until(() => side() && document.activeElement === field() && has("on this Mac")(), "didn't open");
    must(has("Shares: host, directory, last command and output")() && has("Explain the last command's output")(), "nothing to start with");
    // Asked for again from the terminal, each part takes the keyboard back.
    for (const part of ["connections", "vault", "assistant", "assistant"]) {
      s.focus(); app.do(part);
      await until(() => document.activeElement?.closest(".side") && app.side === part, `${part} didn't take the keyboard`);
      s.focus(); app.do(part);
      await until(() => document.activeElement?.closest(".side"), `${part}, already showing, didn't take the keyboard`);
    }

    // What is shared goes along, and nothing else.
    await say("echo");
    await until(has("seen-before"), "the output wasn't sent");
    must(has("Folder: /tmp")() && side().querySelector(".doc .strong")?.textContent === "this", "the message or its drawing");

    // Reading runs by itself, in the terminal, marked; anything else waits for a key press.
    await say(run("ls -d /tmp"));
    await until(has("read-only, ran without asking"), "it didn't run by itself");
    const r = s.recs.at(-1)!;
    same([r.command, text(r)], ["command ls -d /tmp", "/tmp"], "what ran");
    must(el(s, r).cap.innerText.startsWith("Run by Claude Code"), "nobody says who ran it");
    await until(has("Got: $ command ls -d /tmp"), "it didn't hear the result");
    await say(run("echo one > /tmp/relay-assist; cat /tmp/relay-assist"));
    s.focus(); // the card still takes the keyboard from the terminal
    await asks();
    must(document.activeElement === card() && has("Not one plain command")() && s.recs.at(-1) === r, "it didn't ask, or ran already");
    press("Enter", { metaKey: true }); await sleep(50); must(card(), "answered by a key that was on its way");
    await yes(); await until(has("approved by you"), "not run"); same(text(s.recs.at(-1)!), "one", "the output");
    { const e = ledger.entries.at(-1)!; same([outcome(e).how, e.state, ledger.block(e) === s.recs.at(-1)], ["you said yes", "done", true], "in the record"); }
    await say(run("cat ~/.ssh/id_rsa")); await until(has("May read secrets"), "a key file didn't ask"); await sleep(650); press("Escape");
    await until(has("rejected by you"), "not rejected");

    // Changed by the user, and something typed at the prompt is never run into.
    await say(run("rm nothing")); await asks(); press("e"); await sleep(50);
    const t = document.activeElement as HTMLTextAreaElement; t.value = "echo mine"; t.dispatchEvent(new Event("input", { bubbles: true })); await sleep(650); press("Enter", { metaKey: true });
    await until(has("The user changed the command to: echo mine"), "the change wasn't told");
    s.send("half typed"); await sleep(200);
    const n = s.recs.length; await say(run("ls -d /tmp")); await until(has("typed something at the prompt"), "it typed into the user's line"); same(s.recs.length, n, "commands run");
    s.send("\x03"); await sleep(300);

    // Stopped, and taken over.
    await say(run("sleep 30")); await yes(); await until(() => s.running, "not running"); await sleep(100);
    must(has("Running on this Mac")(), "it doesn't say it runs"); app.do("assist-stop");
    await until(() => !s.running && has("You stopped Claude Code")(), "not stopped"); same(s.recs.at(-1)!.exitCode, 130, "its code");
    await say(run("echo to-me")); await asks(); app.do("assist-over");
    await until(() => has("You took over")() && s.liveText(1).includes("echo to-me"), "not taken over"); must(!s.running && document.activeElement?.closest(".host"), "it ran, or the keyboard is elsewhere");
    s.send("\x03"); await sleep(200);

    must(side().querySelector("header .mark-of") && document.querySelector(".cap .mark-of"), "the agent's mark is missing");

    // The model is chosen under the message, and goes with the next one.
    const model = settings.model.claude, pick = (v: string) => { const m = side().querySelector<HTMLSelectElement>(".model select")!; m.value = v; m.dispatchEvent(new Event("change", { bubbles: true })); };
    pick(""); await say("model"); await until(has("Model: its own"), "a model nobody chose");
    pick("haiku"); must(document.activeElement === field() && /Haiku/.test(side().querySelector(".model")!.textContent!), "the model isn't shown");
    await say("model"); await until(has("Model: haiku"), "the chosen model wasn't used"); pick(model);

    // Antigravity: connected beside it, chosen at the top, with a conversation and a model of its own.
    const thinks = () => side().querySelector(".thinking"), menu = () => side().querySelector<HTMLSelectElement>("header select"), choose = (v: string) => { menu()!.value = v; menu()!.dispatchEvent(new Event("change", { bubbles: true })); };
    must(!menu(), "a choice between one agent");
    app.enlist("antigravity");
    await until(() => menu()?.value === "antigravity" && field().placeholder === "Ask Antigravity about this session" && !app.chat(s).items.length, "Antigravity isn't the agent, or got another's conversation");
    await until(() => [...side().querySelectorAll(".model option")].some((o) => o.textContent === "Hydrogen (Low)"), "its models");
    await say("which"); await until(has("Model: its own, first"), "its first answer"); pick("hydrogen");
    await say("which"); await until(has("Model: hydrogen, again"), "the model, or the same conversation"); pick("");
    await say(run("ls -d /tmp")); await until(has("Got: $ command ls -d /tmp"), "Antigravity's command"); must(el(s, s.recs.at(-1)!).cap.innerText.startsWith("Run by Antigravity"), "the block names another");
    await say(run("touch nothing-here")); await asks(); await sleep(650); press("Escape"); await until(has("Refused: The user rejected this."), "it wasn't told");
    await say("guess"); await until(has("It has no shell."), "a wrong guess ended it");
    await say("cheat"); await until(has("Relay stopped Antigravity"), "its own tools went unnoticed");
    await say("wait"); await until(thinks, "nothing says that it thinks"); app.do("assist-stop"); await until(() => has("You stopped Antigravity")() && !thinks(), "not stopped");
    choose("claude"); await until(() => field().placeholder === "Ask Claude Code about this session" && !app.chat(s).items.length, "not back"); app.disconnect("antigravity"); await until(() => !menu(), "still a choice");

    // Relay itself: looks at once and back, the rest asks, its own limits never.
    await say(call("change_setting", { name: "theme", value: "light" })); await until(() => settings.theme === "light" && has("Changed Theme: light")(), "the theme");
    [...side().querySelectorAll<HTMLElement>(".undo")].at(-1)!.click(); same(settings.theme, theme, "undone");
    await say(call("change_setting", { name: "lock_vault_after_minutes", value: "0" })); await asks(); must(settings.lockAfter, "changed before the answer"); await sleep(650); press("Escape");
    await say(call("change_setting", { name: "readAsk", value: false })); await until(has("for the user alone"), "it may change its own limits");
    await say(call("save_connection", { name: "made", host: "192.0.2.9", user: "me", folder: "new", blocks: "ask" })); await asks();
    must(has("192.0.2.9")() && has("Adds a connection")(), "the card doesn't say what"); await yes(); await until(() => app.connections.some((c) => c.name === "made"), "not saved");
    await say(call("save_connection", { change: "new/made", production: true, port: 2222 })); await yes(); await until(() => app.connections.some((c) => c.name === "made" && c.production && c.port === 2222), "not changed");
    await say(call("save_connection", { change: "made", production: false })); await until(has("Only the user can take the production mark off"), "took the mark off");
    await exec(s, "echo 'PRIVATE KEY 7' > $RELAY_SSH_HOME/.ssh/side-key");
    await say(call("keep_key", { path: "~/.ssh/side-key" })); await asks(); must(has("Copies an SSH key")() && has("side-key")(), "the card doesn't say which key"); await yes();
    await until(has("Relay keeps a copy as side-key"), "the key wasn't kept"); must(!has("PRIVATE KEY 7")(), "it saw the key");
    await say(call("delete_connection", { name: "made" })); await asks(); await sleep(650); press("Enter", { metaKey: true }); await sleep(50); must(card() && has("needs ⌘⇧↵")(), "production went with a short press");
    press("Enter", { metaKey: true, shiftKey: true }); await until(() => !app.connections.some((c) => c.name === "made"), "not deleted");

    // A program with tools of its own is stopped, and one that breaks says so.
    await say("cheat"); await until(has("Relay stopped Claude Code"), "its own tools went unnoticed");
    await say("crash"); await until(has("Lost contact with Claude Code"), "nothing says that it broke"); must(has("boom")() && has("Try again")(), "or why");

    // A connection opens in a tab of its own; the conversation stays, and can reach both tabs.
    await say(call("open_connection", { name: "web" })); await yes();
    await until(() => app.current !== s && app.current!.phase === "live", "not open");
    const w = app.current!; must(!!app.sideChat && has("open_connection")(), "the conversation was lost");
    await until(has("in a new tab"), "it didn't hear of it"); await until(has("web over SSH"), "the header");
    if (w.offer) { await w.turnOnBlocks(false); await until(() => w.integrated && !w.running, "no blocks"); }
    // Remote commands still ask, in whichever tab is named.
    await say(run("pwd")); await asks(); must(has("Only reads, but asks here")(), "it didn't say why"); await yes(); await until(has("Got: $ pwd"), "not run there");
    app.select(s);
    await until(() => has("on this Mac")(), "header didn't follow the tab in front");
    await say(call("run_command", { command: "ls -d /etc", reason: "check the other tab", tab: "web" })); await asks();
    must(has("Only reads, but asks here")() && /web ·/.test(card()?.textContent ?? ""), `the approval didn't name the other tab: ${card()?.textContent}`);
    await yes(); await until(has("Got: $ ls -d /etc"), "not run in the named tab");
    must(w.recs.some((r) => r.command.includes("ls -d /etc")), "the named tab didn't run it");
    must(!s.recs.some((r) => r.command.includes("ls -d /etc")), "the tab in front ran it instead");
    app.close(w, true); app.sidebar = false;
    await exec(s, "rm -f /tmp/relay-assist");
  },

  async act() {
    const s = await fresh();
    const until = async (what: string, ok: () => unknown, ms = 6000) => { for (const end = Date.now() + ms; !ok(); await sleep(15)) must(Date.now() < end, `never: ${what}`); };
    const pickRow = async (view: Element, row: number) => {
      const cell = view.querySelector<HTMLElement>(`.tr[data-i="${row}"] [role=gridcell]`)!;
      must(cell, `row ${row} exists`);
      cell.click();
      await sleep(30);
      return view.querySelector<HTMLElement>(".cell")!;
    };
    const labels = (card: HTMLElement) => [...card.querySelectorAll<HTMLElement>(".row-acts .act")].map((b) => b.textContent!.replace(/^\d/, ""));
    const key = (k: string, init: KeyboardEventInit = {}) => {
      const at = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.querySelector<HTMLElement>(".session:not([hidden]) .table")!;
      at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));
    };

    // The tools are stand-ins on PATH, so read-only actions (which bypass functions) still reach them.
    const dir = "/tmp/relay-checks-act-bin";
    const tools: Record<string, string[]> = {
      docker: [
        `if [ "$1" = ps ]; then`,
        `echo "CONTAINER ID   IMAGE   COMMAND   CREATED   STATUS   PORTS    NAMES"`,
        `echo "abc123         nginx   nginx     2h ago    Up 2h    80/tcp   web"`,
        `echo "def456         redis   redis     1h ago    Up 1h    90/tcp   cache"`,
        `else echo "ran $*"; fi`,
      ],
      git: [
        `if [ "$1" = branch ]; then`,
        `echo "* main 9f6ebff [origin/main] first"`,
        `echo "  feat a95f2bb [origin/feat] second"`,
        `else echo "ran $*"; fi`,
      ],
      pm2: [
        `if [ "$1" = list ]; then`,
        `echo "┌────┬──────┬─────────┬────────┐"`,
        `echo "│ id │ name │ version │ status │"`,
        `echo "├────┼──────┼─────────┼────────┤"`,
        `echo "│ 0  │ api  │ 1.0.0   │ online │"`,
        `echo "│ 1  │ jobs │ 2.0.0   │ stopped │"`,
        `echo "└────┴──────┴─────────┴────────┘"`,
        `else echo "ran $*"; fi`,
      ],
      lsof: [
        `if [ "$1" = "-nP" ]; then echo "ran $*"; else`,
        `echo "COMMAND PID USER FD  TYPE DEVICE SIZE/OFF NODE NAME"`,
        `echo "node    123 me   20u IPv4 0x1    0t0      TCP  *:3000 (LISTEN)"`,
        `echo "node    124 me   21u IPv4 0x2    0t0      TCP  *:8080 (LISTEN)"`,
        `fi`,
      ],
    };
    await exec(s, `rm -rf ${dir} && mkdir -p ${dir}`);
    for (const [name, lines] of Object.entries(tools)) {
      const body = ["#!/bin/sh", ...lines].map((l) => `'${l.replace(/'/g, `'\\''`)}'`).join(" ");
      await exec(s, `printf '%s\\n' ${body} > ${dir}/${name} && chmod +x ${dir}/${name}`);
    }
    // After the stand-ins exist, so the prompt's own `git` call caches the stand-in too.
    await exec(s, `export PATH="${dir}:$PATH" && hash -r`);

    // Docker: a row's actions come from its extension file; logs run straight away by the approval rules.
    const ps = await exec(s, "docker ps");
    await until("docker table view", () => s.shown.get(ps)?.kind === "table");
    const dv = el(s, ps).el;
    let card = await pickRow(dv, 0);
    same(labels(card), ["Logs", "Restart", "Stop", "Shell"], "docker actions");
    const cellBox = dv.querySelector<HTMLElement>('.tr[data-i="0"] [role=gridcell]')!.getBoundingClientRect();
    const cardBox = card.getBoundingClientRect(), pageBox = $(".page").getBoundingClientRect();
    const below = cardBox.top >= cellBox.bottom - 1 && cardBox.top <= cellBox.bottom + 24;
    const above = cardBox.bottom <= cellBox.top + 1 && cardBox.bottom >= cellBox.top - 24;
    must(cardBox.height > 0 && (below || above), `the cell card isn't next to its cell ${JSON.stringify({ cell: [cellBox.top, cellBox.bottom], card: [cardBox.top, cardBox.bottom] })}`);
    must(cardBox.left >= pageBox.left && cardBox.right <= pageBox.right + 1 && cardBox.top >= pageBox.top && cardBox.bottom <= pageBox.bottom + 1, "the cell card is outside the page");
    key("1");
    await until("logs ran without asking", () => s.recs.some((r) => r.command.startsWith("command docker logs")));
    const logs = s.recs.findLast((r) => r.command.startsWith("command docker logs"))!;
    same([logs.command, text(logs), !!s.pending], ["command docker logs --tail 200 web", "ran logs --tail 200 web", false], "logs action");

    // A risky action shows its exact command, asks first, and Esc cancels it.
    const before = s.recs.length;
    card = await pickRow(dv, 0);
    key("2");
    await until("restart asks first", () => !!s.pending);
    must(!s.recs.slice(before).some((r) => r.command.includes("docker restart")), "restart ran before the answer");
    const asks = $(".panel .card");
    must(document.activeElement === asks, "the action card isn't focused");
    must(asks && /Needs approval · Not recognised as read-only/.test(asks.textContent!) && asks.textContent!.includes("docker restart 'web'"), `the question: ${asks?.textContent}`);
    await sleep(650);
    key("Escape");
    await until("restart cancelled", () => !s.pending);
    await sleep(100);
    must(!s.recs.slice(before).some((r) => r.command.includes("docker restart")), "cancelled restart ran");

    // Approving runs the command where it can be seen, and it becomes an ordinary block.
    card = await pickRow(dv, 0);
    key("2");
    await until("restart asks again", () => !!s.pending);
    await sleep(650);
    key("Enter", { metaKey: true });
    await until("restart ran", () => s.recs.some((r) => r.command === "docker restart 'web'"));
    same(text(s.recs.findLast((r) => r.command === "docker restart 'web'")!), "ran restart web", "restart output");

    // Git reads `git branch` without a header; the current branch hides Switch and Merge.
    const gb = await exec(s, "git branch -vv");
    await until("git branch table", () => s.shown.get(gb)?.kind === "table");
    const gv = el(s, gb).el;
    const l0 = labels(await pickRow(gv, 0)), l1 = labels(await pickRow(gv, 1));
    same([l0, l1], [["Log", "Diff"], ["Switch", "Log", "Diff", "Merge"]], "git actions");
    key("2");
    await until("git log asks", () => !!s.pending && s.pending!.command === "git log --oneline -20 'feat'");
    await sleep(650);
    key("Escape");
    await until("git log cancelled", () => !s.pending);

    // pm2 and lsof rows carry their own actions too; lsof shows only the port actions when it has no pid.
    const pl = await exec(s, "pm2 list");
    await until("pm2 table", () => s.shown.get(pl)?.kind === "table");
    same(labels(await pickRow(el(s, pl).el, 0)), ["Logs", "Restart", "Stop", "Start", "Describe"], "pm2 actions");
    const lo = await exec(s, "lsof -i");
    await until("lsof table", () => s.shown.get(lo)?.kind === "table");
    const lv = el(s, lo).el;
    same(labels(await pickRow(lv, 0)), ["Who's using it", "Process details", "Stop process"], "lsof actions");
    key("1");
    await until("port lookup ran", () => s.recs.some((r) => r.command.startsWith("command lsof -nP")));
    must(s.recs.some((r) => r.command === "command lsof -nP -i :3000"), "the port action command");
    await exec(s, `rm -rf ${dir}`);
    app.close(s, true);
    return "actions";
  },

  async notice() {
    const until = async (what: string, ok: () => unknown, ms = 10000) => { for (const end = Date.now() + ms; !ok(); await sleep(25)) must(Date.now() < end, `never: ${what} (${document.querySelector(".notices")?.textContent ?? ""})`); };
    change("notify", true);
    const a = await fresh(), b = app.open();
    await new Promise<void>((r) => { b.onReady = r; });
    app.select(a);
    const long = exec(b, "sleep 5.5; echo finished-bg");
    await sleep(250);
    await until("finished notice", () => document.querySelector(".notices .notice:not([data-leaving])")?.textContent?.includes("Command finished"));
    let n = document.querySelector<HTMLElement>(".notices .notice:not([data-leaving])")!;
    must(n.textContent!.includes("sleep 5.5; echo finished-bg") && /Command finished/.test(n.textContent!), `notice: ${n.textContent}`);
    same(app.active, a.id, "a notification changed the tab");
    n.querySelector<HTMLButtonElement>(".main")!.click();
    await sleep(120);
    must(app.active === b.id, "clicking the notice didn't open its tab");
    must(!document.querySelector(".notices .notice:not([data-leaving])"), "the notice stayed after opening");
    await long;
    app.select(a);
    const fail = await exec(b, "sh -c 'exit 7'");
    must(fail.exitCode === 7, "failed command");
    await until("failed notice", () => document.querySelector(".notices .notice:not([data-leaving])")?.textContent?.includes("Command failed"));
    n = document.querySelector<HTMLElement>(".notices .notice:not([data-leaving])")!;
    must(/exit 7/.test(n.textContent!), `failed notice detail: ${n.textContent}`);
    must(n.querySelector(".head svg") && !parseFloat(getComputedStyle(n).borderLeftWidth), "a failure needs its mark, and a card has no coloured side");
    n.querySelector<HTMLButtonElement>(".x")!.click();
    await sleep(40);
    must(!document.querySelector(".notices .notice:not([data-leaving])"), "dismiss left the notice");
    app.select(b);
    await exec(b, "sh -c 'exit 2'");
    await sleep(150);
    must(!document.querySelector(".notices .notice:not([data-leaving])"), "the tab in front notified");
    // A background agent that asks and then finishes notifies too.
    app.select(a);
    b.send("sleep 30\r");
    await until("agent command", () => b.running);
    b.hear({ tab: b.tab, event: { hook_event_name: "SessionStart", cwd: "/tmp" } });
    b.hear({ tab: b.tab, event: { hook_event_name: "UserPromptSubmit", prompt: "work" } });
    b.hear({ tab: b.tab, event: { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "echo hi" }, tool_use_id: "q1" }, id: "q1" });
    await until("agent notice", () => document.querySelector(".notices .notice:not([data-leaving])")?.textContent?.includes("Agent needs you"));
    const an = document.querySelector<HTMLElement>(".notices .notice:not([data-leaving])")!;
    must(/Claude Code/.test(an.textContent!), `agent notice: ${an.textContent}`);
    an.querySelector<HTMLButtonElement>(".x")!.click();
    await sleep(30);
    b.hear({ tab: b.tab, event: { hook_event_name: "Stop" } });
    await until("agent finished notice", () => document.querySelector(".notices .notice:not([data-leaving])")?.textContent?.includes("Agent finished"));
    document.querySelector<HTMLButtonElement>(".notices .notice:not([data-leaving]) .x")!.click();
    const now = status();
    must(now.mood === "busy" || now.mood === "rest", `Reid in the menu bar: ${JSON.stringify(now)}`);
    app.do("missions"); await sleep(250);
    const past = document.querySelector(".lately")?.textContent ?? "";
    must(/Agent finished/.test(past) && /Command failed/.test(past) && /sleep 5\.5/.test(past), `what happened lately: ${past}`);
    app.dismiss(); await sleep(200);
    b.send("\x03");
    await sleep(150);
    app.close(b, true);
    return "notifications";
  },

  async explain() {
    const was = { connected: settings.connected, agent: settings.agent };
    settings.connected = { claude: true }; settings.agent = "claude"; save();
    const s = await fresh(), side = () => document.querySelector<HTMLElement>(".side:not([data-leaving]) .assist");
    const until = async (what: string, ok: () => unknown) => { for (let i = 0; i < 160; i++) { if (ok()) return; await sleep(50); } throw new Error(`${what}: ${side()?.innerText.slice(-900) ?? "no sidebar"}`); };
    try {
      app.sideChat?.close(); app.sideChat = undefined;
      const failed = await exec(s, "sh -c 'exit 3'");
      await sleep(80);
      el(s, failed).el.dispatchEvent(new MouseEvent("mouseenter"));
      await sleep(30);
      must(/Explain/.test(el(s, failed).cap.textContent ?? ""), "no Explain action on a failed block");
      must(!(app.sideChat as unknown as { items?: unknown[] } | undefined)?.items?.length, "sent before the key");
      app.do("explain");
      await until("explanation and fix", () => app.sideChat?.explainFor === failed && !app.sideChat?.working && !!side()?.querySelector(".fix"));
      const fix = side()!.querySelector<HTMLElement>(".fix")!;
      must(/ls -d \/tmp/.test(fix.textContent!) && /Run fix/.test(fix.textContent!), `fix card: ${fix.textContent}`);
      fix.querySelector<HTMLButtonElement>("button.b.primary")!.click();
      await until("the fix ran", () => s.recs.some((r) => r.command.includes("ls -d /tmp") && r.exitCode === 0));
      same(text(s.recs.findLast((r) => r.command.includes("ls -d /tmp"))!), "/tmp", "fix output");
      await exec(s, "echo fine");
      must(!app.sideChat!.explainFor, "a later command kept the explanation");
    } finally {
      settings.connected = was.connected; settings.agent = was.agent; save();
      if (app.sidebar) app.do("sidebar");
    }
    return "explain";
  },

  async missions() {
    const s = await fresh();
    const until = async (what: string, ok: () => unknown, ms = 8000) => { for (const end = Date.now() + ms; !ok(); await sleep(25)) must(Date.now() < end, `never: ${what}`); };
    await exec(s, "mkdir -p /tmp/relay-x && touch /tmp/relay-x/a");
    s.send("sleep 30\r");
    await until("running", () => s.running);
    s.hear({ tab: s.tab, event: { hook_event_name: "SessionStart", cwd: "/tmp" } });
    s.hear({ tab: s.tab, event: { hook_event_name: "UserPromptSubmit", prompt: "fix" } });
    s.hear({ tab: s.tab, event: { hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: "/tmp/a.txt", old_string: "one", new_string: "two" }, tool_use_id: "t1" } });
    s.hear({ tab: s.tab, event: { hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "/tmp/a.txt", old_string: "one", new_string: "two" }, tool_use_id: "t1", tool_response: { structuredPatch: [{ newStart: 1, lines: ["-one", "+two"] }] } } });
    s.hear({ tab: s.tab, event: { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "rm -rf /tmp/relay-x" }, tool_use_id: "t2" }, id: "q1" });
    await until("question", () => s.talk?.asks.length === 1);
    app.do("missions");
    await until("mission control", () => !!document.querySelector(".veil .box")?.textContent?.includes("Mission control"));
    const box = () => document.querySelector<HTMLElement>(".veil .box")!;
    const shown = box().textContent ?? "";
    must(/Needs you/.test(shown) && /rm -rf \/tmp\/relay-x/.test(shown) && !/Yes/.test(shown), `missions: ${shown}`);
    box().querySelector<HTMLButtonElement>(".now button")!.click();
    await sleep(250);
    must(!app.overlay && !document.querySelector(".veil .box:not([data-leaving])"), `mission control didn't close: ${app.overlay}`);
    // The question says what the command will do, and Reid asks the same.
    await until("the effect", () => /Deletes \/tmp\/relay-x/.test(document.querySelector(".ask")?.textContent ?? ""));
    if (settings.reidSay && settings.reid) await until("Reid at the gate", () => /^This deletes \/tmp\/relay-x.*Allow\?$/.test(reid.line?.text ?? ""));
    s.decide(s.talk!.asks[0].id, { behavior: "deny", message: "no" });
    await until("answered", () => !s.talk?.asks.length);
    await until("Reid is quiet again", () => !reid.line || reid.line.fading);
    // The record: what ran, who said yes, what came of it, and back to where it happened.
    const ls = { tool_name: "Bash", tool_input: { command: "ls /nowhere" }, tool_use_id: "t3" };
    s.hear({ tab: s.tab, event: { hook_event_name: "PreToolUse", ...ls, agent_id: "h1" } });
    s.hear({ tab: s.tab, event: { hook_event_name: "PostToolUseFailure", ...ls, agent_id: "h1", error: "Exit code 1\nno such folder" } });
    app.do("record");
    const lines = () => [...document.querySelectorAll<HTMLButtonElement>(".veil .box .entry")].slice(0, 3).map((e) => e.innerText.replace(/\s+/g, " "));
    await until("the record", () => lines().length === 3 && /Deletes/.test(lines()[1]));
    must(/ls \/nowhere .*by a helper · Exit code 1 .*didn't ask · failed$/.test(lines()[0]) && /rm -rf \/tmp\/relay-x .*Deletes \/tmp\/relay-x.* you said no$/.test(lines()[1]) && /Edited \S*a\.txt \+1 −1 didn't ask$/.test(lines()[2]), `the record: ${lines().join(" | ")}`);
    await exec(await fresh(), "true"); // from another tab
    app.do("record"); await until("the record again", () => lines().length === 3);
    document.querySelectorAll<HTMLButtonElement>(".veil .box .entry")[2].click();
    await until("the edit in its tab", () => app.current === s && !app.overlay);
    s.send("\x03"); await sleep(150);
    return "missions";
  },

  /** What a running command prints is read as it comes; a short one is never seen unread; and links open. */
  async reading() {
    const s = await fresh(), note: Record<string, number> = {};
    const until = async (what: string, ok: () => unknown, ms = 6000) => { for (const end = Date.now() + ms; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    const cap = () => s.recorder.cur ? el(s, s.recorder.cur).cap.innerText.replace(/\s+/g, " ") : "";
    const going = exec(s, "vitest() { print 'x\\n✗ first.spec'; for i in {1..200}; do print \"✓ case $i.spec\"; sleep .01; done; print '✗ second.spec'; for i in {1..60}; do print more; done; sleep 60; }; vitest");
    await until("the counts", () => /running \d+s · 1 failure · \d+ passed/.test(cap()));
    await until("the end of it", () => /2 failures · 200 passed/.test(s.facts.map((f) => f.text).join(" · ")));
    must($(".live").clientHeight > 1000, "the output itself isn't there");
    await until("the pinned heading", () => /2 failures · 200 passed/.test($(".above")?.innerText ?? ""));
    must(!/Scrolled up/.test($(".above").innerText), "it says it is scrolled up");
    $(".above button").click(); await sleep(100); same(s.term.getSelection().trim(), "✗ first.spec", "the first failure");
    (document.querySelector(".session:not([hidden]) .above button") ?? el(s, s.recorder.cur!).cap.querySelector("button"))!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await sleep(100); same(s.term.getSelection().trim(), "✗ second.spec", "the second");
    s.term.clearSelection(); s.send("\x03"); await going;
    same([s.facts.length, !!$(".above")], [0, false], "nothing of it stays");

    // A flood of a log shows the newest lines and catches up.
    const flood = exec(s, "for i in {1..40}; do print \"2026-12-16T14:22:07.100Z INFO request $i\"; sleep .02; done; seq -f '2026-12-16T14:22:08.100Z ERROR flood %.0f' 1 30000; sleep 60");
    await until("a running log", () => s.shown.get(s.recorder.cur!)?.live);
    await until("the newest line", () => /flood 30000/.test(s.shown.get(s.recorder.cur!)?.el.innerText ?? ""));
    await until("it caught up", () => (s.shown.get(s.recorder.cur!)?.live?.lines.length ?? 0) >= 9000 && /30,000 errors/.test(cap())).catch((e) => { throw new Error(`${e.message}: ${s.shown.get(s.recorder.cur!)?.live?.lines.length} lines, ${cap()}`); });
    s.send("\x03"); await flood;

    // Seen on every frame: the original of something short that gets a view of its own never shows.
    let raw = 0, on = true;
    const look = () => { if (s.recorder.cur && s.running && s.recorder.used() > 1 && !document.querySelector<HTMLElement>(".session:not([hidden]) .host")!.style.opacity) raw++; if (on) requestAnimationFrame(look); };
    requestAnimationFrame(look);
    const t = await exec(s, "docker() { print 'CONTAINER ID   IMAGE   STATUS\\n1a2b3c4d5e6f   nginx   Up 2 days\\n2a2b3c4d5e6f   redis   Up 2 days'; sleep .015; }; docker ps");
    on = false; note.raw = raw;
    must(s.shown.get(t)?.kind === "table" && !raw, `the original was there for ${raw} frames`);
    // A question isn't held back, and nothing stays hidden.
    const asked = exec(s, "print one; printf 'Go on? '; read x; print \"got $x\"");
    const t0 = performance.now(); await until("the question", () => /Go on\?/.test(s.liveText(2)) && !$(".host").style.opacity); note.question = Math.round(performance.now() - t0);
    s.typeThrough("y\r"); await asked; must(!$(".host").style.opacity, "the terminal stayed hidden");

    // ⌘-click, in the original and in a view.
    await exec(s, "cd $RELAY_SSH_HOME && rm -f opened && print hi > note.md");
    const r = await exec(s, "print 'see localhost:5173/a?b=1, or\\nnote.md:3:2 and gone.md:9'"); await sleep(100);
    if (s.shown.has(r)) s.original(r);
    const click = (within: Element, word: string, meta = true) => {
      const walk = document.createTreeWalker(within, NodeFilter.SHOW_TEXT); let n: Node | null;
      while ((n = walk.nextNode()) && !n.textContent!.includes(word));
      must(n, `no ${word}`);
      const g = document.createRange(), i = n!.textContent!.indexOf(word); g.setStart(n!, i); g.setEnd(n!, i + word.length);
      const b = g.getBoundingClientRect();
      n!.parentElement!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: meta, clientX: b.x + 4, clientY: b.y + b.height / 2 }));
    };
    const out = el(s, r).el.querySelector(".chunk")!;
    click(out, "localhost", false); click(out, "localhost"); await sleep(200); click(out, "note.md");
    const said = text(await exec(s, "for i in {1..60}; do [[ $(wc -l < opened) -ge 2 ]] 2>/dev/null && break; sleep .1; done; cat opened"));
    must(/^http:\/\/localhost:5173\/a\?b=1\n-g \/.*\/note\.md:3:2$/.test(said), `opened: ${said}`);
    click(out, "gone.md"); await until("why not", () => /gone\.md isn't there/.test(s.notice));
    await exec(s, "rm opened note.md; cd");
    return note;
  },

  async read() {
    const s = await fresh();
    const r = await exec(s, `sh -c "printf '✓ auth/login.spec (12ms)\\n✓ auth/token.spec (8ms)\\n✗ billing/charge.spec (45ms)\\n  at chargeCard (billing/charge.ts:88:4)\\n2 passed, 1 failed in 65ms\\n'; exit 1"`);
    await sleep(150);
    same(s.shown.get(r)?.kind, "read", "reading engine view shown");
    const view = el(s, r).el.querySelector(".read")!;
    must(view, "ReadView not mounted");
    must(view.querySelector(".sum .head.err")?.textContent?.includes("exit 1"), "exit code must win in headline");
    must(view.querySelector(".eline .twist"), "stack trace fold arrow missing");
    // Copy must return exact original lines
    const part = s.shown.get(r)!.part;
    must(part.lines(0, part.size() - 1).includes("billing/charge.ts:88:4"), "copy includes attached trace");
    // Switching back to Original works cleanly
    s.original(r);
    await sleep(50);
    must(!s.shown.get(r), "original restored");
    // The same file in two commits, as `git log -p` prints it: both are there, each under its message.
    const patch = (n: number) => `commit ${n}\\n\\n    Message ${n}\\n\\ndiff --git a/a.txt b/a.txt\\n--- a/a.txt\\n+++ b/a.txt\\n@@ -1 +1 @@\\n-one\\n+two\\n`;
    const d = await exec(s, `printf '${patch(1)}${patch(2)}'`);
    await sleep(150);
    same(s.shown.get(d)?.kind, "read", "a view for a patch");
    const patches = el(s, d).el.querySelector(".read")!;
    same([patches.querySelectorAll(".group").length, /Message 1/.test(patches.textContent!), /Message 2/.test(patches.textContent!)], [2, true, true], "two patches of one file");
    // Thousands of errors are drawn a part at a time, and the rest is a press away.
    const stop = lag();
    const m = await exec(s, `sh -c "seq 1 10000 | sed 's/.*/src\\/file&.ts:12:4 - error TS2307: Cannot find module/'; exit 1"`);
    for (const t0 = performance.now(); !el(s, m)?.el.querySelector(".read .more"); await sleep(10)) must(performance.now() - t0 < 4000, "no view for many errors");
    await sleep(200);
    const held = Math.max(...Object.values(stop())), many = el(s, m).el.querySelector(".read")!, drawn = many.querySelectorAll("*").length;
    must(drawn < 8000, `${drawn} elements for 10,000 errors`); must(held < 250, `10,000 errors held the page for ${held} ms`);
    many.querySelector<HTMLElement>(".more")!.click(); await sleep(50);
    must(many.querySelectorAll("*").length > drawn, "no more errors after asking for them");
    return `10,000 errors: ${held} ms, ${drawn} elements`;
  },

  async reid() {
    change("reid", true); change("reidSay", true); change("reidStatus", true);
    const s = await fresh();
    await sleep(300);
    const bar = document.querySelector<HTMLElement>("footer.reid"), main = document.querySelector("main")!;
    must(bar, "Reid's bar isn't there, though it is on by default");
    const b = bar!.getBoundingClientRect();
    same([Math.round(b.height), Math.round(b.bottom)], [40, innerHeight], "the bar's place");
    must(main.getBoundingClientRect().bottom <= b.top + 0.5, "the terminal runs under the bar");
    const cube = bar!.querySelector<SVGRectElement>("svg rect[rx='2']");
    must(cube && cube.getBoundingClientRect().width > 15, "Reid isn't drawn");
    const probe = document.body.appendChild(Object.assign(document.createElement("i"), { style: "color: var(--text)" }));
    same(getComputedStyle(cube!).fill, getComputedStyle(probe).color, "Reid's colour is the theme's text colour");
    probe.remove();
    reid.said = 0;
    await exec(s, "sh -c 'sleep 2.2; exit 3'");
    await sleep(100);
    same(reid.pose, "worried", "after a failed command");
    must(bar!.querySelector(".say")!.textContent!.includes("sh failed, want a hand?"), `the line: ${bar!.querySelector(".say")!.textContent}`);
    bar!.querySelector<HTMLButtonElement>(".act")!.click();
    await sleep(300);
    must(app.sidebar && app.side === "assistant", "want a hand? doesn't open the assistant");
    app.do("sidebar");
    const stage = bar!.querySelector(".stage")!;
    stage.dispatchEvent(new MouseEvent("mouseenter"));
    await sleep(50);
    must(bar!.querySelector(".hint")?.textContent?.startsWith("Open assistant") && bar!.querySelector(".bubble"), "hovering Reid shows no bubble");
    bar!.querySelector<HTMLButtonElement>(".who")!.click();
    await sleep(300);
    must(app.sidebar && app.side === "assistant", "clicking Reid doesn't open the assistant");
    stage.dispatchEvent(new MouseEvent("mouseleave"));
    app.do("sidebar");
    change("reid", false);
    await sleep(200);
    must(!document.querySelector("footer.reid"), "the bar stays when Reid is turned off");
    change("reid", true);
  },
  // A tab whose page went away without a word is drawn again as it was, and goes on.
  async engine() {
    const until = async (what: string, ok: () => unknown) => { for (const end = Date.now() + 8000; !ok(); await sleep(20)) must(Date.now() < end, `never: ${what}`); };
    const say = (r: Rec) => [r.kind, r.command, text(r), r.exitCode, r.cwd, r.host];
    const lose = async (s: Session) => { (s as any).ws.onclose = null; (s as any).ws.close(); await sleep(150); };
    const s = await fresh();
    must(s.kept, "the engine doesn't have it");
    await exec(s, "cd /tmp"); await exec(s, "seq 1 300; sleep .4"); await exec(s, "false"); await exec(s, "printf '\\a\\e[6n'; read -s -t 1 -d R x; echo hm");
    const was = s.recs.map(say), took = s.recs.map((r) => r.duration);
    s.send("sleep 1; echo while away\r"); await until("a running command", () => s.running);
    const id = s.kept;
    await lose(s);
    await sleep(1300);
    const b = (app as any).add({ kind: "local" }, { attach: id, behind: true }) as Session, t0 = performance.now();
    app.tabs = [...app.tabs, b];
    await until("the past", () => !b.opening && b.recs.length === was.length + 1);
    const back = Math.round(performance.now() - t0);
    same(b.recs.slice(0, -1).map(say), was, "what was there");
    same(say(b.recs.at(-1)!).slice(1, 4), ["sleep 1; echo while away", "while away", 0], "what finished without a page");
    must(b.recs.slice(0, -1).every((r, i) => Math.abs(r.duration - took[i]) < 150) && b.recs.at(-1)!.duration > 900, `times: ${b.recs.map((r) => r.duration)} and ${took}`);
    same(b.unseen, "done", "the mark on the tab");
    must(document.querySelector(".session.behind[hidden]"), "the tab behind isn't put away");
    app.select(b); await sleep(100);
    must(b.recs.slice(-2).every((r) => drawn(b, r)), "not drawn");
    same(text(await exec(b, "echo on; pwd")), "on\n/tmp", "it doesn't go on");
    // On a server with blocks, which Relay turned on by typing.
    const far = app.open({ kind: "host", host: "web-01" });
    await until("the login", () => far.phase === "live" && (far.offer || far.integrated));
    if (far.offer) { const ready = new Promise<void>((r) => (far.onReady = r)); void far.turnOnBlocks(false); await ready; far.onReady = undefined; }
    await exec(far, "echo there");
    const were = far.recs.map(say), other = far.kept;
    await lose(far);
    const c = (app as any).add({ kind: "host", host: "web-01" }, { attach: other }) as Session;
    app.tabs = [...app.tabs, c]; app.select(c);
    await until("the server's past", () => c.integrated && c.recs.length >= were.length);
    same(c.recs.map(say), were, "what was there on the server");
    same([c.phase, c.offer, text(await exec(c, "echo more"))], ["live", false, "more"], "the server's tab");
    app.tabs = app.tabs.filter((t) => t !== s && t !== far);
    // The beginning is let go of when there is much, and it still begins with a whole command.
    const l = await fresh();
    for (let i = 0; i < 12; i++) await exec(l, `head -c 1000000 /dev/zero | tr '\\0' x | fold -w 100; echo; echo part ${i}`);
    const long = l.kept;
    await lose(l);
    const t1 = performance.now(), stop = lag();
    const d = (app as any).add({ kind: "local" }, { attach: long }) as Session;
    app.tabs = [...app.tabs.filter((t) => t !== l), d]; app.select(d);
    await until("the past being drawn", () => d.recs.length > 0);
    must((d as any).past, "too late to type into the past");
    d.typeThrough("echo early\r"); // it waits for its turn
    await until("a long past", () => d.integrated && !d.running && d.recs.at(-1)?.command === "echo early");
    const longer = Math.round(performance.now() - t1), held = stop();
    const early = d.recs.at(-1)!, past = d.recs.slice(0, -1);
    same(text(early), "early", "typed while the past was drawn");
    must(past.length > 4 && past.length < 12 && past.every((r) => /^head/.test(r.command) && text(r).split("\n").length === 10_001), `it begins in the middle: ${d.recs.map((r) => `${r.kind} ${r.command.slice(0, 12)} ${r.lines}`)}`);
    same(text(await exec(d, "echo fine")), "fine", "after a long past");
    // A new tab opens where the one in front is.
    app.select(b);
    const n = await fresh();
    same(text(await exec(n, "pwd")), "/tmp", "a new tab's folder");
    return { back, longer, ...held };
  },

  // With the window closed, commands go on and finish, and the page still hears of it.
  async hidden() {
    const s = await fresh();
    await ask("window", "hide");
    try {
      await sleep(40_000);
      const t = performance.now();
      const p = exec(s, "for i in {1..20}; do seq 1 20000; sleep .2; done"); let ticks = 0;
      const on = setInterval(() => ticks++, 100);
      await Promise.race([p, sleep(30_000)]);
      clearInterval(on);
      const ms = Math.round(performance.now() - t);
      must(s.recs.at(-1)?.command.startsWith("for"), `still not done after ${ms} ms`);
      return { ms, ticks, state: document.visibilityState };
    } finally { await ask("window", "show"); await sleep(300); }
  },

  async typing() {
    const s = await fresh(), stop = lag(), p = exec(s, "yes 'some heavy output that keeps going'");
    await sleep(1500);
    const t = performance.now();
    s.send("\x03");
    same((await p).exitCode, 130, "exit code");
    const ms = Math.round(performance.now() - t);
    must(ms < 400, `Ctrl-C took ${ms} ms`);
    return { interrupt: ms, ...stop() };
  },

  async flood() {
    const s = await fresh(), out = [];
    await exec(s, `[ -f ${BIG} ] || yes "the quick brown fox jumps over the lazy dog 0123456789" | head -c 200000000 > ${BIG}`);
    for (const cmd of [`cat ${BIG}`, `cat ${BIG}`, "seq -f %.0f 1 2000000"]) {
      const stop = lag(), t = performance.now(), r = await exec(s, cmd);
      const ms = Math.round(performance.now() - t), l = stop();
      out.push({ ms, ...l });
      must(Math.max(l.frame, l.timer) < 100, `${cmd} held the page for ${JSON.stringify(l)}`);
      if (cmd.startsWith("seq")) { const n = text(r).split("\n").map(Number); must(n.at(-1) === 2000000 && n.every((v, i) => !i || v === n[i - 1] + 1), "numbers are missing or out of order"); }
    }
    await exec(s, `rm ${BIG}`);
    return out;
  },
};

/** Relay quits and is opened again: make check-return runs these one after the other, in two launches. */
const launches: Record<string, () => Promise<unknown>> = {
  async leave() {
    const a = await fresh();
    await exec(a, "cd /tmp"); await exec(a, "echo before");
    a.send("sleep 4; echo later\r");
    const b = app.open({ kind: "host", host: "web-01" });
    app.dock(b, false, a, "bottom"); a.title = "work";
    await sleep(1500);
    must(a.running && b.phase === "live", "nothing to leave running");
    app.settled = true; // what the page does by itself, without checks
    app.select(a);
    await ask("layout-keep", app.layout);
    app.quit();
    await sleep(100);
    must(app.canStay && /keep running/.test(document.querySelector(".dialog")?.textContent ?? ""), "quitting doesn't offer to keep them running");
    await report("DONE left");
    app.stay();
    await sleep(5000);
  },
  async return() {
    app.tabs[0].dispose(); // the one the checks opened, not one of last time
    await sleep(300);
    await app.back();
    for (const end = Date.now() + 8000; app.tabs.length < 3 || app.tabs.some((t) => t.opening) || !app.current?.recs.some((r) => r.command.startsWith("sleep 4")); await sleep(50)) must(Date.now() < end, `the tabs didn't come back: ${app.tabs.map((t) => `${t.target.kind} ${t.phase} ${t.recs.map((r) => r.command)}`)}`);
    same(app.tabs.map((t) => t.target.kind), ["local", "local", "host"], "the tabs");
    const a = app.current!;
    same([a.title, app.panes(a).map((s) => s.target.kind), app.tabs[2].visible], ["work", ["local", "host"], true], "its panes and name");
    same(a.recs.filter((r) => r.kind === "command").map((r) => [r.command, text(r)]), [["cd /tmp", ""], ["echo before", "before"], ["sleep 4; echo later", "later"]], "what was printed");
    same([app.tabs[2].phase, app.tabs[2].name], ["live", "web-01"], "the server's tab");
    same(text(await exec(a, "pwd")), "/tmp", "it doesn't go on");
    // The next time nothing is running any more: the folder comes back, and a server waits.
    const layout = app.layout;
    for (const t of app.tabs) t.dispose();
    await sleep(400);
    await ask("layout-keep", layout);
    await app.back();
    for (const end = Date.now() + 8000; !app.current?.integrated; await sleep(50)) must(Date.now() < end, "no tab after a restart of the Mac");
    same([app.current!.cwd, app.tabs[2].ending?.why], ["/tmp", "rest"], "after a restart of the Mac");
    must(/was open here last time/.test(document.body.textContent!), "a server's tab doesn't say that it waits");
  },
};

/** What the tab that was given a command is at, for a check that never ends. */
const state = () => {
  const s = at as any, b = s?.term?.buffer.active;
  return s && JSON.stringify({ kept: !!s.kept, phase: s.phase, running: s.running, blocks: s.integrated, past: s.past, ending: s.ending, ws: s.ws?.readyState, front: s === app.current, last: s.recs.slice(-1).map((r: Rec) => [r.command, r.exitCode, text(r).slice(0, 200)]), hidden: document.hidden, screen: b && Array.from({ length: 6 }, (_, i) => b.getLine(b.baseY + b.cursorY - i)?.translateToString(true).slice(0, 80)) });
};

export async function run(which: string) {
  let bad = 0;
  addEventListener("error", (e) => { bad++; void report(`error ${e.message} ${e.error?.stack ?? ""}`); });
  addEventListener("unhandledrejection", (e) => { bad++; void report(`error ${e.reason?.stack ?? e.reason}`); });
  await sleep(1500);
  for (const name of which === "all" ? Object.keys(all) : which.split(",")) {
    try {
      const note = await Promise.race([(all[name] ?? launches[name])(), sleep(90_000).then(() => { throw new Error(`timed out, after: ${doing.slice(0, 80)} ${state()}`); })]);
      await report(`ok    ${name} ${note ? JSON.stringify(note) : ""}`);
    } catch (e) { bad++; await report(`FAIL  ${name}: ${(e as Error).message}`); }
    await width("");
    app.dismiss();
    for (const t of app.tabs.slice(1)) app.close(t, true);
  }
  if (which === "leave") return;
  await report(`DONE ${bad ? `${bad} failed` : "all passed"}`);
  app.tabs[0].send("sleep 1000\r");
  await sleep(300);
  app.quit(true); // the way a person does it: make checks hangs here if quitting does
}
