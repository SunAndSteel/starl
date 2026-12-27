import { createSkyRenderer } from "./renderers/skyView.js";
import { buildDishModel, buildObstructionMesh } from "./skyGeometry.js";
import {
  createSatelliteClock,
  sampleTrack,
  satelliteAppearance,
} from "./satelliteAnimation.js";
import {
  azelToXYZ,
  buildFovBoundaryVectors,
  clamp,
  normalizeProjection,
  xyzToAzEl,
} from "./skyMath.js";
import type {
  Dish,
  Layers,
  MonitorSnapshot,
  SatelliteSegment,
  SceneStatus,
  SkyScene,
} from "./types";

type CameraState = ReturnType<
  ReturnType<typeof createSkyRenderer>["getCameraState"]
>;
type Projection = ReturnType<typeof normalizeProjection>;
type TrackPoint = {
  t: number;
  azimuth: number;
  elevation: number;
  vector: Array<number>;
  quality: number;
  rawQuality: number;
};
type ParsedSegment = {
  segmentId: string;
  satId: string;
  name: string;
  tEntryMs: number;
  tExitMs: number;
  track: Array<TrackPoint>;
  firstSeenSeconds: number;
};
type AnimatedSatellite = {
  key: string;
  satId: string;
  name: string;
  vector: Array<number>;
  azimuth: number;
  elevation: number;
  quality: number;
  rawQuality: number;
  opacity: number;
};
type SceneData = {
  obstructionMap: Float32Array;
  dishVector: Array<number>;
  cosHalf: number;
  solidLayers: Array<{
    points: Float32Array;
    color: Array<number>;
    alpha: number;
  }>;
  layers: Array<never>;
  satellites: Float32Array;
  lineLayers: Array<{
    points: Float32Array;
    color: Array<number>;
    primitive: string;
  }>;
};
type SceneOptions = {
  skyCanvas: HTMLCanvasElement;
  skyStage: HTMLDivElement;
  satelliteTooltip: HTMLDivElement;
  skyCardinals: Record<string, HTMLSpanElement | null>;
  onStatus(status: SceneStatus): void;
};

