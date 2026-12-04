"use client";

import { useEffect, useState } from "react";

import type { GraveDetails } from "../../shared/grave";
import { getGrave } from "./api/graves";
import { ApiError } from "./api/client";

export type GraveDetailsState =
  | { status: "loading" }
  | { status: "loaded"; details: GraveDetails }
  | { status: "empty" }
  | { status: "error" };

/** Loads one grave's details. A 404 is "empty" (no such grave); anything else failing is "error". */
export function useGraveDetails(id: string): GraveDetailsState {
  const [result, setResult] = useState<{ id: string; state: GraveDetailsState } | null>(null);

  useEffect(() => {
    let live = true;
    getGrave(id).then(
      (details) => live && setResult({ id, state: { status: "loaded", details } }),
      (e: unknown) => live && setResult({ id, state: e instanceof ApiError && e.status === 404 ? { status: "empty" } : { status: "error" } }),
    );
    return () => {
      live = false;
    };
  }, [id]);

  return result && result.id === id ? result.state : { status: "loading" };
}
