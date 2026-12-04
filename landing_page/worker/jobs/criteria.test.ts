import { describe, expect, it } from "vitest";
import { failedCriteria, monthsBefore } from "./criteria";

const NOW = new Date("2026-12-04T12:00:00Z");
const ok = {
  archived: false, fork: false, isTemplate: false, isPrivate: false, license: "MIT",
  stars: 10, openIssuesCount: 1, lastActivityAt: new Date("2025-12-01T00:00:00Z"),
};

describe("failedCriteria", () => {
  it("passes a repo that meets the abandonment criteria", () => {
    expect(failedCriteria(ok, NOW, "abandonment")).toEqual([]);
  });
  it("lists every failed abandonment criterion", () => {
    const bad = { ...ok, archived: true, fork: true, isTemplate: true, isPrivate: true, license: null, stars: 9, openIssuesCount: 0, lastActivityAt: NOW };
    expect(failedCriteria(bad, NOW, "abandonment")).toEqual(["silence", "archived", "fork", "template", "private", "license", "stars", "open_issues"]);
  });
  it("has no star or open-issue minimum when burying, and needs only 6 months", () => {
    const mine = { ...ok, stars: 0, openIssuesCount: 0, lastActivityAt: new Date("2026-06-01T00:00:00Z") };
    expect(failedCriteria(mine, NOW, "burying")).toEqual([]);
    expect(failedCriteria({ ...mine, lastActivityAt: new Date("2026-07-05T00:00:00Z") }, NOW, "burying")).toEqual(["silence"]);
  });
  it("still refuses an owner's template, fork, archived, private or unlicensed repo", () => {
    const bad = { ...ok, archived: true, fork: true, isTemplate: true, isPrivate: true, license: null, openIssuesCount: 0 };
    expect(failedCriteria(bad, NOW, "burying")).toEqual(["archived", "fork", "template", "private", "license"]);
  });
  it("counts months on the calendar", () => {
    expect(monthsBefore(NOW, 12).toISOString()).toBe("2025-12-04T12:00:00.000Z");
  });
});
