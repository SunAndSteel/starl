export type Observer = {
  latitude: number;
  longitude: number;
  altitude_m?: number;
  source?: string;
};

export type ObserverDraft = {
  latitude: string;
  longitude: string;
  altitude: string;
};
export type Layers = { mask: boolean; live: boolean; dish: boolean };
export type ConnectionState = "connecting" | "open" | "reconnecting";
export type SceneStatus = { renderer: string; error: string; camera: string };

export type SatelliteSegment = {
  segment_id: string;
  sat_id: string;
  norad_id?: number;
  name?: string;
  t_entry: number;
  t_exit: number;
  track: Array<[number, number, number]>;
  quality_track: Array<[number, number]>;
  beam_quality_track?: Array<[number, number]>;
};

export type Dish = {
  azimuth?: number;
  elevation?: number;
  fov_half_angle_deg?: number;
  fov_total_angle_deg?: number;
};

export type TleStatus = {
  available?: boolean;
  satellite_count?: number;
  visible_count?: number;
  active_segment_count?: number;
  error?: string | null;
  newest_epoch?: string | null;
  newest_epoch_age_days?: number | null;
  refresh_outcome?: string;
  source_message?: string;
};

// FastAPI currently returns plain dictionaries without an OpenAPI response model.
export type MonitorSnapshot = {
  generated_at?: string | null;
  status?: {
    state?: string;
    latency_ms?: number | null;
    drop_rate?: number | null;
    downlink_bps?: number | null;
    uplink_bps?: number | null;
    uptime_s?: number | null;
  };
  meta?: { sample_count?: number; worker_error?: string | null };
  sky?: {
    timestamp?: string;
    generated_at?: number;
    dimensions?: { width: number; height: number };
    projection?: {
      center_x?: number;
      center_y?: number;
      radius?: number;
      min_elevation_deg?: number;
      reference_frame?: string;
    };
    layers?: { average?: Array<Array<number>>; current?: Array<Array<number>> };
    observer?: Observer | null;
    dish?: Dish;
    satellite_segments?: Array<SatelliteSegment>;
    live_satellites?: ReadonlyArray<unknown>;
    persistent_obstructions?: {
      stats?: { obstructed_cells?: number; coverage?: number };
    };
    passive_tracking?: { total_events?: number };
    tle?: TleStatus;
  };
};

export type SkyScene = {
  update(snapshot: MonitorSnapshot | undefined, layers: Layers): void;
  resetCamera(): void;
  destroy(): void;
};
