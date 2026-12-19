import { afterEach, describe, expect, it, vi } from "vitest";
import { initGridAware, initGridAwareBlocking } from "../src/index.js";

describe("initGridAware", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute("data-grid-aware");
    sessionStorage.clear();
  });

  it("sets data-grid-aware from the API response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              source: "neso",
              location: { zone: "GB" },
              datetime: "2026-01-01T00:00:00.000Z",
              carbonIntensity: {
                value: 123,
                unit: "gCO2eq/kWh",
                type: "actual",
                band: "moderate",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );

    const handle = initGridAware({ apiBaseUrl: "https://example.com" });
    await handle.refresh();

    expect(document.documentElement.dataset.gridAware).toBe("moderate");
    handle.stop();
  });

  it("applies a custom mapBand override", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              source: "electricitymaps",
              location: { zone: "FR" },
              datetime: "2026-01-01T00:00:00.000Z",
              carbonIntensity: {
                value: 42,
                unit: "gCO2eq/kWh",
                type: "estimated",
                band: "low",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );

    const handle = initGridAware({
      apiBaseUrl: "https://example.com",
      mapBand: (data) => ((data.carbonIntensity.value ?? 0) > 40 ? "custom-high" : "custom-low"),
    });
    await handle.refresh();

    expect(document.documentElement.dataset.gridAware).toBe("custom-high");
    handle.stop();
  });

  it("throws when apiBaseUrl is missing", () => {
    expect(() => initGridAware({ apiBaseUrl: "" })).toThrow(/apiBaseUrl/);
  });

  it("never auto-refreshes when maxAgeMs is 0", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            source: "neso",
            location: { zone: "GB" },
            datetime: "2026-01-01T00:00:00.000Z",
            carbonIntensity: { value: 100, unit: "gCO2eq/kWh", type: "actual", band: "low" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const handle = initGridAware({ apiBaseUrl: "https://example.com", maxAgeMs: 0 });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    handle.stop();
    vi.useRealTimers();
  });

  it("autoRefresh: false disables the timer even with a non-zero maxAgeMs", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            source: "neso",
            location: { zone: "GB" },
            datetime: "2026-01-01T00:00:00.000Z",
            carbonIntensity: { value: 100, unit: "gCO2eq/kWh", type: "actual", band: "low" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const handle = initGridAware({
      apiBaseUrl: "https://example.com",
      maxAgeMs: 60_000,
      autoRefresh: false,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.documentElement.dataset.gridAware).toBe("low");

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    handle.stop();
    vi.useRealTimers();
  });

  it("serves cached data on refresh() within maxAgeMs instead of refetching", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            source: "neso",
            location: { zone: "GB" },
            datetime: "2026-01-01T00:00:00.000Z",
            carbonIntensity: { value: 100, unit: "gCO2eq/kWh", type: "actual", band: "low" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const handle = initGridAware({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000 });
    // Wait for the effect of the initial fetch, not just the mock being invoked
    // the mock call count increments before `cached` is actually populated.
    await vi.waitFor(() => expect(document.documentElement.dataset.gridAware).toBe("low"));

    await handle.refresh();
    await handle.refresh();

    expect(fetchMock).toHaveBeenCalledTimes(1);

    handle.stop();
  });

  it("refetches once the cached data is older than maxAgeMs", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            source: "neso",
            location: { zone: "GB" },
            datetime: "2026-01-01T00:00:00.000Z",
            carbonIntensity: { value: 100, unit: "gCO2eq/kWh", type: "actual", band: "low" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const handle = initGridAware({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000 });
    // Flush the initial refresh()'s microtasks without advancing the clock
    // vi.waitFor would nudge fake time forward by its own poll interval, which
    // then eats into the boundary check below.
    await vi.advanceTimersByTimeAsync(0);
    expect(document.documentElement.dataset.gridAware).toBe("low");

    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    handle.stop();
    vi.useRealTimers();
  });

  const lowResponse = () =>
    new Response(JSON.stringify({ carbonIntensity: { value: 100, band: "low" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  it("auto-refreshes on time when the fetch is slow", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => setTimeout(() => resolve(lowResponse()), 1_000)),
    );
    vi.stubGlobal("fetch", fetchMock);

    const handle = initGridAware({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000 });
    // 1s for the first fetch, then a full maxAgeMs
    await vi.advanceTimersByTimeAsync(61_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    handle.stop();
    vi.useRealTimers();
  });

  it("auto-refreshes when a reused cache entry expires, not maxAgeMs after page load", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => lowResponse());
    vi.stubGlobal("fetch", fetchMock);

    initGridAware({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000, autoRefresh: false });
    await vi.advanceTimersByTimeAsync(45_000);
    const handle = initGridAware({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000 });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    handle.stop();
    vi.useRealTimers();
  });

  const expiringIn = (ms: number) =>
    new Response(JSON.stringify({ carbonIntensity: { value: 100, band: "low" } }), {
      status: 200,
      headers: { "Content-Type": "application/json", Expires: new Date(Date.now() + ms).toUTCString() },
    });

  it.each([
    ["at the API's Expires time", 120_000, 120_000],
    ["no sooner than a minute if already expired", -120_000, 60_000],
    ["at maxAgeMs if Expires is later", 3_600_000, 300_000],
  ])("refetches %s", async (_, expiresInMs, refetchAfterMs) => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    const fetchMock = vi.fn(async () => expiringIn(expiresInMs));
    vi.stubGlobal("fetch", fetchMock);

    const handle = initGridAware({ apiBaseUrl: "https://example.com", maxAgeMs: 300_000 });
    await vi.advanceTimersByTimeAsync(refetchAfterMs - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    handle.stop();
    vi.useRealTimers();
  });

  it("does not schedule another refresh if stopped mid-fetch", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => setTimeout(() => resolve(lowResponse()), 1_000)),
    );
    vi.stubGlobal("fetch", fetchMock);

    const handle = initGridAware({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000 });
    handle.stop();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });
});

