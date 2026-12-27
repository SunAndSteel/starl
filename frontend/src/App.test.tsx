import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { stateQueryKey } from "./api";
import { createSkyScene } from "./skyScene";
import { createSocketClient } from "./socket";
import type { MonitorSnapshot } from "./types";

vi.mock("./skyScene", () => ({ createSkyScene: vi.fn() }));
vi.mock("./socket", () => ({ createSocketClient: vi.fn() }));

const snapshot: MonitorSnapshot = {
  status: { state: "CONNECTED", downlink_bps: 100000000 },
  sky: {
    observer: {
      latitude: 50.1,
      longitude: 4.2,
      altitude_m: 123,
      source: "manual",
    },
  },
};
let clients: Array<QueryClient> = [];

beforeEach(() => {
  vi.mocked(createSkyScene).mockImplementation(() => ({
    update: vi.fn(),
    destroy: vi.fn(),
    resetCamera: vi.fn(),
  }));
  vi.mocked(createSocketClient).mockImplementation(() => ({
    start: vi.fn(),
    stop: vi.fn(),
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(snapshot))),
  );
});

afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients = [];
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function renderApp() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  const view = render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
  );
  // jsdom does not activate native popovers. Browser checks cover their toggles.
  view.container.querySelectorAll("[popover]").forEach((panel) => panel.removeAttribute("popover"));
  return { client, ...view };
}

test("loads HTTP state and applies WebSocket snapshots to the query cache", async () => {
  const { client } = renderApp();
  await screen.findByText("CONNECTED");
  const socketOptions = vi.mocked(createSocketClient).mock.calls.at(-1)?.[0];
  const liveSnapshot = { ...snapshot, status: { state: "SEARCHING" } };

  await act(async () => {
    await socketOptions?.onMessage(liveSnapshot);
  });

  await screen.findByText("SEARCHING");
  expect(client.getQueryData(stateQueryKey)).toEqual(liveSnapshot);
});

test("a late initial HTTP response cannot overwrite a live snapshot", async () => {
  let resolveResponse: (response: Response) => void = () => {};
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveResponse = resolve;
        }),
    ),
  );
  const { client } = renderApp();
  const socketOptions = vi.mocked(createSocketClient).mock.calls.at(-1)?.[0];

  await act(async () => {
    await socketOptions?.onMessage(snapshot);
  });
  await act(async () => {
    resolveResponse(new Response(JSON.stringify({ status: { state: "OLD" } })));
  });

  expect(client.getQueryData(stateQueryKey)).toEqual(snapshot);
  expect(screen.queryByText("OLD")).toBeNull();
});

test("saving coordinates preserves the full draft through incoming snapshots", async () => {
  const { client } = renderApp();
  await screen.findByDisplayValue("50.1");
  fireEvent.change(screen.getByLabelText("Latitude"), {
    target: { value: "50,123456789" },
  });
  fireEvent.change(screen.getByLabelText("Longitude"), {
    target: { value: "4.987654321" },
  });
  fireEvent.change(screen.getByLabelText("Altitude m"), {
    target: { value: "123.456789" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Définir position" }));

  await screen.findByText("Position enregistrée.");
  expect(fetch).toHaveBeenCalledWith(
    "/api/observer",
    expect.objectContaining({
      body: JSON.stringify({
        latitude: 50.123456789,
        longitude: 4.987654321,
        altitude_m: 123.456789,
      }),
    }),
  );
  act(() => {
    client.setQueryData(stateQueryKey, {
      ...snapshot,
      sky: { observer: { latitude: 1, longitude: 2, altitude_m: 3 } },
    });
  });
  expect(screen.getByDisplayValue("50,123456789")).toBeTruthy();
  expect(screen.getByDisplayValue("123.456789")).toBeTruthy();
});

test("rejects invalid observer input without sending a mutation", async () => {
  renderApp();
  await screen.findByDisplayValue("50.1");
  fireEvent.change(screen.getByLabelText("Latitude"), {
    target: { value: "" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Définir position" }));

  await screen.findByText(
    "Entre une latitude, une longitude et une altitude valides.",
  );
  expect(
    vi.mocked(fetch).mock.calls.some(([url]) => url === "/api/observer"),
  ).toBe(false);
});

test("layer toggles and camera reset update the existing scene", async () => {
  renderApp();
  await screen.findByText("CONNECTED");
  const scene = vi.mocked(createSkyScene).mock.results.at(-1)?.value;
  const sceneCount = vi.mocked(createSkyScene).mock.calls.length;

  fireEvent.click(
    screen.getByRole("checkbox", { name: "Satellites en direct" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Réinitialiser la caméra" }),
  );

  expect(scene.update).toHaveBeenLastCalledWith(snapshot, {
    mask: true,
    live: false,
    dish: true,
  });
  expect(scene.resetCamera).toHaveBeenCalledOnce();
  expect(createSkyScene).toHaveBeenCalledTimes(sceneCount);
});

test("TLE failures are visible and re-enable the action", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (url) =>
        new Response(
          JSON.stringify(
            url === "/api/tle/refresh"
              ? { error: "Source indisponible" }
              : snapshot,
          ),
          { status: url === "/api/tle/refresh" ? 502 : 200 },
        ),
    ),
  );
  renderApp();
  await screen.findByText("CONNECTED");

  fireEvent.click(screen.getByRole("button", { name: "Rafraîchir TLE" }));

  await screen.findByText(
    "Échec : Source indisponible. Catalogue précédent conservé.",
  );
  expect(
    screen
      .getByRole("button", { name: "Rafraîchir TLE" })
      .hasAttribute("disabled"),
  ).toBe(false);
});

test("StrictMode and unmount release every scene and WebSocket", async () => {
  const view = renderApp();
  await waitFor(() => expect(createSkyScene).toHaveBeenCalledTimes(2));
  view.unmount();

  for (const { value } of vi.mocked(createSkyScene).mock.results)
    expect(value.destroy).toHaveBeenCalledOnce();
  for (const { value } of vi.mocked(createSocketClient).mock.results)
    expect(value.stop).toHaveBeenCalledOnce();
});
