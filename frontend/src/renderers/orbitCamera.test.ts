import { expect, test } from "vitest";
import { createOrbitCamera } from "./orbitCamera.ts";

function fixture() {
  const canvas = document.createElement("canvas");
  return { camera: createOrbitCamera(canvas), canvas };
}

test("camera damping is independent of refresh rate", () => {
  const results = [30, 60, 120].map((fps) => {
    const { camera, canvas } = fixture();
    camera.tick(0);
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 400, cancelable: true }));
    for (let frame = 1; frame <= fps; frame++) camera.tick((frame * 1000) / fps);
    const radius = camera.getMatrices(1).radius;
    camera.destroy();
    return radius;
  });
  expect(Math.max(...results) - Math.min(...results)).toBeLessThan(1e-4);
});

test("portrait view preserves horizontal framing", () => {
  const { camera } = fixture();
  const square = camera.getMatrices(1).projectionMatrix;
  const portrait = camera.getMatrices(0.5).projectionMatrix;
  expect(square[0]).toBe(portrait[0]);
  expect(portrait[5]).toBeLessThan(square[5]);
  camera.destroy();
});
