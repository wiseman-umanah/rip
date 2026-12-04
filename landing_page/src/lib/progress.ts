"use client";

/**
 * The signed-in soul's progress, as the server's XP ledger knows it (`GET /api/me/profile`): XP, level and rank,
 * streak, the activity grid, perks earned and the graves they're tending. Nothing in the browser computes or
 * changes any of it. The panel calls `refreshProgress()` when it sees a new verification or rising, and a perk
 * the server newly lists is what fires the "Perk unlocked" toast.
 */
import { useEffect, useSyncExternalStore } from "react";

import type { PerkId, ProfileResponse } from "../../shared/progression";
import { getProfile } from "@/lib/api/profile";
import { useSoul } from "@/lib/api/use-soul";

export type { PerkId };

export type ProgressState = { status: "idle" | "loading" | "loaded"; profile: ProfileResponse | null };

const EMPTY: ProgressState = { status: "idle", profile: null };

let state: ProgressState = EMPTY;
let inFlight: Promise<void> | null = null;
const subs = new Set<() => void>();
const set = (next: ProgressState) => {
  state = next;
  subs.forEach((f) => f());
};

/** Asks the server again. A failure keeps whatever was known before. */
export function refreshProgress(): Promise<void> {
  if (inFlight) return inFlight;
  if (state.status === "idle") set({ ...state, status: "loading" });
  inFlight = getProfile()
    .then(
      (profile) => set({ status: "loaded", profile }),
      () => set({ ...state, status: state.status === "loading" ? "idle" : state.status }),
    )
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Signed out: hold nothing. */
export function clearProgress() {
  if (state !== EMPTY) set(EMPTY);
}

/** Test helper. */
export function resetProgressForTests() {
  state = EMPTY;
  inFlight = null;
  subs.clear();
}

/** The perks the server says this soul holds, in the order they were earned. */
export function earnedPerks(s: ProgressState = state): PerkId[] {
  return (s.profile?.perks ?? []).map((p) => p.id);
}

/** Graves this soul has raised. */
export function risenGraves(s: ProgressState = state): string[] {
  return (s.profile?.tending ?? []).filter((t) => t.risen).map((t) => t.graveId);
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

/** The soul's progress. Loads it once a soul is signed in, and forgets it on sign-out. */
export function useProgress(): ProgressState {
  const soul = useSoul();
  const current = useSyncExternalStore(
    subscribe,
    () => state,
    () => EMPTY,
  );
  useEffect(() => {
    if (soul.status === "signed-in" && state.status === "idle") void refreshProgress();
    if (soul.status === "signed-out") clearProgress();
  }, [soul.status]);
  return current;
}
