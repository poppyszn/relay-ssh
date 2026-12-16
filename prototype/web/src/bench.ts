// Runs the pass table from section 10 of the spec against the real shell.
import type { Rec, Tab } from "./tab";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => requestAnimationFrame(r));

function lag() {
  let timer = 0, gap = 0, last = performance.now(), lastF = last, on = true;
  const tick = () => { const n = performance.now(); timer = Math.max(timer, n - last - 5); last = n; if (on) setTimeout(tick, 5); };
  const fr = () => { const n = performance.now(); gap = Math.max(gap, n - lastF); lastF = n; if (on) requestAnimationFrame(fr); };
  setTimeout(tick, 5); requestAnimationFrame(fr);
  return () => { on = false; return { timerLagMs: Math.round(timer), frameGapMs: Math.round(gap) }; };
}

/** Runs a command and waits until its record is on the page and the next prompt is ready. */
function exec(t: Tab, cmd: string): Promise<Rec> {
  return new Promise((res) => {
    let rec: Rec | undefined;
    t.onFinish = (r) => { rec = r; };
    t.onPrompt = () => { if (rec) { t.onFinish = t.onPrompt = undefined; res(rec); } };
    t.send(cmd + "\r");
  });
}
const text = (r: Rec) => r.pieces.map((p) => p.text).join("\n");
/** Every drawn block holds exactly its record's text. */
const domOk = (r: Rec) => r.chunks.every((c, i) => !c.firstChild || c.textContent === r.pieces[i].text);

