import { describe, expect, it } from "vitest";
import { isValidTimeZone, timeZoneOrUtc } from "./timezone";

describe("timezone helpers", () => {
  it("accepts IANA names", () => {
    expect(isValidTimeZone("Europe/Lisbon")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
  });

  it("rejects invalid, empty and missing values", () => {
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone(null)).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
  });

  it("timeZoneOrUtc falls back to UTC", () => {
    expect(timeZoneOrUtc("Europe/Lisbon")).toBe("Europe/Lisbon");
    expect(timeZoneOrUtc("nope")).toBe("UTC");
    expect(timeZoneOrUtc("")).toBe("UTC");
    expect(timeZoneOrUtc(undefined)).toBe("UTC");
  });
});
