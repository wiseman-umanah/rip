import { describe, expect, it } from "vitest";

describe("frontend test project", () => {
  it("runs under jsdom", () => {
    expect(typeof document.createElement("div")).toBe("object");
  });
});