export function createSkyScene({
  skyCanvas,
  skyStage,
  satelliteTooltip,
  skyCardinals,
  onStatus,
}: SceneOptions): SkyScene {
  const events = new AbortController();
  let satellitePointer: { x: number; y: number } | null = null;
  let active = { mask: true, live: true, dish: true };
  let frameId: number;
  let lastStatusAt = -Infinity;
  let lastStatus = "";
  skyCanvas.addEventListener(
    "pointermove",
    (event) => {
      satellitePointer =
        event.buttons || event.pointerType === "touch"
          ? null
          : { x: event.clientX, y: event.clientY };
    },
    { signal: events.signal },
  );
  for (const eventName of ["pointerleave", "pointerdown", "pointercancel"]) {
    skyCanvas.addEventListener(
      eventName,
      () => {
        satellitePointer = null;
        satelliteTooltip.hidden = true;
      },
      { signal: events.signal },
    );
  }
  const satelliteClock = createSatelliteClock();
  let cachedSkyScene: {
    snapshot: MonitorSnapshot | undefined;
    scene: SceneData;
  } | null = null;
  let cachedSkySceneKey: string | null = null;
  const EMPTY_FLOAT32 = new Float32Array(0);
  const SKY_WORLD_RADIUS = 1.0;
  const GRID_LAYER_RADII = {
    fov: SKY_WORLD_RADIUS,
    satellites: SKY_WORLD_RADIUS,
  };
  const DISH_AXIS_RADIUS = SKY_WORLD_RADIUS + 0.18;
  let skyRenderer: ReturnType<typeof createSkyRenderer> | null = null;
  let skyRendererSupportsWebgl = true;
  let initialSkyRenderError = "";

  try {
    skyRenderer = createSkyRenderer(skyCanvas);
  } catch (error) {
    console.error("Sky WebGL renderer initialization failed.", error);
    skyRendererSupportsWebgl = false;
    initialSkyRenderError =
      error instanceof Error
        ? error.message
        : "Sky WebGL renderer initialization failed.";
  }

  const state: {
    snapshot: MonitorSnapshot | undefined;
    skyRendererSupportsWebgl: boolean;
    skyRenderError: string;
    satelliteSegments: Map<string, ParsedSegment>;
    satelliteGeneration: number | null;
  } = {
    snapshot: undefined,
    skyRendererSupportsWebgl,
    skyRenderError: initialSkyRenderError,
    satelliteSegments: new Map(),
    satelliteGeneration: null,
  };

  const skyDebugEnabled = (() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("debugSky") === "1") {
      return true;
    }
    try {
      return window.localStorage.getItem("starl.debug.sky") === "1";
    } catch {
      return false;
    }
  })();
  const skyDebugState = {
    lastSegmentSignature: "",
  };

  function skyDebugLog(event: string, details: Record<string, unknown> = {}) {
    if (!skyDebugEnabled) {
      return;
    }
    console.info(`[starl:sky] ${event}`, details);
  }

  skyDebugLog("enabled", {
    skyWebgl: skyRendererSupportsWebgl,
    query: window.location.search,
  });

  function scaleVector(vector: Array<number>, radius: number) {
    return [vector[0] * radius, vector[1] * radius, vector[2] * radius];
  }

  function multiplyMat4Vec4(matrix: ArrayLike<number>, vector: Array<number>) {
    return [
      matrix[0] * vector[0] +
        matrix[4] * vector[1] +
        matrix[8] * vector[2] +
        matrix[12] * vector[3],
      matrix[1] * vector[0] +
        matrix[5] * vector[1] +
        matrix[9] * vector[2] +
        matrix[13] * vector[3],
      matrix[2] * vector[0] +
        matrix[6] * vector[1] +
        matrix[10] * vector[2] +
        matrix[14] * vector[3],
      matrix[3] * vector[0] +
        matrix[7] * vector[1] +
        matrix[11] * vector[2] +
        matrix[15] * vector[3],
    ];
  }

  function projectWorldPointToStage(
    vector: Array<number>,
    cameraState: CameraState | null,
    stageWidth: number,
    stageHeight: number,
  ) {
    if (!cameraState?.viewMatrix || !cameraState?.projectionMatrix) {
      return null;
    }

    const viewPosition = multiplyMat4Vec4(cameraState.viewMatrix, [
      vector[0],
      vector[1],
      vector[2],
      1,
    ]);
    const clipPosition = multiplyMat4Vec4(
      cameraState.projectionMatrix,
      viewPosition,
    );
    const w = clipPosition[3];
    if (!Number.isFinite(w) || Math.abs(w) <= 1e-6) {
      return null;
    }

    const ndcX = clipPosition[0] / w;
    const ndcY = clipPosition[1] / w;
    const ndcZ = clipPosition[2] / w;
    const visible = w > 0 && ndcZ >= -1.1 && ndcZ <= 1.1;
    return {
      x: (ndcX * 0.5 + 0.5) * stageWidth,
      y: (-ndcY * 0.5 + 0.5) * stageHeight,
      visible,
    };
  }

  function updateSatelliteTooltip(
    cameraState: CameraState | null,
    now: number,
    enabled: boolean,
  ) {
    satelliteTooltip.hidden = true;
    if (!satellitePointer || !enabled || !cameraState) return;
    const bounds = skyCanvas.getBoundingClientRect();
    const x = satellitePointer.x - bounds.left;
    const y = satellitePointer.y - bounds.top;
    if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) return;
    let nearest = null;
    let distance = 12 * 12;
    for (const satellite of animatedLiveSatellites(now)) {
      if (satellite.opacity < 0.1) continue;
      const point = projectWorldPointToStage(
        satellite.vector,
        cameraState,
        bounds.width,
        bounds.height,
      );
      if (!point?.visible) continue;
      const squaredDistance = (point.x - x) ** 2 + (point.y - y) ** 2;
      if (squaredDistance < distance) {
        nearest = satellite;
        distance = squaredDistance;
      }
    }
    if (!nearest) return;
    satelliteTooltip.textContent = nearest.name || `NORAD ${nearest.satId}`;
    satelliteTooltip.hidden = false;
    const stage = skyStage.getBoundingClientRect();
    const left = satellitePointer.x - stage.left + 14;
    const top =
      satellitePointer.y - stage.top - satelliteTooltip.offsetHeight - 12;
    satelliteTooltip.style.left = `${clamp(left, 8, Math.max(8, stage.width - satelliteTooltip.offsetWidth - 8))}px`;
    satelliteTooltip.style.top = `${clamp(top, 8, Math.max(8, stage.height - satelliteTooltip.offsetHeight - 8))}px`;
  }

  function updateSkyCardinals(cameraState: CameraState | null) {
    if (!skyStage) {
      return;
    }

    const stageWidth = skyStage.clientWidth;
    const stageHeight = skyStage.clientHeight;
    const positions: Record<string, Array<number>> = {
      N: scaleVector(azelToXYZ(0, 0), 1.01),
      S: scaleVector(azelToXYZ(180, 0), 1.01),
      E: scaleVector(azelToXYZ(90, 0), 1.01),
      O: scaleVector(azelToXYZ(270, 0), 1.01),
    };

    Object.entries(skyCardinals).forEach(([label, element]) => {
      if (!element) {
        return;
      }
      const projected = projectWorldPointToStage(
        positions[label],
        cameraState,
        stageWidth,
        stageHeight,
      );
      if (!projected || !projected.visible) {
        element.style.opacity = "0";
        return;
      }
      element.style.left = `${projected.x}px`;
      element.style.top = `${projected.y}px`;
      element.style.opacity = "1";
    });
  }

  function parseUnixTimestampMs(value: number) {
    const seconds = Number(value);
    return Number.isFinite(seconds) ? seconds * 1000 : NaN;
  }

  function parseSegmentPayload(segment: SatelliteSegment, index: number) {
    const segmentId = String(segment?.segment_id ?? `segment-${index}`);
    const satId = String(
      segment?.sat_id ?? segment?.norad_id ?? `sat-${index}`,
    );
    const trackEntries = Array.isArray(segment?.track) ? segment.track : [];
    if (trackEntries.length < 2) {
      return null;
    }

    const rawQualityEntries = Array.isArray(segment?.quality_track)
      ? segment.quality_track
      : [];
    const beamQualityEntries =
      Array.isArray(segment?.beam_quality_track) &&
      segment.beam_quality_track.length
        ? segment.beam_quality_track
        : rawQualityEntries;
    const track: Array<TrackPoint> = [];

    for (
      let pointIndex = 0;
      pointIndex < trackEntries.length;
      pointIndex += 1
    ) {
      const point = trackEntries[pointIndex];
      const timestamp = Number(point?.[0]);
      const azimuth = Number(point?.[1]);
      const elevation = Number(point?.[2]);
      if (
        !Number.isFinite(timestamp) ||
        !Number.isFinite(azimuth) ||
        !Number.isFinite(elevation)
      ) {
        return null;
      }
      const rawQuality = Number(rawQualityEntries[pointIndex]?.[1]);
      const beamQuality = Number(beamQualityEntries[pointIndex]?.[1]);
      const previous = track.at(-1);
      if (
        previous &&
        (timestamp <= previous.t || timestamp - previous.t > 2.000001)
      ) {
        return null;
      }
      track.push({
        t: timestamp,
        azimuth,
        elevation,
        vector: azelToXYZ(azimuth, elevation),
        rawQuality: Number.isFinite(rawQuality) ? rawQuality : 0,
        quality: Number.isFinite(beamQuality) ? beamQuality : 0,
      });
    }

    if (track.length < 2) {
      return null;
    }

    const tEntryMs = parseUnixTimestampMs(segment?.t_entry);
    const tExitMs = parseUnixTimestampMs(segment?.t_exit);
    if (
      !Number.isFinite(tEntryMs) ||
      !Number.isFinite(tExitMs) ||
      tEntryMs >= tExitMs
    ) {
      return null;
    }

    return {
      segmentId,
      satId,
      name: String(segment?.name ?? segment?.sat_id ?? `SAT-${index + 1}`),
      tEntryMs,
      tExitMs,
      track,
    };
  }

  function updateSatelliteSegments(snapshot: MonitorSnapshot | undefined) {
    const sky = snapshot?.sky || {};
    if (
      Number.isFinite(sky.generated_at) &&
      sky.generated_at === state.satelliteGeneration
    )
      return;
    state.satelliteGeneration = sky.generated_at ?? null;
    const nextSegments = Array.isArray(sky.satellite_segments)
      ? sky.satellite_segments
      : [];
    const previousIds = new Set(state.satelliteSegments.keys());
    const updatedSegments = new Map();

    nextSegments.forEach((segment, index) => {
      const parsed = parseSegmentPayload(segment, index);
      if (!parsed) {
        return;
      }
      const previous = state.satelliteSegments.get(parsed.segmentId);
      updatedSegments.set(parsed.segmentId, {
        ...parsed,
        firstSeenSeconds:
          previous?.firstSeenSeconds ?? satelliteClock.now() / 1000,
      });
    });

    state.satelliteSegments = updatedSegments;
    if (skyDebugEnabled) {
      const currentIds = Array.from(updatedSegments.keys());
      const added = currentIds
        .filter((segmentId) => !previousIds.has(segmentId))
        .slice(0, 8);
      const removed = Array.from(previousIds)
        .filter((segmentId) => !updatedSegments.has(segmentId))
        .slice(0, 8);
      const signature = `${updatedSegments.size}|${added.join(",")}|${removed.join(",")}`;
      if (signature !== skyDebugState.lastSegmentSignature) {
        skyDebugState.lastSegmentSignature = signature;
        skyDebugLog("segments", {
          total: updatedSegments.size,
          added,
          removed,
        });
      }
    }
  }

  function animatedLiveSatellites(now = satelliteClock.now()) {
    const satellites: Array<AnimatedSatellite> = [];
    const nowSeconds = now / 1000;
    const dish = state.snapshot?.sky?.dish;
    if (
      dish?.azimuth == null ||
      dish.elevation == null ||
      !Number.isFinite(dish.azimuth) ||
      !Number.isFinite(dish.elevation)
    )
      return [];
    const dishVector = azelToXYZ(dish.azimuth, dish.elevation);
    const cosHalf = Math.cos(((dish.fov_half_angle_deg ?? 55) * Math.PI) / 180);

    for (const segment of state.satelliteSegments.values()) {
      if (now < segment.tEntryMs || now > segment.tExitMs) {
        continue;
      }
      const sample = sampleTrack(segment.track, nowSeconds);
      if (!sample) continue;
      const { vector } = sample;
      const { azimuth, elevation } = xyzToAzEl(vector);
      const appearance = satelliteAppearance(
        segment,
        sample,
        nowSeconds,
        dishVector,
        cosHalf,
      );
      if (appearance.opacity <= 0) continue;

      satellites.push({
        key: segment.segmentId,
        satId: segment.satId,
        name: segment.name,
        vector,
        azimuth,
        elevation,
        quality: appearance.quality,
        rawQuality: sample.rawQuality,
        opacity: appearance.opacity,
      });
    }

    satellites.sort(
      (left, right) =>
        right.quality - left.quality || right.elevation - left.elevation,
    );
    return satellites;
  }

  function buildSatellitePointLayer(
    satellites: Array<AnimatedSatellite>,
    radius: number,
  ) {
    if (!satellites?.length) {
      return EMPTY_FLOAT32;
    }
    const values: Array<number> = [];
    satellites.forEach((satellite) => {
      const point = scaleVector(satellite.vector, radius);
      values.push(
        point[0],
        point[1],
        point[2],
        10,
        clamp(satellite.quality, 0, 1),
        clamp(satellite.opacity, 0, 1),
      );
    });
    return values.length ? new Float32Array(values) : EMPTY_FLOAT32;
  }

  function buildDishAxisLayer(dish: Dish) {
    if (!Number.isFinite(dish?.azimuth) || !Number.isFinite(dish?.elevation)) {
      return EMPTY_FLOAT32;
    }
    const point = scaleVector(
      azelToXYZ(dish.azimuth, dish.elevation),
      DISH_AXIS_RADIUS,
    );
    return new Float32Array([0, 0, 0, 0.42, point[0], point[1], point[2], 0.9]);
  }

  function buildFovRingLayer(dish: Dish) {
    if (!Number.isFinite(dish?.azimuth) || !Number.isFinite(dish?.elevation)) {
      return EMPTY_FLOAT32;
    }
    const halfAngle = Number(dish?.fov_half_angle_deg ?? 55);
    const boundaryVectors = buildFovBoundaryVectors(
      azelToXYZ(dish.azimuth, dish.elevation),
      halfAngle,
      96,
    );
    const values: Array<number> = [];
    boundaryVectors.forEach((vector) => {
      const point = scaleVector(vector, GRID_LAYER_RADII.fov);
      values.push(point[0], point[1], point[2], 0.74);
    });
    return values.length ? new Float32Array(values) : EMPTY_FLOAT32;
  }

  function buildFovSpokeLayer(dish: Dish) {
    if (!Number.isFinite(dish?.azimuth) || !Number.isFinite(dish?.elevation)) {
      return EMPTY_FLOAT32;
    }
    const halfAngle = Number(dish?.fov_half_angle_deg ?? 55);
    const boundaryVectors = buildFovBoundaryVectors(
      azelToXYZ(dish.azimuth, dish.elevation),
      halfAngle,
      8,
    );
    const values: Array<number> = [];
    boundaryVectors.forEach((vector, index) => {
      if (index === boundaryVectors.length - 1) {
        return;
      }
      const point = scaleVector(vector, GRID_LAYER_RADII.fov);
      values.push(0, 0, 0, 0.015, point[0], point[1], point[2], 0.07);
    });
    return values.length ? new Float32Array(values) : EMPTY_FLOAT32;
  }

  function buildSkyScene(
    snapshot: MonitorSnapshot | undefined,
    projection: Projection,
    active: Layers,
    now: number,
  ): SceneData {
    const cacheKey = `${active.mask}|${active.dish}`;
    if (
      cachedSkyScene &&
      cachedSkySceneKey === cacheKey &&
      cachedSkyScene.snapshot === snapshot
    ) {
      return {
        ...cachedSkyScene.scene,
        satellites: buildSatellitePointLayer(
          active.live ? animatedLiveSatellites(now) : [],
          GRID_LAYER_RADII.satellites,
        ),
      };
    }
    const sky = snapshot?.sky || {};
    const dimensions = sky.dimensions || { width: 0, height: 0 };
    const width = dimensions.width || 0;
    const height = dimensions.height || 0;
    const layers = sky.layers || {};
    const dish = sky.dish || {};
    const obstructionGrid = layers.average?.length
      ? layers.average
      : layers.current;
    const satellites = active.live ? animatedLiveSatellites(now) : [];
    const dishModel = active.dish
      ? buildDishModel(dish)
      : { mesh: EMPTY_FLOAT32, outline: EMPTY_FLOAT32 };

    const scene: SceneData = {
      obstructionMap: active.mask
        ? buildObstructionMesh(obstructionGrid, width, height, projection)
        : EMPTY_FLOAT32,
      dishVector: azelToXYZ(dish.azimuth ?? 0, dish.elevation ?? 90),
      cosHalf: Math.cos(((dish.fov_half_angle_deg ?? 55) * Math.PI) / 180),
      solidLayers: [
        {
          points: dishModel.mesh,
          color: [1, 1, 1],
          alpha: 1,
        },
      ],
      layers: [],
      satellites: buildSatellitePointLayer(
        satellites,
        GRID_LAYER_RADII.satellites,
      ),
      lineLayers: [
        {
          points: active.dish ? dishModel.outline : EMPTY_FLOAT32,
          color: [1, 1, 1],
          primitive: "lines",
        },
        {
          points: active.dish ? buildDishAxisLayer(dish) : EMPTY_FLOAT32,
          color: [1, 1, 1],
          primitive: "lines",
        },
        {
          points: active.dish ? buildFovSpokeLayer(dish) : EMPTY_FLOAT32,
          color: [1, 1, 1],
          primitive: "lines",
        },
        {
          points: active.dish ? buildFovRingLayer(dish) : EMPTY_FLOAT32,
          color: [1, 1, 1],
          primitive: "line strip",
        },
      ],
    };
    cachedSkySceneKey = cacheKey;
    cachedSkyScene = { snapshot, scene };
    return scene;
  }

  function render(now = satelliteClock.now()) {
    const sky = state.snapshot?.sky || {};
    const projection = normalizeProjection(
      sky.dimensions?.width || 0,
      sky.dimensions?.height || 0,
      sky.projection || {},
    );
    if (state.skyRendererSupportsWebgl && skyRenderer) {
      try {
        skyRenderer.render(
          buildSkyScene(state.snapshot, projection, active, now),
        );
      } catch (error) {
        console.error("Sky WebGL draw failed.", error);
        state.skyRendererSupportsWebgl = false;
        state.skyRenderError =
          error instanceof Error ? error.message : "Sky WebGL draw failed.";
      }
    }
    skyCanvas.style.display = state.skyRendererSupportsWebgl ? "block" : "none";
    const camera =
      state.skyRendererSupportsWebgl && skyRenderer
        ? skyRenderer.getCameraState()
        : null;
    updateSkyCardinals(camera);
    updateSatelliteTooltip(
      camera,
      now,
      active.live && state.skyRendererSupportsWebgl,
    );
    const uiTime = performance.now();
    if (uiTime - lastStatusAt >= 1000) {
      lastStatusAt = uiTime;
      const status = {
        renderer: state.skyRendererSupportsWebgl ? "WebGL" : "Indisponible",
        error: state.skyRenderError,
        camera: camera
          ? `Rotation ${((camera.theta * 180) / Math.PI).toFixed(0)}°, inclinaison ${((camera.phi * 180) / Math.PI).toFixed(0)}°, distance ${camera.radius.toFixed(2)}`
          : "Indisponible",
      };
      const signature = JSON.stringify(status);
      if (signature !== lastStatus) {
        lastStatus = signature;
        onStatus(status);
      }
    }
  }

  function frame() {
    skyRenderer?.tick();
    render();
    frameId = window.requestAnimationFrame(frame);
  }
  frame();

  return {
    update(snapshot, layers) {
      active = layers;
      if (snapshot !== state.snapshot) {
        satelliteClock.observe(snapshot?.sky?.timestamp);
        state.snapshot = snapshot;
        updateSatelliteSegments(snapshot);
      }
      render();
    },
    resetCamera() {
      skyRenderer?.resetCamera();
      lastStatusAt = -Infinity;
      render();
    },
    destroy() {
      window.cancelAnimationFrame(frameId);
      events.abort();
      skyRenderer?.destroy();
    },
  };
}
