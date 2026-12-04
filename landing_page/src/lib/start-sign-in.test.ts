import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sound", () => ({ playWhoosh: vi.fn() }));

import { startSignIn } from "@/lib/start-sign-in";

const assign = vi.fn();

function mockReduced(reduce: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce, media: q }));
}

function restoreFromCache() {
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
}

beforeEach(() => {
  vi.useFakeTimers();
  assign.mockClear();
  vi.stubGlobal("location", { ...window.location, assign });
  // jsdom has no Web Animations API.
  HTMLElement.prototype.animate = vi.fn() as unknown as HTMLElement["animate"];
});

afterEach(() => {
  restoreFromCache(); // clears the module's "leaving" flag between tests
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("startSignIn", () => {
  it("raises the veil, then leaves for the login URL once", () => {
    mockReduced(false);
    startSignIn("/graveyard");
    startSignIn("/graveyard");
    expect(document.body.children).toHaveLength(1);
    vi.advanceTimersByTime(700);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(String(assign.mock.calls[0]![0])).toContain("/api/auth/login");
  });

  it("a page restored from the back/forward cache loses the veil and can sign in again", () => {
    mockReduced(false);
    startSignIn("/graveyard");
    vi.advanceTimersByTime(700);
    restoreFromCache();
    expect(document.body.children).toHaveLength(0);
    startSignIn("/graveyard");
    vi.advanceTimersByTime(700);
    expect(assign).toHaveBeenCalledTimes(2);
  });

  it("reduced motion: no veil, leaves at once, and a restored page can try again", () => {
    mockReduced(true);
    startSignIn("/graveyard");
    expect(document.body.children).toHaveLength(0);
    expect(assign).toHaveBeenCalledTimes(1);
    restoreFromCache();
    startSignIn("/graveyard");
    expect(assign).toHaveBeenCalledTimes(2);
  });
});
