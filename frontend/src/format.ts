export function formatBps(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) {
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

export function formatMs(value: number | null | undefined) {
  return value != null && Number.isFinite(value)
    ? `${value.toFixed(1)} ms`
    : "n/d";
}

export function formatPct(value: number | null | undefined) {
  return value != null && Number.isFinite(value)
    ? `${(value * 100).toFixed(2)}%`
    : "n/d";
}

export function formatUptime(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds)) {
    return "n/d";
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  return `${hours}h ${minutes.toString().padStart(2, "0")}m ${secs.toString().padStart(2, "0")}s`;
}
