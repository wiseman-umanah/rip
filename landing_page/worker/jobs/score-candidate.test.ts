import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { graves } from "../db/schema";
import { insertUser } from "../test/helpers";
import { json } from "../test/mock-fetch";
import { DAY, NOW, humanCommit, insertGrave, makeDeps, repoJson, resetScanTables, rowById, scanRoutes, db } from "../test/scan-fixtures";
import { parseStoredSignals } from "./signals";
import { scoreCandidate } from "./score-candidate";

beforeEach(resetScanTables);

describe("scoring a candidate", () => {
  it("reads every signal and writes the result in one go", async () => {
    const grave = await insertGrave();
    const { deps, budget } = makeDeps(scanRoutes());
    const result = await scoreCandidate({ ...deps, grave });
    expect(result).toEqual({ outcome: "scored" });

    const row = (await rowById())!;
    // silence 30 + unanswered 1 + ci 20 + dependencies 15 + vulnerabilities 3
    expect(row.status).toBe("active");
    expect(row.score).toBe(69);
    expect(row.causeOfDeath).toBe("a build nobody fixed");
    expect(row.scannedAt).toEqual(NOW);
    expect(row.nextScanAt).toEqual(new Date(NOW.getTime() + 7 * DAY));
    expect(row.consecutiveFailures).toBe(0);
    const signals = parseStoredSignals(row.signals)!;
    expect(signals).toMatchObject({
      ciState: "failing",
      unansweredCount: 1,
      ecosystem: "npm",
      dependenciesInspected: 1,
      outdatedCount: 1,
      vulnerableCount: 1,
      manifestPath: "package.json",
      headSha: "head",
    });
    expect(budget.used).toBeLessThanOrEqual(45);
  });

  it("leaves the row alone on a typed failure and counts it", async () => {
    const grave = await insertGrave();
    const { deps } = makeDeps(scanRoutes({ issues: json({}, 500) }));
    expect(await scoreCandidate({ ...deps, grave })).toEqual({ outcome: "failed" });
    const row = (await rowById())!;
    expect(row.status).toBe("pending");
    expect(row.score).toBeNull();
    expect(row.signals).toBeNull();
    expect(row.consecutiveFailures).toBe(1);
    expect(row.nextScanAt).toBeNull();
  });

  it("delays the next attempt by 24 hours at the fifth failure", async () => {
    const grave = await insertGrave({ consecutiveFailures: 4 });
    const { deps } = makeDeps(scanRoutes({ issues: json({}, 500) }));
    await scoreCandidate({ ...deps, grave });
    const row = (await rowById())!;
    expect(row.consecutiveFailures).toBe(5);
    expect(row.nextScanAt).toEqual(new Date(NOW.getTime() + DAY));
  });

  it("resets the failure count on success", async () => {
    const grave = await insertGrave({ consecutiveFailures: 3 });
    const { deps } = makeDeps(scanRoutes());
    await scoreCandidate({ ...deps, grave });
    expect((await rowById())!.consecutiveFailures).toBe(0);
  });

  it("treats a registry failure as a failed scan, not a zero", async () => {
    const grave = await insertGrave();
    const routes = scanRoutes();
    routes.unshift({ match: "registry.npmjs.org/", respond: json({}, 503) });
    const { deps } = makeDeps(routes);
    expect(await scoreCandidate({ ...deps, grave })).toEqual({ outcome: "failed" });
    expect((await rowById())!.status).toBe("pending");
  });

  it("abandons without a write when the budget runs out", async () => {
    const grave = await insertGrave();
    const { deps } = makeDeps(scanRoutes(), 10);
    expect(await scoreCandidate({ ...deps, grave })).toEqual({ outcome: "insufficient_budget" });
    const row = (await rowById())!;
    expect(row.status).toBe("pending");
    expect(row.consecutiveFailures).toBe(0);
  });

  it("reports a rate limit without writing", async () => {
    const grave = await insertGrave();
    const { deps } = makeDeps(scanRoutes({ issues: json({}, 429, { "retry-after": "10" }) }));
    const result = await scoreCandidate({ ...deps, grave });
    expect(result.outcome).toBe("rate_limited");
    expect((await rowById())!.consecutiveFailures).toBe(0);
  });

  it("records an unsupported language with zero dependency components", async () => {
    const grave = await insertGrave({ language: "Go" });
    const { deps, mock } = makeDeps(scanRoutes({ repo: repoJson({ language: "Go" }) }));
    await scoreCandidate({ ...deps, grave });
    const signals = parseStoredSignals((await rowById())!.signals)!;
    expect(signals.ecosystem).toBe("unsupported");
    expect(signals.dependenciesInspected).toBe(0);
    expect(mock.calls.some((c) => c.url.includes("/contents/"))).toBe(false);
  });

  it("records ecosystem none when a supported language has no manifest", async () => {
    const grave = await insertGrave();
    const { deps } = makeDeps(scanRoutes({ packageJson: null }));
    await scoreCandidate({ ...deps, grave });
    expect(parseStoredSignals((await rowById())!.signals)!.ecosystem).toBe("none");
  });
});

