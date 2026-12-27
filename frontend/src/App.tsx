import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Download,
  LocateFixed,
  RotateCcw,
  RefreshCw,
  Settings2,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { exportPng, parseObserverDraft, postJson, stateQueryKey } from "./api";
import { SkyCanvas } from "./SkyCanvas";
import { StatusPanel } from "./StatusPanel";
import { useMonitorState } from "./useMonitorState";
import type {
  Layers,
  Observer,
  ObserverDraft,
  SceneStatus,
  SkyScene,
  TleStatus,
} from "./types";

function Panel({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <aside
      id={id}
      className="sky-sidebar"
      popover="auto"
      aria-labelledby={`${id}-title`}
    >
      <div className="overlay-heading">
        <h2 id={`${id}-title`}>{title}</h2>
        <button
          className="scene-tool"
          type="button"
          popoverTarget={id}
          popoverTargetAction="hide"
          aria-label={`Fermer ${title}`}
          title="Fermer"
        >
          <X aria-hidden="true" />
        </button>
      </div>
      {children}
    </aside>
  );
}

function ObserverForm({ observer }: { observer: Observer | null | undefined }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<ObserverDraft | null>(null);
  const values = draft ?? {
    latitude: observer ? String(observer.latitude) : "",
    longitude: observer ? String(observer.longitude) : "",
    altitude: observer?.altitude_m != null ? String(observer.altitude_m) : "",
  };
  const save = useMutation({
    mutationFn: async (submitted: ObserverDraft) => {
      await postJson("/api/observer", parseObserverDraft(submitted));
      // Saving the position succeeds independently of a catalogue download.
      try {
        await postJson("/api/tle/refresh");
        return "Position enregistrée.";
      } catch (error) {
        return `Position enregistrée. Rafraîchissement TLE : ${error instanceof Error ? error.message : "échec"}`;
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: stateQueryKey }),
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(values);
      }}
    >
      <p className="control-heading">Observateur</p>
      <div className="observer-fields">
        {(
          [
            ["latitude", "Latitude"],
            ["longitude", "Longitude"],
            ["altitude", "Altitude m"],
          ] as const
        ).map(([field, label]) => (
          <input
            key={field}
            id={`observer-${field}`}
            className="observer-input"
            type="text"
            inputMode="decimal"
            spellCheck={false}
            aria-label={label}
            placeholder={label}
            value={values[field]}
            onChange={(event) =>
              setDraft({ ...values, [field]: event.target.value })
            }
          />
        ))}
      </div>
      <button
        id="observer-save-button"
        className="ghost-button ghost-button-compact"
        type="submit"
        disabled={save.isPending}
        aria-busy={save.isPending}
      >
        <LocateFixed size={16} aria-hidden="true" /> Définir position
      </button>
      <p className="refresh-status" role="status">
        {save.error?.message ?? save.data}
      </p>
    </form>
  );
}

