// Reid at work: plays his frames, follows the tabs, the assistant and the vault, and says a line now and then.
import { app, label } from "../app.svelte";
import { gate } from "../assist/foretell.svelte";
import { still } from "../motion";
import type { Rec } from "../session/recorder";
import type { Session } from "../session/session.svelte";
import { change, settings } from "../settings.svelte";
import { vault } from "../vault.svelte";
import { frames, type Pose } from "./frames";
import { today } from "./quotes";
import { choose, remark, scenes, scripts } from "./reid";

export interface Line { text: string; by?: string; act?: () => void; until: number; fading?: boolean }

const GAP = 30_000; // between two lines
const SCENE = 8 * 60_000; // an idle scene stays at least this long
const TYPING_WINDOW = 1800; // ms after last keystroke at prompt
const STROLL_EVERY = 35_000; // occasional stroll while quietly resting at prompt
const FADE_MS = 400;

class Reid {
  pose: Pose = $state("rest");
  frame = $state(0);
  line: Line | undefined = $state.raw();
  hovering = $state(false);
  pressed = $state(false);

  private timer = 0;
  private fadeTimer = 0;
  said = 0; // when the last line was shown
  private active = Date.now();
  private typedAt = 0;
  private strollAt = Date.now();
  private reacting: { pose: Pose; until: number } | undefined;
  private scene = 0;
  private sceneAt = 0;
  private phases = new WeakMap<Session, string>();
  private unlocked = false;
  private beat = 0;
  private asked = ""; // what he asks about, until it is decided

  get svg() { return frames[this.pose][this.frame] ?? frames.rest[0]; }

