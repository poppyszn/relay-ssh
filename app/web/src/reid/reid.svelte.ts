// Reid at work: plays his frames, follows the tabs, the assistant and the vault, and says a line now and then.
import { app, label } from "../app.svelte";
import { still } from "../motion";
import type { Rec } from "../session/recorder";
import type { Session } from "../session/session.svelte";
import { change, settings } from "../settings.svelte";
import { vault } from "../vault.svelte";
import { frames, type Pose } from "./frames";
import { today } from "./quotes";
import { choose, remark, scenes, scripts } from "./reid";

export interface Line { text: string; by?: string; act?: () => void; until: number }

const GAP = 30_000; // between two lines
const SCENE = 10 * 60_000; // an idle scene stays at least this long

class Reid {
  pose: Pose = $state("rest");
  frame = $state(0);
  line: Line | undefined = $state.raw();
  hovering = $state(false);
  pressed = $state(false);

  private timer = 0;
  said = 0; // when the last line was shown
  private active = Date.now();
  private reacting: { pose: Pose; until: number } | undefined;
  private scene = 0;
  private sceneAt = 0;
  private phases = new WeakMap<Session, string>();
  private unlocked = false;
  private beat = 0;

  get svg() { return frames[this.pose][this.frame] ?? frames.rest[0]; }

  start() {
    if (this.beat) return;
    this.unlocked = vault.state.unlocked;
    this.active = Date.now();
    addEventListener("keydown", this.woke, true);
    this.beat = window.setInterval(() => this.look(), 500);
    this.morning();
    this.look();
  }
  stop() {
    clearInterval(this.beat); this.beat = 0; clearTimeout(this.timer);
    removeEventListener("keydown", this.woke, true);
    this.line = undefined; this.pose = "rest"; this.frame = 0;
  }
  private woke = () => { this.active = Date.now(); };

  /** A command ended in some tab. */
  finished(s: Session, r: Rec) {
    if (!this.beat || r.kind !== "command") return;
    this.active = Date.now();
    const said = remark(r.command, r.exitCode ?? 0, r.duration);
    if (r.exitCode === 0 ? r.duration > 10_000 : said) this.react(r.exitCode === 0 ? "happy" : "worried");
    if (said) this.say(said.text, said.help ? () => { s.askAbout?.(r); } : undefined);
  }

  hover(on: boolean) {
    this.hovering = on; this.pressed = false;
    if (on) this.play("hover"); else this.look(true);
  }

  /** Shows a line, unless one was shown in the last 30 s or a full-screen program is in front. */
  say(text: string, act?: () => void, by?: string) {
    const now = Date.now();
    if (!settings.reidSay || app.current?.full || (!by && now - this.said < GAP)) return;
    this.said = now;
    this.line = { text, by, act, until: now + (by ? 10_000 : 6000) };
    if (this.pose === "rest") this.play("talking");
  }

  private morning() {
    const day = new Date().toDateString();
    if (!settings.reidQuote || new Date().getHours() >= 12 || settings.quoteDay === day) return;
    change("quoteDay", day);
    const [q, who] = today();
    this.say(q, undefined, who);
  }

  private react(pose: Pose) {
    const s = scripts[pose];
    this.reacting = { pose, until: Date.now() + s.steps.reduce((t, [, ms]) => t + ms, 0) };
    this.look(true);
  }

  /** Works out what Reid should be doing, twice a second. */
  private look(again = false) {
    const now = Date.now();
    if (this.line && now > this.line.until && !this.hovering) this.line = undefined;
    for (const s of app.tabs) {
      if (s.printedAt > this.active) this.active = s.printedAt;
      const was = this.phases.get(s);
      this.phases.set(s, s.phase);
      if (was === "connecting" && s.phase === "live" && s.target.kind !== "local") { this.react("up"); this.say(`connected to ${label(s, false).name}`); }
    }
    if (vault.state.unlocked && !this.unlocked) this.react("vault");
    this.unlocked = vault.state.unlocked;
    if (this.reacting && now > this.reacting.until) this.reacting = undefined;
    if (this.hovering) return;

    const front = app.current, quiet = now - this.active;
    if (quiet < 3 * 60_000) this.sceneAt = 0;
    else if (!this.sceneAt || now - this.sceneAt > SCENE) { this.scene = (this.scene + (this.sceneAt ? 1 : 0)) % scenes.length; this.sceneAt = now; }
    const pose = choose({
      needs: app.tabs.some((s) => !!s.asking || !!s.card || !!s.talk?.asks.length || !!s.chat?.ask),
      thinking: app.tabs.some((s) => !!s.chat?.working || (s.talk?.state === "working" && !s.talk.asks.length)),
      connecting: app.tabs.some((s) => s.phase === "connecting"),
      running: front?.command && front.since ? now - front.since : 0,
      reacting: this.reacting?.pose,
      quiet, idle: settings.reidIdle, scene: scenes[this.scene],
    });
    if (pose !== this.pose || again) this.play(pose);
  }

  private play(pose: Pose) {
    clearTimeout(this.timer);
    if (this.pose === "talking" && pose === "rest" && this.line) return; // let the mouth finish
    this.pose = pose;
    const sc = scripts[pose];
    if (still()) { this.frame = sc.still; return; }
    let i = 0;
    const next = () => {
      const [f, ms] = sc.steps[i];
      this.frame = pose === "watching" && Date.now() - (app.current?.printedAt ?? 0) > 3000 ? 3 : f; // hands away once output stops
      if (!ms) return;
      this.timer = window.setTimeout(() => {
        i++;
        if (i < sc.steps.length) next();
        else if (sc.loop) { i = 0; next(); }
        else if (sc.then) { this.reacting = undefined; this.pose = "rest"; this.frame = 0; this.look(true); }
      }, ms);
    };
    next();
  }
}

export const reid = new Reid();
