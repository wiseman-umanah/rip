import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const first = vi.hoisted(() => ({ prefetch: vi.fn<() => Promise<void>>() }));

vi.mock("@/lib/graves-store", () => ({ prefetchFirstPage: first.prefetch }));
vi.mock("@/lib/assets", () => ({ loadImage: () => Promise.resolve() }));
vi.mock("@/lib/sound", () => ({ startLoaderAmbience: () => () => {}, useSoundState: () => "off" }));
vi.mock("@/components/ghost", () => ({ Ghost: () => null }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

// The loader remembers it has run, so each test gets a fresh copy of the module.
async function mount(waitForGraves: boolean) {
  vi.resetModules();
  const { LaunchProvider, useLaunched } = await import("@/components/launch");
  function Probe() {
    return <p data-testid="probe">{useLaunched() ? "launched" : "loading"}</p>;
  }
  render(
    <LaunchProvider assets={["a.webp"]} waitForGraves={waitForGraves}>
      <Probe />
    </LaunchProvider>,
  );
}
const state = () => screen.getByTestId("probe").textContent;
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  first.prefetch.mockReset();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("loader and the first page of graves", () => {
  it("does not ask for graves on other pages, and lifts after the 1,800 ms minimum", async () => {
    await mount(false);
    expect(first.prefetch).not.toHaveBeenCalled();
    await advance(1700);
    expect(state()).toBe("loading");
    await advance(700);
    expect(state()).toBe("launched");
  });

  it("waits for the first page on a direct graveyard visit", async () => {
    let arrive: () => void = () => {};
    first.prefetch.mockReturnValue(new Promise<void>((r) => (arrive = r)));
    await mount(true);
    expect(first.prefetch).toHaveBeenCalledTimes(1);
    await advance(5000);
    expect(state()).toBe("loading");
    arrive();
    await advance(600);
    expect(state()).toBe("launched");
  });

  it("lifts at the 9,000 ms maximum if the page never arrives", async () => {
    first.prefetch.mockReturnValue(new Promise<void>(() => {}));
    await mount(true);
    await advance(8900);
    expect(state()).toBe("loading");
    await advance(700);
    expect(state()).toBe("launched");
  });

  it("lifts when the first page fails", async () => {
    first.prefetch.mockReturnValue(Promise.reject(new Error("down")));
    await mount(true);
    await advance(2400);
    expect(state()).toBe("launched");
  });
});
