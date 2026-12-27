import assert from "node:assert/strict";
import test from "node:test";
import { buildDishModel, buildObstructionMesh } from "./renderers/skyGeometry.ts";
import { normalizeProjection, azelToXYZ, dotVec3 } from "./renderers/skyMath.ts";

test("dish has finite unit normals and its radome faces the beam", () => {
  for (const elevation of [0, 69, 89.99, 90]) {
    const dish = { azimuth: 353, elevation };
    const { mesh, outline } = buildDishModel(dish);
    assert.ok(mesh.length > 1000 && outline.length > 100);
    assert.equal(mesh.length % 21, 0);
    assert.ok(mesh.every(Number.isFinite));
    for (let i = 0; i < mesh.length; i += 7) {
      assert.ok(Math.abs(Math.hypot(...mesh.slice(i + 3, i + 6)) - 1) < 1e-6);
      if (mesh[i + 6] > 0.95)
        assert.ok(dotVec3(mesh.slice(i + 3, i + 6), azelToXYZ(353, elevation)) > 0.99999);
    }
  }
});

test("map preserves missing cells and uses the same unit sphere", () => {
  const projection = normalizeProjection(2, 2, { center_x: 1, center_y: 1, radius: 2 });
  const mesh = buildObstructionMesh(
    [
      [1, -1],
      [0, NaN],
    ],
    2,
    2,
    projection,
  );
  assert.equal(mesh.length, 2 * 6 * 8);
  for (let i = 0; i < mesh.length; i += 8) {
    assert.ok(Math.abs(Math.hypot(...mesh.slice(i, i + 3)) - 1) < 1e-6);
    assert.equal(mesh[i + 7], i < 48 ? 0 : 1);
  }
});