  start() {
    if (this.beat) return;
    this.unlocked = vault.state.unlocked;
    this.active = Date.now();
    this.strollAt = this.active;
    addEventListener("keydown", this.woke, true);
    document.addEventListener("visibilitychange", this.vis);
    this.beat = window.setInterval(() => { if (!document.hidden) this.look(); }, 350);
    this.morning();
    this.look();
  }
  stop() {
    clearInterval(this.beat); this.beat = 0; clearTimeout(this.timer); clearTimeout(this.fadeTimer);
    removeEventListener("keydown", this.woke, true);
    document.removeEventListener("visibilitychange", this.vis);
    this.line = undefined; this.pose = "rest"; this.frame = 0;
  }
  private vis = () => { if (!document.hidden && this.beat) this.look(true); };
  private woke = (e: KeyboardEvent) => {
    const now = Date.now();
    const wasAsleep = this.pose === "asleep";
    this.active = now;
    if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1) this.typedAt = now;
    if (wasAsleep && !this.hovering) this.react("waking");
    else if (this.pose === "rest" && this.typedAt === now && !app.current?.command && !app.current?.full && !this.hovering) this.look();
  };

  /** A command ended in some tab. */
  finished(s: Session, r: Rec) {
    if (!this.beat || r.kind !== "command") return;
    this.active = Date.now();
    this.typedAt = 0;
    const code = r.exitCode ?? 0;
    const said = remark(r.command, code, r.duration);
    if (code === 0) {
      this.react(r.duration > 5000 ? "happy" : "nod");
    } else if (code === 130) {
      this.react("interrupted");
    } else if (said || (code > 0 && code !== 127 && r.duration >= 400)) {
      this.react("worried");
    }
    if (said) this.say(said.text, said.help ? () => { s.askAbout?.(r); } : undefined);
  }

  hover(on: boolean) {
    this.hovering = on; this.pressed = false;
    if (on) this.play("hover"); else this.look(true);
  }

  /** Shows a line, unless one was shown in the last 30 s or a full-screen program is in front. */
  say(text: string, act?: () => void, by?: string) {
    const now = Date.now();
    if (this.asked || !settings.reidSay || app.current?.full || (!by && now - this.said < GAP)) return;
    clearTimeout(this.fadeTimer);
    this.said = now;
    this.line = { text, by, act, until: now + (by ? 10_000 : 6000) };
    if (this.pose === "rest" || this.pose === "typing") this.play("talking");
  }

  private dismissLine() {
    if (!this.line || this.line.fading) return;
    if (still()) { this.line = undefined; return; }
    this.line = { ...this.line, fading: true };
    clearTimeout(this.fadeTimer);
    this.fadeTimer = window.setTimeout(() => { if (this.line?.fading) this.line = undefined; }, FADE_MS);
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

  /** Works out what Reid should be doing. */
  private look(again = false) {
    const now = Date.now();
    if (gate.text !== this.asked) {
      this.asked = gate.text;
      clearTimeout(this.fadeTimer);
      // This is worth saying at any time, and it stays for as long as the question does.
      if (this.asked && settings.reidSay) this.line = { text: this.asked, until: Infinity };
      else if (this.line?.until === Infinity) this.dismissLine();
    }
    if (this.line && now > this.line.until && !this.hovering) this.dismissLine();
    for (const s of app.tabs) {
      if (s.printedAt > this.active) this.active = s.printedAt;
      const was = this.phases.get(s);
      this.phases.set(s, s.phase);
      if (was === "connecting" && s.phase === "live" && s.target.kind !== "local") {
        this.react("up");
        this.say(`connected to ${label(s, false).name}`);
      } else if (was === "live" && s.phase === "ended" && s.target.kind !== "local" && (s.ending?.why === "dropped" || s.ending?.why === "failed")) {
        this.react("dropped");
        this.say(`lost ${label(s, false).name}`);
      } else if (was === "connecting" && s.phase === "ended" && s.target.kind !== "local" && s.ending?.why === "failed") {
        this.react("dropped");
      }
    }
    // Mark it first: react() runs look() again, which would see it as newly unlocked forever.
    const unlocked = vault.state.unlocked;
    if (unlocked && !this.unlocked) { this.unlocked = unlocked; this.react("vault"); } else this.unlocked = unlocked;
    if (this.reacting && now > this.reacting.until) this.reacting = undefined;
    if (this.hovering) return;

    const front = app.current, quiet = now - this.active;
    const typing = !front?.command && !front?.full && now - this.typedAt < TYPING_WINDOW;
    if (quiet < 2.5 * 60_000) this.sceneAt = 0;
    else if (!this.sceneAt || now - this.sceneAt > SCENE) { this.scene = (this.scene + (this.sceneAt ? 1 : 0)) % scenes.length; this.sceneAt = now; }

    // Occasional casual stroll while resting quietly at the prompt
    if (!this.reacting && settings.reidIdle && !still() && this.pose === "rest" && quiet >= 18_000 && quiet < 2.5 * 60_000 && now - this.strollAt >= STROLL_EVERY) {
      this.strollAt = now;
      this.react("stroll");
      return;
    }

    const pose = choose({
      needs: app.tabs.some((s) => !!s.asking || !!s.card || !!s.pending || !!s.talk?.asks.length) || !!app.sideChat?.ask,
      thinking: !!app.sideChat?.working || app.tabs.some((s) => s.talk?.state === "working" && !s.talk.asks.length),
      connecting: app.tabs.some((s) => s.phase === "connecting"),
      running: front?.command && front.since ? now - front.since : 0,
      full: !!front?.full,
      typing,
      reacting: this.reacting?.pose,
      quiet, idle: settings.reidIdle, scene: scenes[this.scene],
    });
    if (pose !== this.pose || again) this.play(pose);
  }

  private play(pose: Pose) {
    clearTimeout(this.timer);
    if (this.pose === "talking" && pose === "rest" && this.line && !this.line.fading) return; // let the mouth finish
    this.pose = pose;
    const sc = scripts[pose];
    if (still()) { this.frame = sc.still; return; }
    let i = 0;
    const next = () => {
      const [f, ms] = sc.steps[i];
      this.frame = pose === "watching" && Date.now() - (app.current?.printedAt ?? 0) > 3000 ? sc.still : f; // hands away once output pauses
      if (!ms) return;
      this.timer = window.setTimeout(() => {
        i++;
        if (i < sc.steps.length) next();
        else if (sc.loop) { i = 0; next(); }
        else if (sc.then) {
          if (sc.then === "rest") { this.reacting = undefined; this.pose = "rest"; this.frame = 0; this.look(true); }
          else this.react(sc.then); // chain transitions like up -> walkHome -> rest
        }
      }, ms);
    };
    next();
  }
}

export const reid = new Reid();
