import { clamp, dotVec3, slerp } from "./skyMath.js";

function smoothFade(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

export function satelliteAppearance(segment, sample, nowSeconds, dishVector, cosHalf) {
  const alignment = dotVec3(sample.vector, dishVector);
  const quality = clamp((alignment - cosHalf) / (1 - cosHalf), 0, 1);
  if (alignment <= cosHalf || sample.vector[1] <= 0) return { quality, opacity: 0 };
  const entry = segment.tEntryMs / 1000;
  const exit = segment.tExitMs / 1000;
  // Fade entirely INSIDE the cone. Never hold or extrapolate an expired track.
  const opacity =
    smoothFade(quality / 0.065) *
    smoothFade((nowSeconds - entry) / 1.5) *
    smoothFade((exit - nowSeconds) / 1.5) *
    smoothFade((nowSeconds - segment.firstSeenSeconds) / 0.6);
  return { quality, opacity };
}

// Advance on the monotonic browser clock; gently correct transport jitter without
// ever stepping backwards. Snapshot creation time is not the propagation epoch.
export function createSatelliteClock(monotonicNow = () => performance.now()) {
  let time = null;
  let lastTick = monotonicNow();
  let targetOffset = null;
  let lastSnapshot = -Infinity;
  return {
    observe(timestamp) {
      const serverTime = Date.parse(timestamp);
      if (!Number.isFinite(serverTime) || serverTime <= lastSnapshot) return;
      lastSnapshot = serverTime;
      const tick = monotonicNow();
      const offset = serverTime - tick;
      // The least delayed delivery is our best one-way clock estimate.
      targetOffset = Math.max(targetOffset ?? offset, offset);
      if (time === null) {
        time = serverTime;
        lastTick = tick;
      }
    },
    now() {
      const tick = monotonicNow();
      if (time === null) return Date.now();
      const elapsed = Math.max(0, tick - lastTick);
      const predicted = time + elapsed;
      time = predicted + clamp(tick + targetOffset - predicted, -elapsed * 0.02, elapsed * 0.02);
      lastTick = tick;
      return time;
    },
  };
}

export function sampleTrack(track, nowSeconds) {
  if (!Number.isFinite(nowSeconds)) return null;
  if (track.length < 2 || nowSeconds < track[0].t || nowSeconds > track.at(-1).t) return null;
  let low = 0;
  let high = track.length - 2;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (track[mid].t <= nowSeconds) low = mid;
    else high = mid - 1;
  }
  const start = track[low];
  const end = track[low + 1];
  const dt = end.t - start.t;
  if (!Number.isFinite(dt) || dt <= 0 || dt > 2.000001) return null;
  const alpha = clamp((nowSeconds - start.t) / dt, 0, 1);
  return {
    vector: slerp(start.vector, end.vector, alpha),
    quality: clamp(start.quality + alpha * (end.quality - start.quality), 0, 1),
    rawQuality: start.rawQuality + alpha * (end.rawQuality - start.rawQuality),
  };
}
