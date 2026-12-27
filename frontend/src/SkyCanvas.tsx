import { useEffect, useRef } from "react";
import { createSkyScene } from "./skyScene";
import type { RefObject } from "react";
import type { Layers, MonitorSnapshot, SceneStatus, SkyScene } from "./types";

type SkyCanvasProps = {
  snapshot: MonitorSnapshot | undefined;
  layers: Layers;
  sceneRef: RefObject<SkyScene | null>;
  onStatus(status: SceneStatus): void;
};

export function SkyCanvas({
  snapshot,
  layers,
  sceneRef,
  onStatus,
}: SkyCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const cardinalsRef = useRef<Record<string, HTMLSpanElement | null>>({});

  useEffect(() => {
    if (!canvasRef.current || !stageRef.current || !tooltipRef.current) return;
    const scene = createSkyScene({
      skyCanvas: canvasRef.current,
      skyStage: stageRef.current,
      satelliteTooltip: tooltipRef.current,
      skyCardinals: cardinalsRef.current,
      onStatus,
    });
    sceneRef.current = scene;
    return () => {
      sceneRef.current = null;
      scene.destroy();
    };
  }, [sceneRef, onStatus]);

  useEffect(() => {
    sceneRef.current?.update(snapshot, layers);
  }, [snapshot, layers, sceneRef]);

  return (
    <div className="sky-main">
      <div className="sky-stage" ref={stageRef}>
        <canvas
          id="sky-scene"
          ref={canvasRef}
          aria-label="Ciel Starlink en 3D"
        />
        <div className="sky-cardinals" aria-hidden="true">
          {Object.entries({ n: "N", s: "S", e: "E", o: "O" }).map(
            ([id, label]) => (
              <span
                key={id}
                id={`sky-cardinal-${id}`}
                className="sky-cardinal"
                ref={(node) => {
                  cardinalsRef.current[label] = node;
                }}
              >
                {label}
              </span>
            ),
          )}
        </div>
        <div
          ref={tooltipRef}
          className="satellite-tooltip"
          role="tooltip"
          hidden
        />
      </div>
    </div>
  );
}
