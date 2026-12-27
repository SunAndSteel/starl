import type REGL from "regl";

/** Matrices et densité de pixels communes au rendu et à la caméra */
export type CameraUniforms = {
  projectionMatrix: Float32Array;
  viewMatrix: Float32Array;
  pixelRatio: number;
};

/** Flux de sommets déjà transferé sur le GPU. */
export type BufferProps = { buffer: REGL.Buffer; count: number };
export type GroundProps = CameraUniforms & { height: number; contact: number };
export type SolidProps = CameraUniforms & BufferProps & { color: number[]; alpha: number };
export type LayerProps = CameraUniforms & BufferProps & { color: number[] };
export type ObstructionProps = CameraUniforms &
  BufferProps & { dishVector: number[]; cosHalf: number };
export type LineProps = LayerProps & { primitive: REGL.PrimitiveType };
export type SatelliteProps = CameraUniforms & BufferProps;

/** Données nécessaires au rendu */
export type SceneData = {
  obstructionMap: Float32Array;
  dishVector: number[];
  cosHalf: number;
  solidLayers: Array<{ points: Float32Array; color: number[]; alpha: number }>;
  layers: Array<{ points: Float32Array; color: number[] }>;
  satellites: Float32Array;
  lineLayers: Array<{ points: Float32Array; color: number[]; primitive: REGL.PrimitiveType }>;
};
