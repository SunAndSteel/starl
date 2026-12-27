import createREGL from "regl";
import { createOrbitCamera } from "../orbitCamera.ts";
import { createStream } from "./buffers.ts";
import { createGuideGeometry } from "./guides.ts";
import { createDrawCommands } from "./commands.ts";
import type REGL from "regl";
import type { CameraUniforms, SceneData } from "./types.ts";

/** Moteur WebGL */
export function createSkyRenderer(canvas: HTMLCanvasElement) {
  const regl = createREGL({
    canvas,
    attributes: {
      antialias: true,
      alpha: true,
    },
    optionalExtensions: ["OES_standard_derivatives"],
  });

  const camera = createOrbitCamera(canvas);
  const guideGeometry = createGuideGeometry(regl);
  const layerStream = createStream(regl, 5);
  const obstructionStream = createStream(regl, 8);
  const solidStream = createStream(regl, 7);
  const satelliteStream = createStream(regl, 6);
  const lineStream = createStream(regl, 4);
  const groundBuffer = regl.buffer([
    [-3, -3],
    [3, -3],
    [3, 3],
    [-3, -3],
    [3, 3],
    [-3, 3],
  ]);

  const {
    drawGround,
    drawSolidMesh,
    drawLayerPoints,
    drawObstructionSurface,
    drawLines,
    drawSatellites,
  } = createDrawCommands(regl, groundBuffer);

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    regl._gl.viewport(0, 0, canvas.width, canvas.height);
    return {
      pixelRatio: dpr,
      aspect: width / Math.max(height, 1),
    };
  }

  function drawLineBatch(
    cameraState: CameraUniforms,
    points: Float32Array,
    color: number[],
    primitive: REGL.PrimitiveType = "line strip",
  ) {
    if (!points?.length) {
      return;
    }

    drawLines({
      ...cameraState,
      ...lineStream.props(points),
      color,
      primitive,
    });
  }

  return {
    /** Dessine la scéne dans l'ordre sol, repères, surfaces, lignes et satellites. */
    render(scene: SceneData | null) {
      const layout = resize();
      const cameraState = {
        ...camera.getMatrices(layout.aspect),
        pixelRatio: layout.pixelRatio,
      };

      regl.clear({ color: [0, 0, 0, 0], depth: 1 });

      let groundHeight = Infinity;
      for (const layer of scene?.solidLayers || []) {
        for (let index = 1; index < layer.points.length; index += 7) {
          groundHeight = Math.min(groundHeight, layer.points[index]);
        }
      }
      drawGround({
        ...cameraState,
        height: Number.isFinite(groundHeight) ? groundHeight - 0.001 : -0.1,
        contact: Number.isFinite(groundHeight) ? 1 : 0,
      });

      guideGeometry.lines.forEach((guide) => {
        drawLines({
          ...cameraState,
          ...guide,
        });
      });

      if (!scene) {
        return;
      }

      scene.solidLayers?.forEach((layer) => {
        if (!layer.points?.length) {
          return;
        }
        drawSolidMesh({
          ...cameraState,
          ...solidStream.props(layer.points),
          color: layer.color || [1, 1, 1],
          alpha: layer.alpha ?? 0.8,
        });
      });

      if (scene.obstructionMap?.length) {
        drawObstructionSurface({
          ...cameraState,
          ...obstructionStream.props(scene.obstructionMap),
          dishVector: scene.dishVector,
          cosHalf: scene.cosHalf,
        });
      }

      scene.layers.forEach((layer) => {
        if (!layer.points?.length) {
          return;
        }
        drawLayerPoints({
          ...cameraState,
          ...layerStream.props(layer.points),
          color: layer.color,
        });
      });

      scene.lineLayers?.forEach((lineLayer) => {
        drawLineBatch(
          cameraState,
          lineLayer.points,
          lineLayer.color || [1, 1, 1],
          lineLayer.primitive || "line strip",
        );
      });

      if (scene.satellites?.length) {
        drawSatellites({
          ...cameraState,
          ...satelliteStream.props(scene.satellites),
        });
      }
    },

    tick() {
      return camera.tick();
    },

    resetCamera() {
      camera.reset();
    },

    /** Expose les matrices pour aligner les annotations du DOM avec la scène. */
    getCameraState() {
      const aspect = Math.max(canvas.clientWidth / Math.max(canvas.clientHeight, 1), 1e-6);
      return camera.getMatrices(aspect);
    },

    destroy() {
      camera.destroy();
      guideGeometry.destroy();
      groundBuffer.destroy();
      layerStream.destroy();
      obstructionStream.destroy();
      solidStream.destroy();
      satelliteStream.destroy();
      lineStream.destroy();
      regl.destroy();
    },
  };
}
