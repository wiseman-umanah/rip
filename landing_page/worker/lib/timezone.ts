export const FALLBACK_TIMEZONE = "UTC";

/** True when the value is an IANA timezone name the runtime knows. */
export function isValidTimeZone(
  value: string | null | undefined,
): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 100)
    return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The value when valid, otherwise `UTC`. */
export function timeZoneOrUtc(value: string | null | undefined): string {
  return isValidTimeZone(value) ? value : FALLBACK_TIMEZONE;
}
