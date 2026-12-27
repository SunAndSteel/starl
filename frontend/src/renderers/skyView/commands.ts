import type REGL from "regl";
import type {
  GroundProps,
  SolidProps,
  LayerProps,
  ObstructionProps,
  LineProps,
  SatelliteProps,
} from "./types.ts";

/** Compile les shaders et les commandes regl sans modifier leur ordre d'execution. */
export function createDrawCommands(regl: REGL.Regl, groundBuffer: REGL.Buffer) {
  const blendState: REGL.DrawConfig["blend"] = {
    enable: true,
    func: {
      srcRGB: "src alpha",
      dstRGB: "one minus src alpha",
      srcAlpha: "one",
      dstAlpha: "one minus src alpha",
    },
  };

  const drawGround = regl<{}, {}, GroundProps>({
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
      uProjection: regl.prop<GroundProps, "projectionMatrix">("projectionMatrix"),
      uView: regl.prop<GroundProps, "viewMatrix">("viewMatrix"),
      uHeight: regl.prop<GroundProps, "height">("height"),
      uContact: regl.prop<GroundProps, "contact">("contact"),
    },
    primitive: "triangles",
    count: 6,
  });

  const drawSolidMesh = regl<{}, {}, SolidProps>({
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
        buffer: regl.prop<SolidProps, "buffer">("buffer"),
        size: 3,
        stride: 28,
        offset: 0,
      },
      normal: {
        buffer: regl.prop<SolidProps, "buffer">("buffer"),
        size: 3,
        stride: 28,
        offset: 12,
      },
      shade: { buffer: regl.prop<SolidProps, "buffer">("buffer"), size: 1, stride: 28, offset: 24 },
    },
    uniforms: {
      uProjection: regl.prop<SolidProps, "projectionMatrix">("projectionMatrix"),
      uView: regl.prop<SolidProps, "viewMatrix">("viewMatrix"),
      uColor: regl.prop<SolidProps, "color">("color"),
      uAlpha: regl.prop<SolidProps, "alpha">("alpha"),
    },
    primitive: "triangles",
    count: regl.prop<SolidProps, "count">("count"),
  });

  const drawLayerPoints = regl<{}, {}, LayerProps>({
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
        buffer: regl.prop<LayerProps, "buffer">("buffer"),
        size: 3,
        stride: 20,
        offset: 0,
      },
      pointSize: {
        buffer: regl.prop<LayerProps, "buffer">("buffer"),
        size: 1,
        stride: 20,
        offset: 12,
      },
      alpha: {
        buffer: regl.prop<LayerProps, "buffer">("buffer"),
        size: 1,
        stride: 20,
        offset: 16,
      },
    },
    uniforms: {
      uProjection: regl.prop<LayerProps, "projectionMatrix">("projectionMatrix"),
      uView: regl.prop<LayerProps, "viewMatrix">("viewMatrix"),
      uPixelRatio: regl.prop<LayerProps, "pixelRatio">("pixelRatio"),
      uColor: regl.prop<LayerProps, "color">("color"),
    },
    primitive: "points",
    count: regl.prop<LayerProps, "count">("count"),
  });

  const drawObstructionSurface = regl<{}, {}, ObstructionProps>({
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
      position: {
        buffer: regl.prop<ObstructionProps, "buffer">("buffer"),
        size: 3,
        stride: 32,
        offset: 0,
      },
      cell: {
        buffer: regl.prop<ObstructionProps, "buffer">("buffer"),
        size: 2,
        stride: 32,
        offset: 12,
      },
      mapCoord: {
        buffer: regl.prop<ObstructionProps, "buffer">("buffer"),
        size: 2,
        stride: 32,
        offset: 20,
      },
      obstruction: {
        buffer: regl.prop<ObstructionProps, "buffer">("buffer"),
        size: 1,
        stride: 32,
        offset: 28,
      },
    },
    uniforms: {
      uProjection: regl.prop<ObstructionProps, "projectionMatrix">("projectionMatrix"),
      uView: regl.prop<ObstructionProps, "viewMatrix">("viewMatrix"),
      uDish: regl.prop<ObstructionProps, "dishVector">("dishVector"),
      uCosHalf: regl.prop<ObstructionProps, "cosHalf">("cosHalf"),
    },
    primitive: "triangles",
    count: regl.prop<ObstructionProps, "count">("count"),
  });

  const drawLines = regl<{}, {}, LineProps>({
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
        buffer: regl.prop<LineProps, "buffer">("buffer"),
        size: 3,
        stride: 16,
        offset: 0,
      },
      alpha: {
        buffer: regl.prop<LineProps, "buffer">("buffer"),
        size: 1,
        stride: 16,
        offset: 12,
      },
    },
    uniforms: {
      uProjection: regl.prop<LineProps, "projectionMatrix">("projectionMatrix"),
      uView: regl.prop<LineProps, "viewMatrix">("viewMatrix"),
      uColor: regl.prop<LineProps, "color">("color"),
    },
    primitive: regl.prop<LineProps, "primitive">("primitive"),
    count: regl.prop<LineProps, "count">("count"),
    lineWidth: 1,
  });

  const drawSatellites = regl<{}, {}, SatelliteProps>({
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
        buffer: regl.prop<SatelliteProps, "buffer">("buffer"),
        size: 3,
        stride: 24,
        offset: 0,
      },
      pointSize: {
        buffer: regl.prop<SatelliteProps, "buffer">("buffer"),
        size: 1,
        stride: 24,
        offset: 12,
      },
      quality: {
        buffer: regl.prop<SatelliteProps, "buffer">("buffer"),
        size: 1,
        stride: 24,
        offset: 16,
      },
      opacity: {
        buffer: regl.prop<SatelliteProps, "buffer">("buffer"),
        size: 1,
        stride: 24,
        offset: 20,
      },
    },
    uniforms: {
      uProjection: regl.prop<SatelliteProps, "projectionMatrix">("projectionMatrix"),
      uView: regl.prop<SatelliteProps, "viewMatrix">("viewMatrix"),
      uPixelRatio: regl.prop<SatelliteProps, "pixelRatio">("pixelRatio"),
    },
    primitive: "points",
    count: regl.prop<SatelliteProps, "count">("count"),
  });

  return {
    drawGround,
    drawSolidMesh,
    drawLayerPoints,
    drawObstructionSurface,
    drawLines,
    drawSatellites,
  };
}
