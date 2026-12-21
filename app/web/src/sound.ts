// Short, quiet tones for notifications. Created on first use; nothing plays unless asked.
let ctx: AudioContext | undefined;

function play(bad: boolean) {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    const tone = (freq: number, at: number, ms: number, gain: number) => {
      const osc = ctx!.createOscillator(), amp = ctx!.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      amp.gain.setValueAtTime(0.0001, now + at);
      amp.gain.exponentialRampToValueAtTime(gain, now + at + 0.012);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + at + ms / 1000);
      osc.connect(amp).connect(ctx!.destination);
      osc.start(now + at);
      osc.stop(now + at + ms / 1000 + 0.02);
    };
    if (bad) { tone(392, 0, 140, 0.045); tone(311.13, 0.13, 220, 0.04); }
    else { tone(523.25, 0, 110, 0.04); tone(783.99, 0.105, 190, 0.045); }
  } catch { /* no audio output: stay quiet */ }
}

export const chime = (bad = false) => play(bad);
