// Reid's frames: flat geometric shapes using only theme CSS variables (no hex colours).
// Bar units: viewBox 0 2 84 26 (rendered at 126x39 in the 40px bar). Frames swap crisply; nothing tweens.

type EyeStyle =
  | "normal"
  | "blink"
  | "half"
  | "left"
  | "right"
  | "up"
  | "upRight"
  | "upLeft"
  | "down"
  | "happy"
  | "worried"
  | "wide"
  | "surprised"
  | "glasses"
  | "side"
  | "sideUp"
  | "sideBlink"
  | "sideDown";

type BarColor = "muted" | "accent" | "ansi-2" | "warn" | "err";

interface BodyOpts {
  x?: number;
  y?: number;
  dy?: number; // vertical bob relative to default grounded y (+2)
  scaleY?: number;
  rot?: number;
  flip?: boolean; // mirror horizontally around x+10 (for walking left)
  bar?: BarColor;
  barDy?: number;
  barRot?: number;
  eyes?: EyeStyle;
  mouth?: "none" | "small" | "open" | "smile" | "o" | "yawn";
  legs?: "none" | "stand" | "walk1" | "walk2" | "walk3" | "tapUp" | "tapDown" | "hop";
  arms?: string;
  head?: string; // extra shapes attached to head/body (e.g. headphones, sweat drop)
}

