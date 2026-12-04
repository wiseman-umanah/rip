import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const motionMock = vi.hoisted(() => ({ reduce: false }));
const soulMock = vi.hoisted(() => ({ current: { status: "signed-in", soul: { id: 1, login: "ada", name: "Ada", avatarIndex: 1 }, logout: async () => {} } as unknown }));

vi.mock("@/lib/api/use-soul", () => ({ useSoul: () => soulMock.current }));
vi.mock("@/components/launch", () => ({ useLaunched: () => true }));
vi.mock("@/lib/sound", () => ({
  playGraveRumble: vi.fn(),
  playStoneCrack: vi.fn(),
  playLaugh: vi.fn(),
  playWhoosh: vi.fn(),
  playQuestChime: vi.fn(),
  playResurrection: vi.fn(),
  playBellToll: vi.fn(),
}));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => motionMock.reduce,
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ alt, src }: { alt: string; src: unknown }) => <img alt={alt} src={typeof src === "string" ? src : "asset"} />,
}));

import { GravePanel } from "@/components/grave-panel/grave-panel";
import { Graveyard } from "@/components/graveyard/graveyard";
import { Profile } from "@/components/profile/profile";
import { SceneContext, type SceneApi } from "@/components/scene";
import { resetGravesStoreForTests, search } from "@/lib/graves-store";
import { toggleQuest } from "@/lib/progress";

function summary(id: string, score = 40) {
  return { id, name: id, owner: "o", language: "Go", born: 2020, died: 2021, lastCommit: "2021-01-01", stars: 1, causeOfDeath: "boredom", score, tier: "restless" };
}
function list(ids: string[], nextCursor: string | null = null, totals = { matching: ids.length, all: 12, banshees: 1, risen: 0 }) {
  return { graves: ids.map((i) => summary(i)), nextCursor, totals };
}
function details(over: object = {}) {
  return {
    ...summary("o--r"), name: "r", silentDays: 99, description: "A lost thing", license: "MIT", defaultBranch: "main",
    components: { silence: 0, unanswered: 0, ci: 0, dependencies: 0, vulnerabilities: 0 },
    signalsSummary: { ciState: "none", unansweredCount: 0, outdatedCount: 0, deprecatedCount: 0, vulnerableCount: 0, dependenciesInspected: 0, ecosystem: "none" },
    tree: [{ path: "README.md", depth: 0, kind: "file" }], treeAvailable: true, treeTruncated: false,
    ...over,
  };
}

type Route = (url: string) => Response | Promise<Response>;
let route: Route;
const fetchMock = vi.fn<typeof fetch>((input) => Promise.resolve(route(String(input))));
const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));

function scene(over: Partial<SceneApi> = {}): SceneApi {
  return { scene: "graveyard", go: vi.fn(), grave: null, openGrave: vi.fn(), closeGrave: vi.fn(), query: "", setQuery: vi.fn(), ...over };
}
const withScene = (api: SceneApi, ui: React.ReactNode) => <SceneContext value={api}>{ui}</SceneContext>;