const BIG = "/tmp/relay-200m.txt";
const checks: Record<string, (t: Tab) => Promise<unknown>> = {
  async flood(t) {
    await exec(t, `[ -f ${BIG} ] || yes "the quick brown fox jumps over the lazy dog 0123456789" | head -c 200000000 > ${BIG}`);
    const out: unknown[] = [];
    for (const cmd of [`cat ${BIG}`, `cat ${BIG}`, "seq -f %.0f 1 5000000"]) {
      const stop = lag(), t0 = performance.now();
      const r = await exec(t, cmd);
      const total = performance.now() - t0;
      await frame(); await frame();
      out.push({ cmd, streamMs: Math.round(r.duration), totalMs: Math.round(total), harvestMs: Math.round(t.last.harvestMs), attachMs: Math.round(t.last.attachMs), lines: r.lines, ...stop() });
    }
    const r = t.recs.at(-1)!, ls = text(r).split("\n");
    const breaks: unknown[] = [];
    for (let i = 1; i < ls.length; i++) if (+ls[i] !== +ls[i - 1] + 1 && breaks.length < 4) breaks.push([i, ls.slice(i - 2, i + 2)]);
    return { out, ends: [ls[0], ls.at(-1)], breaks, seqDom: domOk(r), tabLines: t.total };
  },

  async many(t) {
    await exec(t, "clear");
    const before = t.recs.length, want: [string, string][] = [], stop = lag(), t0 = performance.now();
    for (let i = 0; i < 500; i++) {
      const k = i % 5, n = i % 7;
      const [cmd, exp] = k === 0 ? [`echo line ${i}`, `line ${i}`]
        : k === 1 ? [`seq ${i} ${i + n}`, Array.from({ length: n + 1 }, (_, j) => i + j).join("\n")]
        : k === 2 ? [`printf 'no newline ${i}'`, `no newline ${i}`]
        : k === 3 ? [`printf '\\e[31mred\\e[0m ${i}\\n\\n'`, `red ${i}\n`]
        : [`true ${i}`, ""];
      want.push([cmd, exp]);
      await exec(t, cmd);
    }
    const got = t.recs.slice(before);
    const bad = want.flatMap(([c, e], i) => (got[i]?.command === c && text(got[i]) === e && domOk(got[i]) ? [] : [{ i, c, e, cmd: got[i]?.command, got: got[i] && text(got[i]) }]));
    return { records: got.length, inDom: t.records.querySelectorAll(".rec").length, bad: bad.slice(0, 5), badCount: bad.length, ms: Math.round(performance.now() - t0), ...stop() };
  },

  // Colour runs must cover exactly the coloured text, past wide, emoji and combined characters.
  async colours(t) {
    const r = await exec(t, `printf 'a \\e[31m日本\\e[0m b \\e[32m😀x\\e[0m e\\u0301\\e[33mé\\e[0m end\\n${"z".repeat(200)}\\e[34mblue\\e[0m!\\n\\e[41m  \\e[0m|\\n'`);
    const p = r.pieces[0], got = [];
    for (let i = 0; i < p.runs.length; i += 3) got.push(p.text.slice(p.runs[i], p.runs[i + 1]));
    return { got, text: p.text.replace(/z+/, "z") };
  },

  // Every frame across a finish: the first output row must not move, and must always be drawn by one side.
  async finish(t) {
    const res: unknown[] = [];
    for (const [name, cmd, pre] of [["short page", "print -l a b c; sleep .3", "clear"], ["full page", "seq 1 100; sleep .3", "seq 1 30"], ["coloured", "ls -laG /usr; sleep .3", "clear"]]) {
      await exec(t, pre);
      const samples: { run: boolean; top: number; bottom: number }[] = [];
      let on = true;
      const tick = () => {
        const cur = t.cur && t.running ? t.cur : t.recs.at(-1);
        if (cur?.command === cmd) {
          const end = t.running ? t.live : cur.chunks.at(-1)!, start = t.running ? t.live : cur.chunks[0];
          samples.push({ run: t.running, top: start.getBoundingClientRect().top, bottom: end.getBoundingClientRect().bottom });
        }
        if (on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      await exec(t, cmd);
      await sleep(300);
      on = false;
      const i = samples.findIndex((s) => !s.run), a = samples[i - 1], b = samples[i], z = samples.at(-1)!;
      res.push({ name, lastLive: a, firstPage: b, settled: z });
    }
    return res;
  },

  async resize(t) {
    await exec(t, "clear");
    const long = "x".repeat(95) + "END";
    const a = await exec(t, `printf '%s\\n' ${long}{1..40}`);
    const h0 = a.el.getBoundingClientRect().height, cols0 = t.term.cols;
    const p = exec(t, `for i in {1..300}; do echo "row $i ${"y".repeat(90)} end$i"; sleep .005; done`);
    await sleep(400);
    for (const w of ["700px", "900px", "560px", ""]) { document.body.style.width = w; await sleep(350); }
    const r = await p;
    const ls = text(r).split("\n");
    document.body.style.width = "560px"; await sleep(200);
    const h1 = a.el.getBoundingClientRect().height, cols1 = t.term.cols;
    const overflow = t.page.scrollWidth - t.page.clientWidth;
    document.body.style.width = ""; await sleep(200);
    return { cols0, cols1, h0, h1, overflow, lines: ls.length, intact: ls.every((l, i) => l === `row ${i + 1} ${"y".repeat(90)} end${i + 1}`), firstIntact: text(a).split("\n").length === 40, backTo: a.el.getBoundingClientRect().height };
  },

  async programs(t) {
    await exec(t, "clear");
    await exec(t, "seq 1 80");
    const out: Record<string, unknown> = {};
    for (const [name, cmd, quit] of [["less", `less ${BIG}`, "q"], ["vim", "vim -u NONE -N /etc/services", ":q!\r"], ["top", "top", "q"], ["htop", "htop", "q"]]) {
      if ((await exec(t, `command -v ${cmd.split(" ")[0]} >/dev/null`)).exitCode) { out[name] = "not installed"; continue; }
      const before = t.recs.at(-2)!.el.textContent!;
      const p = exec(t, cmd);
      await sleep(900);
      const alt = t.page.classList.contains("alt"), box = t.host.getBoundingClientRect();
      const first = t.term.buffer.active.getLine(0)!.translateToString(true).slice(0, 40);
      document.body.style.width = "700px"; await sleep(500);
      const cols = t.term.cols, filled = Array.from({ length: t.term.rows }, (_, i) => t.term.buffer.active.getLine(t.term.buffer.active.baseY + i)!.translateToString(true)).filter(Boolean).length;
      document.body.style.width = ""; await sleep(300);
      t.send(quit);
      const r = await p;
      await sleep(100);
      out[name] = { alt, fills: box.height >= innerHeight, first, cols, rowsDrawn: filled, rows: t.term.rows, left: text(r).slice(0, 60), pageKept: t.recs.at(-3)!.el.textContent === before, backAtBottom: t.page.scrollHeight - t.page.clientHeight - t.page.scrollTop < 2 };
    }
    return out;
  },

  async scrollUp(t) {
    await exec(t, "clear");
    await exec(t, "seq 1 200");
    const out: unknown[] = [];
    for (const where of ["in running output", "in finished output"]) {
      const p = exec(t, `for i in {1..4000}; do echo tick $i; (( i % 10 )) || sleep .005; done`);
      await sleep(800);
      t.page.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
      t.page.scrollTop = where === "in running output" ? t.page.scrollTop - 300 : 400;
      await sleep(100);
      const top0 = t.page.scrollTop, y0 = t.term.buffer.active.viewportY, rows0 = t.term.buffer.active.length;
      await sleep(800);
      const moved = t.page.scrollTop - top0, shifted = t.term.buffer.active.viewportY - y0, grew = t.term.buffer.active.length - rows0;
      const r = await p;
      await sleep(100);
      out.push({ where, moved, shifted, grew, movedAfterFinish: t.page.scrollTop - top0, intact: text(r).split("\n").every((l, i) => l === `tick ${i + 1}`) });
      t.follow();
    }
    return out;
  },

  async selection(t) {
    await exec(t, "clear");
    const a = await exec(t, "printf 'one  two\\n\\n  three\\n'");
    await exec(t, "seq 1 1000");
    await sleep(100);
    const c = await exec(t, `printf '%s\\n' ${"w".repeat(300)} 'tail end'`);
    const sel = getSelection()!;
    // Start at the top, scroll down so the start is far off screen, then extend: what a long drag does.
    t.page.scrollTop = 0; await sleep(150);
    sel.setPosition(a.el.querySelector(".cmd")!.firstChild!, 0);
    t.page.scrollTop = t.page.scrollHeight; await sleep(150);
    const end = c.chunks.at(-1)!;
    sel.extend(end.lastChild!, end.lastChild!.textContent!.length);
    const got = t.selected();
    const want = [`printf 'one  two\\n\\n  three\\n'`, "one  two\n\n  three", "seq 1 1000", Array.from({ length: 1000 }, (_, i) => i + 1).join("\n"), c.command, "w".repeat(300) + "\ntail end"].join("\n");
    const dt = new DataTransfer(), ev = new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true });
    document.dispatchEvent(ev);
    sel.removeAllRanges();
    return { exact: got === want, copyEvent: dt.getData("text/plain") === want };
  },

  async typing(t) {
    const p = exec(t, "yes 'some heavy output that keeps going'");
    await sleep(1500);
    const stop = lag(), t0 = performance.now();
    t.send("\x03");
    const r = await p;
    const interruptMs = Math.round(performance.now() - t0), harvestMs = Math.round(t.last.harvestMs), pauseA = stop(), stopB = lag();
    // A program that reads keys while another floods the same terminal.
    const q = exec(t, `(yes flood & y=$!; read -k1 x </dev/tty; kill $y; wait $y 2>/dev/null; print; print "got=$x") 2>/dev/null`);
    await sleep(1000);
    const t1 = performance.now();
    t.send("k");
    const r2 = await q;
    return { exit: r.exitCode, interruptMs, harvestMs, attachMs: t.last.attachMs, keyMs: Math.round(performance.now() - t1), got: text(r2).split("\n").at(-1), pauseA, pauseB: stopB() };
  },

  // 200,000 wide coloured lines kept on the page; memory is read from outside during the wait.
  async memory(t) {
    await exec(t, "clear");
    t.report("MEM start"); await sleep(6000);
    for (let i = 0; i < 16; i++) await exec(t, `yes "$(printf '\\e[32m2026-12-16T10:00:00Z\\e[0m INFO  request handled path=/api/v1/items status=200 duration=12ms id=abcdef')" | head -50000`);
    t.report(`MEM ${t.total} lines`); 
    await sleep(5000);
    // Enough short-lived memory to make the browser collect what the terminal dropped.
    for (let i = 0; i < 60; i++) { const a = Array.from({ length: 20000 }, (_, j) => new Uint32Array(400).fill(j)); if (a.length < 0) return; await sleep(20); }
    t.report("MEM after collection"); await sleep(8000);
    return { lines: t.total };
  },

  async small(t) {
    t.report("MEM start"); await sleep(3000);
    for (let k = 0; k < 4; k++) { for (let i = 0; i < 150; i++) await exec(t, "seq 1 20"); t.report("MEM " + t.recs.length); await sleep(3000); }
  },

  async tail(t) {
    const secs = +(new URLSearchParams(location.search).get("bench")!.split(":")[1] ?? 60);
    t.report("MEM start"); 
    const p = exec(t, `f=$(mktemp); (while :; do for i in {1..20}; do print "$(( n++ )) a log line of ordinary length with some detail in it"; done >> $f; sleep .05; done) & w=$!; tail -f $f & z=$!; sleep ${secs}; kill $w $z; rm $f`);
    const r = await p;
    return { lines: r.lines };
  },
};

export async function run(t: Tab, mode: string) {
  const out: Record<string, unknown> = { webgl: t.webgl, cell: [t.cw, t.ch], size: [t.term.cols, t.term.rows], dpr: devicePixelRatio };
  await sleep(1500);
  const names = mode === "all" ? ["many", "colours", "finish", "resize", "programs", "scrollUp", "selection", "typing", "flood"] : [mode.split(":")[0]];
  for (const n of names) {
    try { out[n] = await Promise.race([checks[n](t), sleep(mode.startsWith("tail") ? 1e9 : 90000).then(() => "TIMED OUT")]); } catch (e) { out[n] = String((e as Error).stack ?? e); }
  }
  t.report(JSON.stringify(out));
}
