// A Grave_Id is "owner--name", lower-cased, so it is safe in a URL and in the ?grave= query value.
export const GRAVE_ID_PATTERN = /^[a-z0-9._-]+--[a-z0-9._-]+$/;
export const GRAVE_ID_MAX_LENGTH = 100;

/** Returns null when the id would be too long or not URL-safe, so the caller skips that repo. */
export function joinGraveId(owner: string, name: string): string | null {
  const id = `${owner.toLowerCase()}--${name.toLowerCase()}`;
  if (id.length > GRAVE_ID_MAX_LENGTH || !GRAVE_ID_PATTERN.test(id)) return null;
  return id;
}

/** Splits at the first "--". GitHub owners can't contain "--", but repo names can. */
export function splitGraveId(id: string): { owner: string; name: string } | null {
  if (!GRAVE_ID_PATTERN.test(id)) return null;
  const at = id.indexOf("--");
  return { owner: id.slice(0, at), name: id.slice(at + 2) };
}
