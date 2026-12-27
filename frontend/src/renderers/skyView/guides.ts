import { azelToXYZ } from "../skyMath.ts";
import { createStaticGeometry } from "./buffers.ts";
import type REGL from "regl";
import type { Vector3 } from "../skyMath.ts";

const GUIDE_RADIUS = 1.002;

function scaleVector(vector: Vector3, radius: number) {
  return [vector[0] * radius, vector[1] * radius, vector[2] * radius];
}

/** Echantillonne un parallele du dome avec son opacite. */
function buildElevationRing(
  elevationDeg: number,
  radius = GUIDE_RADIUS,
  segments = 160,
  alpha = 0.12,
) {
  const values = [];
  for (let index = 0; index <= segments; index += 1) {
    const azimuth = (index / segments) * 360;
    const point = scaleVector(azelToXYZ(azimuth, elevationDeg), radius);
    values.push(point[0], point[1], point[2], alpha);
  }
  return new Float32Array(values);
}

/** Trace un meridien entre l'horizon et le zenith. */
function buildMeridian(azimuthDeg: number, radius = GUIDE_RADIUS, segments = 56, alpha = 0.1) {
  const values = [];
  for (let index = 0; index <= segments; index += 1) {
    const elevation = (index / segments) * 90;
    const point = scaleVector(azelToXYZ(azimuthDeg, elevation), radius);
    values.push(point[0], point[1], point[2], alpha);
  }
  return new Float32Array(values);
}

/** Alloue les reperes du ciel, legerement au-dessus de la sphere unitaire. */
export function createGuideGeometry(regl: REGL.Regl) {
  const guides = [
    createStaticGeometry(regl, buildElevationRing(0, GUIDE_RADIUS, 200, 0.18), 4, "line strip"),
    createStaticGeometry(regl, buildElevationRing(30, GUIDE_RADIUS, 160, 0.08), 4, "line strip"),
    createStaticGeometry(regl, buildElevationRing(60, GUIDE_RADIUS, 160, 0.08), 4, "line strip"),
    createStaticGeometry(regl, buildElevationRing(80, GUIDE_RADIUS, 160, 0.06), 4, "line strip"),
    createStaticGeometry(regl, buildMeridian(0, GUIDE_RADIUS, 64, 0.08), 4, "line strip"),
    createStaticGeometry(regl, buildMeridian(45, GUIDE_RADIUS, 64, 0.06), 4, "line strip"),
    createStaticGeometry(regl, buildMeridian(90, GUIDE_RADIUS, 64, 0.08), 4, "line strip"),
    createStaticGeometry(regl, buildMeridian(135, GUIDE_RADIUS, 64, 0.06), 4, "line strip"),
  ];

  return {
    lines: guides,
    destroy() {
      this.lines.forEach((guide) => guide.destroy());
    },
  };
}
