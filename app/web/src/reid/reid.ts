// What Reid does, decided from what the app already knows. Nothing here reads terminal output.
import type { Pose } from "./frames";

/** A frame and how long it stays; the last one stays until something else happens, unless `then` says where to go. */
export type Step = [frame: number, ms: number];
export interface Script { steps: Step[]; loop?: boolean; then?: Pose; still: number }

const MIN = 60_000;

/** Frame timings: lively, crisp, and calm enough to sit beside a terminal all day. */
export const scripts: Record<Pose, Script> = {
  // Alive rest: gentle breathing, natural blinks, glancing up at the terminal and around
  rest: {
    steps: [
      [0, 2200], [1, 1400], [0, 1200], [2, 60], [3, 120], [0, 2400],
      [4, 1100], [0, 1600], [1, 1300], [2, 60], [3, 110], [0, 140], [3, 110], [0, 2600],
      [5, 950], [6, 950], [0, 1800], [7, 1000], [0, 2000], [8, 450], [0, 1800],
    ],
    loop: true,
    still: 0,
  },

  // Casual stroll across the bar, look around, and stroll home
  stroll: {
    steps: [
      [0, 130], [1, 130], [2, 130], [3, 130], [4, 130], [5, 130],
      [6, 900], [7, 900], [8, 140], [9, 700],
      [10, 130], [11, 130], [12, 130], [13, 130], [14, 130], [15, 130],
    ],
    then: "rest",
    still: 0,
  },

  // Attentive while the user is typing at the prompt
  typing: {
    steps: [[0, 320], [1, 280], [0, 340], [3, 280], [4, 110], [0, 360]],
    loop: true,
    still: 0,
  },

  // Command running: typing on laptop with scrolling code lines & occasional glance up
  watching: {
    steps: [
      [0, 130], [1, 130], [2, 130], [3, 130],
      [0, 130], [1, 130], [2, 130], [3, 130],
      [4, 420], [5, 120],
    ],
    loop: true,
    still: 6,
  },

  // Long command (>10s): steaming mug, rhythmic foot tap, periodic sip & glance up
  waiting: {
    steps: [
      [0, 700], [1, 320], [2, 320], [1, 320], [2, 320],
      [3, 600], [4, 140], [0, 1800],
      [5, 420], [6, 520], [5, 240], [7, 900], [0, 2600],
    ],
    loop: true,
    still: 0,
  },

  // Quick pleased nod for fast successful commands
  nod: {
    steps: [[0, 100], [1, 180], [2, 260], [3, 650]],
    then: "rest",
    still: 2,
  },

  // Full celebration for longer successful commands
  happy: {
    steps: [[0, 90], [1, 140], [2, 160], [3, 130], [4, 180], [5, 900], [6, 130], [7, 2200]],
    then: "rest",
    still: 5,
  },

  // Quick "whoa / stopped" reaction on Ctrl-C
  interrupted: {
    steps: [[0, 240], [1, 320], [2, 260], [3, 600]],
    then: "rest",
    still: 1,
  },

  // Command failed: startled flinch, sweat drop, double head-scratch, worried look up, slump
  worried: {
    steps: [[0, 180], [1, 200], [2, 200], [3, 200], [4, 200], [5, 900], [6, 140], [7, 4200]],
    then: "rest",
    still: 7,
  },

  // Connecting over SSH: smooth walk to rack, plug in cable, cycling amber LEDs
  connecting: {
    steps: [
      [0, 110], [1, 110], [2, 110], [3, 110], [4, 110], [5, 110],
      [6, 300],
      ...Array.from({ length: 12 }, (): Step[] => [[7, 320], [8, 220], [9, 320]]).flat(),
      [7, 0],
    ],
    still: 7,
  },

  // Connected: teal LEDs cascade, proud hop, then walks smoothly home
  up: {
    steps: [[0, 220], [1, 260], [2, 1100], [3, 600], [4, 130], [5, 320]],
    then: "walkHome",
    still: 2,
  },

  // Smooth walk back left from the server rack
  walkHome: {
    steps: [[0, 110], [1, 110], [2, 110], [3, 110], [4, 110], [5, 110], [6, 200]],
    then: "rest",
    still: 6,
  },

  // SSH connection dropped or failed: red rack LED & spark, then walks home
  dropped: {
    steps: [[0, 260], [1, 360], [2, 700], [3, 1200]],
    then: "walkHome",
    still: 2,
  },

  // AI assistant / agent working: pulsing lightbulb & thoughtful eye movement
  thinking: {
    steps: [[0, 280], [1, 280], [2, 340], [3, 340], [4, 140], [5, 280]],
    loop: true,
    still: 2,
  },

  // Needs approval or password: urgent hop & waving amber sign
  needs: {
    steps: [[0, 180], [1, 180], [2, 180], [3, 180], [4, 140], [5, 2400]],
    loop: true,
    still: 0,
  },

  // Unlocking vault: turn key -> door clicks open with sparkle -> proud nod
  vault: {
    steps: [[0, 260], [1, 280], [2, 240], [3, 420], [4, 1100], [5, 700]],
    then: "rest",
    still: 4,
  },

  // Full-screen app (vim, less, top, htop): calm focus glasses, slow blink
  fullscreen: {
    steps: [[0, 3200], [1, 1800], [2, 130], [3, 2800]],
    loop: true,
    still: 0,
  },

  // Speaking a message: animated mouth & hand gesture
  talking: {
    steps: [[0, 140], [1, 160], [2, 140], [3, 160], [1, 150], [4, 320], [5, 0]],
    still: 0,
  },

  // Idle scenes
  game: {
    steps: [
      [0, 360], [1, 240], [2, 240], [3, 240], [1, 240], [2, 240],
      [4, 140], [5, 650], [0, 1400],
    ],
    loop: true,
    still: 0,
  },

  reading: {
    steps: [
      [0, 1600], [1, 1200], [2, 1200], [1, 1100], [2, 1100],
      [3, 220], [4, 220], [5, 180], [0, 1400],
    ],
    loop: true,
    still: 0,
  },

  watering: {
    steps: [[0, 500], [1, 420], [2, 460], [3, 460], [4, 1400], [5, 3200]],
    loop: true,
    still: 4,
  },

  music: {
    steps: [[0, 340], [1, 340], [2, 340], [3, 340], [4, 340]],
    loop: true,
    still: 0,
  },

  coffee: {
    steps: [[0, 1400], [1, 900], [2, 480], [3, 720], [4, 1600]],
    loop: true,
    still: 0,
  },

  stretching: {
    steps: [[0, 400], [1, 650], [2, 950], [3, 360], [4, 2400]],
    loop: true,
    still: 4,
  },

  // Deep idle: cozy breathing & floating Zs
  asleep: {
    steps: [[0, 1200], [1, 1100], [2, 1100], [3, 1000], [4, 1200], [5, 1000]],
    loop: true,
    still: 0,
  },

  // Waking up from sleep
  waking: {
    steps: [[0, 200], [1, 360], [2, 340], [3, 280], [4, 300]],
    then: "rest",
    still: 4,
  },

  // Hover: energetic wave with happy eyes & periodic blink
  hover: {
    steps: [[0, 100], [1, 150], [2, 150], [3, 150], [4, 150], [5, 1800], [6, 120], [7, 0]],
    still: 5,
  },

  walking: { steps: [[0, 110], [1, 110], [2, 110], [3, 110]], loop: true, still: 0 },
};