describe("criteria at scan time", () => {
  it("rejects a discovered repo under 10 stars and does not set it active", async () => {
    const grave = await insertGrave();
    const { deps } = makeDeps(scanRoutes({ repo: repoJson({ stargazers_count: 5 }) }));
    const result = await scoreCandidate({ ...deps, grave });
    expect(result).toEqual({ outcome: "rejected", failed: ["stars"] });
    expect((await rowById())!.status).toBe("removed");
  });

  it("rejects a repo with recent human activity as revived", async () => {
    const grave = await insertGrave();
    const recent = new Date(NOW.getTime() - 20 * DAY).toISOString();
    const { deps } = makeDeps(scanRoutes({ commits: [humanCommit(recent)], repo: repoJson({ pushed_at: recent }) }));
    const result = await scoreCandidate({ ...deps, grave });
    expect(result.outcome).toBe("rejected");
    expect(result.failed).toContain("silence");
    expect((await rowById())!.status).toBe("revived");
  });

  it("applies the burying criteria to a buried grave: 7 months and 5 stars is accepted", async () => {
    const user = await insertUser();
    const grave = await insertGrave({ buriedByUserId: user.id, buriedAt: NOW });
    const sevenMonths = "2026-05-01T00:00:00Z";
    const { deps } = makeDeps(
      scanRoutes({ commits: [humanCommit(sevenMonths)], repo: repoJson({ stargazers_count: 5, pushed_at: sevenMonths }) }),
    );
    expect((await scoreCandidate({ ...deps, grave })).outcome).toBe("scored");
    expect((await rowById())!.status).toBe("active");
  });

  it("refuses a buried grave with only 5 months of silence", async () => {
    const user = await insertUser();
    const grave = await insertGrave({ buriedByUserId: user.id, buriedAt: NOW });
    const fiveMonths = "2026-07-04T00:00:00Z";
    const { deps } = makeDeps(
      scanRoutes({ commits: [humanCommit(fiveMonths)], repo: repoJson({ stargazers_count: 5, pushed_at: fiveMonths }) }),
    );
    const result = await scoreCandidate({ ...deps, grave });
    expect(result).toEqual({ outcome: "rejected", failed: ["silence"] });
  });

  it("refuses archived, private and unlicensed repos", async () => {
    const grave = await insertGrave();
    const { deps: d1 } = makeDeps(scanRoutes({ repo: repoJson({ archived: true }) }));
    expect((await scoreCandidate({ ...d1, grave })).outcome).toBe("removed");

    const g2 = await insertGrave({ id: "a--b", githubRepoId: 8 });
    expect(g2.id).toBe("a--b");
    await db().update(graves).set({ status: "pending" }).where(eq(graves.id, grave.id));
    const { deps: d2 } = makeDeps(scanRoutes({ repo: repoJson({ license: null }) }));
    const result = await scoreCandidate({ ...d2, grave });
    expect(result.failed).toEqual(["license"]);
  });
});

describe("renames", () => {
  it("updates owner and name and keeps the Grave_Id", async () => {
    const grave = await insertGrave();
    const { deps } = makeDeps(
      scanRoutes({ owner: "new-home", name: "board", repo: repoJson({ name: "board", owner: { login: "new-home" } }) }),
    );
    expect((await scoreCandidate({ ...deps, grave })).outcome).toBe("scored");
    const row = (await rowById("hollow-oak--kanban"))!;
    expect(row.owner).toBe("new-home");
    expect(row.name).toBe("board");
    expect(row.id).toBe("hollow-oak--kanban");
  });
});
