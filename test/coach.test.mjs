// What the ski jump tells a player, and when. esbuild compiles the TypeScript so Node can import it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { build } from "esbuild";

const dir = mkdtempSync(join(tmpdir(), "coach-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const outfile = join(dir, "coach.mjs");
await build({ entryPoints: ["games/christmas-2026/src/coach.ts"], outfile, bundle: true, format: "esm", platform: "neutral", logLevel: "warning" });
const { coachLine, deviceOf, GRADE_FOR, learnedFrom, LET_GO, SAY, windLabel } = await import("file://" + outfile);

const rules = join(dir, "rules.mjs");
await build({ entryPoints: ["games/christmas-2026/rules/index.ts"], outfile: rules, bundle: true, format: "esm", platform: "neutral", logLevel: "warning" });
const { newJump, step } = await import("file://" + rules);

const DT = 1 / 120;

/** A jump just off the lip (a late take-off), not holding. */
function inFlight() {
  const j = newJump();
  step(j, { pressed: true, held: false }, DT);
  while (j.phase !== "flight") step(j, { pressed: false, held: false }, DT);
  return j;
}

/** Steps on while `held`, until `until(j)` or the jump leaves the air. */
function fly(j, held, until) {
  while (j.phase === "flight" && !until(j)) step(j, { pressed: false, held }, DT);
  return j;
}

const media = (coarse) => (query) => ({ matches: query === "(pointer: coarse)" && coarse });

test("a finger is a touch device; a mouse, or no way to tell, is a computer", () => {
  assert.equal(deviceOf(media(true)), "touch");
  assert.equal(deviceOf(media(false)), "mouse");
  assert.equal(deviceOf(undefined), "mouse");
});

test("a computer is told about the mouse and the space bar by name, a phone about tapping", () => {
  for (const line of [SAY.mouse.push, SAY.mouse.again, SAY.mouse.pushOff, SAY.mouse.atLip]) {
    assert.match(line, /click/i);
    assert.match(line, /space bar/);
  }
  assert.match(SAY.mouse.hold, /mouse button or space bar/);
  assert.match(SAY.mouse.holdNow, /mouse button or space bar/);
  assert.match(SAY.mouse.start, /^Click/);
  for (const line of Object.values(SAY.touch)) assert.doesNotMatch(line, /space|click|mouse/i);
  assert.match(SAY.touch.pushOff, /^Tap/);
  assert.match(SAY.touch.holdNow, /^HOLD/);
});

test("the take-off grade gets its moment before HOLD is asked for", () => {
  const j = inFlight();
  assert.equal(coachLine(j, "touch", false), null);
  fly(j, false, (j) => j.time - j.takeoffTime >= GRADE_FOR - 2 * DT);
  assert.equal(coachLine(j, "touch", false), null, "not yet");
  fly(j, false, (j) => j.time - j.takeoffTime >= GRADE_FOR);
  assert.equal(coachLine(j, "touch", false), SAY.touch.holdNow, "then straight away");
});

test("a new player who isn't holding is told to, then not once they do", () => {
  const j = fly(inFlight(), false, (j) => j.time - j.takeoffTime > 0.5);
  assert.equal(j.phase, "flight");
  assert.equal(coachLine(j, "touch", false), SAY.touch.holdNow);
  assert.equal(coachLine(j, "mouse", false), SAY.mouse.holdNow);

  step(j, { pressed: false, held: true }, DT);
  assert.equal(coachLine(j, "touch", false), null, "holding high in the air: nothing to say");
});

test("letting go mid-air on purpose doesn't bring HOLD back", () => {
  const j = fly(inFlight(), true, (j) => j.time - j.takeoffTime > 0.5);
  step(j, { pressed: false, held: false }, DT);
  assert.equal(j.phase, "flight");
  assert.equal(coachLine(j, "touch", false), null);
});

test("still holding as the ground comes up: LET GO, in time to do it", () => {
  const j = fly(inFlight(), true, (j) => coachLine(j, "touch", false) === LET_GO);
  assert.equal(j.phase, "flight", "warned before touchdown");
  const warnedAt = j.time;
  fly(j, true, () => false);
  const lead = j.landedTime - warnedAt;
  assert.ok(lead > 0.3 && lead < 1, `warned ${lead.toFixed(2)} s before landing`);
});

test("not warned while not holding, even near the ground", () => {
  const j = fly(inFlight(), true, (j) => coachLine(j, "touch", false) === LET_GO);
  step(j, { pressed: false, held: false }, DT);
  assert.equal(coachLine(j, "touch", false), null);
});

test("a player who has landed cleanly is left alone", () => {
  const waiting = fly(inFlight(), false, (j) => j.time - j.takeoffTime > 0.5);
  assert.equal(coachLine(waiting, "touch", true), null);
  const low = fly(inFlight(), true, (j) => coachLine(j, "touch", false) === LET_GO);
  assert.equal(coachLine(low, "touch", true), null);
});

/** Plays the rest of the jump out from the air. */
const finish = (j, held) => {
  fly(j, held(j), () => false);
  while (j.phase !== "done") step(j, { pressed: false, held: false }, DT);
  return j;
};

test("only a glide that lands cleanly ends the coaching", () => {
  const glided = fly(inFlight(), true, (j) => coachLine(j, "touch", false) === LET_GO);
  assert.equal(learnedFrom(finish(glided, () => false)), true, "held, let go when told, landed");

  const crashed = fly(inFlight(), true, (j) => coachLine(j, "touch", false) === LET_GO);
  assert.equal(learnedFrom(finish(crashed, () => true)), false, "held into the ground");

  assert.equal(learnedFrom(finish(inFlight(), () => false)), false, "never held: landed, but hasn't learned to glide");
});

test("nothing to coach outside the flight", () => {
  const j = newJump();
  assert.equal(coachLine(j, "touch", false), null);
  step(j, { pressed: true, held: false }, DT);
  assert.equal(coachLine(j, "touch", false), null);
});

test("the wind reads as a headwind, a tailwind or calm, in m/s", () => {
  assert.deepEqual(windLabel(2.43), { text: "🌬 2.4 m/s headwind", kind: "head" });
  assert.deepEqual(windLabel(-1.06), { text: "🌬 1.1 m/s tailwind", kind: "tail" });
  assert.deepEqual(windLabel(0.04), { text: "🌬 calm", kind: "calm" });
  assert.deepEqual(windLabel(-0.04), { text: "🌬 calm", kind: "calm" });
  assert.deepEqual(windLabel(0), { text: "🌬 calm", kind: "calm" });
  assert.deepEqual(windLabel(4), { text: "🌬 4.0 m/s headwind", kind: "head" });
});
