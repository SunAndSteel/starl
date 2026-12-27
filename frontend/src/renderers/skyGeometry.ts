import { azelToXYZ, clamp, crossVec3, gridCellToAzEl, normalizeVec3 } from "./skyMath.ts";
import type { Projection, Vector3 } from "./skyMath.ts";
import type { Dish } from "../types";

const EMPTY = new Float32Array(0);

/** Construit le maillage entrelacé et le contour de l'antenne orientée. */
export function buildDishModel(dish: Dish) {
  if (
    dish.azimuth == null ||
    dish.elevation == null ||
    !Number.isFinite(dish.azimuth) ||
    !Number.isFinite(dish.elevation)
  ) {
    return { mesh: EMPTY, outline: EMPTY };
  }
  const normal = azelToXYZ(dish.azimuth, dish.elevation);
  const azimuth = (dish.azimuth * Math.PI) / 180;
  const right = [Math.cos(azimuth), 0, -Math.sin(azimuth)];
  const up = normalizeVec3(crossVec3(normal, right));
  const mesh: number[] = [];
  const outline: number[] = [];
  const point = (x: number, y: number, z: number) =>
    normal.map((n, i) => n * (z + 0.045) + right[i] * x + up[i] * y);
  function triangle(a: Vector3, b: Vector3, c: Vector3, shade: number) {
    const n = normalizeVec3(
      crossVec3(
        b.map((v, i) => v - a[i]),
        c.map((v, i) => v - a[i]),
      ),
    );
    for (const p of [a, b, c]) mesh.push(...p, ...n, shade);
  }
  function quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, shade: number) {
    triangle(a, b, c, shade);
    triangle(a, c, d, shade);
  }
  function line(a: Vector3, b: Vector3, alpha: number) {
    outline.push(...a, alpha, ...b, alpha);
  }
  function profile(width: number, height: number, radius: number, z: number) {
    const points = [];
    for (let corner = 0; corner < 4; corner++) {
      const cx = (corner === 0 || corner === 3 ? 1 : -1) * (width / 2 - radius);
      const cy = (corner < 2 ? 1 : -1) * (height / 2 - radius);
      for (let step = 0; step <= 6; step++) {
        const angle = ((corner + step / 6) * Math.PI) / 2;
        points.push(point(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), z));
      }
    }
    return points;
  }
  const height = 0.3;
  const width = (height * 383) / 594;
  const thickness = (height * 39.7) / 594;
  const front = profile(width - 0.004, height - 0.004, 0.009, thickness / 2);
  const rim = profile(width, height, 0.011, thickness / 2 - 0.003);
  const rear = profile(width - 0.002, height - 0.002, 0.01, -thickness / 2);
  for (let i = 0; i < front.length; i++) {
    const j = (i + 1) % front.length;
    triangle(point(0, 0, thickness / 2), front[i], front[j], 0.96);
    quad(front[i], rim[i], rim[j], front[j], 0.82);
    quad(rim[i], rear[i], rear[j], rim[j], 0.64);
    triangle(point(0, 0, -thickness / 2), rear[j], rear[i], 0.52);
    line(front[i], front[j], 0.34);
    line(rear[i], rear[j], 0.2);
  }
  function box(
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    shade: number,
  ) {
    const p = (v: number[]) => point(cx + v[0] * hx, cy + v[1] * hy, cz + v[2] * hz);
    for (const face of [
      [
        [-1, -1, 1],
        [1, -1, 1],
        [1, 1, 1],
        [-1, 1, 1],
      ],
      [
        [1, -1, -1],
        [-1, -1, -1],
        [-1, 1, -1],
        [1, 1, -1],
      ],
      [
        [-1, -1, -1],
        [-1, -1, 1],
        [-1, 1, 1],
        [-1, 1, -1],
      ],
      [
        [1, -1, 1],
        [1, -1, -1],
        [1, 1, -1],
        [1, 1, 1],
      ],
      [
        [-1, 1, 1],
        [1, 1, 1],
        [1, 1, -1],
        [-1, 1, -1],
      ],
      [
        [-1, -1, -1],
        [1, -1, -1],
        [1, -1, 1],
        [-1, -1, 1],
      ],
    ])
      quad(p(face[0]), p(face[1]), p(face[2]), p(face[3]), shade);
  }
  box(0, -0.005, -thickness / 2 - 0.002, 0.026, 0.048, 0.003, 0.38);
  box(0, 0.035, -0.018, 0.041, 0.006, 0.007, 0.28);
  for (const x of [-0.037, 0.037]) {
    const a = point(x - 0.004, 0.035, -0.022);
    const b = point(x + 0.004, 0.035, -0.022);
    const c = point(x + 0.004, -0.072, -0.071);
    const d = point(x - 0.004, -0.072, -0.071);
    const offset = normal.map((v) => -v * 0.005);
    const back = [a, b, c, d].map((p) => p.map((v, i) => v + offset[i]));
    quad(a, b, c, d, 0.35);
    quad(back[3], back[2], back[1], back[0], 0.35);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      quad([a, b, c, d][i], back[i], back[j], [a, b, c, d][j], 0.44);
    }
    line(a, d, 0.22);
  }
  box(0, -0.072, -0.073, 0.043, 0.004, 0.004, 0.32);
  box(0, -0.045, -0.018, 0.01, 0.005, 0.004, 0.12);
  for (let i = 0; i < 16; i++) {
    const cable = (t: number) =>
      point(0.012 * Math.sin(t * Math.PI), -0.05 - t * 0.12, -0.024 - t * 0.05);
    line(cable(i / 16), cable((i + 1) / 16), 0.45);
  }
  return { mesh: new Float32Array(mesh), outline: new Float32Array(outline) };
}

/** Projette chaque cellule valide sur la sphère dans le repère des satellites. */
export function buildObstructionMesh(
  grid: ReadonlyArray<ReadonlyArray<number>> | undefined,
  width: number,
  height: number,
  projection: Projection,
) {
  if (!grid?.length || !width || !height) return EMPTY;
  const values = [];
  for (let y = 0; y < Math.min(height, grid.length); y++) {
    for (let x = 0; x < Math.min(width, grid[y].length); x++) {
      const value = grid[y][x];
      if (!Number.isFinite(value) || value < 0) continue;
      const corners = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ].map(([u, v]) => {
        const { azimuth, elevation } = gridCellToAzEl(x + u - 0.5, y + v - 0.5, projection);
        return [
          ...azelToXYZ(azimuth, elevation),
          u,
          v,
          (x + u - projection.centerX) / projection.radius,
          (projection.centerY - y - v) / projection.radius,
          clamp(1 - value, 0, 1),
        ];
      });
      for (const i of [0, 1, 2, 0, 2, 3]) values.push(...corners[i]);
    }
  }
  return new Float32Array(values);
}
