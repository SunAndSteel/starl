import type { ObserverDraft } from "./types";

export const stateQueryKey = ["monitor-state"];

export async function requestJson<TResponse>(
  url: string,
  options: RequestInit = {},
): Promise<TResponse> {
  const response = await fetch(url, options);
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.error) {
    throw new Error(
      result?.error || result?.detail || `${url} : HTTP ${response.status}`,
    );
  }
  if (result === null) throw new Error(`${url} : reponse JSON invalide`);
  return result;
}

export function postJson<TResponse>(
  url: string,
  payload?: unknown,
): Promise<TResponse> {
  return requestJson<TResponse>(url, {
    method: "POST",
    headers: payload ? { "Content-Type": "application/json" } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
}

export function parseObserverDraft(draft: ObserverDraft) {
  const parseDecimal = (value: string) => {
    const normalized = String(value ?? "")
      .trim()
      .replace(/\s+/g, "")
      .replace(",", ".");
    return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)
      ? Number(normalized)
      : NaN;
  };
  const latitude = parseDecimal(draft.latitude);
  const longitude = parseDecimal(draft.longitude);
  const altitude = parseDecimal(draft.altitude.trim() || "0");
  if (
    ![latitude, longitude, altitude].every(Number.isFinite) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    throw new Error(
      "Entre une latitude, une longitude et une altitude valides.",
    );
  }
  return { latitude, longitude, altitude_m: altitude };
}

export async function exportPng() {
  const response = await fetch("/api/export?layer=average");
  if (!response.ok) throw new Error(`Export PNG : HTTP ${response.status}`);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = "starlink-average.png";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
