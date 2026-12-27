import assert from "node:assert/strict";
import test from "node:test";
import { azelToXYZ, xyzToAzEl, buildFovBoundaryVectors, dotVec3 } from "./renderers/skyMath.ts";
import {
  createSatelliteClock,
  sampleTrack,
  satelliteAppearance,
} from "./renderers/satelliteAnimation.ts";

const point = (t, az, el = 50, quality = 1) => ({
  t,
  vector: azelToXYZ(az, el),
  quality,
  rawQuality: quality,
});

test("SLERP crosses north by the short arc and stays normalized", () => {
  const track = [point(10, 350), point(11, 10)];
  const sample = sampleTrack(track, 10.5);
  const az = xyzToAzEl(sample.vector).azimuth;
  assert.ok(Math.min(az, 360 - az) < 1e-10);
  assert.ok(Math.abs(Math.hypot(...sample.vector) - 1) < 1e-12);
});

test("last interval and exact exit work, expired tracks never carry over", () => {
  const track = [point(10, 0), point(11, 1), point(12, 2)];
  assert.deepEqual(sampleTrack(track, 12).vector, track[2].vector);
  assert.equal(sampleTrack(track, 12.001), null);
  assert.equal(sampleTrack(track, 9.999), null);
  assert.ok(xyzToAzEl(sampleTrack(track, 11.5).vector).azimuth > 1);
});

test("zero duration and missing propagation samples are rejected", () => {
  assert.equal(sampleTrack([point(10, 0), point(11, 1)], NaN), null);
  assert.equal(sampleTrack([point(10, 0), point(10, 1)], 10), null);
  assert.equal(sampleTrack([point(10, 0), point(13, 1)], 11), null);
});

test("quality is interpolated continuously", () => {
  assert.equal(sampleTrack([point(10, 0, 50, 0), point(11, 1)], 10.5).quality, 0.5);
});

test("tilted cone uses the same East Up North frame", () => {
  assert.deepEqual(azelToXYZ(0, 0), [0, 0, 1]);
  assert.ok(Math.abs(azelToXYZ(90, 0)[0] - 1) < 1e-12);
  const axis = azelToXYZ(353, 69);
  for (const vector of buildFovBoundaryVectors(axis, 55)) {
    assert.ok(Math.abs(dotVec3(axis, vector) - Math.cos((55 * Math.PI) / 180)) < 1e-12);
  }
});

test("clock corrections are continuous and ignore old snapshots", () => {
  let tick = 0;
  const clock = createSatelliteClock(() => tick);
  const epoch = Date.parse("2026-04-09T12:00:00Z");
  clock.observe(new Date(epoch).toISOString());
  assert.equal(clock.now(), epoch);
  tick = 100;
  clock.observe(new Date(epoch + 1000).toISOString());
  assert.equal(clock.now(), epoch + 102);
  clock.observe(new Date(epoch - 1000).toISOString());
  tick = 200;
  assert.equal(clock.now(), epoch + 204);
});

test("satellites fade before exit and stay invisible outside the cone", () => {
  const segment = { tEntryMs: 10000, tExitMs: 20000, firstSeenSeconds: 10 };
  const axis = azelToXYZ(0, 90);
  const cosHalf = Math.cos((55 * Math.PI) / 180);
  const sample = point(15, 0, 90);
  const opacity = (t) => satelliteAppearance(segment, sample, t, axis, cosHalf).opacity;
  assert.equal(opacity(10), 0);
  assert.equal(opacity(15), 1);
  assert.ok(opacity(19) > opacity(19.9));
  assert.equal(opacity(20), 0);
  assert.equal(opacity(21), 0);
  assert.equal(satelliteAppearance(segment, point(15, 0, 34), 15, axis, cosHalf).opacity, 0);
  const edge = satelliteAppearance(segment, point(15, 0, 35.01), 15, axis, cosHalf);
  assert.ok(edge.opacity > 0 && edge.opacity < 0.001);
});
