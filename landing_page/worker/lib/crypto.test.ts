import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { randomToken, sha256Hex } from "./crypto";

describe("crypto helpers", () => {
  it("randomToken is 64 hex characters and differs between calls", () => {
    const a = randomToken();
    const b = randomToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it("sha256Hex matches the known vector for 'abc'", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  // Feature: 01-auth, Property 4: Session token hash is a deterministic, one-way function of the token
  it("hashing is deterministic and never returns the token", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 1 }), async (token) => {
        const first = await sha256Hex(token);
        const second = await sha256Hex(token);
        expect(first).toBe(second);
        expect(first).not.toBe(token);
      }),
      { numRuns: 100 },
    );
  });
});
