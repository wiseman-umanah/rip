// The typed failures of the scanner's GitHub and registry clients. They carry no response body,
// header value, token or key material, so a failure can be logged or stored without leaking anything.
export type ScanFailure =
  | {
      ok: false;
      reason: "network" | "http" | "github_error" | "invalid_shape" | "not_found" | "budget";
    }
  | { ok: false; reason: "rate_limited"; retryAt: Date };

export type ScanResult<T> = { ok: true; value: T } | ScanFailure;

/** Asks the run's request budget for room for one more subrequest. False means "stop, no room". */
export type Charge = (cost?: number) => boolean;

export const failure = (reason: Exclude<ScanFailure["reason"], "rate_limited">): ScanFailure => ({
  ok: false,
  reason,
});

export async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}
