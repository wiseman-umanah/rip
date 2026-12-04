import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClientErrorSchema } from "../../shared/client-error";
import { installErrorReporting, reportError, resetErrorReportingForTests } from "./report-error";

const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  resetErrorReportingForTests();
  window.history.replaceState(null, "", "/graveyard?grave=a--b#x");
});
afterEach(() => vi.unstubAllGlobals());

const sentBodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));

describe("error reporting", () => {
  it("sends a valid report with the page path only, never the query string", () => {
    reportError("error", new TypeError("x is undefined"), "/_next/static/chunks/a.js:1:20");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("/api/errors");
    expect(init?.method).toBe("POST");
    const body = sentBodies()[0];
    expect(ClientErrorSchema.parse(body)).toEqual({ kind: "error", message: "TypeError: x is undefined", path: "/graveyard", source: "/_next/static/chunks/a.js:1:20" });
  });

  it("sends at most five reports per page", () => {
    for (let i = 0; i < 9; i++) reportError("error", new Error(`e${i}`));
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("cuts long messages to fit the schema", () => {
    reportError("unhandledrejection", "y".repeat(1000));
    expect(ClientErrorSchema.safeParse(sentBodies()[0]).success).toBe(true);
  });

  it("reports uncaught errors and rejections once installed, and ignores failed resource loads", () => {
    installErrorReporting();
    installErrorReporting();
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("boom"), message: "boom", filename: `${location.origin}/_next/a.js?v=1`, lineno: 3 }));
    window.dispatchEvent(new ErrorEvent("error", {}));
    const rejection = new Event("unhandledrejection") as Event & { reason?: unknown };
    rejection.reason = new Error("nope");
    window.dispatchEvent(rejection);
    expect(sentBodies().map((b) => [b.kind, b.message, b.source])).toEqual([
      ["error", "Error: boom", "/_next/a.js:3"],
      ["unhandledrejection", "Error: nope", undefined],
    ]);
  });
});