describe("initGridAwareBlocking", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute("data-grid-aware");
    sessionStorage.clear();
  });

  const okResponse = JSON.stringify({
    source: "neso",
    location: { zone: "GB", region: { unknown: true } },
    datetime: "2026-01-01T00:00:00.000Z",
    carbonIntensity: { value: 100, unit: "gCO2eq/kWh", type: "actual", band: "low" },
  });

  it("sets data-grid-aware synchronously, with no await needed", () => {
    class MockXHR {
      status = 200;
      responseText = okResponse;
      open() { }
      send() { }
      getResponseHeader(): string | null {
        return null;
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXHR);

    initGridAwareBlocking({ apiBaseUrl: "https://example.com" });

    expect(document.documentElement.dataset.gridAware).toBe("low");
  });

  it("builds the request URL from options, without a doubled slash", () => {
    let requestedUrl = "";
    class MockXHR {
      status = 200;
      responseText = okResponse;
      open(_method: string, url: string) {
        requestedUrl = url;
      }
      send() { }
      getResponseHeader(): string | null {
        return null;
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXHR);

    initGridAwareBlocking({ apiBaseUrl: "https://example.com/", zone: "FR", regionid: 13 });

    expect(requestedUrl).toBe("https://example.com/v2/intensity?zone=FR&regionid=13");
  });

  it("falls back to unknown when the request fails", () => {
    vi.spyOn(console, "error").mockImplementation(() => { });
    class MockXHR {
      status = 500;
      responseText = "";
      open() { }
      send() { }
      getResponseHeader(): string | null {
        return null;
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXHR);

    initGridAwareBlocking({ apiBaseUrl: "https://example.com" });

    expect(document.documentElement.dataset.gridAware).toBe("unknown");
  });

  it("throws when apiBaseUrl is missing", () => {
    expect(() => initGridAwareBlocking({ apiBaseUrl: "" })).toThrow(/apiBaseUrl/);
  });

  it("reuses a cached result within maxAgeMs, without a second request", () => {
    let requests = 0;
    class MockXHR {
      status = 200;
      responseText = okResponse;
      open() {
        requests++;
      }
      send() { }
      getResponseHeader(): string | null {
        return null;
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXHR);

    initGridAwareBlocking({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000 });
    document.documentElement.removeAttribute("data-grid-aware");
    initGridAwareBlocking({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000 });

    expect(requests).toBe(1);
    expect(document.documentElement.dataset.gridAware).toBe("low");
  });

  it("fetches again once the cached result is older than maxAgeMs", () => {
    vi.useFakeTimers();
    let requests = 0;
    class MockXHR {
      status = 200;
      responseText = okResponse;
      open() {
        requests++;
      }
      send() { }
      getResponseHeader(): string | null {
        return null;
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXHR);

    initGridAwareBlocking({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000 });
    vi.advanceTimersByTime(60_000);
    initGridAwareBlocking({ apiBaseUrl: "https://example.com", maxAgeMs: 60_000 });

    expect(requests).toBe(2);
    vi.useRealTimers();
  });

  it("fetches again once the API's Expires time passes", () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    let requests = 0;
    class MockXHR {
      status = 200;
      responseText = okResponse;
      open() {
        requests++;
      }
      send() { }
      getResponseHeader(name: string): string | null {
        return name === "Expires" ? "Thu, 01 Jan 2026 00:02:00 GMT" : null;
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXHR);

    initGridAwareBlocking({ apiBaseUrl: "https://example.com" });
    vi.advanceTimersByTime(119_999);
    initGridAwareBlocking({ apiBaseUrl: "https://example.com" });
    expect(requests).toBe(1);
    vi.advanceTimersByTime(1);
    initGridAwareBlocking({ apiBaseUrl: "https://example.com" });
    expect(requests).toBe(2);
    vi.useRealTimers();
  });

  it("fetches fresh every time when maxAgeMs is 0", () => {
    let requests = 0;
    class MockXHR {
      status = 200;
      responseText = okResponse;
      open() {
        requests++;
      }
      send() { }
      getResponseHeader(): string | null {
        return null;
      }
    }
    vi.stubGlobal("XMLHttpRequest", MockXHR);

    initGridAwareBlocking({ apiBaseUrl: "https://example.com", maxAgeMs: 0 });
    initGridAwareBlocking({ apiBaseUrl: "https://example.com", maxAgeMs: 0 });

    expect(requests).toBe(2);
  });
});
