import type REGL from "regl";

const EMPTY_FLOATS = new Float32Array(0);

/** Réutilise un buffer dynamique */
export function createStream(regl: REGL.Regl, components: number) {
  let uploadedData: Float32Array | null = null;
  const buffer = regl.buffer({
    usage: "dynamic",
    type: "float",
    data: EMPTY_FLOATS,
  });

  return {
    props(values: Float32Array | undefined) {
      const data = values?.length ? values : EMPTY_FLOATS;
      // Optimisation : éviter de retransmettre un tableau inchangé.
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

export function createStaticGeometry(
  regl: REGL.Regl,
  data: Float32Array,
  components: number,
  primitive: REGL.PrimitiveType = "line strip",
  color = [1, 1, 1],
) {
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
