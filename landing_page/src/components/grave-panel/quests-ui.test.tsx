import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const soulMock = vi.hoisted(() => ({ current: { status: "signed-in", soul: { id: 1, login: "ada", name: "Ada", avatarIndex: 1 }, logout: async () => {} } as unknown }));
const sound = vi.hoisted(() => ({
  playGraveRumble: vi.fn(),
  playStoneCrack: vi.fn(),
  playLaugh: vi.fn(),
  playWhoosh: vi.fn(),
  playQuestChime: vi.fn(),
  playResurrection: vi.fn(),
  playBellToll: vi.fn(),
}));
const strike = vi.hoisted(() => ({ requestStrike: vi.fn() }));
const signIn = vi.hoisted(() => ({ startSignIn: vi.fn() }));

vi.mock("@/lib/api/use-soul", () => ({ useSoul: () => soulMock.current }));
vi.mock("@/components/launch", () => ({ useLaunched: () => true }));
vi.mock("@/lib/sound", () => sound);
vi.mock("@/lib/strike", () => strike);
vi.mock("@/lib/start-sign-in", () => signIn);
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => true,
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ alt }: { alt: string }) => <img alt={alt} src="asset" />,
}));

import { GravePanel } from "@/components/grave-panel/grave-panel";
import { SceneContext, type SceneApi } from "@/components/scene";
import { resetProgressForTests } from "@/lib/progress";

const NOW = "2026-03-01T10:00:00.000Z";
const QUEST = (id: number, title: string) => ({
  id, type: "ci_green", title, summary: "Make CI green again.", file: null, command: "npm test", xp: 24,
  params: { type: "ci_green", failingChecks: ["build"] }, diggers: 0,
});
const CLAIM = (questId: number, status: string, events: Array<{ kind: string; text: string }> = []) => ({
  questId, status, claimedAt: NOW, verifiedAt: status === "verified" ? NOW : null, lastCheckAt: null, fork: null,
  events: events.map((e) => ({ at: NOW, ...e })),
});

