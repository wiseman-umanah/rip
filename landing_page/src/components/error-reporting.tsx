"use client";

import { useEffect } from "react";

import { installErrorReporting } from "@/lib/report-error";

/** Mounted once in the root layout: uncaught errors in the browser are reported to /api/errors (Workers Logs). */
export function ErrorReporting() {
  useEffect(() => installErrorReporting(), []);
  return null;
}
