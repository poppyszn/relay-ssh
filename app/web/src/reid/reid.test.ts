import { describe, expect, it } from "vitest";
import { frames, type Pose } from "./frames";
import { today, quotes } from "./quotes";
import { choose, remark, scenes, scripts, type World } from "./reid";

const calm: World = { needs: false, thinking: false, connecting: false, running: 0, quiet: 0, idle: true, scene: "game" };

describe("Reid", () => {
  it("has a frame for every step of every script, valid transitions, and theme-only colours", () => {
    const poses = Object.keys(frames) as Pose[];
    expect(poses.length).toBeGreaterThanOrEqual(24);
    for (const pose of poses) {
      const s = scripts[pose];
      expect(s, `${pose} script`).toBeTruthy();
      expect(frames[pose].length, `${pose} frames`).toBeGreaterThanOrEqual(4);
      for (const [f] of s.steps) expect(frames[pose][f], `${pose} ${f}`).toBeTruthy();
      expect(frames[pose][s.still], `${pose} still`).toBeTruthy();
      if (s.then) expect(scripts[s.then], `${pose} then ${s.then}`).toBeTruthy();
    }
    for (const sc of scenes) expect(frames[sc], `scene ${sc}`).toBeTruthy();
    const raw = JSON.stringify(frames);
    expect(raw).not.toMatch(/#[0-9a-f]{6}/i);
    expect(raw).not.toMatch(/width="-/); // no negative rect widths
  });

  it("puts what needs you first, then reactions, then work, fullscreen, typing, and idleness", () => {
    expect(choose(calm)).toBe("rest");
    expect(choose({ ...calm, typing: true })).toBe("typing");
    expect(choose({ ...calm, typing: true, running: 2000 })).toBe("watching");
    expect(choose({ ...calm, running: 12_000 })).toBe("waiting");
    expect(choose({ ...calm, running: 12_000, full: true })).toBe("fullscreen");
    expect(choose({ ...calm, full: true, connecting: true })).toBe("connecting");
    expect(choose({ ...calm, connecting: true, thinking: true })).toBe("thinking");
    expect(choose({ ...calm, thinking: true, reacting: "worried" })).toBe("worried");
    expect(choose({ ...calm, reacting: "worried", needs: true })).toBe("needs");
    expect(choose({ ...calm, quiet: 3 * 60_000 })).toBe("game");
    expect(choose({ ...calm, quiet: 3 * 60_000, scene: "music" })).toBe("music");
    expect(choose({ ...calm, quiet: 16 * 60_000 })).toBe("asleep");
    expect(choose({ ...calm, quiet: 16 * 60_000, idle: false })).toBe("rest");
  });

  it("chains server-rack reactions smoothly into walking home", () => {
    expect(scripts.up.then).toBe("walkHome");
    expect(scripts.dropped.then).toBe("walkHome");
    expect(scripts.walkHome.then).toBe("rest");
    expect(scripts.waking.then).toBe("rest");
    expect(scripts.stroll.then).toBe("rest");
    expect(scripts.nod.then).toBe("rest");
    expect(scripts.interrupted.then).toBe("rest");
  });

  it("speaks after long commands and real failures only", () => {
    expect(remark("make", 0, 5000)).toBeUndefined();
    expect(remark("make", 0, 4 * 60_000)).toEqual({ text: "that took 4 min" });
    expect(remark("lss", 127, 30)).toBeUndefined(); // a typo
    expect(remark("sleep 9", 130, 9000)).toBeUndefined(); // stopped with ⌃C
    expect(remark("FOO=1 sudo npm run build", 1, 8000)).toEqual({ text: "npm failed, want a hand?", help: true });
  });

  it("keeps one quote all day", () => {
    const a = today(new Date(2026, 11, 21, 8)), b = today(new Date(2026, 11, 21, 11, 59)), c = today(new Date(2026, 11, 22, 8));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(quotes.every(([q, who]) => q.length < 140 && who)).toBe(true);
  });
});
