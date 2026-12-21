// What Reid does, decided from what the app already knows. Nothing here reads terminal output.
import type { Pose } from "./frames";

/** A frame and how long it stays; the last one stays until something else happens, unless `then` says where to go. */
export type Step = [frame: number, ms: number];
export interface Script { steps: Step[]; loop?: boolean; then?: Pose; still: number }

const MIN = 60_000;

/** Frame timings, from the design's frame sheets. */
export const scripts: Record<Pose, Script> = {
  rest: { steps: [[0, 0]], still: 0 },
  watching: { steps: [[0, 150], [1, 150], [2, 150]], loop: true, still: 3 }, // types while output arrives; see `typing`
  waiting: { steps: [[0, 400], [1, 400], [2, 400], [3, 400], [0, 18_400], [1, 400], [2, 400], [3, 400], [0, 18_400], [1, 400], [2, 400], [3, 400], [0, 0]], still: 0 },
  happy: { steps: [[0, 80], [1, 140], [2, 180], [3, 4000]], then: "rest", still: 3 },
  worried: { steps: [[0, 200], [1, 200], [2, 200], [3, 6000]], then: "rest", still: 3 },
  connecting: { steps: [[0, 120], [1, 120], [2, 120], [3, 1140], [4, 400], ...Array.from({ length: 10 }, (): Step[] => [[5, 400], [4, 400]]).flat(), [5, 0]], still: 5 },
  up: { steps: [[0, 3000], [1, 120], [0, 2880]], then: "rest", still: 0 },
  thinking: { steps: [...Array.from({ length: 7 }, (): Step[] => [[0, 300], [1, 300], [2, 300]]).flat(), [2, 0]], still: 2 },
  needs: { steps: [[0, 120], [1, 120], [2, 30_000], [1, 120], [2, 0]], still: 2 },
  vault: { steps: [[0, 300], [1, 300], [2, 2000]], then: "rest", still: 2 },
  talking: { steps: [[0, 150], [1, 150], [2, 150], [3, 150], [0, 0]], still: 0 },
  game: { steps: [[0, 600], [1, 600], [0, 600], [1, 600], [0, 600], [1, 600], [0, 0]], still: 0 },
  reading: { steps: [[0, 8000], [1, 300], [0, 8000], [1, 300], [0, 8000], [1, 300], [0, 8000], [1, 300], [0, 0]], still: 0 },
  watering: { steps: [[0, 300], [1, 900], [2, 0]], still: 2 },
  asleep: { steps: [[0, 1500], [1, 1500], [2, 3000]], loop: true, still: 0 },
  hover: { steps: [[0, 120], [1, 180], [2, 180], [3, 0]], still: 0 },
  walking: { steps: [[0, 120], [1, 120], [2, 120], [3, 120]], loop: true, still: 0 },
};

/** What is going on, as far as Reid is concerned. */
export interface World {
  needs: boolean; // an approval or a password prompt waits
  thinking: boolean; // an assistant or agent is working
  connecting: boolean;
  running: number; // ms the front tab's command has run; 0 when none
  reacting?: Pose; // happy, worried, up or vault, while it lasts
  quiet: number; // ms without a key press or output
  idle: boolean; // idle scenes are on
  scene: Pose; // the idle scene that is due
}

export const scenes: Pose[] = ["game", "reading", "watering"];

export function choose(w: World): Pose {
  if (w.needs) return "needs";
  if (w.reacting) return w.reacting;
  if (w.thinking) return "thinking";
  if (w.connecting) return "connecting";
  if (w.running > 10_000) return "waiting";
  if (w.running) return "watching";
  if (w.idle && w.quiet >= 15 * MIN) return "asleep";
  if (w.idle && w.quiet >= 3 * MIN) return w.scene;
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
