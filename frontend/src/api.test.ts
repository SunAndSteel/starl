import { afterEach, expect, test, vi } from "vitest";
import { parseObserverDraft, requestJson } from "./api";

afterEach(() => vi.unstubAllGlobals());

test("observer decimals preserve precision and accept a decimal comma", () => {
  expect(
    parseObserverDraft({
      latitude: "50,123456789",
      longitude: "4.987654321",
      altitude: "123.456789",
    }),
  ).toEqual({
    latitude: 50.123456789,
    longitude: 4.987654321,
    altitude_m: 123.456789,
  });
});

test.each(["", " ", "0x20", "NaN", "Infinity", "91", "50.2oops"])(
  "rejects invalid latitude %s",
  (latitude) => {
    expect(() =>
      parseObserverDraft({ latitude, longitude: "4", altitude: "0" }),
    ).toThrow();
  },
);

test("blank altitude defaults to zero", () => {
  expect(
    parseObserverDraft({ latitude: "0", longitude: "0", altitude: "" })
      .altitude_m,
  ).toBe(0);
});

test("API errors expose the server message", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: "Catalogue indisponible" }), {
          status: 502,
        }),
      ),
  );
  await expect(requestJson("/api/tle/refresh")).rejects.toThrow(
    "Catalogue indisponible",
  );
});

test("a malformed successful response is not cached as data", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not json")));
  await expect(requestJson("/api/state")).rejects.toThrow("JSON invalide");
});
