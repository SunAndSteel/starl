import { clamp, dotVec3, slerp } from "./skyMath.ts";
import type { Vector3 } from "./skyMath.ts";

/** Echantillon de trajectoire horodate en secondes UTC. */
export type TrackPoint = { 
  t: number; 
  vector: Vector3; 
  quality: number; 
  rawQuality: number 
};

type SegmentTiming = { 
  tEntryMs: number; 
  tExitMs: number; 
  firstSeenSeconds: number 
};

/** Pour éviter que ça saute brutalement */
function smoothFade(value: number) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

/** Calcule qualité et opacité */
export function satelliteAppearance(
  segment: SegmentTiming,
  sample: { vector: Vector3 },
  nowSeconds: number,
  dishVector: Vector3,
  cosHalf: number,
) {
  const alignment = dotVec3(sample.vector, dishVector);
  const quality = clamp((alignment - cosHalf) / (1 - cosHalf), 0, 1);
  if (alignment <= cosHalf || sample.vector[1] <= 0) {
    return { quality, opacity: 0 };
  }

  const entry = segment.tEntryMs / 1000;
  const exit = segment.tExitMs / 1000;
  const opacity =
    smoothFade(quality / 0.065) *
    smoothFade((nowSeconds - entry) / 1.5) *
    smoothFade((exit - nowSeconds) / 1.5) *
    smoothFade((nowSeconds - segment.firstSeenSeconds) / 0.6);
  return { quality, opacity };
}

/** Corrige l'horloge monotone avec le temps serveur */
export function createSatelliteClock(monotonicNow = () => performance.now()) {
  let time: number | null = null;
  let lastTick = monotonicNow();
  let targetOffset: number | null = null;
  let lastSnapshot = -Infinity;
  return {
    observe(timestamp: string | undefined) {
      if (timestamp === undefined) { 
        return; 
      }
      
      const serverTime = Date.parse(timestamp);
      if (!Number.isFinite(serverTime) || serverTime <= lastSnapshot) { 
        return;
      }

      lastSnapshot = serverTime;
      const tick = monotonicNow();
      const offset = serverTime - tick;
      targetOffset = Math.max(targetOffset ?? offset, offset);
      if (time === null) {
        time = serverTime;
        lastTick = tick;
      }
    },
    now() {
      const tick = monotonicNow();
      if (time === null) {
        return Date.now();
      }

      const elapsed = Math.max(0, tick - lastTick);
      const predicted = time + elapsed;
      time =
        predicted + clamp(tick + (targetOffset ?? 0) - predicted, -elapsed * 0.02, elapsed * 0.02);
      lastTick = tick;
      return time;
    },
  };
}

/** Recherche les échantillons encadrants et applique SLERP sans extrapolation. */
export function sampleTrack(track: ReadonlyArray<TrackPoint>, nowSeconds: number) {
  if (!Number.isFinite(nowSeconds)) { 
    return null;
  }

  if (track.length < 2 || nowSeconds < track[0].t || nowSeconds > track[track.length - 1].t) {
    return null;
  }
  
  let low = 0;
  let high = track.length - 2;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (track[mid].t <= nowSeconds) {
       low = mid;
    } 
    else {
      high = mid - 1;
    }
  }
  
  const start = track[low];
  const end = track[low + 1];
  const dt = end.t - start.t;
  if (!Number.isFinite(dt) || dt <= 0 || dt > 2.000001) {
    return null;
  }
  
  const alpha = clamp((nowSeconds - start.t) / dt, 0, 1);
  return {
    vector: slerp(start.vector, end.vector, alpha),
    quality: clamp(start.quality + alpha * (end.quality - start.quality), 0, 1),
    rawQuality: start.rawQuality + alpha * (end.rawQuality - start.rawQuality),
  };
}
