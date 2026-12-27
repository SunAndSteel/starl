import "./styles.css";
import { createIcons, Settings2, Activity, X } from "lucide";

createIcons({ icons: { Settings2, Activity, X } });

import { createSkyRenderer } from "./renderers/skyView.js";
import { createSocketClient } from "./socket.js";
import { buildDishModel, buildObstructionMesh } from "./skyGeometry.js";
import { createSatelliteClock, sampleTrack, satelliteAppearance } from "./satelliteAnimation.js";
import {
  azelToXYZ,
  buildFovBoundaryVectors,
  clamp,
  normalizeProjection,
  xyzToAzEl,
} from "./skyMath.js";

const skyCanvas = document.getElementById("sky-scene");
const skyStage = document.querySelector(".sky-stage");
const satelliteTooltip = document.createElement("div");
satelliteTooltip.className = "satellite-tooltip";
satelliteTooltip.setAttribute("role", "tooltip");
satelliteTooltip.hidden = true;
skyStage.append(satelliteTooltip);
let satellitePointer = null;
skyCanvas.addEventListener("pointermove", (event) => {
  satellitePointer = event.buttons || event.pointerType === "touch"
    ? null : { x: event.clientX, y: event.clientY };
});
for (const eventName of ["pointerleave", "pointerdown", "pointercancel"]) {
  skyCanvas.addEventListener(eventName, () => {
    satellitePointer = null;
    satelliteTooltip.hidden = true;
  });
}
const skyStatus = document.getElementById("sky-status");
const skyClusters = document.getElementById("sky-clusters");
const exportButton = document.getElementById("export-button");
const tleRefreshButton = document.getElementById("tle-refresh-button");
const tleRefreshStatus = document.getElementById("tle-refresh-status");
const skyCameraResetButton = document.getElementById("sky-camera-reset");
const observerLatitudeInput = document.getElementById("observer-latitude");
const observerLongitudeInput = document.getElementById("observer-longitude");
const observerAltitudeInput = document.getElementById("observer-altitude");
const observerSaveButton = document.getElementById("observer-save-button");
const observerInputs = [observerLatitudeInput, observerLongitudeInput, observerAltitudeInput];
const skyCardinals = {
  N: document.getElementById("sky-cardinal-n"),
  S: document.getElementById("sky-cardinal-s"),
  E: document.getElementById("sky-cardinal-e"),
  O: document.getElementById("sky-cardinal-o"),
};
const satelliteClock = createSatelliteClock();
let cachedSkyScene = null;
let cachedSkySceneKey = null;
const EMPTY_FLOAT32 = new Float32Array(0);
const SKY_WORLD_RADIUS = 1.0;
const GRID_LAYER_RADII = {
  obstruction: SKY_WORLD_RADIUS,
  fov: SKY_WORLD_RADIUS,
  satellites: SKY_WORLD_RADIUS,
};
const DISH_AXIS_RADIUS = SKY_WORLD_RADIUS + 0.18;
let skyRenderer = null;
let skyRendererSupportsWebgl = true;
let initialSkyRenderError = "";

try {
  skyRenderer = createSkyRenderer(skyCanvas);
} catch (error) {
  console.error("Sky WebGL renderer initialization failed.", error);
  skyRendererSupportsWebgl = false;
  initialSkyRenderError = error?.message || "Sky WebGL renderer initialization failed.";
}

const state = {
  snapshot: null,
  connectionState: "connecting",
  connectionDetail: "En attente des trames du backend.",
  observerSaving: false,
  manualObserverDraft: null,
  skyRendererSupportsWebgl,
  skyRenderError: initialSkyRenderError,
  satelliteSegments: new Map(),
  satelliteGeneration: null,
};

const statusGrid = document.getElementById("status-grid");

const layerInputs = {
  mask: document.getElementById("layer-mask"),
  live: document.getElementById("layer-live"),
  dish: document.getElementById("layer-dish"),
};

const wsUrl = `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws`;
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
  lastSummaryAt: 0,
  lastSegmentSignature: "",
};

function skyDebugLog(event, details = {}) {
  if (!skyDebugEnabled) {
    return;
  }
  console.info(`[starl:sky] ${event}`, details);
}

