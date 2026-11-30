// What to tell the player, in words for the device in their hand, and when.
// New players get a nudge to hold in flight and a warning to let go before
// touchdown, until their first clean landing.

import { PHYSICS, step, type Jump } from "../rules";

export type Device = "touch" | "mouse";

/** A finger as the main pointer means a phone or tablet; anything else, or no way to tell, a computer. */
export function deviceOf(matchMedia?: (query: string) => { matches: boolean }): Device {
  return matchMedia?.("(pointer: coarse)").matches ? "touch" : "mouse";
}

export const SAY: Record<Device, Record<"push" | "again" | "hold" | "start" | "retry" | "pushOff" | "atLip" | "holdNow", string>> = {
  touch: {
    push: "Tap",
    again: "Tap again",
    hold: "Hold",
    start: "Tap to start",
    retry: "Couldn't load. Tap to try again",
    pushOff: "Tap to push off",
    atLip: "Tap at the lip!",
    holdNow: "HOLD to glide!",
  },
  mouse: {
    push: "Click or press the space bar",
    again: "Click or press the space bar again",
    hold: "Hold the mouse button or space bar",
    start: "Click to start",
    retry: "Couldn't load. Click to try again",
    pushOff: "Click or press the space bar to push off",
    atLip: "Click or press the space bar at the lip!",
    holdNow: "HOLD the mouse button or space bar!",
  },
};

export const LET_GO = "LET GO!";

/** Flight time the take-off grade has to itself first: a second of real time, in slow motion. */
export const GRADE_FOR = 1 * PHYSICS.slowmoScale;
/** Warn this many simulation seconds before a held glide would touch down. */
const LET_GO_LEAD = 0.6;
const DT = 1 / 120;

/** Whether, still holding, this jump would touch down within `seconds`. */
function landsWithin(j: Jump, seconds: number): boolean {
  const ahead = { ...j };
  for (let t = 0; t < seconds && ahead.phase === "flight"; t += DT) step(ahead, { pressed: false, held: true }, DT);
  return ahead.phase !== "flight";
}

/** Whether this finished jump shows the player has it: glided, then landed cleanly. */
export const learnedFrom = (j: Jump): boolean => !j.crashed && j.bestGlide > 0;

/** The coaching line for this moment of the jump, or null for none. */
export function coachLine(j: Jump, device: Device, trained: boolean): string | null {
  if (trained || j.phase !== "flight") return null;
  if (j.holding) return landsWithin(j, LET_GO_LEAD) ? LET_GO : null;
  // Once they've held, letting go is their choice: don't ask again.
  if (j.bestGlide > 0 || j.time - j.takeoffTime < GRADE_FOR) return null;
  return SAY[device].holdNow;
}

export type WindKind = "head" | "tail" | "calm";

/** The wind as the corner display shows it. Headwind is positive. */
export function windLabel(mps: number): { text: string; kind: WindKind } {
  const speed = Math.abs(mps).toFixed(1);
  if (speed === "0.0") return { text: "🌬 calm", kind: "calm" };
  return mps > 0 ? { text: `🌬 ${speed} m/s headwind`, kind: "head" } : { text: `🌬 ${speed} m/s tailwind`, kind: "tail" };
}
