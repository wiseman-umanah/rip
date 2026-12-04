import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeLastActivityAt, decideRevival, isBotCommit, type CommitSummary } from "./revival";

const day = 86_400_000;
const at = (n: number) => new Date(1_700_000_000_000 + n * day);
const human = (n: number): CommitSummary => ({ committedAt: at(n), authorLogin: "ada", githubUserType: "User" });
const bot = (n: number): CommitSummary => ({ committedAt: at(n), authorLogin: "dependabot[bot]", githubUserType: "Bot" });

describe("isBotCommit", () => {
  it("detects the [bot] login suffix", () => {
    expect(isBotCommit({ committedAt: at(0), authorLogin: "renovate[bot]", githubUserType: null })).toBe(true);
  });
  it("detects user type Bot", () => {
    expect(isBotCommit({ committedAt: at(0), authorLogin: "helper", githubUserType: "Bot" })).toBe(true);
  });
  it("counts a commit with no linked account as human", () => {
    expect(isBotCommit({ committedAt: at(0), authorLogin: null, githubUserType: null })).toBe(false);
  });
});

describe("computeLastActivityAt", () => {
  it("uses the latest human commit", () => {
    expect(computeLastActivityAt([bot(50), human(10), human(20), bot(30)])).toEqual(at(20));
  });
  it("uses the oldest commit when all are bots", () => {
    const commits = Array.from({ length: 100 }, (_, i) => bot(100 - i));
    expect(computeLastActivityAt(commits)).toEqual(at(1));
  });
  it("is null for no commits", () => {
    expect(computeLastActivityAt([])).toBeNull();
  });
});

describe("decideRevival", () => {
  const stored = { pushedAt: at(10), lastActivityAt: at(10) };

  it("a new human commit revives", () => {
    const result = decideRevival(stored, { pushedAt: at(40), commits: [human(40), bot(30), human(10)] });
    expect(result).toEqual({ revived: true, lastActivityAt: at(40) });
  });

  it("an unlinked author counts as human and revives", () => {
    const unlinked: CommitSummary = { committedAt: at(40), authorLogin: null, githubUserType: null };
    expect(decideRevival(stored, { pushedAt: at(40), commits: [unlinked] }).revived).toBe(true);
  });

  it("bot pushes keep the grave dead and keep the stored date", () => {
    const result = decideRevival(stored, { pushedAt: at(40), commits: [bot(40), bot(30), human(10)] });
    expect(result).toEqual({ revived: false, lastActivityAt: at(10) });
  });

  it("all 100 commits being bots does not revive", () => {
    const commits = Array.from({ length: 100 }, (_, i) => bot(200 - i));
    const result = decideRevival(stored, { pushedAt: at(200), commits });
    expect(result.revived).toBe(false);
    expect(result.lastActivityAt.getTime()).toBeLessThanOrEqual(stored.lastActivityAt.getTime());
  });

  // Feature: 02-graveyard, Property 14: Bot-only pushes never revive a grave
  it("never revives when every commit newer than the stored date is a bot's", () => {
    const botLogin = fc.constantFrom<CommitSummary>(
      { committedAt: at(0), authorLogin: "x[bot]", githubUserType: null },
      { committedAt: at(0), authorLogin: "y", githubUserType: "Bot" },
    );
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 1, max: 500 }), botLogin), { maxLength: 100 }),
        fc.array(fc.integer({ min: -500, max: 0 }), { maxLength: 20 }),
        (newer, older) => {
          const commits = [
            ...newer.map(([n, template]) => ({ ...template, committedAt: at(10 + n) })),
            ...older.map((n) => human(10 + n)),
          ];
          const result = decideRevival(stored, { pushedAt: at(600), commits });
          expect(result.revived).toBe(false);
          expect(result.lastActivityAt.getTime()).toBeLessThanOrEqual(stored.lastActivityAt.getTime());
        },
      ),
      { numRuns: 200 },
    );
  });
});
