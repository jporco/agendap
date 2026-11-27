import { readPreference, writePreference } from "../preferences";

const KEY = "agenda-monitor-volume";

export const volumeSteps = ["low", "mid", "high", "off"] as const;
export type VolumeStep = (typeof volumeSteps)[number];
export type Cue = "late" | "travel" | "visit" | "paused" | "done";

export const volumeGain: Record<VolumeStep, number> = {
  low: 0.28,
  mid: 0.58,
  high: 1,
  off: 0,
};

const MASTER_GAIN = 0.72;

export const volumeLabel: Record<VolumeStep, string> = {
  low: "Volume baixo",
  mid: "Volume médio",
  high: "Volume alto",
  off: "Som desligado",
};

type Note = { freq: number; at: number; dur: number; type: OscillatorType; amp: number };

export function nextVolume(step: VolumeStep): VolumeStep {
  return volumeSteps[(volumeSteps.indexOf(step) + 1) % volumeSteps.length];
}

export function readVolume(): VolumeStep {
  const value = readPreference(KEY);
  return volumeSteps.includes(value as VolumeStep) ? (value as VolumeStep) : "mid";
}

export function cueNotes(kind: Cue): Note[] {
  if (kind === "late")
    return [
      { freq: 196, at: 0, dur: 0.12, type: "triangle", amp: 0.8 },
      { freq: 156, at: 0.14, dur: 0.16, type: "triangle", amp: 0.7 },
    ];
  if (kind === "travel")
    return [{ freq: 440, at: 0, dur: 0.16, type: "sine", amp: 0.45 }];
  if (kind === "visit")
    return [{ freq: 523, at: 0, dur: 0.14, type: "sine", amp: 0.4 }];
  if (kind === "paused")
    return [{ freq: 311, at: 0, dur: 0.12, type: "sine", amp: 0.28 }];
  return [
    { freq: 659, at: 0, dur: 0.09, type: "sine", amp: 0.45 },
    { freq: 880, at: 0.1, dur: 0.12, type: "sine", amp: 0.4 },
  ];
}

let level: VolumeStep = "mid";
let ctx: AudioContext | null = null;

export function bindVolume(step: VolumeStep) {
  level = step;
}

export function applyVolume(step: VolumeStep) {
  level = step;
  writePreference(KEY, step);
  resumeAudio();
}

export function resumeAudio() {
  const Ctx = window.AudioContext;
  if (!Ctx) return;
  if (!ctx) ctx = new Ctx();
  if (ctx.state === "suspended") void ctx.resume();
}

export function playCue(kind: Cue) {
  if (volumeGain[level] <= 0 || !ctx || ctx.state !== "running") return;
  const master = ctx.createGain();
  master.gain.value = volumeGain[level] * MASTER_GAIN;
  master.connect(ctx.destination);
  const start = ctx.currentTime;
  for (const note of cueNotes(kind)) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = note.type;
    osc.frequency.value = note.freq;
    const at = start + note.at;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(note.amp, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + note.dur);
    osc.connect(gain);
    gain.connect(master);
    osc.start(at);
    osc.stop(at + note.dur + 0.03);
  }
}
