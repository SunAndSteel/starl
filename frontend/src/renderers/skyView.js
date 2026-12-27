import createREGL from "regl";
import { azelToXYZ } from "../skyMath.js";
import { createOrbitCamera } from "./orbitCamera.js";

const EMPTY_FLOATS = new Float32Array(0);
const GUIDE_RADIUS = 1.002;

function createStream(regl, components) {
  let uploadedData = null;
  const buffer = regl.buffer({
    usage: "dynamic",
    type: "float",
    data: EMPTY_FLOATS,
  });

  return {
    props(values) {
      const data = values?.length ? values : EMPTY_FLOATS;
      if (data !== uploadedData) {
        buffer({ usage: "dynamic", type: "float", data });
        uploadedData = data;
      }
      return {
        buffer,
        count: Math.floor(data.length / components),
      };
    },
    destroy() {
      buffer.destroy();
    },
  };
}

function createStaticGeometry(regl, data, components, primitive = "line strip", color = [1, 1, 1]) {
  const buffer = regl.buffer({
    usage: "static",
    type: "float",
    data,
  });

  return {
    buffer,
    count: Math.floor(data.length / components),
    primitive,
    color,
    destroy() {
      buffer.destroy();
    },
  };
}

function scaleVector(vector, radius) {
  return [
    vector[0] * radius,
    vector[1] * radius,
    vector[2] * radius,
  ];
}

function buildElevationRing(elevationDeg, radius = GUIDE_RADIUS, segments = 160, alpha = 0.12) {
  const values = [];
  for (let index = 0; index <= segments; index += 1) {
    const azimuth = (index / segments) * 360;
    const point = scaleVector(azelToXYZ(azimuth, elevationDeg), radius);
    values.push(point[0], point[1], point[2], alpha);
  }
  return new Float32Array(values);
}

function buildMeridian(azimuthDeg, radius = GUIDE_RADIUS, segments = 56, alpha = 0.1) {
  const values = [];
  for (let index = 0; index <= segments; index += 1) {
    const elevation = (index / segments) * 90;
    const point = scaleVector(azelToXYZ(azimuthDeg, elevation), radius);
    values.push(point[0], point[1], point[2], alpha);
  }
  return new Float32Array(values);
}

