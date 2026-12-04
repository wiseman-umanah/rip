import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { clipEventText, eventLine } from "./event-text";

describe("event text", () => {
  // Feature: 03-quests, Property 10: The claim-event text truncation never exceeds 200 characters and is the identity function below that length
  it("never exceeds 200 characters and leaves short text unchanged", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 600 }), (text) => {
        const clipped = clipEventText(text);
        expect(clipped.length).toBeLessThanOrEqual(200);
        if (text.length <= 200) expect(clipped).toBe(text);
        else expect(clipped).toBe(text.slice(0, 200));
      }),
      { numRuns: 200 },
    );
  });

  it("fills a template, strips line breaks from values and clips the result", () => {
    expect(eventLine("{package} still pins {version}", { package: "lodash", version: "3.10.1" })).toBe("lodash still pins 3.10.1");
    expect(eventLine("a {v} b", { v: "x\ny\u0000z" })).toBe("a x y z b");
    expect(eventLine("{v}", { v: "x".repeat(500) })).toHaveLength(200);
    expect(eventLine("{unknown}", {})).toBe("{unknown}");
  });
});