const C = (v: BarColor | "text" | "bg" | "sec" | "muted") => `var(--${v})`;
const rect = (x: number, y: number, w: number, h: number, fill: string, extra = "") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${extra ? " " + extra : ""}/>`;

function drawEyes(style: EyeStyle): string {
  const bg = C("bg");
  switch (style) {
    case "normal":
      return rect(7, 9, 2, 2, bg) + rect(11, 9, 2, 2, bg);
    case "blink":
      return rect(7, 9.75, 2, 0.75, bg) + rect(11, 9.75, 2, 0.75, bg);
    case "half":
      return rect(7, 9.5, 2, 1.25, bg) + rect(11, 9.5, 2, 1.25, bg);
    case "left":
      return rect(6, 9, 2, 2, bg) + rect(10, 9, 2, 2, bg);
    case "right":
      return rect(8, 9, 2, 2, bg) + rect(12, 9, 2, 2, bg);
    case "up":
      return rect(7, 8, 2, 2, bg) + rect(11, 8, 2, 2, bg);
    case "upRight":
      return rect(8, 8, 2, 2, bg) + rect(12, 8, 2, 2, bg);
    case "upLeft":
      return rect(6, 8, 2, 2, bg) + rect(10, 8, 2, 2, bg);
    case "down":
      return rect(7, 10, 2, 2, bg) + rect(11, 10, 2, 2, bg);
    case "happy":
      return `<path d="M7 10.6L8 9.3L9 10.6" fill="none" stroke="${bg}" stroke-width="0.9"/><path d="M11 10.6L12 9.3L13 10.6" fill="none" stroke="${bg}" stroke-width="0.9"/>`;
    case "worried":
      return `<path d="M7 9.3L8 10.6L9 9.3" fill="none" stroke="${bg}" stroke-width="0.9"/><path d="M11 9.3L12 10.6L13 9.3" fill="none" stroke="${bg}" stroke-width="0.9"/>`;
    case "wide":
      return rect(7, 8.25, 2, 3, bg) + rect(11, 8.25, 2, 3, bg);
    case "surprised":
      return rect(6.75, 8.5, 2.25, 2.5, bg) + rect(11, 8.5, 2.25, 2.5, bg);
    case "glasses":
      return (
        rect(6, 8.5, 3.5, 2.75, bg, 'rx="0.5"') +
        rect(10.5, 8.5, 3.5, 2.75, bg, 'rx="0.5"') +
        rect(9.5, 9.5, 1, 0.75, bg) +
        rect(7, 9.25, 1.5, 1.25, C("accent")) +
        rect(11.5, 9.25, 1.5, 1.25, C("accent"))
      );
    case "side":
      return rect(13, 9, 2, 2, bg);
    case "sideUp":
      return rect(13, 8, 2, 2, bg);
    case "sideDown":
      return rect(13, 10, 2, 2, bg);
    case "sideBlink":
      return rect(13, 9.75, 2, 0.75, bg);
  }
}

function drawMouth(mouth: BodyOpts["mouth"]): string {
  const bg = C("bg");
  switch (mouth) {
    case "small": return rect(9, 13, 2, 0.75, bg);
    case "open": return rect(8.75, 12.5, 2.5, 1.75, bg);
    case "smile": return `<path d="M8.5 12.8L10 13.8L11.5 12.8" fill="none" stroke="${bg}" stroke-width="0.8"/>`;
    case "o": return rect(9.25, 12.5, 1.5, 1.75, bg, 'rx="0.5"');
    case "yawn": return rect(8.5, 12.25, 3, 2.5, bg, 'rx="0.75"');
    default: return "";
  }
}

function drawLegs(legs: BodyOpts["legs"]): string {
  const sec = C("sec");
  switch (legs) {
    case "stand":
      return rect(6, 17, 3, 2, sec, 'rx="0.75"') + rect(11, 17, 3, 2, sec, 'rx="0.75"');
    case "walk1":
      return rect(5, 17, 3, 2, sec, 'rx="0.75"') + rect(12, 16, 3, 2, sec, 'rx="0.75"');
    case "walk2":
      return rect(8, 17, 3, 2, sec, 'rx="0.75"') + rect(9, 17, 3, 2, sec, 'rx="0.75"');
    case "walk3":
      return rect(12, 17, 3, 2, sec, 'rx="0.75"') + rect(5, 16, 3, 2, sec, 'rx="0.75"');
    case "tapUp":
      return rect(13, 15.5, 3, 2, sec, 'rx="0.75"');
    case "tapDown":
      return rect(13, 17, 3, 2, sec, 'rx="0.75"');
    case "hop":
      return rect(5.5, 16.5, 3, 2, sec, 'rx="0.75"') + rect(11.5, 16.5, 3, 2, sec, 'rx="0.75"');
    default:
      return "";
  }
}

/** Draws Reid at local origin (0,0) -> body is x:4..16, y:5..17, bar at y:2..4, legs at y:17..19. */
function reid(o: BodyOpts = {}): string {
  const x = o.x ?? 2;
  const y = o.y ?? 7;
  const dy = o.dy ?? (o.legs && o.legs !== "none" ? 0 : 2);
  const bar = C(o.bar ?? "muted");
  const barY = 2 + (o.barDy ?? 0);
  const barAttr = o.barRot ? `transform="rotate(${o.barRot} 7.5 ${barY + 1})"` : "";

  const outerParts: string[] = [`translate(${x} ${y})`];
  if (o.flip) outerParts.push("translate(20 0) scale(-1 1)");
  if (o.rot) outerParts.push(`rotate(${o.rot} 10 17)`);

  const bodyParts: string[] = [`translate(0 ${dy})`];
  if (o.scaleY && o.scaleY !== 1) {
    const ty = (1 - o.scaleY) * 17;
    bodyParts.push(`translate(0 ${ty.toFixed(2)}) scale(1 ${o.scaleY})`);
  }

  const legGroup = o.legs && o.legs !== "none" ? `<g transform="translate(0 ${dy})">${drawLegs(o.legs)}</g>` : "";

  return (
    `<g transform="${outerParts.join(" ")}">` +
    legGroup +
    `<g transform="${bodyParts.join(" ")}">` +
    rect(4, barY, 7, 2, bar, barAttr) +
    rect(4, 5, 12, 12, C("text"), 'rx="2"') +
    drawEyes(o.eyes ?? "normal") +
    drawMouth(o.mouth) +
    (o.arms ?? "") +
    (o.head ?? "") +
    `</g></g>`
  );
}

// --- reusable props ------------------------------------------------------------------------------

function laptop(screen: 0 | 1 | 2 | 3): string {
  // Desk/base + angled lid + tiny scrolling code lines on the screen
  const base = rect(22, 25, 9, 1, C("muted")) + rect(30, 18, 1, 7, C("muted")) + rect(29, 19, 1, 5, C("sec"));
  const lines = [
    rect(29, 20, 1, 1, C("accent")),
    rect(29, 20, 1, 1, C("accent")) + rect(29, 22, 1, 1, C("accent")),
    rect(29, 21, 1, 1, C("accent")) + rect(29, 23, 1, 1, C("accent")),
    rect(29, 20, 1, 1, C("muted")),
  ][screen];
  return base + lines;
}

function mug(x: number, y: number, steam: 0 | 1 | 2 | 3 = 0): string {
  const cup = rect(x, y, 2.5, 3, C("sec")) + rect(x + 2.5, y + 1, 1, 1, C("sec"));
  const wisp =
    steam === 1 ? rect(x + 0.5, y - 2, 0.8, 1, C("muted")) :
    steam === 2 ? rect(x + 1, y - 3, 0.8, 1, C("muted")) + rect(x + 0.5, y - 1.5, 0.8, 0.8, C("muted")) :
    steam === 3 ? rect(x + 0.5, y - 4, 0.8, 1, C("muted")) + rect(x + 1.2, y - 2.5, 0.8, 0.8, C("muted")) :
    "";
  return cup + wisp;
}

function rack(rx: number, leds: [BarColor | "bg", BarColor | "bg", BarColor | "bg"] = ["bg", "bg", "bg"]): string {
  return (
    rect(rx, 11, 8, 15, C("muted")) +
    rect(rx + 1, 13, 6, 1, C("bg")) +
    rect(rx + 1, 16, 6, 1, C("bg")) +
    rect(rx + 1, 19, 6, 1, C("bg")) +
    rect(rx + 1, 22, 3, 1, C("bg")) +
    rect(rx + 6, 13, 1, 1, C(leds[0])) +
    rect(rx + 6, 16, 1, 1, C(leds[1])) +
    rect(rx + 6, 22, 1, 1, C(leds[2]))
  );
}

function sparkle(x: number, y: number, color: BarColor = "accent", big = false): string {
  const c = C(color);
  if (!big) return rect(x, y, 1, 1, c);
  return rect(x, y - 1, 1, 3, c) + rect(x - 1, y, 3, 1, c);
}

function bulb(phase: 0 | 1 | 2 | 3): string {
  const base = rect(20, 11, 1, 1, C("muted"));
  if (phase === 0) return rect(19, 8, 3, 3, C("sec")) + rect(20, 9, 1, 1, C("accent")) + base;
  if (phase === 1) return rect(19, 8, 3, 3, C("sec")) + rect(20, 8, 1, 3, C("accent")) + rect(19, 9, 3, 1, C("accent")) + base;
  if (phase === 2) return rect(19, 8, 3, 3, C("accent")) + base + rect(20, 6, 1, 1, C("accent")) + rect(17, 9, 1, 1, C("accent")) + rect(23, 9, 1, 1, C("accent"));
  return rect(19, 8, 3, 3, C("accent")) + base + rect(18, 6.5, 1, 1, C("accent")) + rect(22, 6.5, 1, 1, C("accent")) + rect(20, 5.5, 1, 1, C("accent"));
}

function sign(yOffset = 0, tilt = 0): string {
  const y = 9 + yOffset;
  const g = tilt ? `<g transform="rotate(${tilt} 21 15)">` : "<g>";
  return g + rect(19, y, 5, 6, C("warn")) + rect(21, y + 1, 1, 2.2, C("bg")) + rect(21, y + 4, 1, 1, C("bg")) + "</g>";
}

function safe(state: "closed" | "turn" | "open" | "glint"): string {
  const body = rect(25, 17, 9, 9, C("muted")) + rect(27, 19, 3, 3, C("bg")) + rect(28, 20, 1, 1, C("muted"));
  if (state === "closed") return body + rect(23, 20, 2.5, 1, C("sec"));
  if (state === "turn") return body + rect(23.5, 19, 1, 2.5, C("sec"));
  if (state === "open") return body + rect(32, 18, 1, 1, C("accent")) + rect(34, 18, 1.5, 7, C("sec"));
  return body + rect(32, 18, 1, 1, C("accent")) + rect(34, 18, 1.5, 7, C("sec")) + sparkle(30, 14, "accent", true);
}

function bed(breath: 0 | 1, zPhase: 0 | 1 | 2 | 3): string {
  const frame =
    rect(4, 15, 1, 11, C("muted")) +
    rect(4, 24, 24, 2, C("muted")) +
    rect(27, 22, 1, 4, C("muted")) +
    rect(5, 21, 5, 3, C("sec"));
  const sleeper = reid({ x: 2, y: 3, dy: 2 - breath * 0.5, eyes: "blink" });
  const blanket = rect(6, 20 - breath * 0.4, 21, 4 + breath * 0.4, C("sec")) + rect(6, 20 - breath * 0.4, 21, 1, C("muted"));
  const zSmall = (x: number, y: number) =>
    rect(x, y, 2.5, 0.8, C("muted")) + rect(x + 1, y + 0.8, 0.8, 0.8, C("muted")) + rect(x, y + 1.6, 2.5, 0.8, C("muted"));
  const zBig = (x: number, y: number) =>
    rect(x, y, 3.5, 1, C("sec")) + rect(x + 1.2, y + 1, 1, 1, C("sec")) + rect(x, y + 2, 3.5, 1, C("sec"));
  const zs =
    zPhase === 1 ? zSmall(21, 10) :
    zPhase === 2 ? zSmall(22.5, 7) + zBig(26, 4) :
    zPhase === 3 ? zBig(27, 3) :
    "";
  return frame + sleeper + blanket + zs;
}

function note(x: number, y: number, accent = false): string {
  const c = accent ? C("accent") : C("sec");
  return rect(x, y, 1, 3, c) + rect(x + 1, y, 1.5, 1, c) + rect(x - 1, y + 2, 1.5, 1.2, c);
}

function plant(stage: 0 | 1 | 2): string {
  const pot = rect(31, 22, 4, 4, C("muted")) + rect(30.5, 21.5, 5, 1, C("muted"));
  const stem = rect(32.5, 19, 1, 3, C("sec")) + rect(31.5, 19.5, 1, 1, C("sec"));
  if (stage === 0) return pot + stem;
  if (stage === 1) return pot + stem + rect(33.5, 18.5, 1, 1.5, C("accent"));
  return pot + stem + rect(33.5, 17.5, 1.5, 2, C("accent")) + rect(31, 18, 1.5, 1.5, C("accent")) + sparkle(33, 15, "accent");
}

function book(page: "flat" | "flip1" | "flip2"): string {
  const base = rect(9, 22, 3, 3, C("sec")) + rect(12, 22, 1, 3, C("muted")) + rect(13, 22, 3, 3, C("sec"));
  if (page === "flip1") return base + rect(13, 21, 2, 3, C("muted"));
  if (page === "flip2") return base + rect(10.5, 21, 2, 3, C("muted"));
  return base;
}

function handheld(screen: 0 | 1 | 2): string {
  const body = rect(9, 22, 7, 3, C("muted")) + rect(14, 23, 1, 1, C("bg"));
  const scr =
    screen === 0 ? rect(10, 23, 2, 1, C("sec")) :
    screen === 1 ? rect(10, 23, 2, 1, C("accent")) :
    rect(10, 23, 2, 1, C("bg")) + rect(11, 23, 1, 1, C("accent"));
  return body + scr;
}

const headphones =
  rect(3, 8, 1.5, 4, C("sec"), 'rx="0.5"') +
  rect(15.5, 8, 1.5, 4, C("sec"), 'rx="0.5"') +
  rect(4, 4, 12, 1, C("sec"));

const sweat = rect(15, 6, 1, 2, C("accent"));

const walkStep = (x: number, step: 0 | 1 | 2 | 3, flip = false, extra = "") => {
  const legs = (["walk1", "walk2", "walk3", "walk2"] as const)[step];
  const dy = step % 2 === 1 ? -1 : 0;
  return reid({ x, dy, legs, flip, eyes: "side" }) + extra;
};

// --- all poses -----------------------------------------------------------------------------------

export const frames = {
  // Alive rest: gentle breathing, blinking, glancing up/left/right, subtle overline perk
  rest: [
    reid({ eyes: "normal" }),
    reid({ eyes: "normal", dy: 1.5 }), // gentle breath
    reid({ eyes: "half" }),
    reid({ eyes: "blink" }),
    reid({ eyes: "up", barDy: -0.5 }), // glancing up at terminal
    reid({ eyes: "right" }),
    reid({ eyes: "left" }),
    reid({ eyes: "upRight", barDy: -0.5 }),
    reid({ eyes: "happy", bar: "accent", dy: 1.5 }), // rare cozy contented blink
  ],

  // Casual stroll across the bar and back during quiet prompt moments
  stroll: [
    walkStep(2, 0),
    walkStep(6, 1),
    walkStep(10, 2),
    walkStep(14, 3),
    walkStep(18, 0),
    walkStep(22, 1),
    reid({ x: 24, eyes: "right" }),
    reid({ x: 24, eyes: "up", barDy: -0.5 }),
    reid({ x: 24, eyes: "blink" }),
    reid({ x: 24, eyes: "left" }),
    walkStep(22, 0, true),
    walkStep(18, 1, true),
    walkStep(14, 2, true),
    walkStep(10, 3, true),
    walkStep(6, 0, true),
    walkStep(2, 1, true),
  ],

  // Attentive while user is typing at the prompt
  typing: [
    reid({ eyes: "up", bar: "accent", barDy: -0.5, dy: 1.5 }),
    reid({ eyes: "upRight", bar: "accent", barDy: -1, dy: 1.25 }),
    reid({ eyes: "up", bar: "accent", barDy: -0.5, dy: 1.5 }),
    reid({ eyes: "upLeft", bar: "accent", barDy: -0.5, dy: 1.5 }),
    reid({ eyes: "blink", bar: "accent", dy: 1.5 }),
  ],

  // Command running: typing on laptop with scrolling code lines & occasional glance up
  watching: [
    reid({ eyes: "sideDown", arms: rect(16, 13, 4, 1.5, C("muted"), 'rx="0.75"') }) + laptop(0),
    reid({ eyes: "sideDown", dy: 1.75, arms: rect(16, 14, 4, 1.5, C("muted"), 'rx="0.75"') }) + laptop(1),
    reid({ eyes: "sideDown", arms: rect(16, 12.5, 4, 1.5, C("muted"), 'rx="0.75"') }) + laptop(2),
    reid({ eyes: "sideDown", dy: 1.75, arms: rect(16, 14, 4, 1.5, C("muted"), 'rx="0.75"') }) + laptop(0),
    reid({ eyes: "sideUp", barDy: -0.5, arms: rect(16, 13.5, 3.5, 1.5, C("muted"), 'rx="0.75"') }) + laptop(2), // quick glance up
    reid({ eyes: "sideBlink", arms: rect(16, 13.5, 3.5, 1.5, C("muted"), 'rx="0.75"') }) + laptop(1),
    reid({ eyes: "sideUp" }) + laptop(3), // hands away when output pauses (index 6 = still)
  ],

  // Long command (>10s): leaning back with steaming mug, foot tap, sip, glance up
  waiting: [
    reid({ rot: -6, eyes: "side", arms: rect(16, 11, 2, 2, C("muted"), 'rx="0.75"') }) + mug(19, 17, 1),
    reid({ rot: -6, legs: "tapUp", eyes: "side", arms: rect(16, 11, 2, 2, C("muted"), 'rx="0.75"') }) + mug(19, 17, 2),
    reid({ rot: -6, legs: "tapDown", eyes: "side", arms: rect(16, 11, 2, 2, C("muted"), 'rx="0.75"') }) + mug(19, 17, 3),
    reid({ rot: -6, legs: "tapUp", eyes: "sideUp", arms: rect(16, 11, 2, 2, C("muted"), 'rx="0.75"') }) + mug(19, 17, 1),
    reid({ rot: -6, legs: "tapDown", eyes: "sideBlink", arms: rect(16, 11, 2, 2, C("muted"), 'rx="0.75"') }) + mug(19, 17, 2),
    reid({ rot: -6, eyes: "sideBlink", arms: rect(15, 7, 2, 2, C("muted"), 'rx="0.75"') }) + mug(17, 13, 3), // sipping!
    reid({ rot: -6, eyes: "sideBlink", dy: 1.5, arms: rect(15, 6.5, 2, 2, C("muted"), 'rx="0.75"') }) + mug(17, 12.5, 0),
    reid({ rot: -4, eyes: "sideUp", barDy: -0.5, arms: rect(16, 11, 2, 2, C("muted"), 'rx="0.75"') }) + mug(19, 17, 1),
  ],

  // Quick pleased nod for fast successful commands
  nod: [
    reid({ eyes: "normal", bar: "accent", dy: 2 }),
    reid({ eyes: "happy", bar: "accent", dy: 2.5, scaleY: 0.94 }),
    reid({ eyes: "happy", bar: "accent", dy: 1.5, barDy: -0.5 }),
    reid({ eyes: "normal", bar: "accent", dy: 2 }),
  ],

  // Full celebration for longer successful commands: squash -> jump -> sparkles -> bounce -> grin
  happy: [
    reid({ bar: "accent", legs: "stand", scaleY: 0.88, eyes: "normal" }),
    reid({ bar: "accent", barDy: -1, dy: -3, legs: "hop", eyes: "happy", arms: rect(1, 2, 2, 5, C("sec"), 'rx="0.75"') + rect(17, 2, 2, 5, C("sec"), 'rx="0.75"') }) + sparkle(23, 8, "accent", true) + sparkle(2, 9, "accent"),
    reid({ bar: "accent", barDy: -1.5, dy: -3.5, legs: "hop", eyes: "happy", arms: rect(1, 1, 2, 5, C("sec"), 'rx="0.75"') + rect(17, 1, 2, 5, C("sec"), 'rx="0.75"') }) + sparkle(25, 6, "accent") + sparkle(1, 6, "accent", true),
    reid({ bar: "accent", legs: "stand", scaleY: 0.92, eyes: "happy", arms: rect(17, 4, 2, 4, C("sec"), 'rx="0.75"') }) + sparkle(24, 9, "accent"),
    reid({ bar: "accent", dy: -1, legs: "stand", eyes: "happy", mouth: "smile" }),
    reid({ bar: "accent", eyes: "happy", mouth: "smile" }),
    reid({ bar: "accent", eyes: "blink", mouth: "smile" }),
    reid({ bar: "accent", eyes: "happy" }),
  ],

  // Quick "whoa / stopped" reaction when user hits Ctrl-C
  interrupted: [
    reid({ bar: "warn", barDy: -1, dy: 1, eyes: "surprised", mouth: "o", arms: rect(1, 5, 2, 4, C("sec"), 'rx="0.75"') + rect(17, 5, 2, 4, C("sec"), 'rx="0.75"') }),
    reid({ bar: "warn", eyes: "wide", mouth: "small", arms: rect(1, 7, 2, 4, C("sec"), 'rx="0.75"') + rect(17, 7, 2, 4, C("sec"), 'rx="0.75"') }),
    reid({ bar: "muted", dy: 2.5, scaleY: 0.95, eyes: "blink" }),
    reid({ bar: "muted", eyes: "normal" }),
  ],

  // Command failed: startled flinch, sweat drop, head-scratch, worried look up, slump
  worried: [
    reid({ bar: "err", barRot: 12, dy: 1, eyes: "surprised", head: sweat }),
    reid({ bar: "err", barRot: 10, eyes: "worried", head: sweat, arms: rect(16, 3, 2, 4, C("sec"), 'rx="0.75"') + rect(13, 1, 4, 1.5, C("sec"), 'rx="0.75"') }),
    reid({ bar: "err", barRot: 10, eyes: "worried", arms: rect(16, 3, 2, 4, C("sec"), 'rx="0.75"') + rect(11, 1, 4, 1.5, C("sec"), 'rx="0.75"') }),
    reid({ bar: "err", barRot: 10, eyes: "worried", head: sweat, arms: rect(16, 3, 2, 4, C("sec"), 'rx="0.75"') + rect(13, 1, 4, 1.5, C("sec"), 'rx="0.75"') }),
    reid({ bar: "err", barRot: 10, eyes: "worried", arms: rect(16, 3, 2, 4, C("sec"), 'rx="0.75"') + rect(11, 1, 4, 1.5, C("sec"), 'rx="0.75"') }),
    reid({ bar: "err", barRot: 10, eyes: "up", scaleY: 0.96 }), // glancing up at the error
    reid({ bar: "err", barRot: 10, eyes: "blink", scaleY: 0.94 }),
    reid({ bar: "err", barRot: 10, eyes: "worried", scaleY: 0.94 }),
  ],

  // Connecting over SSH: smooth walk to the server rack, plug in cable, blinking amber LEDs
  connecting: [
    walkStep(2, 0, false, rack(52)),
    walkStep(8, 1, false, rack(52)),
    walkStep(14, 2, false, rack(52)),
    walkStep(20, 3, false, rack(52)),
    walkStep(26, 0, false, rack(52)),
    walkStep(32, 1, false, rack(52)),
    reid({ x: 34, eyes: "side", arms: rect(16, 11.5, 4, 2, C("muted"), 'rx="0.75"') }) + rect(50, 20, 2, 1, C("sec")) + rack(52, ["warn", "bg", "bg"]),
    reid({ x: 34, eyes: "side", bar: "warn", arms: rect(16, 11.5, 5, 2, C("muted"), 'rx="0.75"') }) + rect(51, 20, 2, 1, C("warn")) + rack(52, ["bg", "warn", "bg"]),
    reid({ x: 34, eyes: "sideBlink", bar: "warn", arms: rect(16, 11.5, 5, 2, C("muted"), 'rx="0.75"') }) + rect(51, 20, 2, 1, C("warn")) + rack(52, ["bg", "bg", "warn"]),
    reid({ x: 34, eyes: "side", bar: "warn", arms: rect(16, 11.5, 5, 2, C("muted"), 'rx="0.75"') }) + rect(51, 20, 2, 1, C("warn")) + rack(52, ["warn", "bg", "warn"]),
  ],

  // Connected: rack LEDs cascade teal, proud hop/nod, then walks home
  up: [
    reid({ x: 34, bar: "accent", eyes: "happy", dy: 1 }) + rack(52, ["accent", "bg", "bg"]),
    reid({ x: 34, bar: "accent", barDy: -1, dy: -2, legs: "hop", eyes: "happy", arms: rect(17, 2, 2, 4, C("sec"), 'rx="0.75"') }) + rack(52, ["accent", "accent", "bg"]) + sparkle(56, 8, "accent"),
    reid({ x: 34, bar: "accent", eyes: "happy", mouth: "smile" }) + rack(52, ["accent", "accent", "accent"]),
    reid({ x: 34, bar: "accent", eyes: "right" }) + rack(52, ["accent", "accent", "accent"]),
    reid({ x: 34, bar: "accent", eyes: "blink" }) + rack(52, ["accent", "accent", "accent"]),
    reid({ x: 34, bar: "muted", eyes: "left" }) + rack(52, ["bg", "accent", "accent"]),
  ],

  // Smooth walk back left from the server rack to home position
  walkHome: [
    walkStep(32, 0, true),
    walkStep(26, 1, true),
    walkStep(20, 2, true),
    walkStep(14, 3, true),
    walkStep(8, 0, true),
    walkStep(4, 1, true),
    reid({ x: 2, eyes: "normal" }),
  ],

  // SSH connection dropped or failed: red rack LED, spark, startled/worried
  dropped: [
    reid({ x: 34, bar: "err", dy: 0.5, eyes: "surprised", mouth: "o" }) + rack(52, ["err", "bg", "err"]) + sparkle(50, 19, "err", true),
    reid({ x: 34, bar: "err", barRot: 10, eyes: "worried" }) + rack(52, ["bg", "err", "bg"]) + sparkle(49, 21, "warn"),
    reid({ x: 34, bar: "err", barRot: 10, eyes: "worried", arms: rect(16, 3, 2, 4, C("sec"), 'rx="0.75"') + rect(13, 1, 4, 1.5, C("sec"), 'rx="0.75"') }) + rack(52, ["err", "bg", "err"]),
    reid({ x: 34, bar: "err", barRot: 10, eyes: "blink", scaleY: 0.95 }) + rack(52, ["bg", "bg", "err"]),
  ],

  // AI assistant / agent working: chin-in-hand + glowing/pulsing lightbulb + darting eyes
  thinking: [
    reid({ barRot: -8, eyes: "upRight", arms: rect(17, 4, 2, 5, C("sec"), 'rx="0.75"') }) + bulb(0),
    reid({ barRot: -8, dy: 1.5, eyes: "up", arms: rect(17, 4, 2, 5, C("sec"), 'rx="0.75"') }) + bulb(1),
    reid({ barRot: -10, bar: "accent", dy: 1, eyes: "upRight", arms: rect(17, 3.5, 2, 5, C("sec"), 'rx="0.75"') }) + bulb(2),
    reid({ barRot: -10, bar: "accent", dy: 1.5, eyes: "upLeft", arms: rect(17, 4, 2, 5, C("sec"), 'rx="0.75"') }) + bulb(3),
    reid({ barRot: -8, bar: "accent", eyes: "blink", arms: rect(17, 4, 2, 5, C("sec"), 'rx="0.75"') }) + bulb(2),
    reid({ barRot: -8, eyes: "up", arms: rect(17, 4, 2, 5, C("sec"), 'rx="0.75"') }) + bulb(1),
  ],

  // Needs approval or password: urgent hop, waving amber sign, wide alert eyes
  needs: [
    reid({ bar: "warn", barDy: -1, eyes: "wide", arms: rect(17, 4, 2, 5, C("sec"), 'rx="0.75"') }) + sign(0, 0),
    reid({ bar: "warn", barDy: -1.5, dy: 0.5, eyes: "wide", arms: rect(17, 3, 2, 5, C("sec"), 'rx="0.75"') }) + sign(-1.5, -6),
    reid({ bar: "warn", barDy: -1, eyes: "wide", arms: rect(17, 4, 2, 5, C("sec"), 'rx="0.75"') }) + sign(0, 6),
    reid({ bar: "warn", barDy: -1.5, dy: 0.5, eyes: "wide", arms: rect(17, 3, 2, 5, C("sec"), 'rx="0.75"') }) + sign(-1.5, 0),
    reid({ bar: "warn", barDy: -1, eyes: "blink", arms: rect(17, 4, 2, 5, C("sec"), 'rx="0.75"') }) + sign(0, 0),
    reid({ bar: "warn", barDy: -1, eyes: "wide", arms: rect(17, 4, 2, 5, C("sec"), 'rx="0.75"') }) + sign(0, 0),
  ],

  // Unlocking vault: turning key -> click -> door opens with teal sparkle -> proud nod
  vault: [
    reid({ eyes: "side", arms: rect(16, 11.5, 5, 2, C("muted"), 'rx="0.75"') }) + safe("closed"),
    reid({ eyes: "side", dy: 1.5, arms: rect(16, 11, 5, 2, C("muted"), 'rx="0.75"') }) + safe("turn"),
    reid({ bar: "accent", eyes: "side", arms: rect(16, 11.5, 4, 2, C("muted"), 'rx="0.75"') }) + safe("open"),
    reid({ bar: "accent", dy: 1, eyes: "happy" }) + safe("glint"),
    reid({ bar: "accent", eyes: "happy", mouth: "smile" }) + safe("open"),
    reid({ bar: "accent", eyes: "normal" }) + safe("open"),
  ],

  // Full-screen app (vim, less, top, htop): calm focus glasses, subtle blink
  fullscreen: [
    reid({ eyes: "glasses" }),
    reid({ eyes: "glasses", dy: 1.75 }),
    reid({ eyes: "blink" }),
    reid({ eyes: "glasses" }),
  ],

  // Speaking a message: animated mouth + expressive gesture + blink
  talking: [
    reid({ eyes: "normal", mouth: "small" }),
    reid({ eyes: "normal", mouth: "open", dy: 1.5, arms: rect(16, 10, 2.5, 2, C("sec"), 'rx="0.75"') }),
    reid({ eyes: "normal", mouth: "small", arms: rect(16, 11, 2.5, 2, C("sec"), 'rx="0.75"') }),
    reid({ eyes: "blink", mouth: "open", dy: 1.5 }),
    reid({ eyes: "normal", mouth: "smile" }),
    reid({ eyes: "normal", mouth: "none" }),
  ],

  // Idle scene 1: handheld video game with leaning, button mashing, screen flash, mini win
  game: [
    reid({ eyes: "down", arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(12, 12, 3, 2, C("sec"), 'rx="0.75"') }) + handheld(0),
    reid({ rot: -4, eyes: "down", arms: rect(5, 11.5, 3, 2, C("sec"), 'rx="0.75"') + rect(12, 12.5, 3, 2, C("sec"), 'rx="0.75"') }) + handheld(1),
    reid({ rot: 4, eyes: "down", arms: rect(5, 12.5, 3, 2, C("sec"), 'rx="0.75"') + rect(12, 11.5, 3, 2, C("sec"), 'rx="0.75"') }) + handheld(2),
    reid({ rot: -3, eyes: "down", arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(12, 12, 3, 2, C("sec"), 'rx="0.75"') }) + handheld(1),
    reid({ eyes: "blink", arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(12, 12, 3, 2, C("sec"), 'rx="0.75"') }) + handheld(0),
    reid({ bar: "accent", dy: 0.5, eyes: "happy", arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(17, 3, 2, 4, C("sec"), 'rx="0.75"') }) + handheld(1) + sparkle(22, 8, "accent"),
  ],

  // Idle scene 2: reading a book, eyes scanning, turning pages, thoughtful nod
  reading: [
    reid({ eyes: "down", arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(12, 12, 3, 2, C("sec"), 'rx="0.75"') }) + book("flat"),
    reid({ eyes: "left", dy: 2.2, arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(12, 12, 3, 2, C("sec"), 'rx="0.75"') }) + book("flat"),
    reid({ eyes: "right", dy: 2.2, arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(12, 12, 3, 2, C("sec"), 'rx="0.75"') }) + book("flat"),
    reid({ eyes: "down", arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(13, 10.5, 3, 2, C("sec"), 'rx="0.75"') }) + book("flip1"),
    reid({ eyes: "down", arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(11, 10.5, 3, 2, C("sec"), 'rx="0.75"') }) + book("flip2"),
    reid({ eyes: "blink", dy: 2.4, arms: rect(5, 12, 3, 2, C("sec"), 'rx="0.75"') + rect(12, 12, 3, 2, C("sec"), 'rx="0.75"') }) + book("flat"),
  ],

  // Idle scene 3: watering a tiny plant -> droplets fall -> plant sprouts teal leaves!
  watering: [
    reid({ eyes: "side", arms: rect(16, 11, 3, 2, C("muted"), 'rx="0.75"') }) + rect(21, 18, 4, 3, C("muted")) + rect(25, 19, 2, 1, C("muted")) + plant(0),
    reid({ eyes: "side", rot: 4, arms: rect(16, 10.5, 3, 2, C("muted"), 'rx="0.75"') }) + rect(21, 18, 4, 3, C("muted")) + rect(25, 19, 2, 1, C("muted")) + rect(27, 20.5, 1, 1, C("accent")) + plant(0),
    reid({ eyes: "side", rot: 4, arms: rect(16, 10.5, 3, 2, C("muted"), 'rx="0.75"') }) + rect(21, 18, 4, 3, C("muted")) + rect(25, 19, 2, 1, C("muted")) + rect(28, 22, 1, 1, C("accent")) + rect(27, 20, 1, 1, C("accent")) + plant(1),
    reid({ eyes: "side", arms: rect(16, 11, 3, 2, C("muted"), 'rx="0.75"') }) + rect(21, 18, 4, 3, C("muted")) + rect(25, 19, 2, 1, C("muted")) + rect(29, 22.5, 1, 1, C("accent")) + plant(1),
    reid({ bar: "accent", eyes: "happy", dy: 1.5 }) + plant(2),
    reid({ bar: "muted", eyes: "side" }) + plant(2),
  ],

  // Idle scene 4: listening to music with tiny headphones and floating pixel notes
  music: [
    reid({ head: headphones, eyes: "happy", dy: 2 }) + note(22, 10, false),
    reid({ head: headphones, eyes: "happy", dy: 1, rot: -4, legs: "tapUp" }) + note(23, 8, true),
    reid({ head: headphones, eyes: "blink", dy: 2, rot: 0, legs: "tapDown" }) + note(24, 6, false) + note(28, 11, true),
    reid({ head: headphones, eyes: "happy", dy: 1, rot: 4, legs: "tapUp" }) + note(29, 9, true),
    reid({ head: headphones, eyes: "happy", dy: 2, rot: 0, legs: "tapDown" }) + note(30, 7, false),
  ],

  // Idle scene 5: enjoying a warm coffee break with rising steam
  coffee: [
    reid({ eyes: "normal", arms: rect(16, 11, 2.5, 2, C("sec"), 'rx="0.75"') }) + mug(19, 17, 1),
    reid({ eyes: "blink", arms: rect(16, 11, 2.5, 2, C("sec"), 'rx="0.75"') }) + mug(19, 17, 2),
    reid({ eyes: "happy", dy: 1.5, arms: rect(15, 7, 2.5, 2, C("sec"), 'rx="0.75"') }) + mug(17, 13, 3),
    reid({ eyes: "happy", bar: "accent", dy: 1.5, arms: rect(15, 6.5, 2.5, 2, C("sec"), 'rx="0.75"') }) + mug(17, 12.5, 0),
    reid({ eyes: "normal", mouth: "smile", arms: rect(16, 11, 2.5, 2, C("sec"), 'rx="0.75"') }) + mug(19, 17, 1),
  ],

  // Idle scene 6: big arms-up stretch & yawn
  stretching: [
    reid({ eyes: "half" }),
    reid({ dy: 0.5, scaleY: 1.06, barDy: -1, eyes: "blink", mouth: "yawn", arms: rect(1.5, 2, 2, 5, C("sec"), 'rx="0.75"') + rect(16.5, 2, 2, 5, C("sec"), 'rx="0.75"') }),
    reid({ dy: 0, scaleY: 1.08, barDy: -1.5, eyes: "happy", mouth: "yawn", arms: rect(1, 1, 2, 5.5, C("sec"), 'rx="0.75"') + rect(17, 1, 2, 5.5, C("sec"), 'rx="0.75"') }),
    reid({ dy: 2.5, scaleY: 0.94, eyes: "blink", arms: rect(2, 9, 2, 4, C("sec"), 'rx="0.75"') + rect(16, 9, 2, 4, C("sec"), 'rx="0.75"') }),
    reid({ eyes: "normal", mouth: "smile" }),
  ],

  // Deep idle: asleep in bed with gentle breathing & floating z -> Z
  asleep: [
    bed(0, 0),
    bed(1, 1),
    bed(1, 2),
    bed(0, 3),
    bed(0, 0),
    bed(1, 0),
  ],

  // Waking up from sleep: eyes open, rub eyes, hop out!
  waking: [
    bed(0, 0),
    reid({ eyes: "half", mouth: "yawn", dy: 2 }),
    reid({ eyes: "blink", arms: rect(5, 8, 2.5, 2, C("sec"), 'rx="0.75"') + rect(12.5, 8, 2.5, 2, C("sec"), 'rx="0.75"') }),
    reid({ bar: "accent", dy: 0.5, eyes: "wide", barDy: -1 }),
    reid({ eyes: "normal" }),
  ],

  // Hover: perks up, waves energetically with happy eyes & gentle bounce (bubble drawn in ReidBar.svelte)
  hover: [
    reid({ eyes: "upRight", barDy: -0.5 }),
    reid({ bar: "accent", dy: 1, eyes: "happy", arms: rect(2, 11, 2, 3, C("sec"), 'rx="0.75"') + rect(16, 4.5, 2, 4.5, C("sec"), 'rx="0.75"') }),
    reid({ bar: "accent", dy: 1.5, eyes: "happy", arms: rect(2, 11, 2, 3, C("sec"), 'rx="0.75"') + rect(17.5, 5.5, 2, 4.5, C("sec"), 'rx="0.75"') }),
    reid({ bar: "accent", dy: 1, eyes: "happy", arms: rect(2, 11, 2, 3, C("sec"), 'rx="0.75"') + rect(16, 4.5, 2, 4.5, C("sec"), 'rx="0.75"') }),
    reid({ bar: "accent", dy: 1.5, eyes: "happy", arms: rect(2, 11, 2, 3, C("sec"), 'rx="0.75"') + rect(17.5, 5.5, 2, 4.5, C("sec"), 'rx="0.75"') }),
    reid({ bar: "accent", eyes: "upRight", mouth: "smile" }),
    reid({ bar: "accent", eyes: "blink", mouth: "smile" }),
    reid({ bar: "accent", eyes: "upRight", mouth: "smile" }),
  ],

  // Generic walk cycle
  walking: [
    walkStep(2, 0),
    walkStep(2, 1),
    walkStep(2, 2),
    walkStep(2, 3),
  ],
} as const;

export type Pose = keyof typeof frames;