function createGuideGeometry(regl) {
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

export function createSkyRenderer(canvas) {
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
    [-3, -3], [3, -3], [3, 3],
    [-3, -3], [3, 3], [-3, 3],
  ]);

  const blendState = {
    enable: true,
    func: {
      srcRGB: "src alpha",
      dstRGB: "one minus src alpha",
      srcAlpha: "one",
      dstAlpha: "one minus src alpha",
    },
  };

  const drawGround = regl({
    blend: blendState,
    depth: { enable: true, mask: true },
    cull: { enable: false },
    vert: `
      precision highp float;
      attribute vec2 position;
      uniform mat4 uProjection, uView;
      uniform float uHeight;
      varying vec2 vGround;
      void main() {
        vGround = position;
        gl_Position = uProjection * uView * vec4(position.x, uHeight, position.y, 1.0);
      }
    `,
    frag: `
      ${regl.hasExtension("OES_standard_derivatives") ? "#extension GL_OES_standard_derivatives : enable" : ""}
      precision highp float;
      varying vec2 vGround;
      uniform float uContact;
      float grid(float spacing) {
        vec2 cell = vGround / spacing;
        vec2 width = ${regl.hasExtension("OES_standard_derivatives") ? "max(fwidth(cell), vec2(0.0001))" : "vec2(0.025)"};
        vec2 distanceToLine = abs(fract(cell - 0.5) - 0.5) / width;
        float line = 1.0 - min(min(distanceToLine.x, distanceToLine.y), 1.0);
        return line * (1.0 - smoothstep(0.25, 0.8, max(width.x, width.y)));
      }
      void main() {
        float distanceFromCenter = length(vGround);
        float fade = 1.0 - smoothstep(1.25, 2.8, distanceFromCenter);
        if (fade < 0.005) discard;
        float contact = exp(-dot(vGround / vec2(0.12, 0.16), vGround / vec2(0.12, 0.16))) * uContact;
        float shade = (0.035 + grid(0.1) * 0.025 + grid(0.5) * 0.055) * (1.0 - contact * 0.85);
        gl_FragColor = vec4(vec3(shade), fade);
      }
    `,
    attributes: { position: groundBuffer },
    uniforms: {
      uProjection: regl.prop("projectionMatrix"),
      uView: regl.prop("viewMatrix"),
      uHeight: regl.prop("height"),
      uContact: regl.prop("contact"),
    },
    primitive: "triangles",
    count: 6,
  });

  const drawSolidMesh = regl({
    blend: blendState,
    depth: {
      enable: true,
      mask: true,
    },
    cull: {
      enable: false,
    },
    frag: `
      precision mediump float;
      uniform vec3 uColor;
      uniform float uAlpha;
      varying float vShade;
      varying vec3 vNormal;

      void main() {
        vec3 normal = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        float light = 0.36 + 0.64 * max(dot(normal, normalize(vec3(-0.4, 0.7, 0.8))), 0.0);
        gl_FragColor = vec4(uColor * vShade * light, uAlpha);
      }
    `,
    vert: `
      precision mediump float;
      attribute vec3 position;
      attribute vec3 normal;
      attribute float shade;
      uniform mat4 uProjection;
      uniform mat4 uView;
      varying float vShade;
      varying vec3 vNormal;

      void main() {
        gl_Position = uProjection * uView * vec4(position, 1.0);
        vShade = shade;
        vNormal = mat3(uView) * normal;
      }
    `,
    attributes: {
      position: {
        buffer: regl.prop("buffer"),
        size: 3,
        stride: 28,
        offset: 0,
      },
      normal: { buffer: regl.prop("buffer"), size: 3, stride: 28, offset: 12 },
      shade: { buffer: regl.prop("buffer"), size: 1, stride: 28, offset: 24 },
    },
    uniforms: {
      uProjection: regl.prop("projectionMatrix"),
      uView: regl.prop("viewMatrix"),
      uColor: regl.prop("color"),
      uAlpha: regl.prop("alpha"),
    },
    primitive: "triangles",
    count: regl.prop("count"),
  });

  const drawLayerPoints = regl({
    blend: blendState,
    depth: {
      enable: true,
      mask: false,
    },
    frag: `
      precision mediump float;
      uniform vec3 uColor;
      varying float vAlpha;

      void main() {
        vec2 centered = gl_PointCoord * 2.0 - 1.0;
        float radius = length(centered);
        if (radius > 1.0) {
          discard;
        }
        float falloff = 1.0 - smoothstep(0.32, 1.0, radius);
        gl_FragColor = vec4(uColor, vAlpha * falloff);
      }
    `,
    vert: `
      precision mediump float;
      attribute vec3 position;
      attribute float pointSize;
      attribute float alpha;
      uniform mat4 uProjection;
      uniform mat4 uView;
      uniform float uPixelRatio;
      varying float vAlpha;

      void main() {
        gl_Position = uProjection * uView * vec4(position, 1.0);
        gl_PointSize = max(1.0, pointSize * uPixelRatio);
        vAlpha = alpha;
      }
    `,
    attributes: {
      position: {
        buffer: regl.prop("buffer"),
        size: 3,
        stride: 20,
        offset: 0,
      },
      pointSize: {
        buffer: regl.prop("buffer"),
        size: 1,
        stride: 20,
        offset: 12,
      },
      alpha: {
        buffer: regl.prop("buffer"),
        size: 1,
        stride: 20,
        offset: 16,
      },
    },
    uniforms: {
      uProjection: regl.prop("projectionMatrix"),
      uView: regl.prop("viewMatrix"),
      uPixelRatio: regl.prop("pixelRatio"),
      uColor: regl.prop("color"),
    },
    primitive: "points",
    count: regl.prop("count"),
  });

  const drawObstructionSurface = regl({
    blend: blendState,
    depth: { enable: true, mask: false },
    cull: { enable: false },
    vert: `
      precision highp float;
      attribute vec3 position;
      attribute vec2 cell;
      attribute vec2 mapCoord;
      attribute float obstruction;
      uniform mat4 uProjection;
      uniform mat4 uView;
      varying vec3 vDirection;
      varying vec2 vCell;
      varying vec2 vMapCoord;
      varying float vObstruction;
      void main() {
        gl_Position = uProjection * uView * vec4(position, 1.0);
        vDirection = position;
        vCell = cell;
        vMapCoord = mapCoord;
        vObstruction = obstruction;
      }
    `,
    frag: `
      precision highp float;
      uniform vec3 uDish;
      uniform float uCosHalf;
      varying vec3 vDirection;
      varying vec2 vCell;
      varying vec2 vMapCoord;
      varying float vObstruction;
      void main() {
        float alignment = dot(normalize(vDirection), uDish);
        if (dot(vMapCoord, vMapCoord) > 1.0 || alignment <= uCosHalf) discard;
        vec2 edge = min(vCell, 1.0 - vCell);
        float grid = 1.0 - smoothstep(0.0, 0.045, min(edge.x, edge.y));
        float borderFade = smoothstep(0.0, 0.012, alignment - uCosHalf);
        float strength = pow(clamp(vObstruction, 0.0, 1.0), 0.65);
        float alpha = (0.035 + strength * 0.64 + grid * 0.025) * borderFade;
        gl_FragColor = vec4(vec3(0.82 + strength * 0.18), alpha);
      }
    `,
    attributes: {
      position: { buffer: regl.prop("buffer"), size: 3, stride: 32, offset: 0 },
      cell: { buffer: regl.prop("buffer"), size: 2, stride: 32, offset: 12 },
      mapCoord: { buffer: regl.prop("buffer"), size: 2, stride: 32, offset: 20 },
      obstruction: { buffer: regl.prop("buffer"), size: 1, stride: 32, offset: 28 },
    },
    uniforms: {
      uProjection: regl.prop("projectionMatrix"),
      uView: regl.prop("viewMatrix"),
      uDish: regl.prop("dishVector"),
      uCosHalf: regl.prop("cosHalf"),
    },
    primitive: "triangles",
    count: regl.prop("count"),
  });

  const drawLines = regl({
    blend: blendState,
    depth: {
      enable: true,
      mask: false,
    },
    frag: `
      precision mediump float;
      uniform vec3 uColor;
      varying float vAlpha;

      void main() {
        gl_FragColor = vec4(uColor, vAlpha);
      }
    `,
    vert: `
      precision mediump float;
      attribute vec3 position;
      attribute float alpha;
      uniform mat4 uProjection;
      uniform mat4 uView;
      varying float vAlpha;

      void main() {
        gl_Position = uProjection * uView * vec4(position, 1.0);
        vAlpha = alpha;
      }
    `,
    attributes: {
      position: {
        buffer: regl.prop("buffer"),
        size: 3,
        stride: 16,
        offset: 0,
      },
      alpha: {
        buffer: regl.prop("buffer"),
        size: 1,
        stride: 16,
        offset: 12,
      },
    },
    uniforms: {
      uProjection: regl.prop("projectionMatrix"),
      uView: regl.prop("viewMatrix"),
      uColor: regl.prop("color"),
    },
    primitive: regl.prop("primitive"),
    count: regl.prop("count"),
    lineWidth: 1,
  });

  const drawSatellites = regl({
    blend: blendState,
    depth: {
      enable: true,
      mask: false,
    },
    frag: `
      precision mediump float;
      varying float vQuality;
      varying float vOpacity;

      vec3 qualityToColor(float q) {
        if (q > 0.5) {
          float t = (q - 0.5) * 2.0;
          return mix(vec3(1.0, 1.0, 0.0), vec3(0.0, 1.0, 0.0), t);
        }
        float t = q * 2.0;
        return mix(vec3(1.0, 0.0, 0.0), vec3(1.0, 1.0, 0.0), t);
      }

      void main() {
        vec2 centered = gl_PointCoord * 2.0 - 1.0;
        float radius = length(centered);
        if (radius > 1.0) {
          discard;
        }
        float halo = 1.0 - smoothstep(0.2, 1.0, radius);
        float core = 1.0 - smoothstep(0.12, 0.32, radius);
        vec3 color = qualityToColor(clamp(vQuality, 0.0, 1.0));
        float alpha = vOpacity * (halo * 0.35 + core * 0.65);
        gl_FragColor = vec4(mix(color, vec3(1.0), core * 0.4), alpha);
      }
    `,
    vert: `
      precision mediump float;
      attribute vec3 position;
      attribute float pointSize;
      attribute float quality;
      attribute float opacity;
      uniform mat4 uProjection;
      uniform mat4 uView;
      uniform float uPixelRatio;
      varying float vQuality;
      varying float vOpacity;

      void main() {
        gl_Position = uProjection * uView * vec4(position, 1.0);
        gl_PointSize = max(3.0, pointSize * uPixelRatio);
        vQuality = quality;
        vOpacity = opacity;
      }
    `,
    attributes: {
      position: {
        buffer: regl.prop("buffer"),
        size: 3,
        stride: 24,
        offset: 0,
      },
      pointSize: {
        buffer: regl.prop("buffer"),
        size: 1,
        stride: 24,
        offset: 12,
      },
      quality: {
        buffer: regl.prop("buffer"),
        size: 1,
        stride: 24,
        offset: 16,
      },
      opacity: {
        buffer: regl.prop("buffer"),
        size: 1,
        stride: 24,
        offset: 20,
      },
    },
    uniforms: {
      uProjection: regl.prop("projectionMatrix"),
      uView: regl.prop("viewMatrix"),
      uPixelRatio: regl.prop("pixelRatio"),
    },
    primitive: "points",
    count: regl.prop("count"),
  });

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

  function drawLineBatch(cameraState, points, color, primitive = "line strip") {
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
    render(scene) {
      const layout = resize();
      const cameraState = {
        ...camera.getMatrices(layout.aspect),
        pixelRatio: layout.pixelRatio,
      };

      regl.clear({ color: [0, 0, 0, 0], depth: 1 });

      // The ground follows the lowest solid dish vertex, without moving sky directions.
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
