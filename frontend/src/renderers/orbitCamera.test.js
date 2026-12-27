import assert from "node:assert/strict";
import test from "node:test";
import { createOrbitCamera } from "./orbitCamera.js";

function fixture() {
  const handlers = {};
  const canvas = {
    classList: { toggle() {} },
    addEventListener(name, callback) {
      handlers[name] = callback;
    },
    removeEventListener() {},
  };
  return { camera: createOrbitCamera(canvas), handlers };
}

test("camera damping is independent of refresh rate", () => {
  const results = [30, 60, 120].map((fps) => {
    const { camera, handlers } = fixture();
    camera.tick(0);
    handlers.wheel({ preventDefault() {}, deltaY: 400 });
    for (let frame = 1; frame <= fps; frame++) camera.tick((frame * 1000) / fps);
    return camera.getMatrices(1).radius;
  });
  assert.ok(Math.max(...results) - Math.min(...results) < 1e-4);
});

test("portrait view preserves horizontal framing", () => {
  const { camera } = fixture();
  const square = camera.getMatrices(1).projectionMatrix;
  const portrait = camera.getMatrices(0.5).projectionMatrix;
  assert.equal(square[0], portrait[0]);
  assert.ok(portrait[5] < square[5]);
});