function CatalogActions({ onResetCamera }: { onResetCamera(): void }) {
  const queryClient = useQueryClient();
  const download = useMutation({ mutationFn: exportPng });
  const refresh = useMutation({
    mutationFn: () => postJson<TleStatus>("/api/tle/refresh"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: stateQueryKey }),
  });
  const catalog = refresh.data;
  const epoch = catalog?.newest_epoch
    ? new Date(catalog.newest_epoch).toLocaleString("fr-BE")
    : "inconnue";
  const refreshMessage = refresh.isPending
    ? "Téléchargement du catalogue..."
    : refresh.error
      ? `Échec : ${refresh.error.message}. Catalogue précédent conservé.`
      : catalog
        ? `${catalog.refresh_outcome === "unchanged" ? "Catalogue inchangé" : "Catalogue actualisé"} : ${catalog.satellite_count ?? 0} satellites. Dernière époque : ${epoch}.${catalog.source_message ? ` ${catalog.source_message}` : ""}${(catalog.newest_epoch_age_days ?? 0) > 7 ? " Attention : le catalogue local reste ancien." : ""}`
        : "";

  return (
    <div className="action-stack">
      <button
        id="export-button"
        className="ghost-button ghost-button-compact"
        type="button"
        disabled={download.isPending}
        onClick={() => download.mutate()}
      >
        <Download size={16} aria-hidden="true" /> Exporter PNG
      </button>
      <p className="refresh-status" role="status">
        {download.error?.message ?? (download.isSuccess ? "PNG exporté." : "")}
      </p>
      <button
        id="tle-refresh-button"
        className="ghost-button ghost-button-compact"
        type="button"
        disabled={refresh.isPending}
        aria-busy={refresh.isPending}
        onClick={() => refresh.mutate()}
      >
        <RefreshCw size={16} aria-hidden="true" /> Rafraîchir TLE
      </button>
      <p id="tle-refresh-status" className="refresh-status" role="status">
        {refreshMessage}
      </p>
      <button
        id="sky-camera-reset"
        className="ghost-button ghost-button-compact"
        type="button"
        onClick={onResetCamera}
      >
        <RotateCcw size={16} aria-hidden="true" /> Réinitialiser la caméra
      </button>
    </div>
  );
}

export function App() {
  const { data: snapshot, connection, error, isPending } = useMonitorState();
  const [layers, setLayers] = useState<Layers>({
    mask: true,
    live: true,
    dish: true,
  });
  const [sceneStatus, setSceneStatus] = useState<SceneStatus>({
    renderer: "Chargement",
    error: "",
    camera: "",
  });
  const sceneRef = useRef<SkyScene | null>(null);

  return (
    <>
      <header className="masthead">
        <div>
          <p className="eyebrow">Starlink</p>
        </div>
        <nav className="scene-tools" aria-label="Panneaux de la vue">
          <button
            className="scene-tool"
            type="button"
            popoverTarget="config-panel"
            aria-label="Configuration"
            title="Configuration"
          >
            <Settings2 aria-hidden="true" />
          </button>
          <button
            className="scene-tool"
            type="button"
            popoverTarget="status-panel"
            aria-label="Statut en direct"
            title="Statut en direct"
          >
            <Activity aria-hidden="true" />
          </button>
        </nav>
      </header>
      <section className="sky-card">
        <div className="sky-layout">
          <Panel id="config-panel" title="Configuration">
            <section className="sidebar-card control-card">
              <ObserverForm observer={snapshot?.sky?.observer} />
              <CatalogActions
                onResetCamera={() => sceneRef.current?.resetCamera()}
              />
            </section>
            <section className="sidebar-card control-card">
              <p className="control-heading">Couches</p>
              <div className="layer-stack">
                {(
                  [
                    ["mask", "Carte d'obstruction"],
                    ["live", "Satellites en direct"],
                    ["dish", "Vecteur de l'antenne"],
                  ] as const
                ).map(([layer, label]) => (
                  <label key={layer} className="layer-pill">
                    <input
                      id={`layer-${layer}`}
                      type="checkbox"
                      checked={layers[layer]}
                      onChange={(event) =>
                        setLayers({ ...layers, [layer]: event.target.checked })
                      }
                    />{" "}
                    {label}
                  </label>
                ))}
              </div>
            </section>
          </Panel>
          <SkyCanvas
            snapshot={snapshot}
            layers={layers}
            sceneRef={sceneRef}
            onStatus={setSceneStatus}
          />
          <Panel id="status-panel" title="Statut en direct">
            <StatusPanel
              snapshot={snapshot}
              connection={connection}
              sceneStatus={sceneStatus}
            />
          </Panel>
        </div>
      </section>
      {(sceneStatus.error || error || isPending || connection !== "open") && (
        <p className="scene-notice" role="status">
          {sceneStatus.error ||
            error?.message ||
            (isPending
              ? "Chargement des données..."
              : "Reconnexion au flux en direct...")}
        </p>
      )}
    </>
  );
}
