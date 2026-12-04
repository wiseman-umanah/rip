import { describe, expect, it } from "vitest";
import { buildInitialSlices, isAtomic, parseSliceId, sliceId, sliceQuery, splitSlice } from "./slices";

const NOW = new Date("2026-12-04T12:00:00Z");

describe("slices", () => {
  it("builds yearly windows per star band that end before the 12-month cutoff", () => {
    const slices = buildInitialSlices(NOW);
    expect(slices).toHaveLength(4 * 18);
    expect(Math.max(...slices.map((s) => Date.parse(s.to)))).toBeLessThan(Date.parse("2025-12-04"));
    const ids = slices.map(sliceId);
    expect(ids[0]).toBe("0|2025-01-01|2025-12-03|1000-*");
    expect(slices.slice(0, 18).map((s) => s.from.slice(0, 4))).toEqual(
      Array.from({ length: 18 }, (_, i) => String(2025 - i)),
    );
    expect(slices.map((s) => s.band)).toEqual([...slices.map((s) => s.band)].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("round-trips ids and writes the query", () => {
    const spec = parseSliceId("2|2015-01-01|2015-01-31|50-199")!;
    expect(sliceId(spec)).toBe("2|2015-01-01|2015-01-31|50-199");
    expect(sliceQuery(spec)).toBe("stars:50..199 pushed:2015-01-01..2015-01-31 archived:false mirror:false template:false is:public");
    expect(parseSliceId("junk")).toBeNull();
  });

  it("halves dates first without gaps or overlap, then stars", () => {
    const [a, b] = splitSlice(parseSliceId("3|2020-01-01|2020-01-10|10-49")!)!;
    expect([a!.from, a!.to, b!.from, b!.to]).toEqual(["2020-01-01", "2020-01-05", "2020-01-06", "2020-01-10"]);
    const [c, d] = splitSlice(parseSliceId("3|2020-01-01|2020-01-01|10-49")!)!;
    expect([c!.minStars, c!.maxStars, d!.minStars, d!.maxStars]).toEqual([10, 29, 30, 49]);
    const [e, f] = splitSlice(parseSliceId("0|2020-01-01|2020-01-01|1000-*")!)!;
    expect([e!.maxStars, f!.minStars, f!.maxStars]).toEqual([1999, 2000, null]);
  });

  it("cannot split one day and one star", () => {
    const atom = parseSliceId("3|2020-01-01|2020-01-01|12-12")!;
    expect(isAtomic(atom)).toBe(true);
    expect(splitSlice(atom)).toBeNull();
  });
});
