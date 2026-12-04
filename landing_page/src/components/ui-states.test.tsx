import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Soul } from "@/lib/api/use-soul";

const soulMock = vi.hoisted(() => ({ current: { status: "loading" } as unknown }));
const launchMock = vi.hoisted(() => ({ launched: true }));

vi.mock("@/lib/api/use-soul", () => ({ useSoul: () => soulMock.current }));
vi.mock("@/components/launch", () => ({ useLaunched: () => launchMock.launched }));
vi.mock("@/lib/sound", () => ({ playBellToll: vi.fn(), playWhoosh: vi.fn() }));
// Exit animations don't finish reliably under jsdom; unmounting at once is what these tests check.
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ alt, src }: { alt: string; src: unknown }) => <img alt={alt} src={typeof src === "string" ? src : "asset"} />,
}));

import { AuthBanner } from "@/components/auth-banner";
import { Profile } from "@/components/profile/profile";
import { TopBar } from "@/components/underworld/topbar";

const SOUL = { id: 7, login: "ada-lovelace", name: "Ada Lovelace", avatarIndex: 4 };
const logout = vi.fn(async () => {});

function setSoul(state: object) {
  soulMock.current = { ...state, logout } satisfies Partial<Soul> & object;
}

beforeEach(() => {
  logout.mockClear();
  launchMock.launched = true;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  // jsdom has no ResizeObserver / IntersectionObserver; motion's scroll hooks look for them.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("top bar", () => {
  it("loading: keeps the shell but shows no identity and no sign-in pill", () => {
    setSoul({ status: "loading" });
    render(<TopBar intro={false} />);
    expect(screen.queryByRole("button", { name: /sign in with github/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /notifications/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Your profile" })).toBeNull();
    expect(document.querySelector("[aria-busy='true']")).not.toBeNull();
  });

  it("signed out: shows the sign-in pill and no bell", () => {
    setSoul({ status: "signed-out" });
    render(<TopBar intro={false} />);
    expect(screen.getByRole("button", { name: "Sign in with GitHub" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /notifications/i })).toBeNull();
    expect(document.getElementById("topbar-avatar")).toBeNull();
  });

  it("signed in: shows name, login, bell, #topbar-avatar and a sign-out control", () => {
    setSoul({ status: "signed-in", soul: SOUL });
    render(<TopBar intro={false} />);
    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    expect(screen.getByText("ada-lovelace")).toBeTruthy();
    expect(screen.getByRole("button", { name: /notifications/i })).toBeTruthy();
    expect(document.getElementById("topbar-avatar")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /sign in with github/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(logout).toHaveBeenCalledTimes(1);
  });
});

describe("profile", () => {
  it("signed in: heading is the soul's name and the handle is the login", () => {
    setSoul({ status: "signed-in", soul: SOUL });
    render(<Profile quick />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Ada Lovelace");
    expect(screen.getByText(/ada-lovelace/)).toBeTruthy();
    expect(screen.getByRole("img", { name: "Ada Lovelace's avatar" })).toBeTruthy();
    expect(screen.getByText("Graveyard shifts")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /sign in with github/i })).toBeNull();
  });

  it("signed out: shows the prompt instead of stats, perks, shifts and tended graves", () => {
    setSoul({ status: "signed-out" });
    render(<Profile quick />);
    expect(screen.getByRole("button", { name: /sign in with github/i })).toBeTruthy();
    expect(screen.queryByText("Graveyard shifts")).toBeNull();
    expect(screen.queryByText(/Graves you.re tending/)).toBeNull();
    expect(screen.queryByText(/Perks/)).toBeNull();
  });

  it("loading: shows skeletons, no heading and no content", () => {
    setSoul({ status: "loading" });
    render(<Profile quick />);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.getByRole("status", { name: /summoning/i })).toBeTruthy();
    expect(screen.queryByText("Graveyard shifts")).toBeNull();
    expect(screen.queryByRole("button", { name: /sign in with github/i })).toBeNull();
  });

  it("mounts the content in place when loading resolves", () => {
    setSoul({ status: "loading" });
    const { rerender } = render(<Profile quick />);
    setSoul({ status: "signed-in", soul: SOUL });
    rerender(<Profile quick />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Ada Lovelace");
    expect(screen.getByText("Graveyard shifts")).toBeTruthy();
  });
});

describe("auth banner", () => {
  it.each([
    ["failed", /didn't go through/i],
    ["denied", /cancelled/i],
  ])("shows a message for auth=%s and removes the query value", async (value, text) => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", `/graveyard?grave=abc&auth=${value}`);
    render(<AuthBanner />);
    await act(async () => void vi.advanceTimersByTime(10));
    expect(screen.getByRole("status").textContent).toMatch(text);
    expect(window.location.search).toBe("?grave=abc");
  });

  it("shows nothing without an auth value", async () => {
    vi.useFakeTimers();
    render(<AuthBanner />);
    await act(async () => void vi.advanceTimersByTime(10));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("waits for the launch to finish, then goes away by itself", async () => {
    vi.useFakeTimers();
    launchMock.launched = false;
    window.history.replaceState(null, "", "/graveyard?auth=failed");
    const { rerender } = render(<AuthBanner />);
    await act(async () => void vi.advanceTimersByTime(10));
    expect(screen.queryByRole("status")).toBeNull();
    expect(window.location.search).toBe("");
    launchMock.launched = true;
    rerender(<AuthBanner />);
    expect(screen.getByRole("status")).toBeTruthy();
    await act(async () => void vi.advanceTimersByTime(6100));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
