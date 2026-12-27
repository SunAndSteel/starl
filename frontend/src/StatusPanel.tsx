import { formatBps, formatMs, formatPct, formatUptime } from "./format";
import type { MonitorSnapshot } from "./types";

type StatusPanelProps = {
  snapshot: MonitorSnapshot | undefined;
};

export function StatusPanel({ snapshot }: StatusPanelProps) {
  const status = snapshot?.status ?? {};
  const sky = snapshot?.sky ?? {};
  const dish = sky.dish ?? {};
  const tle = sky.tle ?? {};
  const observer = sky.observer;
  const stats = sky.persistent_obstructions?.stats ?? {};
  const metrics = [
    ["Latency", formatMs(status.latency_ms)],
    ["Packet loss", formatPct(status.drop_rate)],
    ["Downlink", formatBps(status.downlink_bps)],
    ["Uplink", formatBps(status.uplink_bps)],
    ["Uptime", formatUptime(status.uptime_s)],
  ];

  return (
    <section className="sidebar-card status-card">
      <div id="status-grid" className="metric-grid">
        {metrics.map(([label, value]) => (
          <div className="metric" key={label}>
            <span className="metric-label">{label}</span>
            <span className="metric-value">{value}</span>
          </div>
        ))}
      </div>
      <div className="sky-footer">
        <div id="sky-status" className="sky-meta">
          <strong>Dish</strong>{" "}
          {dish.azimuth != null && dish.elevation != null
            ? `${dish.azimuth.toFixed(1)}° / ${dish.elevation.toFixed(1)}°`
            : "direction unavailable"}
          <br />
          <strong>Field of view</strong>{" "}
          {dish.fov_total_angle_deg != null
            ? `${dish.fov_total_angle_deg.toFixed(0)}° cone`
            : "unavailable"}
          <br />
          <strong>Position</strong>{" "}
          {observer
            ? `${observer.latitude}, ${observer.longitude}${observer.altitude_m != null ? `, ${observer.altitude_m} m` : ""} (${observer.source === "manual" ? "manual" : observer.source || "observer"})`
            : "unknown position"}
          <br />
          <strong>Obstructions</strong> {stats.obstructed_cells || 0} cells,{" "}
          {stats.coverage != null
            ? `${(stats.coverage * 100).toFixed(1)}% of sky obstructed`
            : "no statistics"}
          <br />
          <strong>Projection</strong> {sky.projection?.reference_frame || "FRAME_EARTH"}
        </div>
        <div id="sky-clusters" className="sky-meta sky-meta-right">
          <strong>Satellites</strong>{" "}
          {observer
            ? tle.available
              ? `${tle.active_segment_count ?? tle.visible_count ?? sky.live_satellites?.length ?? 0} in beam / ${tle.satellite_count ?? 0} cataloged`
              : tle.error || "catalog unavailable"
            : "unknown position"}
          <br />
          {(tle.newest_epoch_age_days ?? 0) > 7 && (
            <>
              <strong>Outdated TLEs</strong> The latest is{" "}
              {Math.floor(tle.newest_epoch_age_days ?? 0)} days old. Positions are uncertain.
              <br />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
