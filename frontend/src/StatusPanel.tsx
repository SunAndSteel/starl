import { formatBps, formatMs, formatPct, formatUptime } from "./format";
import type { ConnectionState, MonitorSnapshot, SceneStatus } from "./types";

type StatusPanelProps = {
  snapshot: MonitorSnapshot | undefined;
  connection: ConnectionState;
  sceneStatus: SceneStatus;
};

export function StatusPanel({
  snapshot,
  connection,
  sceneStatus,
}: StatusPanelProps) {
  const status = snapshot?.status ?? {};
  const meta = snapshot?.meta ?? {};
  const sky = snapshot?.sky ?? {};
  const dish = sky.dish ?? {};
  const tle = sky.tle ?? {};
  const observer = sky.observer;
  const stats = sky.persistent_obstructions?.stats ?? {};
  const metrics = [
    ["Etat", status.state || "Inconnu"],
    ["Latence", formatMs(status.latency_ms)],
    ["Perte", formatPct(status.drop_rate)],
    ["Descendant", formatBps(status.downlink_bps)],
    ["Montant", formatBps(status.uplink_bps)],
    ["Uptime", formatUptime(status.uptime_s)],
    ["Echantillons", String(meta.sample_count || 0)],
    ["Service", meta.worker_error ? "Erreur" : "OK"],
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
          <strong>Connexion</strong>{" "}
          {connection === "open" ? "En direct" : "Reconnexion"}
          <br />
          <strong>Antenne</strong>{" "}
          {dish.azimuth != null && dish.elevation != null
            ? `${dish.azimuth.toFixed(1)}° / ${dish.elevation.toFixed(1)}°`
            : "direction indisponible"}
          <br />
          <strong>Champ</strong>{" "}
          {dish.fov_total_angle_deg != null
            ? `${dish.fov_total_angle_deg.toFixed(0)}° de cône`
            : "indisponible"}
          <br />
          <strong>Caméra</strong> {sceneStatus.camera}
          <br />
          <strong>Rendu ciel</strong> {sceneStatus.renderer}
          {sceneStatus.error ? ` (${sceneStatus.error})` : ""}
          <br />
          <strong>Observateur</strong>{" "}
          {observer
            ? `${observer.latitude}, ${observer.longitude}${observer.altitude_m != null ? `, ${observer.altitude_m} m` : ""} (${observer.source === "manual" ? "manuel" : observer.source || "observateur"})`
            : "observateur inconnu"}
          <br />
          <strong>Obstructions</strong> {stats.obstructed_cells || 0} cellules,{" "}
          {stats.coverage != null
            ? `${(stats.coverage * 100).toFixed(1)}% du ciel obstrué`
            : "pas de statistiques"}
          <br />
          <strong>Projection</strong>{" "}
          {sky.projection?.reference_frame || "FRAME_EARTH"}
        </div>
        <div id="sky-clusters" className="sky-meta sky-meta-right">
          <strong>Satellites</strong>{" "}
          {observer
            ? tle.available
              ? `${tle.active_segment_count ?? tle.visible_count ?? sky.live_satellites?.length ?? 0} dans le faisceau / ${tle.satellite_count ?? 0} catalogués`
              : tle.error || "catalogue indisponible"
            : "observateur inconnu"}
          <br />
          {(tle.newest_epoch_age_days ?? 0) > 7 && (
            <>
              <strong>TLE anciens</strong> Le plus récent date de{" "}
              {Math.floor(tle.newest_epoch_age_days ?? 0)} jours. Positions
              incertaines.
              <br />
            </>
          )}
          <strong>Traces</strong> {sky.passive_tracking?.total_events || 0}{" "}
          événements passifs
        </div>
      </div>
    </section>
  );
}
