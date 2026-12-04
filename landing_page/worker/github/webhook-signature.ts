const encoder = new TextEncoder();
const PREFIX = "sha256=";

const toHex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

type Bytes = string | Uint8Array<ArrayBuffer>;
const asBytes = (value: Bytes): Uint8Array<ArrayBuffer> => (typeof value === "string" ? encoder.encode(value) : value);

const importKey = (secret: Bytes, usage: "sign" | "verify") =>
  crypto.subtle.importKey("raw", asBytes(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);

/** `sha256=<hex>` of the body, the format GitHub sends in X-Hub-Signature-256. */
export async function signBody(body: Bytes, secret: Bytes): Promise<string> {
  const key = await importKey(secret, "sign");
  return PREFIX + toHex(await crypto.subtle.sign("HMAC", key, asBytes(body)));
}

/** Constant-time check of the header against the raw body. False for anything missing or malformed; never throws. */
export async function verifySignature(rawBody: Bytes, secret: Bytes, header: string | null | undefined): Promise<boolean> {
  try {
    if (!header || !header.startsWith(PREFIX)) return false;
    const hex = header.slice(PREFIX.length);
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) return false;
    const signature = new Uint8Array(new ArrayBuffer(32));
    for (let i = 0; i < 32; i++) signature[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    const key = await importKey(secret, "verify");
    return await crypto.subtle.verify("HMAC", key, signature, asBytes(rawBody));
  } catch {
    return false;
  }
}
