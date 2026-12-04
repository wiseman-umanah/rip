import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const soulMock = vi.hoisted(() => ({ current: { status: "loading" } as unknown }));
const startSignIn = vi.hoisted(() => vi.fn());
const requestStrike = vi.hoisted(() => vi.fn());
const playWhoosh = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/use-soul", () => ({ useSoul: () => soulMock.current }));
vi.mock("@/lib/start-sign-in", () => ({ startSignIn }));
vi.mock("@/lib/strike", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/strike")>()),
  requestStrike,
}));
vi.mock("@/lib/haunt", () => ({ onHaunt: () => () => {} }));
vi.mock("@/components/launch", () => ({ useLaunched: () => true }));
vi.mock("@/lib/sound", () => ({
  ensureSound: vi.fn(async () => {}),
  isSoundRunning: () => true,
  playThunder: vi.fn(),
  playWhoosh,
}));
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ alt }: { alt: string }) => <img alt={alt} src="asset" />,
}));

import { Hero, SOUL_WAIT_MS } from "@/components/hero";
import { SceneContext } from "@/components/scene";

const go = vi.fn();
const SOUL = { id: 7, login: "ada", name: "Ada", avatarIndex: 4 };

function setSoul(state: object) {
  soulMock.current = { ...state, logout: async () => {} };
}

const tree = () => (
  <SceneContext value={{ scene: "landing", go, grave: null, openGrave() {}, closeGrave() {}, query: "", setQuery() {} }}>
    <Hero />
  </SceneContext>
);

function lightCandle() {
  const view = render(tree());
  fireEvent.click(screen.getByRole("link", { name: /light the candle/i }));
  return view;
}

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  go.mockClear();
  startSignIn.mockClear();
  requestStrike.mockClear();
  playWhoosh.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Light the Candle", () => {
  it("signed in: strike, whoosh, then go('graveyard') and no sign-in", async () => {
    setSoul({ status: "signed-in", soul: SOUL });
    lightCandle();
    expect(requestStrike).toHaveBeenCalledWith(1);
    expect(playWhoosh).toHaveBeenCalled();
    await advance(300);
    expect(go).toHaveBeenCalledWith("graveyard");
    expect(startSignIn).not.toHaveBeenCalled();
  });

  it("signed out: strike and whoosh, the camera push starts, then sign-in starts for /graveyard", async () => {
    setSoul({ status: "signed-out" });
    lightCandle();
    expect(requestStrike).toHaveBeenCalledWith(1);
    expect(playWhoosh).toHaveBeenCalled();
    expect(startSignIn).not.toHaveBeenCalled();
    await advance(300);
    expect(go).toHaveBeenCalledWith("graveyard");
    expect(startSignIn).toHaveBeenCalledWith("/graveyard");
  });

  it("error: enters the graveyard and never starts sign-in", async () => {
    setSoul({ status: "signed-out", error: true });
    lightCandle();
    await advance(300);
    expect(go).toHaveBeenCalledWith("graveyard");
    expect(startSignIn).not.toHaveBeenCalled();
  });

  it("loading: waits for the soul, then decides", async () => {
    setSoul({ status: "loading" });
    const view = lightCandle();
    await advance(600);
    expect(go).not.toHaveBeenCalled();
    expect(startSignIn).not.toHaveBeenCalled();
    setSoul({ status: "signed-out" });
    view.rerender(tree());
    await advance(100);
    expect(go).toHaveBeenCalledWith("graveyard");
    expect(startSignIn).toHaveBeenCalledWith("/graveyard");
  });

  it("loading forever: falls back to entering the graveyard", async () => {
    setSoul({ status: "loading" });
    lightCandle();
    await advance(SOUL_WAIT_MS + 400);
    expect(go).toHaveBeenCalledWith("graveyard");
    expect(startSignIn).not.toHaveBeenCalled();
  });
});