/** What is going on, as far as Reid is concerned. */
export interface World {
  needs: boolean; // an approval or a password prompt waits
  thinking: boolean; // an assistant or agent is working
  connecting: boolean;
  running: number; // ms the front tab's command has run; 0 when none
  full?: boolean; // a full-screen program (vim, less, top) is in front
  typing?: boolean; // user recently pressed a key at the prompt
  reacting?: Pose; // happy, nod, worried, interrupted, up, dropped, walkHome, waking, vault, stroll
  quiet: number; // ms without a key press or output
  idle: boolean; // idle scenes are on
  scene: Pose; // the idle scene that is due
}

export const scenes: Pose[] = ["game", "reading", "watering", "music", "coffee", "stretching"];

export function choose(w: World): Pose {
  if (w.needs) return "needs";
  if (w.reacting) return w.reacting;
  if (w.thinking) return "thinking";
  if (w.connecting) return "connecting";
  if (w.full) return "fullscreen";
  if (w.running > 10_000) return "waiting";
  if (w.running) return "watching";
  if (w.typing) return "typing";
  if (w.idle && w.quiet >= 15 * MIN) return "asleep";
  if (w.idle && w.quiet >= 2.5 * MIN) return w.scene;
  return "rest";
}

/** What Reid says when a command ends, if anything. */
export function remark(command: string, code: number, ms: number): { text: string; help?: boolean } | undefined {
  if (code === 0) return ms >= MIN ? { text: `that took ${took(ms)}` } : undefined;
  if (code === 130 || code < 0 || ms < 2000) return undefined; // stopped by you, or a quick typo
  const what = command.trim().split(/\s+/).find((w) => !/=/.test(w) && w !== "sudo") ?? "that";
  return { text: `${what} failed, want a hand?`, help: true };
}

export const took = (ms: number) => ms < MIN ? `${Math.round(ms / 1000)} s` : ms < 60 * MIN ? `${Math.round(ms / MIN)} min` : `${Math.floor(ms / (60 * MIN))} h ${Math.round((ms % (60 * MIN)) / MIN)} min`;
