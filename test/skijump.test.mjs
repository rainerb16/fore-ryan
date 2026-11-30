// The Christmas ski jump's simulation and the rules the server judges it by.
// esbuild compiles the TypeScript to a temp bundle so Node can import it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { build } from "esbuild";

const dir = mkdtempSync(join(tmpdir(), "skijump-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const outfile = join(dir, "rules.mjs");
await build({
  entryPoints: ["games/christmas-2026/rules/index.ts"],
  outfile,
  bundle: true,
  format: "esm",
  platform: "neutral",
  logLevel: "warning",
});
const R = await import("file://" + outfile);

/** Hold through the flight until `releaseBefore` seconds before a held jump would land. */
function jump(tapBefore, releaseBefore) {
  if (releaseBefore === null) return R.simulate(tapBefore, () => false);
  const landsAt = R.simulate(tapBefore, () => true).landedTime;
  return R.simulate(tapBefore, (j) => j.time < landsAt - releaseBefore);
}

/** Wall-clock length of a run, slow motion included. */
function realSeconds(tapBefore, releaseBefore) {
  const landsAt = R.simulate(tapBefore, () => true).landedTime;
  const j = R.newJump();
  const dt = 1 / 120;
  R.step(j, { pressed: true, held: true }, dt);
  let wall = 0;
  let tapped = false;
  while (j.phase !== "done") {
    let pressed = false;
    if (j.phase === "inrun" && !tapped && (R.INRUN_LENGTH - j.s) / Math.max(j.speed, 0.01) <= tapBefore) {
      pressed = tapped = true;
    }
    wall += dt / R.timeScale(j);
    R.step(j, { pressed, held: j.phase === "flight" && j.time < landsAt - releaseBefore }, dt);
  }
  return wall;
}

// --- take-off ---------------------------------------------------------------

test("tapping right at the lip is a perfect take-off", () => {
  assert.equal(jump(0.02, 0.3).quality, "perfect");
});

test("tapping a little early is a good take-off", () => {
  assert.equal(jump(0.25, 0.3).quality, "good");
});

test("never tapping is a late take-off", () => {
  assert.equal(jump(null, 0.3).quality, "late");
});

test("a tap long before the lip is ignored, not counted as a take-off", () => {
  assert.equal(jump(2, 0.3).quality, "late");
});

test("better timing goes farther", () => {
  const perfect = jump(0.02, 0.3).distance;
  const good = jump(0.25, 0.3).distance;
  const late = jump(null, 0.3).distance;
  assert.ok(perfect > good && good > late, `${perfect} > ${good} > ${late}`);
});

test("a tap nearer the lip pops harder, even inside the perfect window", () => {
  const close = jump(0.02, 0.3);
  const edge = jump(0.06, 0.3);
  assert.equal(close.quality, "perfect");
  assert.equal(edge.quality, "perfect");
  assert.ok(close.distance > edge.distance + 1, `${close.distance} vs ${edge.distance}`);
});

// --- wind -------------------------------------------------------------------

const steady = (base) => ({ base, gust: 0, phase: 0 });

/** The farthest clean landing for this tap and wind, trying every release. */
function bestClean(tapBefore, wind, tapAfterLip = false) {
  let far = 0;
  for (let hold = 0; hold < 6; hold += 0.02) {
    const j = R.simulate(tapBefore, (j) => j.time - j.takeoffTime < hold, tapAfterLip, wind);
    if (!j.crashed) far = Math.max(far, j.distance);
  }
  return far;
}

test("a headwind carries a jump farther and a tailwind cuts it short", () => {
  const calm = bestClean(0.02, R.CALM);
  const head = bestClean(0.02, steady(R.MAX_WIND));
  const tail = bestClean(0.02, steady(-R.MAX_WIND));
  // A few metres either way: enough to matter, not enough to beat timing.
  assert.ok(head - calm > 3 && head - calm < 7, `headwind ${head} vs calm ${calm}`);
  assert.ok(calm - tail > 3 && calm - tail < 9, `tailwind ${tail} vs calm ${calm}`);
});

test("gusts change the wind during a jump, the same way every time", () => {
  const wind = { base: 1, gust: 1.5, phase: 2 };
  const seen = [0, 1, 2, 3, 4, 5].map((t) => R.windAt(wind, t));
  assert.ok(Math.max(...seen) - Math.min(...seen) > 0.5, seen.join(", "));
  const a = R.simulate(0.03, (j) => j.time - j.takeoffTime < 3, false, wind);
  const b = R.simulate(0.03, (j) => j.time - j.takeoffTime < 3, false, wind);
  assert.equal(a.distance, b.distance);
});

test("a random wind never blows harder than the strongest wind", () => {
  let n = 0;
  const rand = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
  for (const r of [() => 0, () => 0.999999, rand]) {
    for (let i = 0; i < 200; i++) {
      const wind = R.randomWind(r);
      for (let t = 0; t < 40; t += 0.25) {
        assert.ok(Math.abs(R.windAt(wind, t)) <= R.MAX_WIND + 1e-9, `${JSON.stringify(wind)} at ${t}`);
      }
    }
  }
});

test("no tap timing and no wind goes past what the server allows", () => {
  for (const wind of [steady(R.MAX_WIND), steady(-R.MAX_WIND), R.CALM, { base: 2, gust: 1.5, phase: 1 }]) {
    for (let tap = 0.005; tap <= 0.07; tap += 0.005) {
      const j = R.simulate(tap, () => true, false, wind);
      assert.ok(j.distance <= R.LONGEST.perfect, `tap ${tap}: ${j.distance} > ${R.LONGEST.perfect}`);
    }
  }
});

test("a perfect jump in the strongest headwind is accepted, not flagged", () => {
  const wind = steady(R.MAX_WIND);
  const landsAt = R.simulate(R.TAP_AT_LIP, () => true, false, wind).landedTime;
  const j = R.simulate(R.TAP_AT_LIP, (j) => j.time < landsAt - 0.05, false, wind);
  assert.equal(j.crashed, false);
  const v = R.judgeJump(R.detailsOf(j));
  assert.equal(v.ok, true);
  assert.equal(v.flagged, false, v.reasons?.join("; "));
});

test("a late take-off never reaches the gold line, in any wind", () => {
  let n = 7;
  const rand = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
  const winds = [steady(R.MAX_WIND), ...Array.from({ length: 8 }, () => R.randomWind(rand))];
  for (const wind of winds) {
    for (const tapAfterLip of [true, false]) {
      const far = bestClean(null, wind, tapAfterLip);
      assert.ok(far < R.CHRISTMAS_LINE_M, `${JSON.stringify(wind)}: ${far} m`);
    }
  }
});

test("the quickest real run is never flagged as too quick, in any wind", () => {
  for (const wind of [steady(R.MAX_WIND), R.CALM, steady(-R.MAX_WIND)]) {
    const j = R.simulate(null, () => false, false, wind);
    assert.ok(j.time * 1000 >= R.SHORTEST_RUN_MS, `${JSON.stringify(wind)}: ${j.time * 1000} ms`);
  }
});

test("the wind only acts in the air: every wind reaches the lip at the same speed", () => {
  const atLip = (wind) => {
    const j = R.newJump(wind);
    R.step(j, { pressed: true, held: false }, 1 / 120);
    while (j.phase === "inrun") R.step(j, { pressed: false, held: false }, 1 / 120);
    return Math.hypot(j.vx, j.vy);
  };
  assert.equal(atLip(steady(R.MAX_WIND)), atLip(R.CALM));
  assert.equal(atLip(steady(-R.MAX_WIND)), atLip(R.CALM));
});

test("random winds blow both ways, some head and some tail", () => {
  assert.ok(R.randomWind(() => 0).base < -1);
  assert.ok(R.randomWind(() => 0.999).base > 1);
});

test("a good take-off can never go as far as the best perfect one", () => {
  assert.ok(R.LONGEST.good < R.LONGEST.perfect);
  assert.ok(R.LONGEST.late < R.LONGEST.good);
});

test("a jump reports the average wind it flew through, headwind positive", () => {
  assert.equal(R.detailsOf(jump(0.02, 0.3)).wind_mps, 0);
  const j = R.simulate(0.02, (j) => j.time - j.takeoffTime < 2, false, steady(2.5));
  assert.equal(R.detailsOf(j).wind_mps, 2.5);
  const t = R.simulate(0.02, (j) => j.time - j.takeoffTime < 2, false, steady(-1.2));
  assert.equal(R.detailsOf(t).wind_mps, -1.2);
});

// --- flight and landing -----------------------------------------------------

test("holding through touchdown is a crash", () => {
  const j = R.simulate(0.02, () => true);
  assert.equal(j.crashed, true);
});

test("letting go before touchdown lands cleanly", () => {
  assert.equal(jump(0.02, 0.2).crashed, false);
});

test("gliding goes farther than never leaning forward", () => {
  assert.ok(jump(0.02, 0.3).distance > jump(0.02, null).distance + 20);
});

test("every jump lands between 0 and 250 m", () => {
  for (const tap of [null, 0.02, 0.1, 0.3]) {
    for (const release of [null, 0, 0.3, 1, 3]) {
      const d = jump(tap, release).distance;
      assert.ok(d >= 0 && d <= R.MAX_DISTANCE_M, `tap ${tap}, release ${release}: ${d} m`);
    }
  }
});

test("a great jump lands in a believable range", () => {
  const d = jump(0.02, 0.3).distance;
  assert.ok(d > 120 && d < 170, `${d} m`);
});

test("the Christmas line takes a timed take-off and a long glide", () => {
  const best = (tap) => {
    let far = 0;
    for (let hold = 0; hold < 6; hold += 0.05) {
      const j = R.simulate(tap, (j) => j.time - j.takeoffTime < hold);
      if (!j.crashed) far = Math.max(far, j.distance);
    }
    return far;
  };
  assert.ok(best(0.02) > R.CHRISTMAS_LINE_M, "a perfect take-off can reach it");
  assert.ok(best(0.2) > R.CHRISTMAS_LINE_M, "so can a good one");
  assert.ok(best(null) < R.CHRISTMAS_LINE_M, "a late take-off never can");
  // Not even with the tap just after the lip that still gives a pop.
  let lateFar = 0;
  for (let hold = 0; hold < 6; hold += 0.05) {
    const j = R.simulate(null, (j) => j.time - j.takeoffTime < hold, true);
    if (!j.crashed) lateFar = Math.max(lateFar, j.distance);
  }
  assert.ok(lateFar < R.CHRISTMAS_LINE_M, "not even with a tap just after the lip");
  assert.ok(R.simulate(0.02, () => false).distance < R.CHRISTMAS_LINE_M, "nor a perfect one without gliding");
});

test("the same inputs always give the same jump", () => {
  assert.equal(jump(0.05, 0.4).distance, jump(0.05, 0.4).distance);
});

test("a run takes 18 to 30 seconds from push-off to the result", () => {
  for (const [tap, release] of [[0.02, 0.3], [null, 0.3], [0.2, 1.5]]) {
    const s = realSeconds(tap ?? -1, release);
    assert.ok(s >= 18 && s <= 30, `tap ${tap}, release ${release}: ${s.toFixed(1)} s`);
  }
});

// --- what the server accepts ------------------------------------------------

const honest = () => R.detailsOf(jump(0.02, 0.3));

test("an honest jump is accepted, unflagged, at its distance in centimetres", () => {
  const details = honest();
  const v = R.judgeJump(details);
  assert.equal(v.ok, true);
  assert.equal(v.flagged, false, v.reasons?.join("; "));
  assert.equal(v.points, Math.round(details.distance_m * 100));
});

test("a late take-off saved by a tap just after the lip is accepted, not flagged", () => {
  // The case a player hits all the time: misses the lip, taps a moment later, glides.
  let far = null;
  for (let hold = 0; hold < 6; hold += 0.05) {
    const j = R.simulate(null, (j) => j.time - j.takeoffTime < hold, true);
    if (!j.crashed && (!far || j.distance > far.distance)) far = j;
  }
  assert.equal(far.quality, "late");
  assert.ok(far.distance > 115, `a tapped late take-off glides well past an untapped one (${far.distance.toFixed(1)} m)`);
  const verdict = R.judgeJump(R.detailsOf(far));
  assert.equal(verdict.ok, true);
  assert.equal(verdict.flagged, false, verdict.reasons?.join("; "));
});

test("a crashed jump is refused", () => {
  assert.equal(R.judgeJump({ ...honest(), crashed: true }).ok, false);
});

test("malformed details are refused", () => {
  for (const bad of [null, {}, { ...honest(), distance_m: "far" }, { ...honest(), takeoff_quality: "epic" }]) {
    assert.equal(R.judgeJump(bad).ok, false, JSON.stringify(bad));
  }
});

test("a jump past what its take-off allows is kept but flagged", () => {
  const v = R.judgeJump({ ...honest(), takeoff_quality: "late", distance_m: 160 });
  assert.equal(v.ok, true);
  assert.equal(v.flagged, true);
});

test("a distance outside 0–250 m is flagged and capped", () => {
  const v = R.judgeJump({ ...honest(), distance_m: 900 });
  assert.equal(v.flagged, true);
  assert.equal(v.points, 25000);
});

test("a jump without a wind, from a page loaded before there was wind, is still accepted", () => {
  const { wind_mps, ...old } = honest();
  const v = R.judgeJump(old);
  assert.equal(v.ok, true);
  assert.equal(v.flagged, false, v.reasons?.join("; "));
});

test("a wind that is not a number is refused, and one stronger than any wind is flagged", () => {
  assert.equal(R.judgeJump({ ...honest(), wind_mps: "breezy" }).ok, false);
  const v = R.judgeJump({ ...honest(), wind_mps: 30 });
  assert.equal(v.ok, true);
  assert.equal(v.flagged, true);
  for (const wind_mps of [R.MAX_WIND, -R.MAX_WIND]) {
    assert.equal(R.judgeJump({ ...honest(), wind_mps }).flagged, false, `${wind_mps} m/s is a real wind`);
  }
});

test("a run quicker than the hill allows is flagged", () => {
  assert.equal(R.judgeJump({ ...honest(), duration_ms: 3000 }).flagged, true);
});