function view(over: Record<string, unknown> = {}) {
  return {
    upstream: "o/r", branch: "resurrect/r", defaultBranch: "main", risen: false,
    quests: [QUEST(1, "Fix the failing build"), QUEST(2, "Answer the stale issues")],
    claims: [], fork: null, pullRequest: null, shipState: "locked", compareUrl: null, rising: null, installUrl: null,
    ...over,
  };
}
const details = {
  id: "o--r", name: "r", owner: "o", language: "TypeScript", born: 2020, died: 2021, lastCommit: "2021-01-01", stars: 9,
  causeOfDeath: "a build nobody fixed", score: 60, tier: "poltergeist", risen: false, silentDays: 99, description: null, license: "MIT",
  defaultBranch: "main", components: { silence: 0, unanswered: 0, ci: 0, dependencies: 0, vulnerabilities: 0 },
  signalsSummary: { ciState: "failing", unansweredCount: 0, outdatedCount: 0, deprecatedCount: 0, vulnerableCount: 0, dependenciesInspected: 0, ecosystem: "npm" },
  tree: [{ path: "package.json", depth: 0, kind: "file" }], treeAvailable: true, treeTruncated: false,
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

let quests: () => Response;
let check: () => Response;
const fetchMock = vi.fn<typeof fetch>((input, init) => {
  const url = String(input);
  if (url.includes("/quests/check")) return Promise.resolve(check());
  if (url.includes("/claim")) return Promise.resolve(json(view({ claims: [CLAIM(1, "in_progress")] }), init?.method === "DELETE" ? 200 : 201));
  if (url.includes("/quests")) return Promise.resolve(quests());
  if (url.includes("/api/me/progress")) return Promise.resolve(json({ claims: [], risings: [], midnight: false }));
  return Promise.resolve(json(details));
});

const scene = (): SceneApi => ({ scene: "graveyard", go: vi.fn(), grave: "o--r", openGrave: vi.fn(), closeGrave: vi.fn(), query: "", setQuery: vi.fn() });
const panel = () => render(<SceneContext value={scene()}><GravePanel /></SceneContext>);

beforeEach(() => {
  fetchMock.mockClear();
  Object.values(sound).forEach((f) => f.mockClear());
  strike.requestStrike.mockClear();
  signIn.startSignIn.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  const Obs = class { observe() {} unobserve() {} disconnect() {} };
  vi.stubGlobal("ResizeObserver", Obs);
  Element.prototype.scrollTo = () => {};
  soulMock.current = { status: "signed-in", soul: { id: 1, login: "ada", name: "Ada", avatarIndex: 1 }, logout: async () => {} };
  quests = () => json(view());
  check = () => json({ ...view(), complete: true });
  resetProgressForTests();
  window.history.replaceState(null, "", "/graveyard?grave=o--r");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("quest rows", () => {
  it("shows server quests with Start quest, and no checkbox anywhere", async () => {
    panel();
    expect(await screen.findByText("Fix the failing build")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Start quest" })).toHaveLength(2);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("claims a quest, then shows it in progress with Let it rest and the instructions", async () => {
    panel();
    fireEvent.click((await screen.findAllByRole("button", { name: "Start quest" }))[0]!);
    expect(await screen.findByText("In progress")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Let it rest" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Fork on GitHub" }).getAttribute("href")).toBe("https://github.com/o/r/fork");
    expect(screen.getByText("git switch -c resurrect/r")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check my work" })).toBeTruthy();
  });

  it("asks a signed-out visitor to sign in, returning to this grave", async () => {
    soulMock.current = { status: "signed-out", logout: async () => {} };
    quests = () => json({ upstream: "o/r", branch: "resurrect/r", defaultBranch: "main", risen: false, quests: [QUEST(1, "Fix the failing build")] });
    panel();
    fireEvent.click(await screen.findByRole("button", { name: "Sign in to start" }));
    expect(signIn.startSignIn).toHaveBeenCalledWith("/graveyard?grave=o--r");
  });

  it("shows other souls digging as a count", async () => {
    quests = () => json(view({ quests: [{ ...QUEST(1, "Fix the failing build"), diggers: 2 }] }));
    panel();
    expect(await screen.findByText("2 other souls are digging here")).toBeTruthy();
  });

  it("shows a themed error with retry when the quests can't be read, keeping the rest of the panel", async () => {
    quests = () => json({ error: { code: "service_unavailable" } }, 503);
    panel();
    expect(await screen.findByText(/quests couldn.t be read/)).toBeTruthy();
    expect(screen.getByText("MIT")).toBeTruthy();
    quests = () => json(view());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Fix the failing build")).toBeTruthy();
  });
});

describe("live changes", () => {
  it("plays the chime when a quest turns verified after Check my work, but not on first load", async () => {
    quests = () => json(view({ claims: [CLAIM(1, "verified"), CLAIM(2, "in_progress")] }));
    panel();
    await screen.findByRole("button", { name: "Check my work" });
    expect(sound.playQuestChime).not.toHaveBeenCalled();
    check = () => json({ ...view({ claims: [CLAIM(1, "verified"), CLAIM(2, "verified")], shipState: "ready", compareUrl: "https://github.com/o/r/compare/main...ada:resurrect/r?expand=1" }), complete: true });
    fireEvent.click(screen.getByRole("button", { name: "Check my work" }));
    await waitFor(() => expect(sound.playQuestChime).toHaveBeenCalledTimes(1));
  });

  it("plays the rising once on a live rising, never for a grave that had already risen", async () => {
    const risen = { kind: "merged", pullRequest: { number: 3, url: "https://github.com/o/r/pull/3" }, tier: "poltergeist", at: NOW };
    quests = () => json(view({ claims: [CLAIM(1, "verified")], shipState: "merged", rising: risen, risen: true }));
    const first = panel();
    expect(await screen.findByText(/has risen/)).toBeTruthy();
    expect(sound.playResurrection).not.toHaveBeenCalled();
    first.unmount();

    quests = () => json(view({ claims: [CLAIM(1, "in_progress")] }));
    panel();
    await screen.findByRole("button", { name: "Check my work" });
    check = () => json({ ...view({ claims: [CLAIM(1, "verified")], shipState: "merged", rising: risen, risen: true }), complete: true });
    fireEvent.click(screen.getByRole("button", { name: "Check my work" }));
    await waitFor(() => expect(sound.playResurrection).toHaveBeenCalledTimes(1));
    expect(strike.requestStrike).toHaveBeenCalledWith(1);
  });

  it("counts down after a 429", async () => {
    quests = () => json(view({ claims: [CLAIM(1, "in_progress")] }));
    check = () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "12" });
    panel();
    fireEvent.click(await screen.findByRole("button", { name: "Check my work" }));
    expect(await screen.findByText(/Ask again in 12s/)).toBeTruthy();
  });
});

describe("ship it", () => {
  it("is locked with the verified count until every claimed quest is verified", async () => {
    quests = () => json(view({ claims: [CLAIM(1, "verified"), CLAIM(2, "in_progress")] }));
    panel();
    expect(await screen.findByText("Finish your quests to unlock push & merge")).toBeTruthy();
    expect(screen.getByText("1/2")).toBeTruthy();
  });

  it("links to GitHub's compare page when ready, in a new tab", async () => {
    const compare = "https://github.com/o/r/compare/main...ada:resurrect/r?expand=1";
    quests = () => json(view({ claims: [CLAIM(1, "verified")], shipState: "ready", compareUrl: compare }));
    panel();
    const link = await screen.findByRole("link", { name: /Open a pull request/ });
    expect(link.getAttribute("href")).toBe(compare);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("waits for the maintainers with a link to the pull request", async () => {
    quests = () => json(view({ claims: [CLAIM(1, "verified")], shipState: "waiting", pullRequest: { number: 3, url: "https://github.com/o/r/pull/3", state: "open" } }));
    panel();
    expect(await screen.findByText("Waiting for the maintainers to merge.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "#3" }).getAttribute("href")).toBe("https://github.com/o/r/pull/3");
  });
});

describe("terminal and messages", () => {
  it("renders server event text as plain text, never as HTML", async () => {
    quests = () => json(view({ claims: [CLAIM(1, "in_progress", [{ kind: "fail", text: '<img src=x onerror="alert(1)">' }])] }));
    panel();
    expect(await screen.findByText(/<img src=x onerror="alert\(1\)">/)).toBeTruthy();
    expect(document.querySelectorAll('img[src="x"]')).toHaveLength(0);
  });

  it("shows the install result once and removes it from the address without a reload", async () => {
    window.history.replaceState(null, "", "/graveyard?grave=o--r&install=linked");
    panel();
    expect(await screen.findByText(/Revenant now listens to your fork/)).toBeTruthy();
    await act(async () => {});
    expect(window.location.search).toBe("?grave=o--r");
  });
});
