import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULT_RETURN_PATH, validateReturnPath } from "./return-path";

const ALLOWED =
  /^(\/|\/graveyard|\/profile|\/graveyard\?grave=[A-Za-z0-9._-]{1,100})$/;

const crafted = [
  "https://evil.example/",
  "http://evil.example",
  "//evil.example",
  "/\\evil.example",
  "\\\\evil.example",
  "/graveyard\r\nSet-Cookie: a=b",
  "/graveyard\u0000",
  "/%2F%2Fevil.example",
  "%2F%2Fevil.example",
  "/graveyard?grave=%2e%2e",
  "/graveyard?grave=a%0d%0ab",
  "/graveyard?grave=a/b",
  "/graveyard?grave=",
  "/graveyard/",
  "javascript:alert(1)",
];

const pathArb = fc.oneof(
  fc.string(),
  fc.constantFrom(...crafted),
  fc.constantFrom("/", "/graveyard", "/profile"),
  fc.string({ unit: "grapheme" }).map((s) => `/graveyard?grave=${s}`),
  fc
    .stringMatching(/^[A-Za-z0-9._-]{1,100}$/)
    .map((id) => `/graveyard?grave=${id}`),
  fc.constantFrom(...crafted).chain((c) => fc.string().map((s) => c + s)),
);

describe("validateReturnPath", () => {
  it("accepts each allowed path unchanged", () => {
    for (const p of [
      "/",
      "/graveyard",
      "/profile",
      "/graveyard?grave=abc-1.2_x",
    ]) {
      expect(validateReturnPath(p)).toBe(p);
    }
  });

  it("falls back for missing values and an over-long grave id", () => {
    expect(validateReturnPath(undefined)).toBe(DEFAULT_RETURN_PATH);
    expect(validateReturnPath(null)).toBe(DEFAULT_RETURN_PATH);
    expect(validateReturnPath("")).toBe(DEFAULT_RETURN_PATH);
    expect(validateReturnPath(`/graveyard?grave=${"a".repeat(101)}`)).toBe(
      DEFAULT_RETURN_PATH,
    );
    expect(validateReturnPath(`/graveyard?grave=${"a".repeat(100)}`)).toBe(
      `/graveyard?grave=${"a".repeat(100)}`,
    );
  });

  it("rejects every crafted payload", () => {
    for (const c of crafted)
      expect(validateReturnPath(c)).toBe(DEFAULT_RETURN_PATH);
  });

  // Feature: 01-auth, Property 1: Return-path validator always yields an allowed path
  it("always yields an allowed path", () => {
    fc.assert(
      fc.property(pathArb, (candidate) => {
        const result = validateReturnPath(candidate);
        expect(result).toMatch(ALLOWED);
        expect(result).not.toMatch(/[\\\u0000-\u001f\u007f]/);
        expect(result.startsWith("//")).toBe(false);
        expect(result).not.toMatch(/^[a-z][a-z0-9+.-]*:/i);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: 01-auth, Property 2: Return-path validation is idempotent
  it("is idempotent", () => {
    fc.assert(
      fc.property(pathArb, (candidate) => {
        const once = validateReturnPath(candidate);
        expect(validateReturnPath(once)).toBe(once);
      }),
      { numRuns: 100 },
    );
  });
});
