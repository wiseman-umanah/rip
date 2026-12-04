"use client";

import type { ClientError } from "../../shared/client-error";
import { apiOrigin } from "@/lib/api/client";

/** At most this many reports per page load, so a loop of errors can't flood the logs. */
const MAX_REPORTS = 5;
let sent = 0;
let installed = false;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** The script and line an error came from, without query strings. */
function sourceOf(file?: string, line?: number, col?: number): string | undefined {
  if (!file) return undefined;
  let path = file;
  try {
    const url = new URL(file);
    path = url.origin === location.origin ? url.pathname : url.host + url.pathname;
  } catch {
    // keep as is
  }
  return clip(`${path}${line ? `:${line}` : ""}${col ? `:${col}` : ""}`, 200);
}

/** Sends one report to /api/errors. Never throws and never retries: reporting must not cause errors of its own. */
export function reportError(kind: ClientError["kind"], error: unknown, source?: string) {
  if (sent >= MAX_REPORTS || typeof window === "undefined") return;
  sent += 1;
  const message = error instanceof Error ? `${error.name}: ${error.message}` : typeof error === "string" ? error : "non-error thrown";
  const body: ClientError = { kind, message: clip(message, 300), path: clip(location.pathname, 200), ...(source ? { source } : {}) };
  try {
    void fetch(`${apiOrigin()}/api/errors`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "include",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // ignore
  }
}

/** Listens for uncaught errors and rejected promises, once per page. */
export function installErrorReporting() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e) => {
    // Resource load failures (a missing image) have no error object; they aren't code errors.
    if (!e.error && !e.message) return;
    reportError("error", e.error ?? e.message, sourceOf(e.filename, e.lineno, e.colno));
  });
  window.addEventListener("unhandledrejection", (e) => reportError("unhandledrejection", e.reason));
}

export function resetErrorReportingForTests() {
  sent = 0;
  installed = false;
}