function stubMedia(reduce: boolean) {
  motionMock.reduce = reduce;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query.includes("reduce"), media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
}

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  stubMedia(false);
  const Obs = class { observe() {} unobserve() {} disconnect() {} };
  vi.stubGlobal("ResizeObserver", Obs);
  vi.stubGlobal("IntersectionObserver", Obs);
  Element.prototype.scrollTo = () => {};
  resetGravesStoreForTests();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("graveyard scene", () => {
  it("shows themed placeholders, then cards and the status line with a singular banshee", async () => {
    let release: (r: Response) => void = () => {};
    route = () => new Promise<Response>((r) => (release = r));
    render(withScene(scene(), <Graveyard quick />));
    expect(screen.getByRole("status", { name: /digging up/i })).toBeTruthy();
    await act(async () => release(ok(list(["a--one", "b--two"]))));
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2));
    expect(screen.queryByRole("status", { name: /digging up/i })).toBeNull();
    expect(screen.getAllByText("> showing 2/12 spirits · 1 banshee · 0 risen").length).toBeGreaterThan(0);
  });

  it("adds in-memory risen graves and pluralises banshees", async () => {
    route = () => ok(list(["a--one"], null, { matching: 1, all: 1, banshees: 2, risen: 1 }));
    render(withScene(scene(), <Graveyard quick />));
    await waitFor(() => expect(screen.getAllByText("> showing 1/1 spirits · 2 banshees · 1 risen").length).toBeGreaterThan(0));
  });

  it("waits 300 ms after typing before asking the server", async () => {
    route = () => ok(list(["a--one"]));
    const { rerender } = render(withScene(scene(), <Graveyard quick />));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    rerender(withScene(scene({ query: "ghost" }), <Graveyard quick />));
    await new Promise((r) => setTimeout(r, 120));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(urls().some((u) => u.includes("query=ghost"))).toBe(true));
  });

  it("digs deeper: pending, append, then no button at the end", async () => {
    let second: (r: Response) => void = () => {};
    route = (u) => (u.includes("cursor=") ? new Promise<Response>((r) => (second = r)) : ok(list(["a--one"], "next")));
    render(withScene(scene(), <Graveyard quick />));
    const btn = await screen.findByRole("button", { name: "Dig deeper" });
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByRole("button", { name: "Digging…" }).getAttribute("aria-busy")).toBe("true"));
    await act(async () => second(ok(list(["b--two"], null))));
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2));
    expect(screen.queryByRole("button", { name: /dig deeper/i })).toBeNull();
  });

  it("keeps cards when digging deeper fails, and retries", async () => {
    let fail = true;
    route = (u) => (u.includes("cursor=") ? (fail ? ok({}, 500) : ok(list(["b--two"]))) : ok(list(["a--one"], "next")));
    render(withScene(scene(), <Graveyard quick />));
    fireEvent.click(await screen.findByRole("button", { name: "Dig deeper" }));
    const retry = await screen.findByRole("button", { name: /try again/i });
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(1);
    fail = false;
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2));
  });

  it("shows an error with a keyboard-reachable retry on the first page", async () => {
    let fail = true;
    route = () => (fail ? ok({}, 500) : ok(list(["a--one"])));
    render(withScene(scene(), <Graveyard quick />));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry.tagName).toBe("BUTTON");
    fail = false;
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(1));
  });

  it("shows the empty message, and the no-match message for a search", async () => {
    route = () => ok(list([], null, { matching: 0, all: 0, banshees: 0, risen: 0 }));
    const { rerender } = render(withScene(scene(), <Graveyard quick />));
    expect(await screen.findByText(/No graves have been dug yet/)).toBeTruthy();
    rerender(withScene(scene({ query: "zzz" }), <Graveyard quick />));
    expect(await screen.findByText(/No spirit answers to “zzz”/)).toBeTruthy();
  });

  it("renders its new elements under reduced motion", async () => {
    stubMedia(true);
    route = () => ok(list(["a--one"], "next"));
    render(withScene(scene(), <Graveyard quick />));
    const btn = await screen.findByRole("button", { name: "Dig deeper" });
    // Under reduced motion the wrapper starts in its final state: no opacity or transform in flight.
    expect(btn.closest("div")?.getAttribute("style") ?? "").not.toMatch(/translate|opacity/);
  });
});

describe("grave panel", () => {
  const panel = (api = scene({ grave: "o--r" })) => render(withScene(api, <GravePanel />));

  it("shows a loading note while the details load", async () => {
    stubMedia(true);
    route = () => new Promise<Response>(() => {});
    panel();
    expect(screen.getByText("Unearthing the grave…")).toBeTruthy();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(urls()[0]).toContain("/api/graves/o--r");
  });

  it("shows the empty grave on 404 with a way to close", async () => {
    stubMedia(true);
    route = () => ok({ error: "not_found" }, 404);
    const api = scene({ grave: "o--r" });
    panel(api);
    expect(await screen.findByText("This grave is empty")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to the graveyard" }));
    expect(api.closeGrave).toHaveBeenCalled();
  });

  it("shows an error note on failure", async () => {
    stubMedia(true);
    route = () => ok({}, 500);
    panel();
    expect(await screen.findByText("The grave would not open")).toBeTruthy();
  });

  it("notes unreadable files and keeps the quests visible", async () => {
    stubMedia(true);
    route = () => ok(details({ treeAvailable: false, tree: [] }));
    panel();
    expect(await screen.findByText(/files could not be read/)).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
    expect(screen.getByText("MIT")).toBeTruthy();
  });
});

describe("profile", () => {
  it("lists tended graves from the store and omits unknown ids", async () => {
    route = () => ok(list(["known--grave"]));
    search({});
    await new Promise((r) => setTimeout(r, 20));
    toggleQuest("known--grave", 0);
    toggleQuest("ghost--unknown", 0);
    stubMedia(false);
    render(withScene(scene({ scene: "profile" }), <Profile quick />));
    expect(await screen.findByText("known--grave")).toBeTruthy();
    expect(screen.queryByText(/ghost--unknown/)).toBeNull();
  });
});