skyDebugLog("enabled", {
  skyWebgl: skyRendererSupportsWebgl,
  query: window.location.search,
});

function parseDecimalInput(value) {
  const normalized = String(value ?? "").trim().replace(/\s+/g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => (
    {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char]
  ));
}

function formatBps(value) {
  if (!Number.isFinite(value)) {
    return "n/d";
  }
  if (value >= 1e9) {
    return `${(value / 1e9).toFixed(2)} Gbps`;
  }
  if (value >= 1e6) {
    return `${(value / 1e6).toFixed(1)} Mbps`;
  }
  if (value >= 1e3) {
    return `${(value / 1e3).toFixed(1)} Kbps`;
  }
  return `${value.toFixed(0)} bps`;
}

function formatMs(value) {
  return Number.isFinite(value) ? `${value.toFixed(1)} ms` : "n/d";
}

function formatPct(value) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : "n/d";
}

function formatUptime(seconds) {
  if (!Number.isFinite(seconds)) {
    return "n/d";
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  return `${hours}h ${minutes.toString().padStart(2, "0")}m ${secs.toString().padStart(2, "0")}s`;
}

function metricCard(label, value) {
  return `
    <div class="metric">
      <span class="metric-label">${label}</span>
      <span class="metric-value">${value}</span>
    </div>
  `;
}

function renderSidebar(snapshot) {
  const status = snapshot?.status || {};
  const meta = snapshot?.meta || {};

  statusGrid.innerHTML = [
    metricCard("Etat", status.state || "Inconnu"),
    metricCard("Latence", formatMs(status.latency_ms)),
    metricCard("Perte", formatPct(status.drop_rate)),
    metricCard("Descendant", formatBps(status.downlink_bps)),
    metricCard("Montant", formatBps(status.uplink_bps)),
    metricCard("Uptime", formatUptime(status.uptime_s)),
    metricCard("Echantillons", `${meta.sample_count || 0}`),
    metricCard("Service", meta.worker_error ? "Erreur" : "OK"),
  ].join("");
}

function formatObserverSource(source) {
  if (!source) {
    return "observateur";
  }
  return (
    {
      manual: "manuel",
      config: "config",
      grpc: "grpc",
      gps: "gps",
      api: "api",
      observer: "observateur",
    }[source]
    || source
  );
}

function scaleVector(vector, radius) {
  return [
    vector[0] * radius,
    vector[1] * radius,
    vector[2] * radius,
  ];
}

function multiplyMat4Vec4(matrix, vector) {
  return [
    (matrix[0] * vector[0]) + (matrix[4] * vector[1]) + (matrix[8] * vector[2]) + (matrix[12] * vector[3]),
    (matrix[1] * vector[0]) + (matrix[5] * vector[1]) + (matrix[9] * vector[2]) + (matrix[13] * vector[3]),
    (matrix[2] * vector[0]) + (matrix[6] * vector[1]) + (matrix[10] * vector[2]) + (matrix[14] * vector[3]),
    (matrix[3] * vector[0]) + (matrix[7] * vector[1]) + (matrix[11] * vector[2]) + (matrix[15] * vector[3]),
  ];
}

function projectWorldPointToStage(vector, cameraState, stageWidth, stageHeight) {
  if (!cameraState?.viewMatrix || !cameraState?.projectionMatrix) {
    return null;
  }

  const viewPosition = multiplyMat4Vec4(cameraState.viewMatrix, [vector[0], vector[1], vector[2], 1]);
  const clipPosition = multiplyMat4Vec4(cameraState.projectionMatrix, viewPosition);
  const w = clipPosition[3];
  if (!Number.isFinite(w) || Math.abs(w) <= 1e-6) {
    return null;
  }

  const ndcX = clipPosition[0] / w;
  const ndcY = clipPosition[1] / w;
  const ndcZ = clipPosition[2] / w;
  const visible = w > 0 && ndcZ >= -1.1 && ndcZ <= 1.1;
  return {
    x: ((ndcX * 0.5) + 0.5) * stageWidth,
    y: ((-ndcY * 0.5) + 0.5) * stageHeight,
    visible,
  };
}

function updateSatelliteTooltip(cameraState, now, enabled) {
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
    const point = projectWorldPointToStage(satellite.vector, cameraState, bounds.width, bounds.height);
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
  const top = satellitePointer.y - stage.top - satelliteTooltip.offsetHeight - 12;
  satelliteTooltip.style.left = `${clamp(left, 8, Math.max(8, stage.width - satelliteTooltip.offsetWidth - 8))}px`;
  satelliteTooltip.style.top = `${clamp(top, 8, Math.max(8, stage.height - satelliteTooltip.offsetHeight - 8))}px`;
}

function updateSkyCardinals(cameraState) {
  if (!skyStage) {
    return;
  }

  const stageWidth = skyStage.clientWidth;
  const stageHeight = skyStage.clientHeight;
  const positions = {
    N: scaleVector(azelToXYZ(0, 0), 1.01),
    S: scaleVector(azelToXYZ(180, 0), 1.01),
    E: scaleVector(azelToXYZ(90, 0), 1.01),
    O: scaleVector(azelToXYZ(270, 0), 1.01),
  };

  Object.entries(skyCardinals).forEach(([label, element]) => {
    if (!element) {
      return;
    }
    const projected = projectWorldPointToStage(positions[label], cameraState, stageWidth, stageHeight);
    if (!projected || !projected.visible) {
      element.style.opacity = "0";
      return;
    }
    element.style.left = `${projected.x}px`;
    element.style.top = `${projected.y}px`;
    element.style.opacity = "1";
  });
}


function parseUnixTimestampMs(value) {
  const seconds = Number(value);
  return Number.isFinite(seconds) ? seconds * 1000 : NaN;
}

function parseSegmentPayload(segment, index) {
  const segmentId = String(segment?.segment_id ?? `segment-${index}`);
  const satId = String(segment?.sat_id ?? segment?.norad_id ?? `sat-${index}`);
  const trackEntries = Array.isArray(segment?.track) ? segment.track : [];
  if (trackEntries.length < 2) {
    return null;
  }

  const rawQualityEntries = Array.isArray(segment?.quality_track) ? segment.quality_track : [];
  const beamQualityEntries = Array.isArray(segment?.beam_quality_track) && segment.beam_quality_track.length
    ? segment.beam_quality_track
    : rawQualityEntries;
  const track = [];

  for (let pointIndex = 0; pointIndex < trackEntries.length; pointIndex += 1) {
    const point = trackEntries[pointIndex];
    const timestamp = Number(point?.[0]);
    const azimuth = Number(point?.[1]);
    const elevation = Number(point?.[2]);
    if (!Number.isFinite(timestamp) || !Number.isFinite(azimuth) || !Number.isFinite(elevation)) {
      return null;
    }
    const rawQuality = Number(rawQualityEntries[pointIndex]?.[1]);
    const beamQuality = Number(beamQualityEntries[pointIndex]?.[1]);
    if (track.length && (timestamp <= track.at(-1).t || timestamp - track.at(-1).t > 2.000001)) {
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
  if (!Number.isFinite(tEntryMs) || !Number.isFinite(tExitMs) || tEntryMs >= tExitMs) {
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

function updateSatelliteSegments(snapshot) {
  const sky = snapshot?.sky || {};
  if (Number.isFinite(sky.generated_at) && sky.generated_at === state.satelliteGeneration) return;
  state.satelliteGeneration = sky.generated_at ?? null;
  const nextSegments = Array.isArray(sky.satellite_segments) ? sky.satellite_segments : [];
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
      firstSeenSeconds: previous?.firstSeenSeconds ?? satelliteClock.now() / 1000,
    });
  });

  state.satelliteSegments = updatedSegments;
  if (skyDebugEnabled) {
    const currentIds = Array.from(updatedSegments.keys());
    const added = currentIds.filter((segmentId) => !previousIds.has(segmentId)).slice(0, 8);
    const removed = Array.from(previousIds).filter((segmentId) => !updatedSegments.has(segmentId)).slice(0, 8);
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
  const satellites = [];
  const nowSeconds = now / 1000;
  const dish = state.snapshot?.sky?.dish;
  if (!Number.isFinite(dish?.azimuth) || !Number.isFinite(dish?.elevation)) return [];
  const dishVector = azelToXYZ(dish.azimuth, dish.elevation);
  const cosHalf = Math.cos((dish.fov_half_angle_deg ?? 55) * Math.PI / 180);

  for (const segment of state.satelliteSegments.values()) {
    if (now < segment.tEntryMs || now > segment.tExitMs) {
      continue;
    }
    const sample = sampleTrack(segment.track, nowSeconds);
    if (!sample) continue;
    const { vector } = sample;
    const { azimuth, elevation } = xyzToAzEl(vector);
    const appearance = satelliteAppearance(segment, sample, nowSeconds, dishVector, cosHalf);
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

  satellites.sort((left, right) => (right.quality - left.quality) || (right.elevation - left.elevation));
  return satellites;
}


function buildSatellitePointLayer(satellites, radius) {
  if (!satellites?.length) {
    return EMPTY_FLOAT32;
  }
  const values = [];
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

function buildDishAxisLayer(dish) {
  if (!Number.isFinite(dish?.azimuth) || !Number.isFinite(dish?.elevation)) {
    return EMPTY_FLOAT32;
  }
  const point = scaleVector(azelToXYZ(dish.azimuth, dish.elevation), DISH_AXIS_RADIUS);
  return new Float32Array([
    0, 0, 0, 0.42,
    point[0], point[1], point[2], 0.9,
  ]);
}

function buildFovRingLayer(dish) {
  if (!Number.isFinite(dish?.azimuth) || !Number.isFinite(dish?.elevation)) {
    return EMPTY_FLOAT32;
  }
  const halfAngle = Number(dish?.fov_half_angle_deg ?? 55);
  const boundaryVectors = buildFovBoundaryVectors(
    azelToXYZ(dish.azimuth, dish.elevation),
    halfAngle,
    96,
  );
  const values = [];
  boundaryVectors.forEach((vector) => {
    const point = scaleVector(vector, GRID_LAYER_RADII.fov);
    values.push(point[0], point[1], point[2], 0.74);
  });
  return values.length ? new Float32Array(values) : EMPTY_FLOAT32;
}

function buildFovSpokeLayer(dish) {
  if (!Number.isFinite(dish?.azimuth) || !Number.isFinite(dish?.elevation)) {
    return EMPTY_FLOAT32;
  }
  const halfAngle = Number(dish?.fov_half_angle_deg ?? 55);
  const boundaryVectors = buildFovBoundaryVectors(
    azelToXYZ(dish.azimuth, dish.elevation),
    halfAngle,
    8,
  );
  const values = [];
  boundaryVectors.forEach((vector, index) => {
    if (index === boundaryVectors.length - 1) {
      return;
    }
    const point = scaleVector(vector, GRID_LAYER_RADII.fov);
    values.push(
      0, 0, 0, 0.015,
      point[0], point[1], point[2], 0.07,
    );
  });
  return values.length ? new Float32Array(values) : EMPTY_FLOAT32;
}

function buildSkyScene(snapshot, projection, active, now) {
  const cacheKey = `${active.mask}|${active.dish}`;
  if (cachedSkyScene && cachedSkySceneKey === cacheKey && cachedSkyScene.snapshot === snapshot) {
    return {
      ...cachedSkyScene.scene,
      satellites: buildSatellitePointLayer(active.live ? animatedLiveSatellites(now) : [], GRID_LAYER_RADII.satellites),
    };
  }
  const sky = snapshot?.sky || {};
  const dimensions = sky.dimensions || { width: 0, height: 0 };
  const width = dimensions.width || 0;
  const height = dimensions.height || 0;
  const layers = sky.layers || {};
  const dish = sky.dish || {};
  const obstructionGrid = layers.average?.length ? layers.average : layers.current;
  const satellites = active.live ? animatedLiveSatellites(now) : [];
  const dishModel = active.dish ? buildDishModel(dish) : { mesh: EMPTY_FLOAT32, outline: EMPTY_FLOAT32 };

  const scene = {
    obstructionMap: active.mask
      ? buildObstructionMesh(
        obstructionGrid,
        width,
        height,
        projection,
      )
      : EMPTY_FLOAT32,
    dishVector: azelToXYZ(dish.azimuth ?? 0, dish.elevation ?? 90),
    cosHalf: Math.cos((dish.fov_half_angle_deg ?? 55) * Math.PI / 180),
    solidLayers: [
      {
        points: dishModel.mesh,
        color: [1, 1, 1],
        alpha: 1,
      },
    ],
    layers: [],
    satellites: buildSatellitePointLayer(satellites, GRID_LAYER_RADII.satellites),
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

function logSkySummary(snapshot, projection, active, animatedSatellites, useSkyWebgl, now) {
  if (!skyDebugEnabled || (now - skyDebugState.lastSummaryAt) < 5000) {
    return;
  }
  skyDebugState.lastSummaryAt = now;
  const sky = snapshot?.sky || {};
  const dish = sky.dish || {};
  const observer = sky.observer || null;
  const tle = sky.tle || {};
  skyDebugLog("summary", {
    skyRenderer: useSkyWebgl ? "webgl" : "unavailable",
    skyWebgl: state.skyRendererSupportsWebgl,
    activeLayers: Object.entries(active)
      .filter(([, enabled]) => enabled)
      .map(([key]) => key),
    projection: projection.referenceFrame,
    observer: observer
      ? {
          latitude: observer.latitude,
          longitude: observer.longitude,
          altitude_m: observer.altitude_m,
          source: observer.source,
        }
      : null,
    dish: Number.isFinite(dish.azimuth) && Number.isFinite(dish.elevation)
      ? {
          azimuth: Number(dish.azimuth).toFixed(2),
          elevation: Number(dish.elevation).toFixed(2),
          fov_total_angle_deg: dish.fov_total_angle_deg,
        }
      : null,
    activeSegments: state.satelliteSegments.size,
    animatedSatellites: animatedSatellites.length,
    liveListCount: Array.isArray(sky.live_satellites) ? sky.live_satellites.length : 0,
    tle: {
      satelliteCount: tle.satellite_count,
      visibleCount: tle.visible_count,
      activeSegmentCount: tle.active_segment_count,
      available: tle.available,
      error: tle.error || null,
    },
    topSatellites: animatedSatellites.slice(0, 5).map((satellite) => ({
      satId: satellite.satId,
      quality: Number(satellite.quality).toFixed(3),
      elevation: Number(satellite.elevation).toFixed(2),
    })),
  });
}

function observerDisplayValue(value) {
  return Number.isFinite(Number(value)) ? String(value) : "";
}

function renderSkyView(snapshot, now = satelliteClock.now(), updateUi = true) {
  const sky = snapshot?.sky || {};
  const dimensions = sky.dimensions || { width: 0, height: 0 };
  const width = dimensions.width || 0;
  const height = dimensions.height || 0;
  const projection = normalizeProjection(width, height, sky.projection || {});
  const stats = sky.persistent_obstructions?.stats || {};
  const liveSatellites = sky.live_satellites || [];
  const tle = sky.tle || {};
  const observer = sky.observer;
  const dish = sky.dish || {};
  const useSkyWebgl = !!(state.skyRendererSupportsWebgl && skyRenderer);

  const active = {
    mask: layerInputs.mask.checked,
    live: layerInputs.live.checked,
    dish: layerInputs.dish.checked,
  };

  const animatedSatellites = updateUi && active.live ? animatedLiveSatellites(now) : [];

  skyCanvas.style.display = useSkyWebgl ? "block" : "none";
  if (useSkyWebgl) {
    try {
      skyRenderer.render(buildSkyScene(snapshot, projection, active, now));
      state.skyRenderError = "";
    } catch (error) {
      console.error("Sky WebGL draw failed.", error);
      state.skyRendererSupportsWebgl = false;
      state.skyRenderError = error?.message || "Sky WebGL draw failed.";
      skyCanvas.style.display = "none";
    }
  }
  const cameraState = useSkyWebgl && skyRenderer ? skyRenderer.getCameraState() : null;
  const cameraText = cameraState
    ? `Rotation ${(cameraState.theta * 180 / Math.PI).toFixed(0)}°, inclinaison ${(cameraState.phi * 180 / Math.PI).toFixed(0)}°, distance ${cameraState.radius.toFixed(2)}`
    : "Glisse pour tourner, molette pour zoomer";
  updateSkyCardinals(cameraState);
  updateSatelliteTooltip(cameraState, now, active.live && state.skyRendererSupportsWebgl);
  if (!updateUi && !state.skyRenderError) return;

  const obstructed = stats.obstructed_cells || 0;
  const coverage = Number.isFinite(stats.coverage) ? `${(stats.coverage * 100).toFixed(1)}% du ciel obstrue` : "Pas de stats d'obstruction";
  const observerText = observer
    ? `${observer.latitude}, ${observer.longitude}${Number.isFinite(observer.altitude_m) ? `, ${Number(observer.altitude_m).toFixed(1)} m` : ""} (${formatObserverSource(observer.source)})`
    : "observateur inconnu";
  const skyRendererLabel = useSkyWebgl ? "WebGL" : `Indisponible${state.skyRenderError ? ` (${state.skyRenderError})` : ""}`;
  const observerInputsFocused = observerInputs.includes(document.activeElement);
  if (observer && !observerInputsFocused && !state.observerSaving) {
    const manualDraft = observer.source === "manual" ? state.manualObserverDraft : null;
    observerLatitudeInput.value = manualDraft?.latitude ?? observerDisplayValue(observer.latitude);
    observerLongitudeInput.value = manualDraft?.longitude ?? observerDisplayValue(observer.longitude);
    observerAltitudeInput.value = manualDraft?.altitude ?? observerDisplayValue(observer.altitude_m);
  }
  skyStatus.innerHTML = `
    <strong>Antenne</strong> ${dish.azimuth != null && dish.elevation != null ? `${dish.azimuth.toFixed(1)}° / ${dish.elevation.toFixed(1)}°` : "direction indisponible"}<br>
    <strong>Champ</strong> ${Number.isFinite(dish.fov_total_angle_deg) ? `${Number(dish.fov_total_angle_deg).toFixed(0)}° de cone` : "indisponible"}<br>
    <strong>Camera</strong> ${escapeHtml(cameraText)}<br>
    <strong>Rendu ciel</strong> ${escapeHtml(skyRendererLabel)}<br>
    <strong>Observateur</strong> ${escapeHtml(observerText)}<br>
    <strong>Obstructions</strong> ${obstructed} cellules, ${coverage}<br>
    <strong>Projection</strong> ${escapeHtml(projection.referenceFrame)}
  `;
  skyClusters.innerHTML = `
    <strong>Satellites</strong> ${observer ? (tle.available ? `${tle.active_segment_count || tle.visible_count || animatedSatellites.length || liveSatellites.length} dans le faisceau / ${tle.satellite_count} catalogues` : escapeHtml(tle.error || "catalogue indisponible")) : "definis la position de l'observateur pour activer les satellites en direct"}<br>
    ${tle.newest_epoch_age_days > 7 ? `<strong>TLE anciens</strong> Le plus recent date de ${Math.floor(tle.newest_epoch_age_days)} jours. Positions incertaines.<br>` : ""}
    <strong>Traces</strong> ${(sky.passive_tracking?.total_events || 0)} evenements passifs
  `;
  logSkySummary(snapshot, projection, active, animatedSatellites, !!useSkyWebgl, now);
}

function updateConnectionUi(kind, detail) {
  state.connectionState = kind;
  state.connectionDetail = detail;
}

function activeExportLayer() {
  if (layerInputs.mask.checked) {
    return "average";
  }
  return "average";
}

async function triggerExport() {
  const layer = activeExportLayer();
  const response = await fetch(`/api/export?layer=${encodeURIComponent(layer)}`);
  if (!response.ok) {
    throw new Error(`Export failed with ${response.status}`);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `starlink-${layer}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function postJson(url, payload = null) {
  const response = await fetch(url, {
    method: "POST",
    headers: payload ? { "Content-Type": "application/json" } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error || `${url} failed with ${response.status}`);
  }
  return response.json();
}

for (const input of Object.values(layerInputs)) {
  input.addEventListener("change", () => {
    if (state.snapshot) {
      renderSkyView(state.snapshot);
    }
  });
}

exportButton.addEventListener("click", async () => {
  try {
    exportButton.disabled = true;
    await triggerExport();
    updateConnectionUi("open", `Couche ${activeExportLayer()} exportee en PNG.`);
  } catch (error) {
    console.error(error);
    updateConnectionUi("reconnecting", error?.message || "Echec de l'export PNG.");
  } finally {
    exportButton.disabled = false;
  }
});

tleRefreshButton.addEventListener("click", async () => {
  try {
    tleRefreshButton.disabled = true;
    tleRefreshButton.setAttribute("aria-busy", "true");
    tleRefreshStatus.textContent = "Telechargement du catalogue...";
    const result = await postJson("/api/tle/refresh");
    if (result.error) throw new Error(result.error);
    const epoch = result.newest_epoch ? new Date(result.newest_epoch).toLocaleString("fr-BE") : "inconnue";
    tleRefreshStatus.textContent = `${result.refresh_outcome === "unchanged" ? "Catalogue inchange" : "Catalogue actualise"} : ${result.satellite_count} satellites. Derniere epoque : ${epoch}.${result.source_message ? ` ${result.source_message}` : ""}${result.newest_epoch_age_days > 7 ? " Attention : le catalogue local reste ancien." : ""}`;
  } catch (error) {
    console.error(error);
    tleRefreshStatus.textContent = `Echec : ${error?.message || "source indisponible"}. Catalogue precedent conserve.`;
  } finally {
    tleRefreshButton.disabled = false;
    tleRefreshButton.removeAttribute("aria-busy");
  }
});

skyCameraResetButton?.addEventListener("click", () => {
  skyRenderer?.resetCamera?.();
  if (state.snapshot) {
    renderSkyView(state.snapshot);
  }
});

observerSaveButton.addEventListener("click", async () => {
  const draft = {
    latitude: observerLatitudeInput.value.trim(),
    longitude: observerLongitudeInput.value.trim(),
    altitude: observerAltitudeInput.value.trim() || "0",
  };
  const latitude = parseDecimalInput(draft.latitude);
  const longitude = parseDecimalInput(draft.longitude);
  const altitude = parseDecimalInput(draft.altitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(altitude)) {
    updateConnectionUi("reconnecting", "Entre une latitude, une longitude et une altitude valides.");
    return;
  }
  try {
    state.observerSaving = true;
    state.manualObserverDraft = draft;
    observerSaveButton.disabled = true;
    await postJson("/api/observer", { latitude, longitude, altitude_m: altitude });
    updateConnectionUi("open", `Position enregistree : ${draft.latitude}, ${draft.longitude}, ${draft.altitude} m. Rafraichissement des satellites en direct.`);
    await postJson("/api/tle/refresh");
  } catch (error) {
    console.error(error);
    updateConnectionUi("reconnecting", error?.message || "Echec de la mise a jour de l'observateur.");
  } finally {
    state.observerSaving = false;
    observerSaveButton.disabled = false;
  }
});

const socket = createSocketClient({
  url: wsUrl,
  onState(connectionState) {
    updateConnectionUi(
      connectionState,
      connectionState === "open" ? "WebSocket connecte a /ws." : "En attente des trames du backend.",
    );
  },
  onMessage(snapshot) {
    satelliteClock.observe(snapshot?.sky?.timestamp);
    const now = satelliteClock.now();
    state.snapshot = snapshot;
    if (snapshot?.sky?.observer?.source !== "manual") {
      state.manualObserverDraft = null;
    }
    updateSatelliteSegments(snapshot);
    renderSidebar(snapshot);
    renderSkyView(snapshot, now);
    updateConnectionUi("open", snapshot.meta?.worker_error || `${snapshot.meta?.sample_count || 0} echantillons tamponnes en direct.`);
  },
});

window.addEventListener("resize", () => {
  if (state.snapshot) {
    renderSkyView(state.snapshot);
  }
});

socket.start();

function frame() {
  const now = satelliteClock.now();
  const cameraChanged = !!skyRenderer?.tick?.();
  const animateSky = !!state.snapshot && (
    layerInputs.live.checked
    || cameraChanged
  );
  if (animateSky) {
    renderSkyView(state.snapshot, now, false);
  }
  window.requestAnimationFrame(frame);
}

frame();
