import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { signBody, verifySignature } from "./webhook-signature";

describe("webhook signature", () => {
  it("matches the GitHub documentation vector", async () => {
    const sig = await signBody("Hello, World!", "It's a Secret to Everybody");
    expect(sig).toBe("sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17");
    expect(await verifySignature("Hello, World!", "It's a Secret to Everybody", sig)).toBe(true);
  });

  // Feature: 03-quests, Property 11: A webhook signature verifies only against the exact body and secret that produced it
  it("verifies only the exact body, signature and secret", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 200 }),
        fc.uint8Array({ minLength: 1, maxLength: 64 }),
        fc.nat(),
        async (body, secret, n) => {
          const sig = await signBody(body, secret);
          expect(await verifySignature(body, secret, sig)).toBe(true);
          if (body.length > 0) {
            const bad = body.slice();
            bad[n % bad.length] ^= 1;
            expect(await verifySignature(bad, secret, sig)).toBe(false);
          }
          const badSecret = secret.slice();
          badSecret[n % badSecret.length] ^= 1;
          expect(await verifySignature(body, badSecret, sig)).toBe(false);
          const hexAt = 7 + (n % 64);
          const flipped = sig.slice(0, hexAt) + (sig[hexAt] === "0" ? "1" : "0") + sig.slice(hexAt + 1);
          expect(await verifySignature(body, secret, flipped)).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("rejects missing, malformed and non-hex headers without throwing", async () => {
    for (const header of [null, undefined, "", "sha256=", "sha256=zz", "sha1=abcd", `sha256=${"g".repeat(64)}`, `sha256=${"a".repeat(63)}`]) {
      expect(await verifySignature("x", "secret", header)).toBe(false);
    }
    expect(await verifySignature("x", "", `sha256=${"a".repeat(64)}`)).toBe(false);
  });
});
